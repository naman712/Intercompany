import { describe, expect, it } from 'vitest';
import type { IcRecord } from '../lib/types';
import { DEFAULT_COMPANIES } from '../lib/master';
import { DEFAULT_PARAMS } from '../lib/types';
import { runTrade } from '../lib/reco/trade';
import { FxTable } from '../lib/reco/model';

const fx = new FxTable([{ date: '2026-07-01', currency: 'INR', unitsPerUsd: 83 }]);
let n = 0;
const sale = (inv: string, amt: number, date = '2026-08-01', extra: Partial<IcRecord> = {}): IcRecord => ({
  id: `1000-SALES-${++n}-1`, companyCode: '1000', dataType: 'SALES', docNo: String(9000000 + n), lineItem: 1, docType: amt < 0 ? 'G2' : 'F2', postingDate: date, docDate: date,
  customerNo: '912000', partnerCode: '2000', invoiceNoLegal: inv, docCurrency: 'USD', amountDc: amt, ...extra,
});
const buy = (fields: Partial<IcRecord>, amt: number, date = '2026-08-05'): IcRecord => ({
  id: `2000-PURCHASE-${++n}-1`, companyCode: '2000', dataType: 'PURCHASE', docNo: String(5100000 + n), lineItem: 1, docType: amt < 0 ? 'KG' : 'RE', postingDate: date, docDate: date,
  vendorNo: '811000', partnerCode: '1000', docCurrency: 'USD', amountDc: amt, ...fields,
});
function classify(records: IcRecord[]) {
  let g = 0;
  const out = runTrade(records, DEFAULT_COMPANIES, DEFAULT_PARAMS, fx, () => `G${++g}`);
  return new Map(out.classification.map((c) => [records.find((r) => r.id === c.sellerRecordId)!.invoiceNoLegal!, c]));
}

describe('trade matching passes (P1–P12)', () => {
  it('P1 exact, P2 format variant, P3 number in text, P5 typo', () => {
    const r = [
      sale('US26-INV-004101', 1000), buy({ reference: 'US26-INV-004101' }, 1000),
      sale('US26-INV-004102', 2000), buy({ reference: 'US26INV004102' }, 2000),
      sale('US26-INV-004103', 3000), buy({ reference: 'GRN5465001', itemText: 'Inv no. US26-INV-004103 storage' }, 3000),
      sale('US26-INV-004104', 4000), buy({ reference: 'US26-INV-004140' }, 4000),
    ];
    const c = classify(r);
    expect(c.get('US26-INV-004101')!.reasonCode).toBe('MATCHED_EXACT');
    expect(c.get('US26-INV-004102')!.reasonCode).toBe('MATCHED_REF_FORMAT');
    expect(c.get('US26-INV-004103')!.reasonCode).toBe('MATCHED_REF_IN_TEXT');
    expect(c.get('US26-INV-004104')!.reasonCode).toBe('MATCHED_REF_TYPO');
  });
  it('P6 amount differences: rounding and price dispute', () => {
    const c = classify([
      sale('US26-INV-004201', 1000.4), buy({ reference: 'US26-INV-004201' }, 1000),
      sale('US26-INV-004202', 10000), buy({ reference: 'US26-INV-004202' }, 9400),
    ]);
    expect(c.get('US26-INV-004201')!.reasonCode).toBe('AMT_ROUNDING');
    expect(c.get('US26-INV-004202')!.reasonCode).toBe('AMT_PRICE_DISPUTE');
  });
  it('P7 consolidated posting groups several seller invoices into one buyer entry', () => {
    const c = classify([
      sale('US26-INV-004301', 1500, '2026-08-01'), sale('US26-INV-004302', 2500.25, '2026-08-03'), sale('US26-INV-004303', 700, '2026-08-04'),
      buy({ reference: '004301-004303', itemText: 'Consolidated 3 invoices Aug-26' }, 4700.25, '2026-08-10'),
    ]);
    for (const inv of ['US26-INV-004301', 'US26-INV-004302', 'US26-INV-004303']) expect(c.get(inv)!.reasonCode).toBe('CONSOLIDATED_POSTING');
    expect(c.get('US26-INV-004301')!.buyerRecordIds.length).toBe(1);
  });
  it('P8 split posting', () => {
    const c = classify([sale('US26-INV-004401', 9000), buy({ reference: 'US26-INV-004401', itemText: 'Part 1' }, 4000), buy({ reference: 'US26-INV-004401', itemText: 'Part 2' }, 5000)]);
    expect(c.get('US26-INV-004401')!.reasonCode).toBe('SPLIT_POSTING');
  });
  it('leftovers: not booked vs timing (cut-off window)', () => {
    const c = classify([sale('US26-INV-004501', 1234, '2026-09-01'), sale('US26-INV-004502', 2345, '2026-11-25')]);
    expect(c.get('US26-INV-004501')!.reasonCode).toBe('NOT_BOOKED_BY_BUYER');
    expect(c.get('US26-INV-004502')!.reasonCode).toBe('TIMING_CUTOFF');
  });
  it('P10 wrong currency; a look-alike third-party vendor is not matched across ledgers (one-to-one)', () => {
    const c = classify([
      sale('US26-INV-004601', 1000), buy({ reference: 'US26-INV-004601', docCurrency: 'INR' }, 83000),
      sale('US26-INV-004602', 5000), buy({ reference: 'US26-INV-004602', vendorNo: '300418', partnerCode: null }, 5000),
    ]);
    expect(c.get('US26-INV-004601')!.reasonCode).toBe('WRONG_CURRENCY');
    expect(c.get('US26-INV-004602')!.reasonCode).not.toBe('NON_IC_VENDOR');
    expect(['NOT_BOOKED_BY_BUYER', 'TIMING_CUTOFF']).toContain(c.get('US26-INV-004602')!.reasonCode);
  });
  it('is deterministic', () => {
    const recs = [sale('US26-INV-004701', 100), buy({ reference: 'US26-INV-004701' }, 100)];
    expect(JSON.stringify(classify(recs).get('US26-INV-004701'))).toBe(JSON.stringify(classify(recs).get('US26-INV-004701')));
  });
});
