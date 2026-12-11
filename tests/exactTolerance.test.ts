import { describe, expect, it } from 'vitest';
import { applyExactTolerance } from '../lib/reco';
import { classify } from '../lib/reco/categories';
import type { MatchGroup } from '../lib/reco/model';

const g = (reasonCode: string, differenceDc: number, sides: ('A' | 'B')[] = ['A', 'B']): MatchGroup => ({
  id: 'G1', companyA: '1000', companyB: '2000', stream: 'TRADE', ruleId: 'P6', confidence: 80, cardinality: '1:1', status: 'AUTO',
  currency: 'USD', differenceDc, differenceGc: differenceDc, reasonCode, items: sides.map((side, i) => ({ recordId: `r${i}-${side}`, side, amountDc: 100 })),
});
const companyOf = (id: string) => (id.endsWith('-A') ? '1000' : '2000');

describe('exact-match tolerance', () => {
  it('turns a two-sided difference within the tolerance into a perfect match', () => {
    const [x] = applyExactTolerance([g('AMT_TRANSPOSITION', 9)], 10);
    expect(x.reasonCode).toBe('MATCHED_WITHIN_TOLERANCE');
    expect(classify(x, '1000', companyOf).category).toBe('PERFECT');
  });
  it('leaves larger differences, one-sided items and wrong bookings alone', () => {
    expect(applyExactTolerance([g('AMT_OTHER', 10.01)], 10)[0].reasonCode).toBe('AMT_OTHER');
    expect(applyExactTolerance([g('NOT_BOOKED_BY_BUYER', 5, ['A'])], 10)[0].reasonCode).toBe('NOT_BOOKED_BY_BUYER');
    expect(applyExactTolerance([g('WRONG_CURRENCY', 1)], 10)[0].reasonCode).toBe('WRONG_CURRENCY');
  });
  it('does nothing at tolerance 0', () => {
    expect(applyExactTolerance([g('AMT_ROUNDING', 0.5)], 0)[0].reasonCode).toBe('AMT_ROUNDING');
  });
});
