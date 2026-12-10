// Reconciliation orchestrator: runs every stream, builds statements and exceptions.
import type { CompanyMaster, FxRateRow, IcRecord, RecoParams } from '../types';
import type { MatchGroup, RecoResult } from './model';
import { FxTable, r2 } from './model';
import { runTrade } from './trade';
import { runCash } from './cash';
import { runLoans, runRecharges } from './gl';
import { buildExceptions, buildStatements } from './statement';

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
  const groups: MatchGroup[] = [...manual, ...trade.groups, ...cash.groups, ...loans.groups, ...rech.groups];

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
