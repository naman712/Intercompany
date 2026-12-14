// Engine output model and run context.
import type { CompanyMaster, FxRateRow, IcRecord, RecoParams } from '../types';

export type Stream = 'TRADE' | 'OPEN_ITEM' | 'CASH' | 'LOAN' | 'INTEREST' | 'RECHARGE';
export const STREAMS: Stream[] = ['TRADE', 'OPEN_ITEM', 'CASH', 'LOAN', 'INTEREST', 'RECHARGE'];

export interface MatchItem { recordId: string; side: 'A' | 'B'; amountDc: number }

export interface MatchGroup {
  id: string;
  /** A = seller / lender / charging company / payee side; B = buyer / borrower / beneficiary / payer side */
  companyA: string;
  companyB: string;
  stream: Stream;
  ruleId: string;
  confidence: number;
  cardinality: '1:1' | '1:N' | 'N:1' | 'N:M' | '1:0' | '0:1';
  status: 'AUTO' | 'MANUAL' | 'PROPOSED' | 'REJECTED';
  currency: string;
  differenceDc: number;
  differenceGc: number;
  reasonCode: string;
  note?: string;
  items: MatchItem[];
}

export interface RecoException {
  id: string;
  companyA: string;
  companyB: string;
  stream: Stream;
  recordIds: string[];
  groupId?: string;
  reasonCode: string;
  amountGc: number;
  amountDc: number;
  currency: string;
  ageDays: number;
  /** company that must act */
  ownerCompany: string;
  description: string;
  suggestedEntry?: string;
}

export interface StatementLine { category: string; label: string; amountUsd: number; reasons: Record<string, number> }

export interface PairStatement {
  companyA: string; // lower code
  companyB: string;
  stream: 'TRADE' | 'LOAN' | 'INTEREST' | 'RECHARGE' | 'ALL';
  balanceA: number; // USD, A's net balance with B (receivable +)
  balanceB: number; // USD, B's net balance with A
  difference: number; // balanceA + balanceB
  lines: StatementLine[];
  explained: number;
  unexplained: number;
  fxDifferenceLc: number;
}

export interface CashResult {
  paymentId: string;
  payer: string;
  payee: string;
  currency: string;
  paymentDate: string;
  payerDocNo: string;
  grossDc: number;
  whtDc: number;
  netDc: number;
  receiptDocNo: string | null;
  receiptDate: string | null;
  receiptDc: number | null;
  bankChargesDc: number | null;
  status: 'RECEIVED' | 'IN_TRANSIT' | 'UNAPPLIED_ON_ACCOUNT' | 'UNMATCHED';
  reasonCode: string;
}

export interface LoanResult {
  holdingLoanId: string;
  borrowerLoanRef: string;
  lender: string;
  borrower: string;
  currency: string;
  principalLender: number;
  principalBorrower: number;
  principalDiff: number;
  interestRecLender: number;
  interestPayBorrower: number;
  interestDiff: number;
  incomeLender: number;
  expenseBorrower: number;
  pnlDiff: number;
  interestPaidGross: number;
  whtOnInterest: number;
  monthly: { month: string; lender: number; borrower: number; diff: number; reason: string | null }[];
  reasons: { code: string; amountDc: number; text: string }[];
}

export interface RechargeResult {
  payerRecordId: string;
  payer: string;
  beneficiary: string;
  rechargeNo: string;
  currency: string;
  amountDc: number;
  beneficiaryRecordIds: string[];
  scenario: string;
  differenceDc: number;
}

export interface TradeClassification { sellerRecordId: string; reasonCode: string; groupId: string | null; buyerRecordIds: string[] }

export interface RecoResult {
  asOfDate: string;
  groups: MatchGroup[];
  exceptions: RecoException[];
  statements: PairStatement[];
  sellerClassification: TradeClassification[];
  cash: CashResult[];
  loans: LoanResult[];
  recharges: RechargeResult[];
  openItemBalances: { companyA: string; companyB: string; currency: string; arA: number; apB: number; diff: number }[];
  stats: Record<string, number>;
  durationMs: number;
}

export interface RecoContext {
  params: RecoParams;
  companies: CompanyMaster[];
  fx: FxTable;
  loanMap: { holdingLoanId: string; borrowerLoanRef: string; borrower: string }[];
}

export class FxTable {
  private byCcy = new Map<string, { date: string; upu: number }[]>();
  constructor(rows: FxRateRow[]) {
    for (const r of rows) {
      const list = this.byCcy.get(r.currency) ?? [];
      list.push({ date: r.date, upu: r.unitsPerUsd });
      this.byCcy.set(r.currency, list);
    }
    for (const l of this.byCcy.values()) l.sort((a, b) => a.date.localeCompare(b.date));
  }
  /** units of currency per 1 USD on (or last before) date */
  unitsPerUsd(ccy: string, date: string): number {
    if (ccy === 'USD') return 1;
    const l = this.byCcy.get(ccy);
    if (!l || !l.length) return NaN;
    let lo = 0, hi = l.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (l[mid].date <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return l[ans].upu;
  }
  toUsd(amount: number, ccy: string, date: string): number {
    return amount / this.unitsPerUsd(ccy, date);
  }
  convert(amount: number, from: string, to: string, date: string): number {
    return (amount / this.unitsPerUsd(from, date)) * this.unitsPerUsd(to, date);
  }
  get size() { return [...this.byCcy.values()].reduce((s, l) => s + l.length, 0); }
}

export const r2 = (x: number) => Math.round(x * 100) / 100;

/** Reason for a match accepted because its difference is within the exact-match tolerance. */
export const WITHIN_TOLERANCE = 'MATCHED_WITHIN_TOLERANCE';

export function addDays(iso: string, d: number): string {
  const t = Date.parse(iso + 'T00:00:00Z') + d * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
export function businessDaysBetween(a: string, b: string): number {
  // number of business days after a up to and including b
  let n = 0;
  let d = a;
  while (d < b) {
    d = addDays(d, 1);
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

export function isOpenAt(r: IcRecord, asOf: string): boolean {
  if (!r.postingDate || r.postingDate > asOf) return false;
  if (r.status === 'OPEN') return true;
  if (r.clearingDate && r.clearingDate > asOf) return true;
  return false;
}

export const REASON_LABEL: Record<string, string> = {
  MATCHED_EXACT: 'Matched – exact reference',
  RESOLVED_BY_JE: 'Matched – manual entry posted',
  REVERSED_BY_JE: 'Reversed by manual entry',
  MATCHED_REF_FORMAT: 'Matched – reference format',
  MATCHED_REF_IN_TEXT: 'Matched – number in text',
  MATCHED_REF_IN_ASSIGNMENT: 'Matched – number in assignment',
  MATCHED_PO_REFERENCE: 'Matched – PO reference',
  MATCHED_REF_TYPO: 'Matched – reference typo',
  MATCHED_AMOUNT_DATE: 'Matched – amount & date',
  AMT_ROUNDING: 'Amount – rounding',
  AMT_TRANSPOSITION: 'Amount – transposed digits',
  AMT_PRICE_DISPUTE: 'Amount – price dispute',
  AMT_OTHER: 'Amount – other difference',
  CONSOLIDATED_POSTING: 'Consolidated posting',
  SHORT_IN_CONSOLIDATION: 'Short booked in consolidation',
  SPLIT_POSTING: 'Split posting',
  DUPLICATE_POSTING: 'Duplicate posting',
  WRONG_CURRENCY: 'Wrong currency',
  WRONG_TRADING_PARTNER: 'Wrong trading partner',
  NON_IC_VENDOR: 'Third-party look-alike vendor',
  NO_TRADING_PARTNER: 'No trading partner',
  TIMING_CUTOFF: 'Timing – after cut-off',
  CN_NOT_BOOKED: 'Credit note not booked',
  NOT_BOOKED_BY_BUYER: 'Not booked by buyer',
  NOT_BOOKED: 'Not booked',
  NOT_IN_SELLER_BOOKS: 'Not in seller books',
  NOT_IN_PAYER_BOOKS: 'Not in payer books',
  CASH_IN_TRANSIT: 'Cash in transit',
  UNAPPLIED_CASH: 'Unapplied cash / on account',
  OVERPAYMENT: 'Overpayment',
  WHT_CERT_AWAITED: 'WHT – certificate awaited',
  SHORT_PAYMENT: 'Short payment',
  MATCHED_WITHIN_TOLERANCE: 'Within exact-match tolerance',
  CASH_MATCHED: 'Cash matched',
  LOAN_MATCHED: 'Loan agrees',
  LOAN_REPAYMENT_IN_TRANSIT: 'Loan repayment in transit',
  LOAN_DRAWDOWN_TIMING: 'Drawdown date timing',
  DAY_COUNT_BASIS_DIFFERENCE: 'Day-count basis',
  RATE_RESET_NOT_APPLIED: 'Rate reset not applied',
  ACCRUAL_MISSING: 'Accrual missing',
  INTEREST_ON_REPAID_PRINCIPAL: 'Interest on repaid principal',
  INTEREST_WHT: 'WHT on interest',
  MATCHED: 'Matched',
  REF_IN_TEXT: 'Matched – number in text',
  REF_FORMAT: 'Matched – reference format',
  REF_MISSING: 'Matched – amount/date/text',
  NETTED_POSTING: 'Netted posting',
  SIGN_REVERSED: 'Sign reversed',
  AMOUNT_DIFF: 'Amount difference',
  SETTLEMENT: 'Settlement',
  FX_VALUATION: 'FX valuation (LC only)',
  FX_ROUNDING: 'FX translation rounding',
  UNCLASSIFIED: 'Unexplained',
};

export const STATEMENT_CATEGORIES: { key: string; label: string; codes: string[] }[] = [
  { key: 'TIMING', label: 'Timing – invoices not yet booked by buyer', codes: ['TIMING_CUTOFF'] },
  { key: 'CASH', label: 'Cash in transit', codes: ['CASH_IN_TRANSIT', 'LOAN_REPAYMENT_IN_TRANSIT'] },
  { key: 'WHT', label: 'Withholding tax – certificate awaited', codes: ['WHT_CERT_AWAITED', 'INTEREST_WHT'] },
  { key: 'PRICE', label: 'Price disputes / short payments', codes: ['AMT_PRICE_DISPUTE', 'SHORT_PAYMENT', 'AMT_ROUNDING', 'AMT_TRANSPOSITION', 'AMT_OTHER', 'SHORT_IN_CONSOLIDATION', 'AMOUNT_DIFF', 'MATCHED_WITHIN_TOLERANCE'] },
  { key: 'PARTNER', label: 'Booked to wrong partner / third-party vendor', codes: ['WRONG_TRADING_PARTNER', 'NON_IC_VENDOR', 'NO_TRADING_PARTNER'] },
  { key: 'CN', label: 'Credit notes not booked', codes: ['CN_NOT_BOOKED'] },
  { key: 'ERRORS', label: 'Duplicates, wrong currency, other errors', codes: ['DUPLICATE_POSTING', 'WRONG_CURRENCY', 'NOT_BOOKED_BY_BUYER', 'NOT_BOOKED', 'NOT_IN_SELLER_BOOKS', 'NOT_IN_PAYER_BOOKS', 'UNAPPLIED_CASH', 'OVERPAYMENT', 'SIGN_REVERSED', 'NETTED_POSTING', 'SPLIT_POSTING', 'CONSOLIDATED_POSTING'] },
  { key: 'LOAN', label: 'Loan & interest differences', codes: ['DAY_COUNT_BASIS_DIFFERENCE', 'RATE_RESET_NOT_APPLIED', 'ACCRUAL_MISSING', 'INTEREST_ON_REPAID_PRINCIPAL', 'LOAN_DRAWDOWN_TIMING'] },
  { key: 'FX', label: 'FX translation rounding', codes: ['FX_ROUNDING'] },
];

export const TIMING_CODES = new Set(['TIMING_CUTOFF', 'CASH_IN_TRANSIT', 'LOAN_REPAYMENT_IN_TRANSIT', 'WHT_CERT_AWAITED', 'INTEREST_WHT', 'LOAN_DRAWDOWN_TIMING']);
