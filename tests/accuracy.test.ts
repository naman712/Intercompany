// Runs the full engine on the six seed files and scores it against the answer key (section 12).
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { loadWorkbookRecords } from '../lib/ingest';
import { DEFAULT_COMPANIES, DEFAULT_LOAN_MAP } from '../lib/master';
import { readAnswerKey } from '../lib/answerKey';
import { runReconciliation } from '../lib/reco';
import { DEFAULT_PARAMS } from '../lib/types';
import { scoreAgainstKey } from '../lib/accuracy';

const dir = path.join(__dirname, '..', 'seed');
const recs = fs.readdirSync(dir).filter((f) => /^\d{4}_/.test(f)).flatMap((f) => loadWorkbookRecords(f, fs.readFileSync(path.join(dir, f)), DEFAULT_COMPANIES));
const key = readAnswerKey(fs.readFileSync(path.join(dir, '00_IC_Reco_Answer_Key_and_Master_Data.xlsx')));
const res = runReconciliation({ records: recs, companies: DEFAULT_COMPANIES, params: DEFAULT_PARAMS, fxRates: key.fx, loanMap: DEFAULT_LOAN_MAP });
const a = scoreAgainstKey(recs, res, key);

describe('answer-key accuracy', () => {
  it('runs well under 15 seconds', () => expect(res.durationMs).toBeLessThan(15000));
  it('overall agreement ≥ 95%', () => expect(a.overall.pct).toBeGreaterThanOrEqual(95));
  it('trade agreement ≥ 95%', () => expect(a.trade.pct).toBeGreaterThanOrEqual(95));
  it('100% on EXACT, REF_FORMAT and REF_IN_TEXT', () => {
    for (const s of ['EXACT', 'REF_FORMAT', 'REF_IN_TEXT']) expect(a.trade.byScenario.find((x) => x.scenario === s)?.pct, s).toBe(100);
  });
  it('consolidated membership: all except documents in arithmetically ambiguous partitions', () => {
    const c = a.trade.byScenario.find((x) => x.scenario === 'CONSOLIDATED_POSTING')!;
    // two documents of pair 3000>2000 can be swapped between two short-booked consolidations with equal validity (see RECO_RULES.md)
    expect(c.total - c.correct).toBeLessThanOrEqual(2);
  });
  it('every payment classified like the key', () => expect(a.cash.pct).toBe(100));
  it('loan principal and interest to the cent', () => expect(a.loans.pct).toBe(100));
  it('every recharge classified like the key', () => expect(a.recharges.pct).toBe(100));
  it('AR vs AP open-item balances per pair and currency equal the key', () => {
    expect(a.balances.misses.filter((m) => m.startsWith('AR/AP'))).toEqual([]);
  });
  it('unexplained difference is zero for every pair', () => expect(a.unexplainedUsd).toBeLessThan(0.01));
});
