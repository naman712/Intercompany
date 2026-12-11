// Open-item reconciliation (8.4), reconciliation statements (8.8) and exceptions (9.5).
import type { CompanyMaster, IcRecord, RecoParams } from '../types';
import type { CashResult, FxTable, MatchGroup, PairStatement, RecoException, StatementLine } from './model';
import { STATEMENT_CATEGORIES, TIMING_CODES, daysBetween, isOpenAt, r2 } from './model';

export type DirStream = 'TRADE' | 'LOAN' | 'INTEREST' | 'RECHARGE';
export interface DirItem { reason: string; amountUsd: number; unit: string; recordIds: string[]; groupId?: string }
export interface DirStatement { companyA: string; companyB: string; stream: DirStream; receivableUsd: number; payableUsd: number; difference: number; items: DirItem[] }

const MATCHED_CODES = new Set(['MATCHED_EXACT', 'MATCHED_REF_FORMAT', 'MATCHED_REF_IN_TEXT', 'MATCHED_REF_IN_ASSIGNMENT', 'MATCHED_PO_REFERENCE', 'MATCHED_REF_TYPO', 'MATCHED_AMOUNT_DATE', 'CASH_MATCHED', 'LOAN_MATCHED', 'MATCHED', 'REF_IN_TEXT', 'REF_FORMAT', 'REF_MISSING', 'SETTLEMENT', 'RESOLVED_BY_JE', 'REVERSED_BY_JE']);
export const isMatchedCode = (c: string) => MATCHED_CODES.has(c);

export function buildStatements(
  records: IcRecord[], groups: MatchGroup[], cash: CashResult[], companies: CompanyMaster[], params: RecoParams, fx: FxTable,
): { dir: DirStatement[]; pairs: PairStatement[]; openItemBalances: { companyA: string; companyB: string; currency: string; arA: number; apB: number; diff: number }[] } {
  const asOf = params.asOfDate;
  const usd = (amt: number, ccy: string) => fx.toUsd(amt, ccy, asOf);
  const byCustomer = new Map(companies.map((c) => [c.icCustomerNo, c.code]));
  const byVendor = new Map(companies.map((c) => [c.icVendorNo, c.code]));
  const recGroup = new Map<string, MatchGroup>();
  for (const g of groups) for (const it of g.items) {
    const prev = recGroup.get(it.recordId);
    // a seller document in a duplicate group keeps its original group; the duplicate buyer record gets the duplicate group
    if (!prev || (prev.stream !== 'TRADE' && g.stream === 'TRADE') || (it.side === 'B' && g.reasonCode === 'DUPLICATE_POSTING')) recGroup.set(it.recordId, g);
  }
  const docIndex = new Map<string, IcRecord>();
  for (const r of records) if (r.dataType === 'SALES' || r.dataType === 'PURCHASE') docIndex.set(`${r.companyCode}|${r.dataType}|${r.docNo}`, r);
  const payStatus = new Map(cash.map((c) => [`${c.payer}|${c.payerDocNo}`, c.status]));

  const dir = new Map<string, DirStatement>();
  const getDir = (a: string, b: string, stream: DirStream) => {
    const k = `${a}>${b}|${stream}`;
    if (!dir.has(k)) dir.set(k, { companyA: a, companyB: b, stream, receivableUsd: 0, payableUsd: 0, difference: 0, items: [] });
    return dir.get(k)!;
  };
  const units = new Map<string, { d: DirStatement; usd: number; reason: string; recordIds: string[]; groupId?: string; transit: number; transitReason: string }>();
  const addToUnit = (d: DirStatement, unit: string, reason: string, amtUsd: number, rec: IcRecord, groupId?: string) => {
    const k = `${d.companyA}>${d.companyB}|${d.stream}|${unit}`;
    const u = units.get(k) ?? { d, usd: 0, reason, recordIds: [], groupId, transit: 0, transitReason: 'CASH_IN_TRANSIT' };
    u.usd += amtUsd;
    u.recordIds.push(rec.id);
    units.set(k, u);
    return u;
  };

  // ---------- trade: AR / AP open items ----------
  const oib = new Map<string, { companyA: string; companyB: string; currency: string; arA: number; apB: number }>();
  const oibGet = (a: string, b: string, ccy: string) => {
    const k = `${a}|${b}|${ccy}`;
    if (!oib.has(k)) oib.set(k, { companyA: a, companyB: b, currency: ccy, arA: 0, apB: 0 });
    return oib.get(k)!;
  };
  for (const r of records) {
    if ((r.dataType !== 'AR' && r.dataType !== 'AP') || !isOpenAt(r, asOf)) continue;
    const isAR = r.dataType === 'AR';
    const partner = isAR ? byCustomer.get(r.customerNo ?? '') : byVendor.get(r.vendorNo ?? '');
    if (!partner) continue; // third-party customer / vendor
    const a = isAR ? r.companyCode : partner; // seller / payee side
    const b = isAR ? partner : r.companyCode;
    const o = oibGet(a, b, r.docCurrency);
    if (isAR) o.arA += r.amountDc; else o.apB += -r.amountDc;
    const d = getDir(a, b, 'TRADE');
    const amt = usd(r.amountDc, r.docCurrency);
    if (isAR) d.receivableUsd += amt; else d.payableUsd += amt;
    // link to a match group
    let unit: string, reason: string, groupId: string | undefined;
    if (r.docType === 'DZ' || r.docType === 'KZ') {
      const t = r.itemText ?? '';
      reason = /TDS|withholding|WHT/i.test(t) ? 'WHT_CERT_AWAITED' : /short/i.test(t) ? 'SHORT_PAYMENT' : /overpay|unidentified/i.test(t) ? 'OVERPAYMENT' : 'UNAPPLIED_CASH';
      unit = `cash:${r.id}`;
    } else {
      const src = docIndex.get(`${r.companyCode}|${isAR ? 'SALES' : 'PURCHASE'}|${r.docNo}`);
      const g = src ? recGroup.get(src.id) : undefined;
      if (g) { unit = `g:${g.id}`; reason = g.reasonCode; groupId = g.id; }
      else { unit = `r:${r.id}`; reason = isAR ? 'NOT_BOOKED_BY_BUYER' : 'NOT_IN_SELLER_BOOKS'; }
    }
    const u = addToUnit(d, unit, reason, amt, r, groupId);
    // a seller item still open whose buyer counterpart was paid: the payment explains it (in transit / on account)
    if (isAR && groupId) {
      const g = groups.find((x) => x.id === groupId)!;
      for (const it of g.items.filter((i) => i.side === 'B')) {
        const br = records.find((x) => x.id === it.recordId);
        if (!br || br.dataType !== 'PURCHASE' || !br.clearingDoc || (br.clearingDate && br.clearingDate > asOf)) continue;
        const st = payStatus.get(`${br.companyCode}|${br.clearingDoc}`);
        if ((st === 'IN_TRANSIT' || st === 'UNAPPLIED_ON_ACCOUNT') && !u.recordIds.includes('paid:' + br.id)) {
          u.transit += usd(br.amountDc, br.docCurrency);
          u.transitReason = st === 'IN_TRANSIT' ? 'CASH_IN_TRANSIT' : 'UNAPPLIED_CASH';
          u.recordIds.push('paid:' + br.id);
        }
      }
    }
  }

  // ---------- GL streams ----------
  const streamOf = (acct: string): DirStream | null => (/^15100|^25100/.test(acct) ? 'LOAN' : /^15200|^25200/.test(acct) ? 'INTEREST' : /^15500|^25500/.test(acct) ? 'RECHARGE' : null);
  for (const r of records) {
    if (r.dataType !== 'GL' || !r.postingDate || r.postingDate > asOf || !r.partnerCode) continue;
    const stream = streamOf(r.glAccount ?? '');
    if (!stream) continue;
    const receivable = (r.glAccount ?? '').startsWith('1');
    const a = receivable ? r.companyCode : r.partnerCode;
    const b = receivable ? r.partnerCode : r.companyCode;
    const d = getDir(a, b, stream);
    const amt = usd(r.amountDc, r.docCurrency);
    if (receivable) d.receivableUsd += amt; else d.payableUsd += amt;
    if (r.amountDc === 0) continue;
    const g = recGroup.get(r.id);
    if (g) addToUnit(d, `g:${g.id}`, g.reasonCode, amt, r, g.id);
    else addToUnit(d, `r:${r.id}`, receivable ? 'NOT_BOOKED' : 'NOT_IN_PAYER_BOOKS', amt, r);
  }

  // ---------- resolve units into explained items ----------
  for (const u of units.values()) {
    let rest = u.usd;
    if (Math.abs(u.transit) > 0.004) {
      const tr = u.transit; // buyer item no longer in AP because it was paid: the seller AR is explained by cash in transit
      u.d.items.push({ reason: u.transitReason, amountUsd: tr, unit: 'transit', recordIds: u.recordIds.filter((x) => x.startsWith('paid:')).map((x) => x.slice(5)), groupId: u.groupId });
      rest -= tr;
    }
    if (Math.abs(rest) < 0.005) continue;
    let reason = u.reason;
    if (isMatchedCode(reason) || ['CONSOLIDATED_POSTING', 'SPLIT_POSTING', 'NETTED_POSTING'].includes(reason)) {
      const g = u.groupId ? groups.find((x) => x.id === u.groupId) : undefined;
      // a matched / combined group with an open net amount: difference on the group itself, otherwise unexplained
      if (g && Math.abs(g.differenceGc) >= 0.01 && /SHORT|Part 2/i.test(g.note ?? '')) reason = /Part 2/i.test(g.note ?? '') ? 'TIMING_CUTOFF' : 'SHORT_IN_CONSOLIDATION';
      else if (g?.stream === 'INTEREST' || g?.stream === 'LOAN') reason = g.reasonCode;
      else reason = 'UNCLASSIFIED';
    }
    if (u.d.stream === 'INTEREST' || u.d.stream === 'LOAN') {
      // split interest differences by monthly reason are carried in the loan group note; keep the group's main reason
    }
    u.d.items.push({ reason, amountUsd: rest, unit: 'rest', recordIds: u.recordIds.filter((x) => !x.startsWith('paid:')), groupId: u.groupId });
  }
  const dirList = [...dir.values()];
  for (const d of dirList) {
    d.receivableUsd = r2(d.receivableUsd); d.payableUsd = r2(d.payableUsd); d.difference = r2(d.receivableUsd + d.payableUsd);
    d.items.forEach((i) => (i.amountUsd = r2(i.amountUsd)));
  }

  // ---------- pair statements (unordered, A = lower code) ----------
  const codes = companies.map((c) => c.code).sort();
  const pairs: PairStatement[] = [];
  const lcDiff = fxLcDifference(records, groups, fx);
  for (let i = 0; i < codes.length; i++) for (let j = i + 1; j < codes.length; j++) {
    const A = codes[i], B = codes[j];
    for (const stream of ['TRADE', 'LOAN', 'INTEREST', 'RECHARGE', 'ALL'] as const) {
      const ds = dirList.filter((d) => ((d.companyA === A && d.companyB === B) || (d.companyA === B && d.companyB === A)) && (stream === 'ALL' || d.stream === stream));
      // A's balance: receivables of A from B + payables of A to B
      const balanceA = r2(ds.reduce((s, d) => s + (d.companyA === A ? d.receivableUsd : d.payableUsd), 0));
      const balanceB = r2(ds.reduce((s, d) => s + (d.companyA === B ? d.receivableUsd : d.payableUsd), 0));
      const items = ds.flatMap((d) => d.items);
      const lines: StatementLine[] = STATEMENT_CATEGORIES.map((c) => {
        const its = items.filter((x) => c.codes.includes(x.reason));
        const reasons: Record<string, number> = {};
        for (const x of its) reasons[x.reason] = r2((reasons[x.reason] ?? 0) + x.amountUsd);
        return { category: c.key, label: c.label, amountUsd: r2(its.reduce((s, x) => s + x.amountUsd, 0)), reasons };
      });
      const difference = r2(balanceA + balanceB);
      // cent-level residue from translating each item separately at the closing rate
      const pre = r2(lines.reduce((s, l) => s + l.amountUsd, 0));
      const residue = r2(difference - pre);
      if (residue !== 0 && Math.abs(residue) < 1) { const fxl = lines.find((l) => l.category === 'FX')!; fxl.amountUsd = residue; fxl.reasons.FX_ROUNDING = residue; }
      const explained = r2(lines.reduce((s, l) => s + l.amountUsd, 0));
      pairs.push({ companyA: A, companyB: B, stream, balanceA, balanceB, difference, lines, explained, unexplained: r2(difference - explained), fxDifferenceLc: stream === 'TRADE' || stream === 'ALL' ? r2(lcDiff.get(`${A}|${B}`) ?? 0) : 0 });
    }
  }
  const openItemBalances = [...oib.values()].map((o) => ({ ...o, arA: r2(o.arA), apB: r2(o.apB), diff: r2(o.arA - o.apB) })).sort((x, y) => `${x.companyA}${x.companyB}${x.currency}`.localeCompare(`${y.companyA}${y.companyB}${y.currency}`));
  return { dir: dirList, pairs, openItemBalances };
}

/** For matched trade groups: difference between the two companies' LC amounts translated to USD (information only). */
function fxLcDifference(records: IcRecord[], groups: MatchGroup[], fx: FxTable): Map<string, number> {
  const byId = new Map(records.map((r) => [r.id, r]));
  const out = new Map<string, number>();
  for (const g of groups) {
    if (g.stream !== 'TRADE' || !isMatchedCode(g.reasonCode)) continue;
    let s = 0;
    for (const it of g.items) {
      const r = byId.get(it.recordId);
      if (!r || r.amountLc === null || r.amountLc === undefined || !r.localCurrency || !r.postingDate) continue;
      const v = fx.toUsd(r.amountLc, r.localCurrency, r.postingDate);
      s += it.side === 'A' ? v : -v;
    }
    const k = [g.companyA, g.companyB].sort().join('|');
    out.set(k, (out.get(k) ?? 0) + s);
  }
  return out;
}

// ---------- exceptions ----------
const OWNER_SIDE: Record<string, 'A' | 'B'> = {
  CN_NOT_BOOKED: 'A', NOT_IN_SELLER_BOOKS: 'A', NOT_IN_PAYER_BOOKS: 'A', CASH_IN_TRANSIT: 'A', UNAPPLIED_CASH: 'A', OVERPAYMENT: 'A', LOAN_REPAYMENT_IN_TRANSIT: 'A',
};
const SUGGESTED_ENTRY: Record<string, string> = {
  NOT_BOOKED_BY_BUYER: 'Buyer: Dr IC expense / Cr IC payable (vendor 81xxxx, trading partner) for the seller invoice',
  TIMING_CUTOFF: 'No entry: buyer books on receipt in the next period (accrue goods/services in transit if material)',
  CN_NOT_BOOKED: 'Buyer: Dr IC payable / Cr IC expense for the credit note; seller to resend the credit note',
  WRONG_TRADING_PARTNER: 'Buyer: reverse posting on the wrong IC vendor and re-post to the correct vendor and trading partner',
  NON_IC_VENDOR: 'Buyer: reverse third-party vendor posting (212000) and re-post to the IC vendor with trading partner',
  WRONG_CURRENCY: 'Buyer: reverse and re-post in the invoice (document) currency',
  DUPLICATE_POSTING: 'Buyer: reverse the duplicate invoice; recover any duplicate payment or offset against next run',
  AMT_PRICE_DISPUTE: 'Agree price: seller issues credit note for the disputed portion or buyer books the difference',
  AMT_TRANSPOSITION: 'Buyer: correct the transposed amount (Dr IC expense / Cr IC payable for the difference)',
  AMT_ROUNDING: 'Write off rounding difference to 690000 / P&L under the agreed threshold',
  AMT_OTHER: 'Investigate amount difference with counterparty',
  SHORT_IN_CONSOLIDATION: 'Buyer: book the short-booked portion of the consolidated invoice',
  NOT_IN_SELLER_BOOKS: 'Seller: confirm whether the invoice exists; buyer reverses if not',
  CASH_IN_TRANSIT: 'No entry: receipt expected after cut-off; monitor bank statement',
  UNAPPLIED_CASH: 'Payee: apply the on-account receipt against the open invoices',
  OVERPAYMENT: 'Payee: refund or offset the overpayment against the next payment run',
  WHT_CERT_AWAITED: 'Payer: provide TDS certificate; payee then reclassifies residual to 132000 WHT recoverable',
  SHORT_PAYMENT: 'Agree short payment: payer pays the residual or payee issues a credit note',
  NOT_BOOKED: 'Beneficiary: Dr expense / Cr 255000 IC current account with trading partner',
  AMOUNT_DIFF: 'Agree recharge amount; payer issues credit note for the non-agreed portion or beneficiary books it',
  NO_TRADING_PARTNER: 'Beneficiary: reclassify from 260000 to 255000 with trading partner',
  SIGN_REVERSED: 'Beneficiary: reverse posting and re-post Dr expense / Cr 255000 (twice the amount corrects the balance)',
  LOAN_REPAYMENT_IN_TRANSIT: 'No entry: repayment received after cut-off',
  DAY_COUNT_BASIS_DIFFERENCE: 'Borrower: align day-count basis with the loan agreement (Act/360) and book catch-up accrual',
  RATE_RESET_NOT_APPLIED: 'Borrower: apply the reset rate and book the catch-up accrual',
  ACCRUAL_MISSING: 'Borrower: book the missing monthly interest accrual (Dr 620000 / Cr 252000)',
  INTEREST_ON_REPAID_PRINCIPAL: 'Agree interest on the repaid principal up to value date',
};

export function buildExceptions(groups: MatchGroup[], dir: DirStatement[], records: IcRecord[], params: RecoParams, nextId: () => string): RecoException[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  const out: RecoException[] = [];
  const asOf = params.asOfDate;
  const age = (ids: string[]) => {
    const dates = ids.map((i) => byId.get(i)?.postingDate).filter(Boolean) as string[];
    return dates.length ? Math.max(0, daysBetween(dates.sort()[0], asOf)) : 0;
  };
  const seen = new Set<string>();
  for (const g of groups) {
    const reason = g.reasonCode;
    const zero = Math.abs(g.differenceGc) < 0.01 && Math.abs(g.differenceDc) < 0.01;
    if (isMatchedCode(reason) || reason === 'MATCHED_WITHIN_TOLERANCE' || (['CONSOLIDATED_POSTING', 'SPLIT_POSTING', 'NETTED_POSTING'].includes(reason) && zero)) continue;
    if ((g.stream === 'LOAN' || g.stream === 'INTEREST') && zero) continue;
    const ids = g.items.map((i) => i.recordId);
    const side = OWNER_SIDE[reason] ?? 'B';
    const rs = /SHORT_IN_CONSOLIDATION/.test(g.note ?? '') ? 'SHORT_IN_CONSOLIDATION' : /Part 2/.test(g.note ?? '') ? 'TIMING_CUTOFF' : reason;
    const first = byId.get(ids[0]);
    out.push({
      id: nextId(), companyA: g.companyA, companyB: g.companyB, stream: g.stream, recordIds: ids, groupId: g.id, reasonCode: rs,
      amountGc: g.differenceGc, amountDc: g.differenceDc, currency: g.currency, ageDays: age(ids), ownerCompany: side === 'A' ? g.companyA : g.companyB,
      description: g.note ?? `${rs.replace(/_/g, ' ').toLowerCase()} – ${first?.invoiceNoLegal ?? first?.reference ?? first?.docNo ?? ''}`,
      suggestedEntry: SUGGESTED_ENTRY[rs],
    });
    ids.forEach((i) => seen.add(i));
  }
  // payment residual items (WHT, short payments, overpayments, on-account) from the open-item stream
  for (const d of dir) for (const it of d.items) {
    if (!['WHT_CERT_AWAITED', 'SHORT_PAYMENT', 'OVERPAYMENT', 'UNCLASSIFIED'].includes(it.reason) && !(it.reason === 'UNAPPLIED_CASH' && it.unit === 'rest' && !it.groupId)) continue;
    if (it.recordIds.every((i) => seen.has(i))) continue;
    const r = byId.get(it.recordIds[0]);
    out.push({
      id: nextId(), companyA: d.companyA, companyB: d.companyB, stream: d.stream === 'TRADE' ? 'OPEN_ITEM' : d.stream, recordIds: it.recordIds, reasonCode: it.reason,
      amountGc: it.amountUsd, amountDc: r?.amountDc ?? 0, currency: r?.docCurrency ?? 'USD', ageDays: age(it.recordIds),
      ownerCompany: (OWNER_SIDE[it.reason] ?? 'B') === 'A' ? d.companyA : d.companyB,
      description: r?.itemText ?? it.reason, suggestedEntry: SUGGESTED_ENTRY[it.reason],
    });
  }
  return out;
}

export const isTimingOnly = (reasons: string[]) => reasons.length > 0 && reasons.every((r) => TIMING_CODES.has(r));
