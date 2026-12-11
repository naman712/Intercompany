import { describe, expect, it } from 'vitest';
import { pickShowcase } from '../lib/reco/showcase';
import type { Classified } from '../lib/reco/categories';

const unmatched = (gap: 'ONLY_A' | 'AMOUNT' | 'WRONG_BOOKING'): Classified => ({ category: 'UNMATCHED', gap, sideA: [], sideB: [] });
const item = (id: string, reasonCode: string, gap: 'ONLY_A' | 'AMOUNT' | 'WRONG_BOOKING', diff: number) =>
  ({ g: { id, stream: 'TRADE', reasonCode, differenceGc: diff, items: [] }, cls: unmatched(gap) });

describe('pickShowcase', () => {
  it('picks five items of five different kinds, the largest difference within each kind', () => {
    const items = ['TIMING_CUTOFF', 'NOT_BOOKED', 'CN_NOT_BOOKED', 'AMT_PRICE_DISPUTE', 'WRONG_CURRENCY', 'DUPLICATE_POSTING']
      .flatMap((r, i) => [item(`${r}-small`, r, i < 3 ? 'ONLY_A' : i < 4 ? 'AMOUNT' : 'WRONG_BOOKING', 10), item(`${r}-big`, r, i < 3 ? 'ONLY_A' : i < 4 ? 'AMOUNT' : 'WRONG_BOOKING', 1000)]);
    const s = pickShowcase(items, '1000', '2000', {});
    expect(s.size).toBe(5);
    expect(new Set([...s.values()].map((v) => v.key)).size).toBe(5);
    expect([...s.keys()].every((id) => id.endsWith('-big'))).toBe(true);
    expect([...s.values()].map((v) => v.rank)).toEqual([0, 1, 2, 3, 4]);
  });

  it('fills up to five with a second item of a kind when a pair has fewer kinds', () => {
    const items = [item('a1', 'TIMING_CUTOFF', 'ONLY_A', 5), item('a2', 'TIMING_CUTOFF', 'ONLY_A', 4), item('a3', 'TIMING_CUTOFF', 'ONLY_A', 3), item('b1', 'WRONG_CURRENCY', 'WRONG_BOOKING', 9), item('b2', 'WRONG_CURRENCY', 'WRONG_BOOKING', 8)];
    expect(pickShowcase(items, '1000', '2000', {}).size).toBe(5);
  });

  it('is the same whichever company is shown first', () => {
    const items = ['TIMING_CUTOFF', 'NOT_BOOKED', 'CN_NOT_BOOKED', 'AMT_PRICE_DISPUTE', 'WRONG_CURRENCY', 'DUPLICATE_POSTING', 'NON_IC_VENDOR'].map((r, i) => item(r, r, 'ONLY_A', i));
    expect([...pickShowcase(items, '2000', '1000', {}).keys()]).toEqual([...pickShowcase(items, '1000', '2000', {}).keys()]);
  });
});
