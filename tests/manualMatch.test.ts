import { describe, expect, it } from 'vitest';
import { checkManualMatch } from '../lib/reco/manualMatch';

const r = (companyCode: string, amountDc: number, docCurrency = 'USD') => ({ companyCode, amountDc, docCurrency });

describe('checkManualMatch', () => {
  it('allows a match only when both sides agree to the cent', () => {
    expect(checkManualMatch([r('1000', 1000), r('2000', -1000)], '1000', '2000').ok).toBe(true);
    const off = checkManualMatch([r('1000', 1000), r('2000', -999.99)], '1000', '2000');
    expect(off.ok).toBe(false);
    expect(off.difference).toBe(0.01);
  });
  it('nets the lines on each side', () => {
    expect(checkManualMatch([r('1000', 1500), r('1000', -500), r('2000', -1000)], '1000', '2000').ok).toBe(true);
    expect(checkManualMatch([r('1000', 600), r('1000', 400), r('2000', -400), r('2000', -600)], '1000', '2000').ok).toBe(true);
  });
  it('needs a document on each side and one currency', () => {
    expect(checkManualMatch([r('1000', 1000)], '1000', '2000').ok).toBe(false);
    expect(checkManualMatch([r('1000', 1000, 'USD'), r('2000', -1000, 'GBP')], '1000', '2000').ok).toBe(false);
  });
});
