// Upsert of canonical records with natural keys (new / updated / unchanged counts) and derived keys.
import crypto from 'crypto';
import { prisma } from './db';
import type { IcRecord } from '../types';
import { digitRuns, normKey } from '../reco/keys';

const FIELDS = ['companyCode', 'dataType', 'docNo', 'lineItem', 'fiscalYear', 'docType', 'postingKey', 'postingDate', 'docDate', 'dueDate', 'partnerCode', 'customerNo', 'vendorNo', 'vendorName', 'glAccount', 'reference', 'assignment', 'itemText', 'headerText', 'poNumber', 'invoiceNoLegal', 'refInvoiceNo', 'docCurrency', 'amountDc', 'localCurrency', 'amountLc', 'amountGc', 'clearingDoc', 'clearingDate', 'status', 'offsetAccounts', 'paymentBlock'] as const;

export function recordHash(r: IcRecord): string {
  return crypto.createHash('sha1').update(JSON.stringify(FIELDS.map((f) => (r as unknown as Record<string, unknown>)[f] ?? null))).digest('hex');
}

function toRow(r: IcRecord, batchId: string) {
  const o: Record<string, unknown> = { id: r.id, batchId };
  for (const f of FIELDS) o[f] = (r as unknown as Record<string, unknown>)[f] ?? null;
  o.docCurrency = r.docCurrency;
  o.amountDc = r.amountDc;
  o.hash = recordHash(r);
  o.raw = JSON.stringify(r.raw ?? {});
  return o;
}

function derivedKeys(r: IcRecord) {
  const out: { recordId: string; source: string; keyType: string; value: string }[] = [];
  const fields: [string, string | null | undefined][] = [['REFERENCE', r.reference], ['ASSIGNMENT', r.assignment], ['TEXT', r.itemText], ['PO', r.poNumber]];
  for (const [source, v] of fields) {
    if (!v || !String(v).trim()) continue;
    out.push({ recordId: r.id, source, keyType: 'FULL', value: String(v).trim() });
    const n = normKey(v);
    if (n) out.push({ recordId: r.id, source, keyType: 'NORMALISED', value: n });
    for (const d of digitRuns(v)) out.push({ recordId: r.id, source, keyType: 'TAIL', value: String(d.value) });
  }
  return out;
}

export async function upsertRecords(records: IcRecord[], batchId: string) {
  const ids = records.map((r) => r.id);
  const existing = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await prisma.icRecord.findMany({ where: { id: { in: ids.slice(i, i + 500) } }, select: { id: true, hash: true } });
    for (const r of rows) existing.set(r.id, r.hash);
  }
  let rowsNew = 0, rowsUpdated = 0, rowsUnchanged = 0;
  const creates: ReturnType<typeof toRow>[] = [];
  const updates: ReturnType<typeof toRow>[] = [];
  for (const r of records) {
    const row = toRow(r, batchId);
    const h = existing.get(r.id);
    if (h === undefined) { rowsNew++; creates.push(row); }
    else if (h !== row.hash) { rowsUpdated++; updates.push(row); }
    else rowsUnchanged++;
  }
  for (let i = 0; i < creates.length; i += 400) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await prisma.icRecord.createMany({ data: creates.slice(i, i + 400) as any });
  }
  for (const u of updates) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await prisma.icRecord.update({ where: { id: u.id as string }, data: u as any });
  }
  const touched = [...creates, ...updates].map((r) => r.id as string);
  if (touched.length) {
    for (let i = 0; i < touched.length; i += 500) await prisma.derivedKey.deleteMany({ where: { recordId: { in: touched.slice(i, i + 500) } } });
    const byId = new Map(records.map((r) => [r.id, r]));
    const keys = touched.flatMap((id) => derivedKeys(byId.get(id)!));
    for (let i = 0; i < keys.length; i += 1000) await prisma.derivedKey.createMany({ data: keys.slice(i, i + 1000) });
  }
  return { rowsNew, rowsUpdated, rowsUnchanged };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fromRow(r: any): IcRecord {
  const o: Record<string, unknown> = { id: r.id, batchId: r.batchId };
  for (const f of FIELDS) o[f] = r[f] ?? null;
  return o as unknown as IcRecord;
}

export async function loadAllRecords(): Promise<IcRecord[]> {
  const select = Object.fromEntries(['id', 'batchId', ...FIELDS].map((f) => [f, true]));
  const rows = await prisma.icRecord.findMany({ select });
  return rows.map(fromRow);
}
