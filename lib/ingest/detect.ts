// Automatic recognition of data type, company and column mapping (section 6.3).
import type { DataType } from '../types';

export interface NormHeader {
  original: string;
  label: string; // lower-case label without bracketed technical name
  tech: string | null; // SAP technical name from brackets, lower-case
  compact: string; // label with only a-z0-9
  tokens: string[]; // compact label + tech + split words
}

export function normaliseHeader(h: string): NormHeader {
  const original = String(h ?? '').trim();
  let label = original.toLowerCase();
  let tech: string | null = null;
  const m = label.match(/\(([^)]*)\)/g);
  if (m) {
    for (const part of m) {
      const inner = part.slice(1, -1).trim();
      // SAP technical names are short single words (XBLNR, VBELN, BUKRS); keep descriptive brackets (DC, LC, Legal) in the label
      if (/^[a-z]{4,6}$/.test(inner) && !['legal', 'days'].includes(inner)) {
        tech = inner;
        label = label.replace(part, ' ');
      }
    }
  }
  label = label.replace(/\s+/g, ' ').trim();
  const compact = label.replace(/[^a-z0-9]/g, '');
  const words = label.split(/[^a-z0-9]+/).filter(Boolean);
  const tokens = [compact, ...words];
  if (tech) tokens.push(tech);
  // camelCase OData names: split them as well
  if (/[a-z][A-Z]/.test(original) && !original.includes(' ')) {
    tokens.push(...original.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(' '));
  }
  return { original, label, tech, compact, tokens };
}

// ---------- Data type signatures ----------
type Signal = { any: string[]; weight: number };
interface Signature { required: Signal[]; optional: Signal[]; negative?: Signal[]; sheetNames: string[] }

export const SIGNATURES: Record<DataType, Signature> = {
  SALES: {
    required: [
      { any: ['billingdocument', 'vbeln'], weight: 3 },
      { any: ['billingtype', 'fkart', 'billingdocumenttype'], weight: 3 },
      { any: ['invoicenumberlegal', 'documentreferenceid', 'legalinvoiceno', 'invoicenumber'], weight: 2 },
      { any: ['soldtocustomer', 'soldtoparty', 'kunag', 'soldto'], weight: 2 },
    ],
    optional: [
      { any: ['revenueglaccount', 'revenueaccount'], weight: 2 },
      { any: ['customerporef', 'bstkd', 'purchaseorderbycustomer', 'customerpo'], weight: 1 },
      { any: ['grossvaluedc', 'grossamount', 'totalgrossamount'], weight: 1 },
      { any: ['materialservice', 'material', 'product'], weight: 1 },
      { any: ['billingdate', 'billingdocumentdate'], weight: 1 },
    ],
    negative: [{ any: ['vendor', 'lifnr', 'supplier'], weight: 3 }],
    sheetNames: ['sales', 'billing', 'vf05', 'salesregister', 'sd'],
  },
  PURCHASE: {
    required: [
      { any: ['vendorinvoicereference', 'supplierinvoiceidbyinvcgparty', 'vendorinvoiceno', 'invref', 'invoiceref'], weight: 3 },
      { any: ['logisticsinvoicedoc', 'miro', 'supplierinvoice', 'belnrmm'], weight: 3 },
      { any: ['ponumber', 'purchaseorder', 'ebeln'], weight: 2 },
    ],
    optional: [
      { any: ['expenseglaccount', 'expenseaccount'], weight: 2 },
      { any: ['vendor', 'lifnr', 'supplier', 'invoicingparty'], weight: 1 },
      { any: ['paymentblock', 'paymentblockingreason'], weight: 1 },
      { any: ['paymentstatus'], weight: 1 },
    ],
    negative: [{ any: ['customer', 'kunnr', 'soldtocustomer'], weight: 3 }],
    sheetNames: ['purchases', 'purchase', 'vendorinvoices', 'miro', 'supplierinvoices'],
  },
  AR: {
    required: [
      { any: ['customer', 'kunnr'], weight: 3 },
      { any: ['clearingdocument', 'augbl', 'clearingaccountingdocument'], weight: 2 },
      { any: ['itemstatus', 'status', 'isopen'], weight: 2 },
    ],
    optional: [
      { any: ['reconciliationaccount', 'reconaccount', 'glaccount'], weight: 1 },
      { any: ['arrearsat30112026', 'arrears', 'daysinarrears'], weight: 1 },
      { any: ['postingkey', 'bschl'], weight: 1 },
    ],
    negative: [
      { any: ['vendor', 'lifnr', 'supplier'], weight: 4 },
      { any: ['billingtype', 'fkart', 'billingdocument'], weight: 3 },
      { any: ['hkont', 'offsetaccounts', 'gkont'], weight: 3 },
    ],
    sheetNames: ['ar', 'fbl5n', 'customeritems', 'receivables', 'debtors'],
  },
  AP: {
    required: [
      { any: ['vendor', 'lifnr', 'supplier'], weight: 3 },
      { any: ['clearingdocument', 'augbl', 'clearingaccountingdocument'], weight: 2 },
      { any: ['itemstatus', 'status', 'isopen'], weight: 2 },
    ],
    optional: [
      { any: ['reconciliationaccount', 'reconaccount', 'glaccount'], weight: 1 },
      { any: ['arrearsat30112026', 'arrears', 'daysinarrears'], weight: 1 },
      { any: ['postingkey', 'bschl'], weight: 1 },
    ],
    negative: [
      { any: ['customer', 'kunnr'], weight: 4 },
      { any: ['logisticsinvoicedoc', 'miro', 'ponumber'], weight: 3 },
      { any: ['hkont', 'offsetaccounts', 'gkont'], weight: 3 },
    ],
    sheetNames: ['ap', 'fbl1n', 'vendoritems', 'supplieritems', 'payables', 'creditors'],
  },
  GL: {
    required: [
      { any: ['glaccount', 'hkont', 'glaccountnumber'], weight: 3 },
      { any: ['postingkey', 'bschl'], weight: 2 },
      { any: ['tradingpartner', 'vbund', 'partnercompany'], weight: 2 },
    ],
    optional: [
      { any: ['debitcredit', 'shkzg', 'debitcreditcode'], weight: 2 },
      { any: ['offsetaccounts', 'gkont', 'offsetaccount'], weight: 2 },
      { any: ['lineitem', 'buzei', 'accountingdocumentitem', 'ledgergllineitem'], weight: 1 },
      { any: ['documentheadertext', 'bktxt', 'accountingdocumentheadertext'], weight: 1 },
    ],
    negative: [
      { any: ['itemstatus', 'arrears', 'arrearsat30112026'], weight: 3 },
      { any: ['billingtype', 'logisticsinvoicedoc'], weight: 3 },
    ],
    sheetNames: ['gl', 'fagll03', 'generalledger', 'journal', 'glitems'],
  },
};

export interface TypeScore { type: DataType; score: number; max: number; confidence: number }

function headerTokenSet(headers: NormHeader[]): Set<string> {
  const s = new Set<string>();
  for (const h of headers) for (const t of h.tokens) s.add(t);
  return s;
}

/** Score headers (+ sheet name + content) against each signature. */
export function detectDataType(headers: string[], sheetName: string, sampleRows: Record<string, unknown>[]): { best: TypeScore; all: TypeScore[] } {
  const norm = headers.map(normaliseHeader);
  const tokens = headerTokenSet(norm);
  const compactSheet = sheetName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const contentHints = contentSignals(norm, sampleRows);
  const all: TypeScore[] = (Object.keys(SIGNATURES) as DataType[]).map((type) => {
    const sig = SIGNATURES[type];
    let score = 0;
    let max = 0;
    for (const sgn of [...sig.required, ...sig.optional]) {
      max += sgn.weight;
      if (sgn.any.some((a) => tokens.has(a))) score += sgn.weight;
    }
    for (const sgn of sig.negative ?? []) if (sgn.any.some((a) => tokens.has(a))) score -= sgn.weight;
    // a missing required signal caps the score
    const missingRequired = sig.required.filter((r) => !r.any.some((a) => tokens.has(a))).length;
    if (missingRequired) score -= missingRequired;
    // weak signals (bonus that does not raise the max)
    if (sig.sheetNames.includes(compactSheet)) score += 1;
    score += contentHints[type] ?? 0;
    const confidence = Math.max(0, Math.min(1, score / max));
    return { type, score, max, confidence };
  });
  all.sort((a, b) => b.confidence - a.confidence || b.score - a.score);
  return { best: all[0], all };
}

function contentSignals(headers: NormHeader[], rows: Record<string, unknown>[]): Partial<Record<DataType, number>> {
  const out: Partial<Record<DataType, number>> = {};
  const find = (...names: string[]) => headers.find((h) => names.includes(h.compact) || (h.tech && names.includes(h.tech)));
  const vals = (h?: NormHeader) => (h ? rows.slice(0, 200).map((r) => String(r[h.original] ?? '').trim().toUpperCase()) : []);
  const billingType = vals(find('billingtype', 'fkart', 'billingdocumenttype'));
  if (billingType.some((v) => v === 'F2' || v === 'G2')) out.SALES = (out.SALES ?? 0) + 1;
  const docType = vals(find('documenttype', 'blart', 'accountingdocumenttype'));
  if (docType.length) {
    if (docType.some((v) => v === 'KZ')) out.AP = (out.AP ?? 0) + 1;
    if (docType.some((v) => v === 'DZ' || v === 'RV')) out.AR = (out.AR ?? 0) + 1;
    if (docType.every((v) => ['RE', 'KR', 'KG', ''].includes(v))) out.PURCHASE = (out.PURCHASE ?? 0) + 1;
  }
  const gl = vals(find('glaccount', 'glaccountnumber'));
  if (gl.length && gl.every((v) => /^[12]\d{5}$/.test(v) || v === '')) out.GL = (out.GL ?? 0) + 1;
  return out;
}

// ---------- Column mapping ----------
export type CanonicalField =
  | 'companyCode' | 'docNo' | 'billingDoc' | 'lineItem' | 'fiscalYear' | 'docType' | 'postingKey' | 'debitCredit'
  | 'postingDate' | 'docDate' | 'dueDate' | 'partnerCode' | 'customerNo' | 'vendorNo' | 'vendorName' | 'customerName' | 'glAccount'
  | 'reference' | 'assignment' | 'itemText' | 'headerText' | 'poNumber' | 'invoiceNoLegal' | 'refInvoiceNo'
  | 'docCurrency' | 'amountDc' | 'localCurrency' | 'amountLc' | 'amountGc' | 'clearingDoc' | 'clearingDate'
  | 'status' | 'offsetAccounts' | 'paymentBlock' | 'paymentStatus' | 'exchangeRate';

const COMMON: Partial<Record<CanonicalField, string[]>> = {
  companyCode: ['companycode', 'bukrs', 'cocode', 'company'],
  fiscalYear: ['fiscalyear', 'gjahr'],
  postingDate: ['postingdate', 'budat'],
  docDate: ['documentdate', 'bldat', 'invoicedate', 'docdate'],
  dueDate: ['netduedate', 'duedate'],
  partnerCode: ['tradingpartner', 'vbund', 'partnercompany', 'tp'],
  reference: ['reference', 'xblnr', 'documentreferenceid', 'ref', 'invref'],
  assignment: ['assignment', 'zuonr', 'assignmentreference'],
  itemText: ['itemtext', 'sgtxt', 'documentitemtext', 'description', 'narration', 'text'],
  docCurrency: ['documentcurrency', 'waers', 'transactioncurrency', 'currency', 'doccurrency'],
  amountDc: ['amountindc', 'amountdc', 'amountindoccurrency', 'wrbtr', 'amountintransactioncurrency', 'amtfc', 'amountfc'],
  localCurrency: ['localcurrency', 'hwaer', 'companycodecurrency'],
  amountLc: ['amountinlc', 'amountlc', 'amountinlocalcurrency', 'dmbtr', 'amountincompanycodecurrency'],
  amountGc: ['amountingroupcurrencyusd', 'amountgroupcurrencyusd', 'amountingroupcurrency', 'amountinglobalcurrency', 'grossvaluegroupcurrencyusd'],
  clearingDoc: ['clearingdocument', 'augbl', 'clearingaccountingdocument'],
  clearingDate: ['clearingdate', 'augdt'],
  docType: ['documenttype', 'blart', 'accountingdocumenttype', 'doctype'],
  postingKey: ['postingkey', 'bschl'],
  exchangeRate: ['exchangerate', 'kursf'],
};

export const FIELD_SYNONYMS: Record<DataType, Partial<Record<CanonicalField, string[]>>> = {
  SALES: {
    ...COMMON,
    docNo: ['fidocumentnumber', 'accountingdocument', 'fidoc'],
    billingDoc: ['billingdocument', 'vbeln'],
    docType: ['billingtype', 'fkart', 'billingdocumenttype'],
    invoiceNoLegal: ['invoicenumberlegal', 'documentreferenceid', 'legalinvoiceno', 'invoicenumber', 'invoiceno'],
    reference: [],
    postingDate: ['billingdate', 'billingdocumentdate', 'postingdate'],
    docDate: ['billingdate', 'billingdocumentdate'],
    customerNo: ['soldtocustomer', 'soldtoparty', 'kunag', 'customer', 'payerparty'],
    customerName: ['customername'],
    poNumber: ['customerporef', 'bstkd', 'purchaseorderbycustomer', 'customerpo'],
    itemText: ['description', 'billingdocumentitemtext', 'itemtext'],
    amountDc: ['grossvaluedc', 'totalgrossamount', 'grossamount'],
    amountLc: ['grossvaluelc', 'grossamountincompanycodecurrency'],
    amountGc: ['grossvaluegroupcurrencyusd', 'grossamountinglobalcurrency', 'amountinglobalcurrency'],
    glAccount: ['revenueglaccount', 'revenueaccount', 'glaccount'],
    refInvoiceNo: ['referenceinvoicecreditmemos', 'referenceinvoice', 'precedingdocument'],
  },
  PURCHASE: {
    ...COMMON,
    docNo: ['fidocumentnumber', 'accountingdocument', 'belnr', 'fidoc', 'docno'],
    billingDoc: ['logisticsinvoicedoc', 'miro', 'supplierinvoice'],
    vendorNo: ['vendor', 'lifnr', 'supplier', 'invoicingparty'],
    vendorName: ['vendorname', 'suppliername'],
    reference: ['vendorinvoicereference', 'xblnr', 'supplierinvoiceidbyinvcgparty', 'documentreferenceid', 'invref', 'invoiceref'],
    poNumber: ['ponumber', 'purchaseorder', 'ebeln'],
    glAccount: ['expenseglaccount', 'expenseaccount', 'glaccount'],
    amountDc: ['amountdc', 'amountintransactioncurrency', 'invoicegrossamount', 'amtfc'],
    amountLc: ['amountlc', 'amountincompanycodecurrency'],
    amountGc: ['amountgroupcurrencyusd', 'amountinglobalcurrency'],
    paymentBlock: ['paymentblock', 'paymentblockingreason'],
    paymentStatus: ['paymentstatus'],
  },
  AR: {
    ...COMMON,
    docNo: ['documentnumber', 'accountingdocument', 'belnr', 'docno'],
    lineItem: ['lineitem', 'buzei', 'accountingdocumentitem'],
    customerNo: ['customer', 'kunnr'],
    customerName: ['customername'],
    glAccount: ['reconciliationaccount', 'reconaccount', 'glaccount'],
    status: ['itemstatus', 'status', 'isopen'],
  },
  AP: {
    ...COMMON,
    docNo: ['documentnumber', 'accountingdocument', 'belnr', 'docno'],
    lineItem: ['lineitem', 'buzei', 'accountingdocumentitem'],
    vendorNo: ['vendor', 'lifnr', 'supplier'],
    vendorName: ['vendorname', 'suppliername'],
    glAccount: ['reconciliationaccount', 'reconaccount', 'glaccount'],
    status: ['itemstatus', 'status', 'isopen'],
  },
  GL: {
    ...COMMON,
    docNo: ['documentnumber', 'belnr', 'accountingdocument', 'docno'],
    lineItem: ['lineitem', 'buzei', 'accountingdocumentitem', 'ledgergllineitem'],
    glAccount: ['glaccount', 'hkont', 'glaccountnumber'],
    debitCredit: ['debitcredit', 'shkzg', 'debitcreditcode'],
    customerNo: ['customer', 'kunnr'],
    vendorNo: ['vendor', 'lifnr', 'supplier'],
    headerText: ['documentheadertext', 'bktxt', 'accountingdocumentheadertext'],
    itemText: ['itemtext', 'sgtxt', 'documentitemtext'],
    amountGc: ['amountingroupcurrencyusd', 'amountinglobalcurrency', 'amountingroupcurrency'],
    offsetAccounts: ['offsetaccounts', 'gkont', 'offsetaccount'],
  },
};

export const REQUIRED_FIELDS: Record<DataType, CanonicalField[]> = {
  SALES: ['docNo', 'docType', 'invoiceNoLegal', 'postingDate', 'customerNo', 'docCurrency', 'amountDc'],
  PURCHASE: ['docNo', 'postingDate', 'vendorNo', 'docCurrency', 'amountDc'],
  AR: ['docNo', 'docType', 'postingDate', 'customerNo', 'docCurrency', 'amountDc'],
  AP: ['docNo', 'docType', 'postingDate', 'vendorNo', 'docCurrency', 'amountDc'],
  GL: ['docNo', 'postingDate', 'glAccount', 'docCurrency', 'amountDc'],
};

export type ColumnMapping = Record<string, CanonicalField | null>; // source header -> canonical field

/** Map every source column to a canonical field. First exact compact/tech hit wins; each field is used once. */
export function mapColumns(headers: string[], type: DataType): ColumnMapping {
  const syn = FIELD_SYNONYMS[type];
  const used = new Set<CanonicalField>();
  const mapping: ColumnMapping = {};
  const norm = headers.map(normaliseHeader);
  // pass 1: tech name / compact label exact matches, in synonym priority order
  const fields = Object.keys(syn) as CanonicalField[];
  const assign = (matcher: (h: NormHeader, s: string) => boolean) => {
    for (const f of fields) {
      if (used.has(f)) continue;
      for (const s of syn[f] ?? []) {
        const h = norm.find((n) => mapping[n.original] === undefined && matcher(n, s));
        if (h) { mapping[h.original] = f; used.add(f); break; }
      }
    }
  };
  assign((h, s) => h.compact === s);
  assign((h, s) => h.tech === s);
  assign((h, s) => h.original.replace(/[^A-Za-z0-9]/g, '').toLowerCase() === s);
  for (const n of norm) if (mapping[n.original] === undefined) mapping[n.original] = null;
  return mapping;
}

// ---------- Company detection ----------
export interface CompanyHint { code: string; currency: string; icCustomerNo: string; icVendorNo: string }

export function detectCompany(
  rows: Record<string, unknown>[], mapping: ColumnMapping, fileName: string, companies: CompanyHint[],
): { codes: string[]; method: string } {
  const col = (f: CanonicalField) => Object.keys(mapping).find((k) => mapping[k] === f);
  const cc = col('companyCode');
  if (cc) {
    const set = new Set<string>();
    for (const r of rows) { const v = String(r[cc] ?? '').trim(); if (v) set.add(v); }
    const codes = [...set].filter((c) => companies.some((x) => x.code === c));
    if (codes.length) return { codes: codes.sort(), method: 'Company Code column' };
  }
  const lc = col('localCurrency');
  if (lc) {
    const cur = String(rows.find((r) => r[lc])?.[lc] ?? '').trim();
    const hit = companies.filter((c) => c.currency === cur);
    if (hit.length === 1) return { codes: [hit[0].code], method: 'Local currency' };
  }
  const fm = fileName.match(/(?:^|[^0-9])(\d{4})_/);
  if (fm && companies.some((c) => c.code === fm[1])) return { codes: [fm[1]], method: 'File name' };
  // a company never has itself as trading partner: the IC partner numbers present exclude the owner
  const partnerCol = col('customerNo') ?? col('vendorNo') ?? col('partnerCode');
  if (partnerCol) {
    const seen = new Set(rows.map((r) => String(r[partnerCol] ?? '').trim()));
    const missing = companies.filter((c) => !seen.has(c.icCustomerNo) && !seen.has(c.icVendorNo) && !seen.has(c.code));
    if (missing.length === 1) return { codes: [missing[0].code], method: 'Absent own IC partner number' };
  }
  return { codes: [], method: 'Not detected' };
}

export function confidenceBand(c: number): 'ACCEPT' | 'REVIEW' | 'ASK' {
  return c >= 0.9 ? 'ACCEPT' : c >= 0.7 ? 'REVIEW' : 'ASK';
}

export function headerSignature(headers: string[]): string {
  return headers.map((h) => normaliseHeader(h).compact).join('|');
}
