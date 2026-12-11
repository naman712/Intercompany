// Reconciliation orchestrator: runs every stream, builds statements and exceptions.
import type { CompanyMaster, FxRateRow, IcRecord, RecoParams } from '../types';
import type { MatchGroup, RecoResult } from './model';
import { FxTable, r2, WITHIN_TOLERANCE } from './model';
import { runTrade } from './trade';
import { runCash } from './cash';
import { runLoans, runRecharges } from './gl';
import { buildExceptions, buildStatements, isMatchedCode } from './statement';

export * from './model';

export interface RunInput {
  records: IcRecord[];
  companies: CompanyMaster[];
  params: RecoParams;
  fxRates: FxRateRow[];
  loanMap: { holdingLoanId: string; borrowerLoanRef: string; borrower: string }[];
  /** manual matches confirmed by users: kept as-is, their records are excluded from auto-matching */
  manualGroups?: MatchGroup[];
}

/** Bookings that are wrong whatever the amount: a tolerance never turns these into matches. */
const NEVER_TOLERATED = new Set(['WRONG_TRADING_PARTNER', 'NON_IC_VENDOR', 'NO_TRADING_PARTNER', 'WRONG_CURRENCY', 'DUPLICATE_POSTING', 'SIGN_REVERSED', 'REVERSED_BY_JE']);

/**
 * Exact-match tolerance (Settings → Reconciliation parameters): an item booked by both companies whose amounts differ
 * by no more than the tolerance, in document currency, counts as matched – it goes under Perfectly matched and
 * raises no exception. The small difference stays visible in the statement as "Within exact-match tolerance".
 */
export function applyExactTolerance(groups: MatchGroup[], tolerance: number): MatchGroup[] {
  const tol = Number(tolerance) || 0;
  if (tol <= 0) return groups;
  return groups.map((g) => {
    if (g.status === 'MANUAL' || g.status === 'REJECTED' || NEVER_TOLERATED.has(g.reasonCode) || isMatchedCode(g.reasonCode)) return g;
    const both = g.items.some((i) => i.side === 'A') && g.items.some((i) => i.side === 'B');
    if (!both || Math.abs(g.differenceDc) < 0.005 || Math.abs(g.differenceDc) > tol + 1e-9) return g;
    return { ...g, reasonCode: WITHIN_TOLERANCE, note: `Difference ${g.currency} ${Math.abs(g.differenceDc).toFixed(2)} is within the exact-match tolerance (${tol}); was ${g.reasonCode.replace(/_/g, ' ').toLowerCase()}` };
  });
}

export function runReconciliation(input: RunInput): RecoResult {
  const t0 = Date.now();
  const { companies, params } = input;
  const fx = new FxTable(input.fxRates);
  let seq = 0;
  const nextId = () => `G${String(++seq).padStart(5, '0')}`;
  let exSeq = 0;
  const nextEx = () => `E${String(++exSeq).padStart(5, '0')}`;
  const manual = (input.manualGroups ?? []).filter((g) => g.status === 'MANUAL');
  const locked = new Set(manual.flatMap((g) => g.items.map((i) => i.recordId)));
  const records = input.records.filter((r) => !locked.has(r.id));

  const trade = runTrade(records, companies, params, fx, nextId);
  const cash = runCash(records, companies, params, fx, nextId);
  const loans = runLoans(records, { params, loanMap: input.loanMap, fx }, nextId);
  const rech = runRecharges(records, companies, params, fx, nextId);
  const groups: MatchGroup[] = applyExactTolerance([...manual, ...trade.groups, ...cash.groups, ...loans.groups, ...rech.groups], params.exactTolerance);

  const st = buildStatements(input.records, groups, cash.results, companies, params, fx);
  const exceptions = buildExceptions(groups, st.dir, input.records, params, nextEx);

  const tradeCls = trade.classification;
  const matchedSellers = tradeCls.filter((c) => c.reasonCode.startsWith('MATCHED_')).length;
  const stats: Record<string, number> = {
    records: input.records.length,
    groups: groups.length,
    exceptions: exceptions.length,
    sellerDocs: tradeCls.length,
    sellerMatched: matchedSellers,
    autoMatchRate: tradeCls.length ? r2((matchedSellers / tradeCls.length) * 100) : 0,
    payments: cash.results.length,
    paymentsReceived: cash.results.filter((c) => c.status === 'RECEIVED').length,
    recharges: rech.results.length,
    unexplainedUsd: r2(st.pairs.filter((p) => p.stream === 'ALL').reduce((s, p) => s + Math.abs(p.unexplained), 0)),
    grossDifferenceUsd: r2(st.pairs.filter((p) => p.stream === 'ALL').reduce((s, p) => s + Math.abs(p.difference), 0)),
  };
  return {
    asOfDate: params.asOfDate, groups, exceptions, statements: st.pairs, sellerClassification: tradeCls,
    cash: cash.results, loans: loans.loans, recharges: rech.results, openItemBalances: st.openItemBalances, stats, durationMs: Date.now() - t0,
  };
}

/** Income (seller sales + lender interest + charging company recharges) vs expense of the counterparty, USD at transaction-date rates. */
export function pnlByPair(records: IcRecord[], companies: CompanyMaster[], fxRates: FxRateRow[], asOf: string) {
  const fx = new FxTable(fxRates);
  const byCustomer = new Map(companies.map((c) => [c.icCustomerNo, c.code]));
  const byVendor = new Map(companies.map((c) => [c.icVendorNo, c.code]));
  const out = new Map<string, { a: string; b: string; income: number; expense: number }>();
  const add = (a: string, b: string, k: 'income' | 'expense', v: number) => {
    const key = `${a}|${b}`;
    const e = out.get(key) ?? { a, b, income: 0, expense: 0 };
    e[k] += v;
    out.set(key, e);
  };
  for (const r of records) {
    if (!r.postingDate || r.postingDate > asOf) continue;
    const u = (x: number) => (r.amountGc !== null && r.amountGc !== undefined && r.dataType !== 'GL' ? r.amountGc : fx.toUsd(x, r.docCurrency, r.postingDate!));
    if (r.dataType === 'SALES') { const b = byCustomer.get(r.customerNo ?? '') ?? r.partnerCode; if (b) add(r.companyCode, b, 'income', u(r.amountDc)); }
    if (r.dataType === 'PURCHASE') { const a = byVendor.get(r.vendorNo ?? '') ?? r.partnerCode; if (a) add(a, r.companyCode, 'expense', u(r.amountDc)); }
  }
  return [...out.values()].map((e) => ({ ...e, income: r2(e.income), expense: r2(e.expense), difference: r2(e.income - e.expense) }));
}
