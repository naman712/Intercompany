// Canonical types shared by ingestion, engine, API and UI. No runtime dependencies.

export type DataType = 'SALES' | 'PURCHASE' | 'AR' | 'AP' | 'GL';
export const DATA_TYPES: DataType[] = ['SALES', 'PURCHASE', 'AR', 'AP', 'GL'];
export const DATA_TYPE_LABEL: Record<DataType, string> = {
  SALES: 'Sales',
  PURCHASE: 'Purchases',
  AR: 'AR',
  AP: 'AP',
  GL: 'GL',
};

/** One canonical row (section 7 IcRecord). Dates are ISO yyyy-mm-dd strings. */
export interface IcRecord {
  id: string;
  batchId?: string;
  companyCode: string;
  dataType: DataType;
  docNo: string;
  lineItem: number;
  fiscalYear?: number | null;
  docType?: string | null;
  postingKey?: string | null;
  postingDate?: string | null;
  docDate?: string | null;
  dueDate?: string | null;
  partnerCode?: string | null;
  customerNo?: string | null;
  vendorNo?: string | null;
  vendorName?: string | null;
  glAccount?: string | null;
  reference?: string | null;
  assignment?: string | null;
  itemText?: string | null;
  headerText?: string | null;
  poNumber?: string | null;
  invoiceNoLegal?: string | null;
  refInvoiceNo?: string | null;
  docCurrency: string;
  amountDc: number;
  localCurrency?: string | null;
  amountLc?: number | null;
  amountGc?: number | null;
  clearingDoc?: string | null;
  clearingDate?: string | null;
  status?: 'OPEN' | 'CLEARED' | null;
  offsetAccounts?: string | null;
  paymentBlock?: string | null;
  raw?: Record<string, unknown>;
}

export interface CompanyMaster {
  code: string;
  name: string;
  shortName: string;
  country: string;
  currency: string;
  fyVariant: string;
  tpCode: string;
  icCustomerNo: string;
  icVendorNo: string;
  patterns: { invoice: string; creditNote: string; recharge: string; loanRefs: string[] };
  lookalikeVendors: { vendorNo: string; name: string }[];
}

export interface FxRateRow {
  date: string; // yyyy-mm-dd
  currency: string;
  unitsPerUsd: number;
}

export interface RecoParams {
  asOfDate: string;
  exactTolerance: number;
  roundingTolerance: number;
  greenToleranceUsd: number;
  greenTolerancePct: number;
  amountDateWindowDays: number;
  comboWindowDays: number;
  comboMaxDocs: number;
  timingWindowDays: number;
  cashInTransitBusinessDays: number;
  whtRates: number[];
  bankChargeTolerance: number;
  normalisation: Record<string, boolean>;
}

export const DEFAULT_PARAMS: RecoParams = {
  asOfDate: '2026-11-30',
  exactTolerance: 0,
  roundingTolerance: 1,
  greenToleranceUsd: 1000,
  greenTolerancePct: 0.001,
  amountDateWindowDays: 20,
  comboWindowDays: 45,
  comboMaxDocs: 6,
  timingWindowDays: 12,
  cashInTransitBusinessDays: 5,
  whtRates: [0.1, 0.05, 0.15],
  bankChargeTolerance: 75,
  normalisation: {
    patternExtraction: true,
    normalisedKey: true,
    numericTail: true,
    prefixKeys: true,
    rangeKeys: true,
    listKeys: true,
    statementKeys: true,
    poKeys: true,
  },
};

export const NORMALISATION_RULES: { key: string; label: string; description: string }[] = [
  { key: 'patternExtraction', label: 'Pattern extraction', description: 'Find invoice / credit-note / recharge numbers with company regex patterns in reference, assignment and text.' },
  { key: 'normalisedKey', label: 'Normalised key', description: 'Upper-case, trim and strip everything except A-Z and 0-9 (IN/26-27/001845 = IN2627001845).' },
  { key: 'numericTail', label: 'Numeric tail', description: 'Last run of 4+ digits without leading zeros, within the same company pair (001845 = 1845).' },
  { key: 'prefixKeys', label: 'Prefix keys (16-char truncation)', description: 'References cut at 16 characters match any seller number that starts with the same characters.' },
  { key: 'rangeKeys', label: 'Range keys', description: '00020456-0002046 expands to a numeric range of seller documents.' },
  { key: 'listKeys', label: 'List keys', description: 'Inv 001845/001846 or UKI00020455, UKI00020458 yields one key per number.' },
  { key: 'statementKeys', label: 'Statement keys', description: 'SOA OCT26 / "statement" marks a multi-document candidate with no usable number.' },
  { key: 'poKeys', label: 'PO keys', description: 'Buyer PO number and seller customer PO (leading "PO " stripped).' },
];
