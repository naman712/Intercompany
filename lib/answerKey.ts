// Answer-key reader. Used for FX rates / master data seeding and for accuracy testing only — never as matching input.
import * as XLSX from 'xlsx';
import type { FxRateRow } from './types';
import { toIsoDate } from './ingest/normalise';

export interface InvoiceKeyRow {
  keyId: string; flow: string; sellerCc: string; buyerCc: string; docKind: 'INV' | 'CN'; invoiceNo: string; sellerFiDoc: string;
  currency: string; amount: number; scenario: string; variant: string | null; secondary: string | null; buyerDocs: string[]; buyerAmount: number | null; difference: number | null; notes: string | null;
}
export interface CashKeyRow { paymentId: string; payer: string; payee: string; currency: string; paymentDate: string | null; payerDoc: string; gross: number; wht: number; net: number; receiptDate: string | null; receiptDoc: string | null; bankCharges: number | null; status: string }
export interface LoanKeyRow { holdingLoanId: string; borrowerLoanRef: string; borrower: string; currency: string; principalUs: number; principalBorrower: number; principalDiff: number; intRec: number; intPay: number; intDiff: number; income: number; expense: number; pnlDiff: number; paidGross: number; wht: number; reason: string }
export interface GlKeyRow { keyId: string; type: string; payer: string; beneficiary: string; rechargeNo: string; currency: string; amount: number; payerDoc: string; scenario: string; beneficiaryDocs: string[]; difference: number | null }
export interface PairBalanceRow { comparison: string; a: string; b: string; currency: string; amountA: number; amountB: number; difference: number }

export interface AnswerKey {
  invoices: InvoiceKeyRow[]; cash: CashKeyRow[]; loans: LoanKeyRow[]; gl: GlKeyRow[]; pairBalances: PairBalanceRow[]; fx: FxRateRow[];
  masterData: Record<string, unknown>[];
}

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const n = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const split = (v: unknown) => s(v).split('|').map((x) => x.trim()).filter(Boolean);

export function readAnswerKey(buf: Buffer): AnswerKey {
  const wb = XLSX.read(buf, { type: 'buffer', raw: true });
  const sheet = (name: string) => XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], { defval: null, raw: true });
  const invoices = sheet('Invoice_Recon_Key').map((r) => ({
    keyId: s(r['Key ID']), flow: s(r['Flow']), sellerCc: s(r['Seller CC']), buyerCc: s(r['Buyer CC']), docKind: s(r['Doc Kind']) as 'INV' | 'CN',
    invoiceNo: s(r['Seller Invoice No.']), sellerFiDoc: s(r['Seller FI Doc']), currency: s(r['Doc Currency']), amount: n(r['Seller Amount (DC)']),
    scenario: s(r['Primary Scenario']), variant: r['Reference Variant'] ? s(r['Reference Variant']) : null, secondary: r['Secondary Flags'] ? s(r['Secondary Flags']) : null,
    buyerDocs: split(r['Buyer FI Doc(s)']), buyerAmount: r['Buyer Amount (DC)'] === null ? null : n(r['Buyer Amount (DC)']),
    difference: r['Difference Seller - Buyer (DC)'] === null ? null : n(r['Difference Seller - Buyer (DC)']), notes: r['Notes'] ? s(r['Notes']) : null,
  }));
  const cash = sheet('Cash_Recon_Key').map((r) => ({
    paymentId: s(r['Payment ID']), payer: s(r['Payer CC']), payee: s(r['Payee CC']), currency: s(r['Currency']), paymentDate: toIsoDate(r['Payer Payment Date']),
    payerDoc: s(r['Payer Doc (KZ)']), gross: n(r['Gross AP Cleared (DC)']), wht: n(r['WHT Deducted (DC)']), net: n(r['Net Paid (DC)']),
    receiptDate: toIsoDate(r['Payee Receipt Date']), receiptDoc: r['Payee Doc (DZ)'] ? s(r['Payee Doc (DZ)']) : null,
    bankCharges: r['Bank Charges (DC)'] === null ? null : n(r['Bank Charges (DC)']), status: s(r['Status']),
  }));
  const loans = sheet('Loan_Recon_Key').map((r) => ({
    holdingLoanId: s(r['Holding Loan ID']), borrowerLoanRef: s(r['Borrower Loan Ref']), borrower: s(r['Borrower CC']), currency: s(r['Loan Currency']),
    principalUs: n(r['Principal per US (151000)']), principalBorrower: n(r['Principal per Borrower (251000)']), principalDiff: n(r['Principal Difference']),
    intRec: n(r['Interest Receivable per US (152000)']), intPay: n(r['Interest Payable per Borrower (252000)']), intDiff: n(r['Interest Accrual Difference']),
    income: n(r['Interest Income Jul-Nov (US)']), expense: n(r['Interest Expense Jul-Nov (Borrower)']), pnlDiff: n(r['P&L Difference']),
    paidGross: n(r['Q3 Interest Paid (gross)']), wht: n(r['WHT on Q3 Interest']), reason: s(r['Reason for differences']),
  }));
  const gl = sheet('GL_Recon_Key').map((r) => ({
    keyId: s(r['Key ID']), type: s(r['Type']), payer: s(r['Payer / Charging CC']), beneficiary: s(r['Beneficiary CC']), rechargeNo: s(r['Recharge No.']),
    currency: s(r['Doc Currency']), amount: n(r['Amount (DC)']), payerDoc: s(r['Payer GL Doc']), scenario: s(r['Scenario']),
    beneficiaryDocs: split(r['Beneficiary GL Doc(s)']), difference: r['Difference Payer - Beneficiary (DC)'] === null ? null : n(r['Difference Payer - Beneficiary (DC)']),
  }));
  const pairBalances = sheet('Pair_Balance_Summary').map((r) => ({
    comparison: s(r['Comparison']), a: s(r['Company A (Seller / Lender)']), b: s(r['Company B (Buyer / Borrower)']), currency: s(r['Currency']),
    amountA: n(r['Company A Amount']), amountB: n(r['Company B Amount']), difference: n(r['Difference (A - B; for net BS: A + B)']),
  }));
  const fx: FxRateRow[] = [];
  for (const r of sheet('FX_Rates')) {
    const date = toIsoDate(r['Date']);
    if (!date) continue;
    for (const c of ['INR', 'SGD', 'GBP', 'AUD']) {
      const v = r[`${c} per USD`];
      if (v !== null && v !== undefined) fx.push({ date, currency: c, unitsPerUsd: Number(v) });
    }
  }
  return { invoices, cash, loans, gl, pairBalances, fx, masterData: sheet('Master_Data') };
}

/** Engine reason code → answer-key scenario (Appendix C). */
export function reasonToScenario(reason: string, isCn: boolean): string {
  const matched = ['MATCHED_EXACT', 'MATCHED_REF_FORMAT', 'MATCHED_REF_IN_TEXT', 'MATCHED_REF_IN_ASSIGNMENT', 'MATCHED_PO_REFERENCE', 'MATCHED_REF_TYPO', 'MATCHED_AMOUNT_DATE'];
  if (isCn && matched.includes(reason)) return 'CN_BOOKED';
  const map: Record<string, string> = {
    MATCHED_EXACT: 'EXACT', MATCHED_REF_FORMAT: 'REF_FORMAT', MATCHED_REF_IN_TEXT: 'REF_IN_TEXT', MATCHED_REF_IN_ASSIGNMENT: 'REF_IN_ASSIGNMENT',
    MATCHED_PO_REFERENCE: 'REF_PO_NUMBER', MATCHED_REF_TYPO: 'REF_TYPO', MATCHED_AMOUNT_DATE: 'REF_MISSING',
    NOT_BOOKED_BY_BUYER: 'NOT_BOOKED', SHORT_IN_CONSOLIDATION: 'CONSOLIDATED_POSTING',
  };
  return map[reason] ?? reason;
}
