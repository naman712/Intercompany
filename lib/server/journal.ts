import { companyLabel } from '@/lib/labels';
// Manual entries that close a gap between two companies, posted from the reconciliation page.
//  MISSING    – one company never booked the other's document: book the mirror entry.
//  DIFFERENCE – both booked it, amounts differ: book the difference in one company.
//  REVERSAL   – booked wrongly (wrong partner/vendor, currency, duplicate): reverse it, optionally re-post it correctly.
// Entries are written to the books as ordinary records (so balances and the statement move), and tied to the
// original documents by a ManualMatch so the next run shows them as matched.
import { addEvent } from './discussions';
import { prisma } from './db';
import { HttpError, type SessionUser } from './auth';
import { audit } from './audit';
import { getCompanies, getFx, getParams } from './config';
import { fromRow, upsertRecords } from './records';
import { runAndWait } from './runner';
import { shareAction } from './sharedActions';
import { FxTable, r2 } from '../reco/model';
import { normKey } from '../reco/keys';
import type { CompanyMaster, IcRecord } from '../types';

export type JeKind = 'MISSING' | 'DIFFERENCE' | 'REVERSAL';
export interface JeRequest {
  groupId: string;
  kind: JeKind;
  companyCode: string; // books to post in
  postingDate: string;
  narration: string;
  amount?: number; // DIFFERENCE / MISSING (single source): override, document currency
  reverseIds?: string[]; // REVERSAL: records to reverse (default: all of companyCode's records in the group)
  repost?: boolean; // REVERSAL: also book the correct entry
}
export interface JeLine { account: string; name: string; debit: number; credit: number; note?: string }
export interface JePreview {
  kind: JeKind; companyCode: string; currency: string; amount: number; narration: string; postingDate: string;
  blocks: { title: string; currency: string; lines: JeLine[] }[];
  resolves: boolean; // will the group be fully matched afterwards
  warnings: string[];
}

const TYPE_MIRROR: Record<string, IcRecord['dataType']> = { SALES: 'PURCHASE', PURCHASE: 'SALES', AR: 'AP', AP: 'AR', GL: 'GL' };
const SIGN_MIRROR: Record<string, number> = { SALES: 1, PURCHASE: 1, AR: -1, AP: -1, GL: -1 };
const ACCOUNT_MIRROR: Record<string, string> = {
  '410000': '510000', '411000': '520000', '412000': '522000', '413000': '521000',
  '510000': '410000', '520000': '411000', '522000': '412000', '521000': '413000',
  '121000': '211000', '211000': '121000', '151000': '251000', '251000': '151000', '152000': '252000', '252000': '152000',
  '155000': '255000', '255000': '155000', '420000': '620000', '620000': '420000', '430000': '640000', '440000': '625000', '113100': '113100',
};
const mirrorAccount = (acc?: string | null) => (acc ? ACCOUNT_MIRROR[acc] ?? (acc.startsWith('6') ? '430000' : acc) : null);
/** Default P&L / bank side for an IC balance-sheet account. */
const DEFAULT_CONTRA: Record<string, string> = { '155000': '430000', '255000': '640000', '152000': '420000', '252000': '620000', '151000': '113100', '251000': '113100' };
const firstOffset = (r: IcRecord) => (r.offsetAccounts ?? '').split(/[,;\s]+/).find((x) => /^\d{6}$/.test(x)) ?? null;
const contraOf = (r: IcRecord) => firstOffset(r) ?? DEFAULT_CONTRA[r.glAccount ?? ''] ?? '113100';

async function accountNames() {
  const rows = await prisma.coaMapping.findMany();
  const m = new Map(rows.map((r) => [r.account, r.description]));
  return (acc?: string | null) => (acc ? `${acc} ${m.get(acc) ?? ''}`.trim() : '—');
}

interface Ctx {
  group: { id: string; companyA: string; companyB: string; stream: string; reasonCode: string; items: { recordId: string; side: string }[] };
  recs: IcRecord[];
  companies: Map<string, CompanyMaster>;
  fx: FxTable;
  asOf: string;
}

async function loadCtx(groupId: string): Promise<Ctx> {
  const group = await prisma.matchGroup.findUnique({ where: { id: groupId }, include: { items: true } });
  if (!group) throw new HttpError(404, 'This item has changed – reload the page');
  const rows = await prisma.icRecord.findMany({ where: { id: { in: group.items.map((i) => i.recordId) } } });
  const [companies, fxRows, params] = await Promise.all([getCompanies(), getFx(), getParams()]);
  return { group, recs: rows.map(fromRow), companies: new Map(companies.map((c) => [c.code, c])), fx: new FxTable(fxRows), asOf: params.asOfDate };
}

/** The mirror of `src` in company `t` (the books of the partner that never booked it). */
function mirror(src: IcRecord, t: CompanyMaster, p: CompanyMaster, amount: number, base: Partial<IcRecord>): IcRecord {
  const type = TYPE_MIRROR[src.dataType] ?? 'GL';
  const ref = src.invoiceNoLegal ?? src.reference ?? src.docNo;
  const docType = type === 'PURCHASE' ? (amount >= 0 ? 'RE' : 'KG') : type === 'SALES' ? (amount >= 0 ? 'F2' : 'G2')
    : type === 'AP' ? (src.docType === 'DZ' ? 'KZ' : 'RE') : type === 'AR' ? (src.docType === 'KZ' ? 'DZ' : 'RV') : 'SA';
  return {
    ...base, dataType: type, docType, partnerCode: p.code, reference: ref, assignment: src.assignment ?? ref, poNumber: src.poNumber ?? null,
    glAccount: type === 'AP' ? '211000' : type === 'AR' ? '121000' : mirrorAccount(src.glAccount),
    vendorNo: type === 'PURCHASE' || type === 'AP' ? p.icVendorNo : null, vendorName: type === 'PURCHASE' || type === 'AP' ? p.name : null,
    customerNo: type === 'SALES' || type === 'AR' ? p.icCustomerNo : null, invoiceNoLegal: type === 'SALES' ? ref : null,
    status: type === 'AR' || type === 'AP' ? 'OPEN' : null,
    docCurrency: src.docCurrency, amountDc: r2(amount), localCurrency: t.currency,
    offsetAccounts: type === 'GL' ? mirrorAccount(contraOf(src)) : null,
  } as IcRecord;
}

/** Open AR/AP item that carries a trade document's balance, if any (reversed along with it). */
async function companionOf(r: IcRecord): Promise<IcRecord | null> {
  if (r.dataType !== 'SALES' && r.dataType !== 'PURCHASE') return null;
  const type = r.dataType === 'SALES' ? 'AR' : 'AP';
  const ref = normKey(r.invoiceNoLegal ?? r.reference ?? '');
  const cands = await prisma.icRecord.findMany({ where: { companyCode: r.companyCode, dataType: type, docCurrency: r.docCurrency, ...(type === 'AP' ? { vendorNo: r.vendorNo } : { customerNo: r.customerNo }) } });
  const hit = cands.map(fromRow).find((c) => Math.abs(Math.abs(c.amountDc) - Math.abs(r.amountDc)) < 0.01 && (!ref || normKey(c.reference ?? '') === ref || normKey(c.assignment ?? '') === ref));
  return hit ?? null;
}

/** The open AR/AP item a new trade document needs, so the open-item balances move with it. */
function companionFor(main: IcRecord, base: Partial<IcRecord>): IcRecord | null {
  if (main.dataType !== 'SALES' && main.dataType !== 'PURCHASE') return null;
  const isSale = main.dataType === 'SALES';
  return {
    ...main, lineItem: base.lineItem, dataType: isSale ? 'AR' : 'AP', docType: isSale ? 'RV' : 'RE', glAccount: isSale ? '121000' : '211000',
    amountDc: r2(isSale ? main.amountDc : -main.amountDc), status: 'OPEN', invoiceNoLegal: null,
  } as IcRecord;
}

function legs(r: IcRecord, name: (a?: string | null) => string, note?: string): JeLine[] {
  const amt = Math.abs(r.amountDc);
  const pos = r.amountDc >= 0;
  const pair = (dr: string, cr: string): JeLine[] => [
    { account: dr, name: name(dr), debit: amt, credit: 0, note },
    { account: cr, name: name(cr), debit: 0, credit: amt },
  ];
  const partner = r.vendorNo ? ` · vendor ${r.vendorNo}` : r.customerNo ? ` · customer ${r.customerNo}` : r.partnerCode ? ` · partner ${r.partnerCode}` : '';
  let out: JeLine[];
  if (r.dataType === 'PURCHASE') out = pos ? pair(r.glAccount ?? '510000', '211000') : pair('211000', r.glAccount ?? '510000');
  else if (r.dataType === 'SALES') out = pos ? pair('121000', r.glAccount ?? '410000') : pair(r.glAccount ?? '410000', '121000');
  else if (r.dataType === 'AP') out = pos ? pair('211000', '113100') : pair('113100', '211000');
  else if (r.dataType === 'AR') out = pos ? pair('121000', '113100') : pair('113100', '121000');
  else out = pos ? pair(r.glAccount ?? '—', contraOf(r)) : pair(contraOf(r), r.glAccount ?? '—');
  return out.map((l) => (['211000', '121000', '151000', '251000', '152000', '252000', '155000', '255000'].includes(l.account) ? { ...l, name: l.name + partner } : l));
}

interface Built { preview: JePreview; created: IcRecord[]; mainCreated: IcRecord[]; matchMain: string[]; matchReversed: string[]; sourceIds: string[] }

async function build(req: JeRequest, user: SessionUser, docNo: string): Promise<Built> {
  const ctx = await loadCtx(req.groupId);
  const { group, recs, companies, fx } = ctx;
  const t = companies.get(req.companyCode);
  if (!t || (req.companyCode !== group.companyA && req.companyCode !== group.companyB)) throw new HttpError(400, 'Pick one of the two companies of this pair');
  if (user.role === 'SPECIALIST' && user.companyCode !== req.companyCode) throw new HttpError(403, `You can only post entries in your own company's books (${user.companyCode})`);
  if (user.role !== 'SPECIALIST') throw new HttpError(403, 'Only the two companies’ specialists can post entries');
  const otherCode = req.companyCode === group.companyA ? group.companyB : group.companyA;
  const p = companies.get(otherCode)!;
  const date = req.postingDate || ctx.asOf;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Enter a posting date');
  const narration = (req.narration ?? '').trim();
  if (!narration) throw new HttpError(400, 'Describe what the entry is for');
  const name = await accountNames();
  const mine = recs.filter((r) => r.companyCode === t.code), theirs = recs.filter((r) => r.companyCode === p.code);
  const warnings: string[] = [];
  let line = 0;
  const base = (): Partial<IcRecord> => ({
    id: '', companyCode: t.code, docNo, lineItem: ++line, fiscalYear: Number(date.slice(0, 4)), postingDate: date, docDate: date,
    itemText: narration, headerText: `Manual entry ${docNo} · ${user.name}`, status: null, clearingDoc: null, clearingDate: null,
  });
  const finish = (r: IcRecord): IcRecord => {
    const lc = fx.convert(r.amountDc, r.docCurrency, t.currency, date);
    const out = { ...r, id: `${t.code}-${r.dataType}-${docNo}-${r.lineItem}`, amountLc: r2(lc), amountGc: r2(fx.toUsd(r.amountDc, r.docCurrency, date)) };
    out.raw = {
      'Manual entry': docNo, 'Posted by': user.name, 'Company Code': t.code, 'Document Type': out.docType, 'Posting Date': date, 'Account': out.glAccount,
      'Trading Partner': out.partnerCode, 'Vendor': out.vendorNo, 'Customer': out.customerNo, 'Reference': out.reference, 'Text': narration,
      'Document Currency': out.docCurrency, 'Amount (DC)': out.amountDc, 'Local Currency': t.currency, 'Amount (LC)': out.amountLc,
    };
    return out;
  };
  const created: IcRecord[] = [], mainCreated: IcRecord[] = [];
  const blocks: JePreview['blocks'] = [];
  const add = (r: IcRecord, withCompanion = true) => {
    const m = finish(r); created.push(m); mainCreated.push(m);
    if (withCompanion) { const c = companionFor(m, base()); if (c) created.push(finish(c)); }
    return m;
  };

  let matchMain: string[] = [], matchReversed: string[] = [];
  let amount = 0, ccy = t.currency;

  if (req.kind === 'MISSING') {
    if (mine.length) throw new HttpError(400, `${t.code} already has an entry for this item – use a difference or reversal entry`);
    if (!theirs.length) throw new HttpError(400, 'Nothing to copy from the other company');
    for (const src of theirs) {
      const natural = SIGN_MIRROR[src.dataType] * src.amountDc;
      const amt = theirs.length === 1 && req.amount !== undefined ? Math.abs(req.amount) * (Math.sign(natural) || 1) : natural;
      const m = add(mirror(src, t, p, amt, base()));
      amount += m.amountDc; ccy = m.docCurrency;
    }
    blocks.push({ title: `New entry in ${t.code} ${t.shortName}`, currency: mainCreated[0]?.docCurrency ?? ccy, lines: mainCreated.flatMap((r) => legs(r, name, `${r.reference ?? ''}`)) });
    matchMain = [...recs.map((r) => r.id), ...mainCreated.map((r) => r.id)];
    const full = theirs.reduce((s, r) => s + SIGN_MIRROR[r.dataType] * r.amountDc, 0);
    if (Math.abs(Math.abs(amount) - Math.abs(full)) >= 0.01) warnings.push('The amount differs from the other company’s document, so the item will stay as an amount difference.');
  } else if (req.kind === 'DIFFERENCE') {
    if (!mine.length || !theirs.length) throw new HttpError(400, 'A difference entry needs documents in both companies');
    const tpl = mine.find((r) => ['SALES', 'PURCHASE', 'GL'].includes(r.dataType)) ?? mine[0];
    ccy = tpl.docCurrency;
    const conv = (r: IcRecord) => fx.convert(r.amountDc, r.docCurrency, ccy, date);
    const want = theirs.reduce((s, r) => s + SIGN_MIRROR[r.dataType] * conv(r), 0);
    const have = mine.reduce((s, r) => s + conv(r), 0);
    const diff = r2(want - have);
    const amt = req.amount !== undefined ? Math.abs(req.amount) * (Math.sign(diff) || 1) : diff;
    if (Math.abs(amt) < 0.005) throw new HttpError(400, 'There is no difference to post in this company');
    const m = add({ ...tpl, ...base(), dataType: tpl.dataType, docType: tpl.docType, amountDc: r2(amt), docCurrency: ccy, localCurrency: t.currency } as IcRecord);
    amount = m.amountDc;
    blocks.push({ title: `Difference entry in ${t.code} ${t.shortName}`, currency: ccy, lines: legs(m, name, `difference on ${tpl.reference ?? tpl.docNo}`) });
    matchMain = [...recs.map((r) => r.id), m.id];
    if (Math.abs(Math.abs(amt) - Math.abs(diff)) >= 0.01) warnings.push(`The full difference is ${Math.abs(diff).toFixed(2)} ${ccy}; posting a different amount will leave the item open.`);
  } else {
    const ids = req.reverseIds?.length ? req.reverseIds : mine.map((r) => r.id);
    const toReverse = mine.filter((r) => ids.includes(r.id));
    if (!toReverse.length) throw new HttpError(400, `Pick the ${t.code} entry to reverse`);
    for (const r of toReverse) {
      const rev = finish({ ...r, ...base(), dataType: r.dataType, docType: r.docType, amountDc: r2(-r.amountDc), itemText: `Reversal of ${r.docNo} – ${narration}`, status: r.dataType === 'AR' || r.dataType === 'AP' ? 'OPEN' : null } as IcRecord);
      created.push(rev); mainCreated.push(rev);
      const comp = await companionOf(r);
      if (comp) created.push(finish({ ...comp, ...base(), dataType: comp.dataType, docType: comp.docType, amountDc: r2(-comp.amountDc), itemText: `Reversal of ${comp.docNo}`, status: 'OPEN' } as IcRecord));
      blocks.push({ title: `Reverse ${r.dataType === 'GL' ? 'ledger entry' : r.dataType.toLowerCase()} ${r.docNo} in ${t.code}`, currency: rev.docCurrency, lines: legs(rev, name, `reverses ${r.docNo}`) });
      amount += rev.amountDc; ccy = rev.docCurrency;
    }
    matchReversed = [...toReverse.map((r) => r.id), ...mainCreated.map((r) => r.id)];
    const reposted: IcRecord[] = [];
    if (req.repost !== false && theirs.length) {
      for (const src of theirs) reposted.push(add(mirror(src, t, p, SIGN_MIRROR[src.dataType] * src.amountDc, base())));
      blocks.push({ title: `Re-post correctly in ${t.code} ${t.shortName}`, currency: reposted[0]?.docCurrency ?? ccy, lines: reposted.flatMap((r) => legs(r, name, `${r.reference ?? ''} · partner ${p.code}`)) });
    }
    const keep = recs.filter((r) => !ids.includes(r.id)).map((r) => r.id);
    matchMain = [...keep, ...reposted.map((r) => r.id)];
  }

  // Will the pair be matched afterwards?
  const all = new Map([...recs, ...mainCreated].map((r) => [r.id, r]));
  const side = (cc: string) => matchMain.map((id) => all.get(id)!).filter((r) => r.companyCode === cc);
  const sum = (rs: IcRecord[]) => rs.reduce((s, r) => s + fx.toUsd(r.amountDc, r.docCurrency, date), 0);
  const ma = side(t.code), mb = side(p.code);
  const resolves = ma.length > 0 && mb.length > 0 && Math.abs(Math.abs(sum(ma)) - Math.abs(sum(mb))) < 0.05;
  if (req.kind !== 'REVERSAL' && !resolves && !warnings.length) warnings.push('After this entry the two sides still will not agree.');

  return {
    preview: { kind: req.kind, companyCode: t.code, currency: ccy, amount: r2(amount), narration, postingDate: date, blocks, resolves, warnings },
    created, mainCreated, matchMain: resolves ? matchMain : [], matchReversed, sourceIds: recs.map((r) => r.id),
  };
}

async function nextDocNo(cc: string) {
  const n = await prisma.journalEntry.count({ where: { companyCode: cc } });
  return `JE${cc.slice(0, 1)}${String(n + 1).padStart(5, '0')}`;
}

export async function previewJournal(req: JeRequest, user: SessionUser): Promise<JePreview> {
  return (await build(req, user, await nextDocNo(req.companyCode))).preview;
}

/** Post an entry. `replay`: applying an entry already posted on another server instance (no chat, audit or run). */
export async function postJournal(req: JeRequest, user: SessionUser, opts: { replay?: boolean; docNo?: string } = {}) {
  const docNo = opts.docNo ?? await nextDocNo(req.companyCode);
  if (opts.replay && await prisma.journalEntry.findUnique({ where: { id: `${req.companyCode}-${docNo}` } })) return { id: `${req.companyCode}-${docNo}`, docNo, resolves: false };
  const b = await build(req, user, docNo);
  const { group, recs } = await loadCtx(req.groupId);
  const companyOf = new Map([...recs, ...b.created].map((r) => [r.id, r.companyCode]));
  const id = `${req.companyCode}-${docNo}`;
  const batch = await prisma.ingestBatch.create({
    data: { companyCode: req.companyCode, dataType: 'JE', source: 'JE', fileName: `Manual entry ${docNo}`, sheetName: null, userId: user.id, userName: user.name, detectedConfidence: 1, rowsTotal: b.created.length, status: 'LOADED' },
  });
  await upsertRecords(b.created, batch.id);
  const sideOf = (rid: string) => (companyOf.get(rid) === group.companyA ? 'A' : 'B');
  const mmIds: string[] = [];
  const mk = async (ids: string[], reasonCode: string, note: string) => {
    if (!ids.length) return;
    const mm = await prisma.manualMatch.create({ data: { companyA: group.companyA, companyB: group.companyB, stream: group.stream, recordIds: JSON.stringify(ids.map((rid) => ({ recordId: rid, side: sideOf(rid) }))), reasonCode, note, createdBy: user.email } });
    mmIds.push(mm.id);
  };
  // records already in another manual match must leave it
  const touched = [...b.matchMain, ...b.matchReversed];
  const existing = await prisma.manualMatch.findMany({ where: { companyA: group.companyA, companyB: group.companyB } });
  for (const m of existing) {
    const ids = (JSON.parse(m.recordIds) as { recordId: string }[]).map((x) => x.recordId);
    if (ids.some((x) => touched.includes(x))) await prisma.manualMatch.delete({ where: { id: m.id } });
  }
  await mk(b.matchMain, 'RESOLVED_BY_JE', `Resolved by manual entry ${docNo} (${user.name})`);
  await mk(b.matchReversed, 'REVERSED_BY_JE', `Reversed by manual entry ${docNo} (${user.name})`);
  await prisma.journalEntry.create({
    data: {
      id, kind: req.kind, companyCode: req.companyCode, companyA: group.companyA, companyB: group.companyB, stream: group.stream, narration: b.preview.narration,
      postingDate: b.preview.postingDate, currency: b.preview.currency, amountDc: b.preview.amount, lines: JSON.stringify(b.preview.blocks),
      sourceRecordIds: JSON.stringify(b.sourceIds), createdRecordIds: JSON.stringify(b.created.map((r) => r.id)), manualMatchId: JSON.stringify(mmIds),
      status: 'POSTED', createdBy: user.email, createdByName: user.name,
    },
  });
  if (opts.replay) return { id, docNo, resolves: b.preview.resolves };
  await shareAction(user, { type: 'JE_POST', req: { ...req, groupId: undefined }, groupRecordIds: group.items.map((i) => i.recordId), companyA: group.companyA, companyB: group.companyB, docNo });
  await addEvent(user, group.companyA, group.companyB, [...b.sourceIds, ...b.created.map((r) => r.id)],
    `Manual entry ${docNo} posted in ${companyLabel(req.companyCode)}: ${b.preview.narration} (${b.preview.currency} ${Math.abs(b.preview.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })})${b.preview.resolves ? ' – item matched' : ''}`);
  await audit(user.email, 'JE_POST', id, undefined, { kind: req.kind, company: req.companyCode, amount: b.preview.amount, currency: b.preview.currency, records: b.created.map((r) => r.id) });
  await runAndWait(user.email);
  return { id, docNo, resolves: b.preview.resolves };
}

export async function undoJournal(id: string, user: SessionUser, opts: { replay?: boolean } = {}) {
  const je = await prisma.journalEntry.findUnique({ where: { id } });
  if (!je || je.status !== 'POSTED') throw new HttpError(404, 'Manual entry not found or already undone');
  if (!opts.replay && (user.role !== 'SPECIALIST' || user.companyCode !== je.companyCode)) throw new HttpError(403, 'You can only undo entries in your own company');
  const ids = JSON.parse(je.createdRecordIds) as string[];
  await prisma.derivedKey.deleteMany({ where: { recordId: { in: ids } } });
  await prisma.icRecord.deleteMany({ where: { id: { in: ids } } });
  const mms = JSON.parse(je.manualMatchId ?? '[]') as string[];
  if (mms.length) await prisma.manualMatch.deleteMany({ where: { id: { in: mms } } });
  await prisma.ingestBatch.updateMany({ where: { source: 'JE', fileName: `Manual entry ${id.split('-')[1]}`, companyCode: je.companyCode }, data: { status: 'DELETED' } });
  await prisma.journalEntry.update({ where: { id }, data: { status: 'UNDONE', undoneBy: user.email, undoneAt: new Date() } });
  if (opts.replay) return;
  await shareAction(user, { type: 'JE_UNDO', id });
  await addEvent(user, je.companyA, je.companyB, JSON.parse(je.sourceRecordIds), `Manual entry ${id.split('-')[1]} undone – the item is open again`);
  await audit(user.email, 'JE_UNDO', id, { status: 'POSTED' }, { status: 'UNDONE' });
  await runAndWait(user.email);
}
