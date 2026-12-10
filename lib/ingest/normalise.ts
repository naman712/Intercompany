// Raw rows + column mapping → canonical IcRecord rows, with validation (section 6.3 "Validation on load").
import type { DataType, IcRecord } from '../types';
import { REQUIRED_FIELDS, type CanonicalField, type ColumnMapping } from './detect';

const VALID_CCY = new Set(['USD', 'INR', 'SGD', 'GBP', 'AUD', 'EUR', 'JPY', 'CNY', 'HKD', 'CHF', 'CAD', 'NZD']);

export function toIsoDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && isFinite(v)) {
    // Excel serial date (1900 system)
    const ms = Math.round((v - 25569) * 86400000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (v instanceof Date) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^\/Date\((-?\d+)\)\/$/);
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 10);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}(\.\d+)?$/.test(s)) return toIsoDate(Number(s));
  return null;
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v).trim().replace(/[\s,]/g, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  const n = Number(s);
  if (!isFinite(n)) return null;
  return neg ? -n : n;
}

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = typeof v === 'number' ? String(v) : String(v);
  return s === '' ? null : s;
};
const code = (v: unknown): string | null => {
  const s = str(v);
  return s === null ? null : s.trim() || null;
};

export interface NormaliseResult {
  records: IcRecord[];
  errors: string[];
  warnings: string[];
}

export function normaliseRows(
  rows: Record<string, unknown>[], mapping: ColumnMapping, dataType: DataType, companyCode: string,
  ctx: { companyCurrency?: string; knownCompanies: string[]; foreignPartnerCurrencies?: Record<string, string> },
): NormaliseResult {
  const colOf: Partial<Record<CanonicalField, string>> = {};
  for (const [src, f] of Object.entries(mapping)) if (f && !colOf[f]) colOf[f] = src;
  const errors: string[] = [];
  const warnings: string[] = [];
  const missing = REQUIRED_FIELDS[dataType].filter((f) => !colOf[f] && !(f === 'docType' && dataType !== 'AR' && dataType !== 'AP'));
  if (missing.length) errors.push(`Required column(s) not mapped: ${missing.join(', ')}`);

  const get = (r: Record<string, unknown>, f: CanonicalField) => (colOf[f] ? r[colOf[f]!] : undefined);
  const lineCounter = new Map<string, number>();
  const records: IcRecord[] = [];
  let blankRef = 0, tpBlankOnIc = 0, badCcy = 0, badDate = 0, badAmt = 0, unknownTp = 0;

  for (const r of rows) {
    const cc = code(get(r, 'companyCode')) ?? companyCode;
    if (cc !== companyCode) continue; // other company in the same sheet: handled by its own split data set
    const docNo = code(get(r, 'docNo')) ?? code(get(r, 'billingDoc'));
    if (!docNo) continue;
    let lineItem = toNumber(get(r, 'lineItem'));
    if (lineItem === null) {
      const n = (lineCounter.get(docNo) ?? 0) + 1;
      lineCounter.set(docNo, n);
      lineItem = n;
    }
    let amountDc = toNumber(get(r, 'amountDc'));
    if (amountDc === null) { badAmt++; amountDc = 0; }
    let amountLc = toNumber(get(r, 'amountLc'));
    let amountGc = toNumber(get(r, 'amountGc'));
    const dc = code(get(r, 'debitCredit'));
    if (dc === 'H' && amountDc > 0) { amountDc = -amountDc; if (amountLc !== null) amountLc = -Math.abs(amountLc); if (amountGc !== null) amountGc = -Math.abs(amountGc); }
    const postingDate = toIsoDate(get(r, 'postingDate'));
    if (!postingDate) badDate++;
    const docCurrency = (code(get(r, 'docCurrency')) ?? '').toUpperCase();
    if (!VALID_CCY.has(docCurrency)) badCcy++;
    const partnerCode = code(get(r, 'partnerCode'));
    if (partnerCode && !ctx.knownCompanies.includes(partnerCode)) unknownTp++;
    const rawStatus = String(get(r, 'status') ?? get(r, 'paymentStatus') ?? '').trim().toLowerCase();
    const clearingDoc = code(get(r, 'clearingDoc'));
    let status: 'OPEN' | 'CLEARED' | null = null;
    if (rawStatus) status = ['cleared', 'paid', 'false', 'c'].includes(rawStatus) ? 'CLEARED' : 'OPEN';
    else if (dataType !== 'GL' && dataType !== 'SALES') status = clearingDoc ? 'CLEARED' : 'OPEN';
    let poNumber = code(get(r, 'poNumber'));
    if (poNumber) poNumber = poNumber.replace(/^PO\s*/i, '');
    const reference = dataType === 'SALES' ? str(get(r, 'invoiceNoLegal')) : str(get(r, 'reference'));
    if (dataType !== 'SALES' && !reference) blankRef++;
    const glAccount = code(get(r, 'glAccount'));
    if (dataType === 'GL' && glAccount && /^(15|25)/.test(glAccount) && !partnerCode) tpBlankOnIc++;

    const rec: IcRecord = {
      id: `${cc}-${dataType}-${docNo}-${lineItem}`,
      companyCode: cc,
      dataType,
      docNo,
      lineItem,
      fiscalYear: toNumber(get(r, 'fiscalYear')),
      docType: code(get(r, 'docType'))?.toUpperCase() ?? null,
      postingKey: code(get(r, 'postingKey')),
      postingDate,
      docDate: toIsoDate(get(r, 'docDate')) ?? postingDate,
      dueDate: toIsoDate(get(r, 'dueDate')),
      partnerCode,
      customerNo: code(get(r, 'customerNo')),
      vendorNo: code(get(r, 'vendorNo')),
      vendorName: str(get(r, 'vendorName')) ?? str(get(r, 'customerName')),
      glAccount,
      reference,
      assignment: str(get(r, 'assignment')),
      itemText: str(get(r, 'itemText')),
      headerText: str(get(r, 'headerText')),
      poNumber,
      invoiceNoLegal: str(get(r, 'invoiceNoLegal')),
      refInvoiceNo: code(get(r, 'refInvoiceNo')),
      docCurrency,
      amountDc,
      localCurrency: code(get(r, 'localCurrency'))?.toUpperCase() ?? ctx.companyCurrency ?? null,
      amountLc,
      amountGc,
      clearingDoc,
      clearingDate: toIsoDate(get(r, 'clearingDate')),
      status,
      offsetAccounts: str(get(r, 'offsetAccounts')),
      paymentBlock: code(get(r, 'paymentBlock')),
      raw: r,
    };
    if (rec.fiscalYear === null) rec.fiscalYear = postingDate ? Number(postingDate.slice(0, 4)) : null;
    records.push(rec);
  }
  if (badDate) errors.push(`${badDate} row(s) with an unreadable posting date`);
  if (badCcy) errors.push(`${badCcy} row(s) with an invalid currency code`);
  if (badAmt) errors.push(`${badAmt} row(s) with a non-numeric amount (loaded as 0.00)`);
  if (unknownTp) errors.push(`${unknownTp} row(s) with an unknown trading partner`);
  if (blankRef) warnings.push(`${blankRef} row(s) with a blank reference`);
  if (tpBlankOnIc) warnings.push(`${tpBlankOnIc} row(s) on an IC balance account without trading partner`);
  if (ctx.foreignPartnerCurrencies) {
    const wrongCcy = records.filter((x) => {
      const p = x.partnerCode;
      const exp = p ? ctx.foreignPartnerCurrencies![p] : undefined;
      return dataType === 'PURCHASE' && exp && x.docCurrency === x.localCurrency && x.localCurrency !== exp && x.docCurrency !== 'USD';
    }).length;
    if (wrongCcy) warnings.push(`${wrongCcy} row(s) in local currency on a foreign-currency partner`);
  }
  return { records, errors: errors.filter((e) => !e.startsWith('0 ')), warnings };
}
