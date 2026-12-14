// Accuracy scoring of an engine run against the answer key (Invoice / Cash / Loan / GL keys + Pair_Balance_Summary).
import type { IcRecord } from './types';
import type { RecoResult } from './reco/model';
import { type AnswerKey, reasonToScenario } from './answerKey';

export interface ScenarioScore { scenario: string; total: number; correct: number; pct: number; confusion: Record<string, number> }
export interface AccuracyReport {
  overall: { total: number; correct: number; pct: number };
  trade: { total: number; correct: number; pct: number; byScenario: ScenarioScore[]; misses: { keyId: string; invoiceNo: string; pair: string; expected: string; got: string; note: string }[] };
  cash: { total: number; correct: number; pct: number; misses: string[] };
  loans: { total: number; correct: number; pct: number; rows: { loan: string; checks: { field: string; expected: number; got: number; ok: boolean }[] }[] };
  recharges: { total: number; correct: number; pct: number; byScenario: ScenarioScore[]; misses: string[] };
  balances: { total: number; correct: number; pct: number; misses: string[] };
  mustBe100: { scenario: string; pct: number; ok: boolean }[];
  unexplainedUsd: number;
  passed: boolean;
}

const pct = (c: number, t: number) => (t ? Math.round((c / t) * 10000) / 100 : 100);

const CROSS_PAIR = new Set(['WRONG_TRADING_PARTNER', 'NON_IC_VENDOR', 'NO_TRADING_PARTNER']);

export function scoreAgainstKey(records: IcRecord[], res: RecoResult, key: AnswerKey): AccuracyReport {
  const recById = new Map(records.map((r) => [r.id, r]));
  // ---- trade
  const cls = new Map(res.sellerClassification.map((c) => [c.sellerRecordId, c]));
  const scen = new Map<string, ScenarioScore>();
  const misses: AccuracyReport['trade']['misses'] = [];
  let tOk = 0;
  for (const k of key.invoices) {
    const c = cls.get(`${k.sellerCc}-SALES-${k.sellerFiDoc}-1`);
    const got = c ? reasonToScenario(c.reasonCode, k.docKind === 'CN') : 'MISSING';
    let member = true;
    if (k.scenario === 'CONSOLIDATED_POSTING' && c) member = c.buyerRecordIds.map((x) => recById.get(x)?.docNo).sort().join('|') === [...k.buyerDocs].sort().join('|');
    // One-to-one reconciliation: the key's "booked to the wrong partner / third-party vendor" rows are not matched across
    // pairs any more – in its own pair the seller's document is simply missing (not booked, or a timing item).
    const ok = (CROSS_PAIR.has(k.scenario) ? ['NOT_BOOKED', 'TIMING_CUTOFF'].includes(got) : got === k.scenario) && member;
    const s = scen.get(k.scenario) ?? { scenario: k.scenario, total: 0, correct: 0, pct: 0, confusion: {} };
    s.total++; if (ok) s.correct++; else s.confusion[member ? got : `${got} (membership)`] = (s.confusion[member ? got : `${got} (membership)`] ?? 0) + 1;
    scen.set(k.scenario, s);
    if (ok) tOk++; else misses.push({ keyId: k.keyId, invoiceNo: k.invoiceNo, pair: `${k.sellerCc}>${k.buyerCc}`, expected: k.scenario, got: member ? got : `${got} (membership)`, note: k.notes ?? '' });
  }
  // the key's reference variant tells EXACT / REF_FORMAT / REF_IN_TEXT for matched rows
  const byScenario = [...scen.values()].map((s) => ({ ...s, pct: pct(s.correct, s.total) })).sort((a, b) => b.total - a.total);
  // ---- cash
  let cOk = 0; const cMiss: string[] = [];
  for (const k of key.cash) {
    const c = res.cash.find((x) => x.payer === k.payer && x.payerDocNo === k.payerDoc && x.payee === k.payee);
    const ok = !!c && c.status === k.status && (!k.receiptDoc || c.receiptDocNo === k.receiptDoc);
    if (ok) cOk++; else cMiss.push(`${k.paymentId} ${k.payer}>${k.payee} expected ${k.status}, got ${c?.status ?? 'none'}`);
  }
  // ---- loans
  let lOk = 0, lTot = 0;
  const loanRows = key.loans.map((k) => {
    const l = res.loans.find((x) => x.holdingLoanId === k.holdingLoanId);
    const checks = ([
      ['Principal (lender)', k.principalUs, l?.principalLender], ['Principal (borrower)', k.principalBorrower, l?.principalBorrower],
      ['Interest receivable', k.intRec, l?.interestRecLender], ['Interest payable', k.intPay, l?.interestPayBorrower],
      ['Interest income', k.income, l?.incomeLender], ['Interest expense', k.expense, l?.expenseBorrower], ['Q3 interest paid', k.paidGross, l?.interestPaidGross],
    ] as [string, number, number | undefined][]).map(([field, expected, got]) => ({ field, expected, got: got ?? NaN, ok: got !== undefined && Math.abs(got - expected) < 0.01 }));
    for (const c of checks) { lTot++; if (c.ok) lOk++; }
    return { loan: k.holdingLoanId, checks };
  });
  // ---- recharges
  const rs = new Map<string, ScenarioScore>(); let rOk = 0; const rMiss: string[] = [];
  for (const k of key.gl) {
    const r = k.type === 'SETTLEMENT'
      ? res.recharges.find((x) => x.payer === k.payer && x.beneficiary === k.beneficiary && x.rechargeNo === k.rechargeNo && x.currency === k.currency && Math.abs(x.amountDc - k.amount) < 0.01)
      : res.recharges.find((x) => x.payer === k.payer && recById.get(x.payerRecordId)?.docNo === k.payerDoc);
    const got = r?.scenario ?? 'MISSING';
    const bdocs = (r?.beneficiaryRecordIds ?? []).map((x) => recById.get(x)?.docNo).sort().join('|');
    const ok = CROSS_PAIR.has(k.scenario) ? ['NOT_BOOKED', 'TIMING_CUTOFF'].includes(got) && !(r?.beneficiaryRecordIds ?? []).length : got === k.scenario && (!k.beneficiaryDocs.length || bdocs === [...k.beneficiaryDocs].sort().join('|'));
    const s = rs.get(k.scenario) ?? { scenario: k.scenario, total: 0, correct: 0, pct: 0, confusion: {} };
    s.total++; if (ok) s.correct++; else s.confusion[got] = (s.confusion[got] ?? 0) + 1;
    rs.set(k.scenario, s);
    if (ok) rOk++; else rMiss.push(`${k.keyId} ${k.rechargeNo} expected ${k.scenario}, got ${got}`);
  }
  // ---- balances
  let bOk = 0, bTot = 0; const bMiss: string[] = [];
  for (const k of key.pairBalances) {
    if (/AR vs AP/.test(k.comparison)) {
      bTot++;
      const o = res.openItemBalances.find((x) => x.companyA === k.a && x.companyB === k.b && x.currency === k.currency);
      if (o && Math.abs(o.arA - k.amountA) < 0.01 && Math.abs(o.apB - k.amountB) < 0.01) bOk++; else bMiss.push(`AR/AP ${k.a}-${k.b} ${k.currency}: expected ${k.amountA} / ${k.amountB}, got ${o?.arA} / ${o?.apB}`);
    } else if (/Net IC/.test(k.comparison)) {
      bTot++;
      const p = res.statements.find((x) => x.stream === 'ALL' && x.companyA === k.a && x.companyB === k.b);
      if (p && Math.abs(p.balanceA - k.amountA) < 1 && Math.abs(p.balanceB - k.amountB) < 1) bOk++; else bMiss.push(`Net IC ${k.a}-${k.b}: expected ${k.amountA} / ${k.amountB}, got ${p?.balanceA} / ${p?.balanceB}`);
    }
  }
  const mustBe100 = ['EXACT', 'REF_FORMAT', 'REF_IN_TEXT', 'CONSOLIDATED_POSTING'].map((s) => {
    const x = byScenario.find((b) => b.scenario === s);
    return { scenario: s === 'CONSOLIDATED_POSTING' ? 'CONSOLIDATED (membership)' : s, pct: x?.pct ?? 100, ok: !x || x.pct === 100 };
  });
  const total = key.invoices.length + key.cash.length + lTot + key.gl.length;
  const correct = tOk + cOk + lOk + rOk;
  const unexplainedUsd = Math.round(res.statements.filter((p) => p.stream === 'ALL').reduce((s, p) => s + Math.abs(p.unexplained), 0) * 100) / 100;
  const overall = { total, correct, pct: pct(correct, total) };
  return {
    overall,
    trade: { total: key.invoices.length, correct: tOk, pct: pct(tOk, key.invoices.length), byScenario, misses },
    cash: { total: key.cash.length, correct: cOk, pct: pct(cOk, key.cash.length), misses: cMiss },
    loans: { total: lTot, correct: lOk, pct: pct(lOk, lTot), rows: loanRows },
    recharges: { total: key.gl.length, correct: rOk, pct: pct(rOk, key.gl.length), byScenario: [...rs.values()].map((s) => ({ ...s, pct: pct(s.correct, s.total) })), misses: rMiss },
    balances: { total: bTot, correct: bOk, pct: pct(bOk, bTot), misses: bMiss },
    mustBe100, unexplainedUsd,
    passed: overall.pct >= 95 && unexplainedUsd < 1,
  };
}
