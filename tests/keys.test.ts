import { describe, expect, it } from 'vitest';
import { classifyAmountDiff, damerauLevenshtein, digitRuns, extractPatternHits, isStatementKey, isTransposition, listKeys, normKey, numericTail, poKey, prefixKey, rangeKeys, stripInvoicePrefix } from '../lib/reco/keys';
import { findSubset } from '../lib/reco/subsetSum';
import { normaliseHeader, detectDataType, mapColumns } from '../lib/ingest/detect';
import { toIsoDate, toNumber } from '../lib/ingest/normalise';
import { DEFAULT_COMPANIES } from '../lib/master';

const patterns = DEFAULT_COMPANIES.flatMap((c) => [c.patterns.invoice, c.patterns.creditNote, c.patterns.recharge]);

describe('reference normalisation (section 8.2)', () => {
  it('normalised key strips separators and case', () => {
    expect(normKey('IN/26-27/001845')).toBe('IN2627001845');
    expect(normKey('IN-26-27-001845')).toBe(normKey('IN/26-27/001845'));
    expect(normKey('in/26-27/001874')).toBe('IN2627001874');
  });
  it('numeric tail drops leading zeros', () => {
    expect(numericTail('001855')).toBe(1855);
    expect(numericTail('IN/26-27/001845')).toBe(1845);
    expect(numericTail('no digits')).toBeNull();
  });
  it('digit runs keep 4+ significant digits only', () => {
    expect(digitRuns('Inv 001845 and 12').map((r) => r.value)).toEqual([1845]);
    expect(digitRuns('0012').length).toBe(0);
  });
  it('pattern extraction finds numbers in free text and separator-free forms', () => {
    expect(extractPatternHits('Ref IN/26-27/001845 Storage', patterns)).toContain('IN2627001845');
    expect(extractPatternHits('payment for us26inv004143', patterns)).toContain('US26INV004143');
    expect(extractPatternHits('UKI00020455 consulting', patterns)).toContain('UKI00020455');
  });
  it('prefix key for 16-character truncated references', () => {
    expect(prefixKey('INV US26-INV-004', 16)).toBe('US26INV004');
    expect(stripInvoicePrefix('Inv# SG-2026-00')).toBe('SG-2026-00');
    expect(prefixKey('short', 16)).toBeNull();
  });
  it('range keys expand cut ranges', () => {
    expect(rangeKeys('00020456-0002046')).toEqual([{ lo: 20456, hi: 20469 }]);
    expect(rangeKeys('001845-001849')).toEqual([{ lo: 1845, hi: 1849 }]);
  });
  it('list keys split enumerations', () => {
    expect(listKeys('Inv 001845/001846/001848')).toEqual([1845, 1846, 1848]);
    expect(listKeys('UKI00020455, UKI00020458')).toEqual([20455, 20458]);
    expect(listKeys('UKI00020455')).toEqual([]);
  });
  it('statement keys and PO keys', () => {
    expect(isStatementKey('SOA JUL26')).toBe(true);
    expect(isStatementKey('Statement of account Oct')).toBe(true);
    expect(isStatementKey('US26-INV-004143')).toBe(false);
    expect(poKey('PO 4520020050')).toBe('4520020050');
    expect(poKey('GRN5465197')).toBeNull();
  });
  it('typo distance (adjacent swap counts as one edit)', () => {
    expect(damerauLevenshtein('US26INV004143', 'US26INV004134')).toBe(1);
    expect(damerauLevenshtein('US26INV004143', 'US26INV004148')).toBe(1);
    expect(damerauLevenshtein('US26INV004143', 'US26INV009999')).toBeGreaterThan(2);
  });
});

describe('amount classification', () => {
  it('rounding, transposition, price dispute, other', () => {
    expect(classifyAmountDiff(1000.5, 1000)).toBe('AMT_ROUNDING');
    expect(isTransposition(1234.56, 1243.56)).toBe(true);
    expect(classifyAmountDiff(1234.56, 1243.56)).toBe('AMT_TRANSPOSITION');
    expect(classifyAmountDiff(10000, 9500)).toBe('AMT_PRICE_DISPUTE');
    expect(classifyAmountDiff(10000, 5000)).toBe('AMT_OTHER');
  });
  it('subset sum finds the documents of a consolidated posting', () => {
    const items = [{ id: 'a', cents: 10000 }, { id: 'b', cents: 25050 }, { id: 'c', cents: 7700 }, { id: 'd', cents: 3300 }];
    expect(findSubset(items, 35050)?.sort()).toEqual(['a', 'b']);
    expect(findSubset(items, 11000, { required: ['c'] })?.sort()).toEqual(['c', 'd']);
    expect(findSubset(items, 99999)).toBeNull();
  });
});

describe('ingestion helpers', () => {
  it('header normalisation splits SAP technical names', () => {
    const h = normaliseHeader('Reference (XBLNR)');
    expect(h.compact).toBe('reference');
    expect(h.tech).toBe('xblnr');
  });
  it('dates: Excel serial, ISO, dd.mm.yyyy and OData', () => {
    expect(toIsoDate(46234)).toBe('2026-07-31');
    expect(toIsoDate('2026-07-31')).toBe('2026-07-31');
    expect(toIsoDate('31.07.2026')).toBe('2026-07-31');
    expect(toIsoDate('/Date(1785456000000)/')).toBe('2026-07-31');
  });
  it('amounts with separators and trailing minus', () => {
    expect(toNumber('1,234.50')).toBe(1234.5);
    expect(toNumber('1234.50-')).toBe(-1234.5);
    expect(toNumber('(10.00)')).toBe(-10);
  });
  it('detects a sales register from its headers', () => {
    const headers = ['Company Code', 'Billing Document (VBELN)', 'Billing Type (FKART)', 'Invoice Number (Legal)', 'Billing Date', 'Sold-to Customer', 'Gross Value (DC)', 'Document Currency', 'FI Document Number', 'Revenue G/L Account'];
    const { best } = detectDataType(headers, 'Sales', [{ 'Billing Type (FKART)': 'F2' }]);
    expect(best.type).toBe('SALES');
    expect(best.confidence).toBeGreaterThan(0.9);
    const m = mapColumns(headers, 'SALES');
    expect(m['Invoice Number (Legal)']).toBe('invoiceNoLegal');
    expect(m['Sold-to Customer']).toBe('customerNo');
  });
  it('detects SAP OData GL items', () => {
    const headers = ['CompanyCode', 'AccountingDocument', 'GLAccount', 'PostingKey', 'PartnerCompany', 'PostingDate', 'TransactionCurrency', 'AmountInTransactionCurrency', 'DocumentItemText'];
    expect(detectDataType(headers, 'gl-items', []).best.type).toBe('GL');
  });
});
