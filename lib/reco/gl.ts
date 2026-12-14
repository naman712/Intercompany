// GL streams: loans & interest (8.6), reimbursements & recharges (8.7), IC current-account settlements.
import type { CompanyMaster, IcRecord, RecoParams } from '../types';
import type { FxTable, LoanResult, MatchGroup, RechargeResult } from './model';
import { daysBetween, r2 } from './model';
import { cents, normKey, digitRuns, damerauLevenshtein } from './keys';
import { findSubset } from './subsetSum';

const isFcv = (r: IcRecord) => r.amountDc === 0 || /FAGL_FCV|FX valuation/i.test(`${r.headerText ?? ''} ${r.itemText ?? ''}`);

// ============================== LOANS & INTEREST ==============================
export function runLoans(records: IcRecord[], ctx: { params: RecoParams; loanMap: { holdingLoanId: string; borrowerLoanRef: string; borrower: string }[]; fx: FxTable }, nextId: () => string): { loans: LoanResult[]; groups: MatchGroup[] } {
  const asOf = ctx.params.asOfDate;
  const gl = records.filter((r) => r.dataType === 'GL' && r.postingDate && r.postingDate <= asOf && !isFcv(r));
  const loans: LoanResult[] = [];
  const groups: MatchGroup[] = [];
  // lender = company holding 151000 lines with the loan id
  for (const lm of ctx.loanMap) {
    const lenderLines = gl.filter((r) => /^15[12]000$/.test(r.glAccount ?? '') && r.partnerCode === lm.borrower && mentions(r, lm.holdingLoanId));
    const lender = lenderLines[0]?.companyCode ?? '1000';
    const borrowerLines = gl.filter((r) => r.companyCode === lm.borrower && /^25[12]000$/.test(r.glAccount ?? '') && r.partnerCode === lender && (mentions(r, lm.borrowerLoanRef) || mentions(r, lm.holdingLoanId) || true));
    const P_L = lenderLines.filter((r) => r.glAccount === '151000');
    const P_B = borrowerLines.filter((r) => r.glAccount === '251000');
    const I_L = lenderLines.filter((r) => r.glAccount === '152000');
    const I_B = borrowerLines.filter((r) => r.glAccount === '252000');
    const ccy = P_L[0]?.docCurrency ?? P_B[0]?.docCurrency ?? 'USD';
    const sum = (l: IcRecord[]) => r2(l.reduce((a, r) => a + r.amountDc, 0));
    const isAccrual = (r: IcRecord) => /accru/i.test(`${r.headerText ?? ''} ${r.itemText ?? ''}`);
    const accL = I_L.filter((r) => isAccrual(r) && r.amountDc > 0);
    const accB = I_B.filter((r) => isAccrual(r) && r.amountDc < 0);
    const principalLender = sum(P_L), principalBorrower = -sum(P_B);
    const interestRecLender = sum(I_L), interestPayBorrower = -sum(I_B);
    const incomeLender = sum(accL), expenseBorrower = -sum(accB);
    const payL = I_L.filter((r) => r.amountDc < 0);
    const payB = I_B.filter((r) => r.amountDc > 0 && !isAccrual(r));
    const interestPaidGross = r2(payB.reduce((a, r) => a + r.amountDc, 0) || -payL.reduce((a, r) => a + r.amountDc, 0));
    const whtOnInterest = payB.some((r) => /225000/.test(r.offsetAccounts ?? '')) || payL.some((r) => /132000/.test(r.offsetAccounts ?? '')) ? r2(interestPaidGross * (ctx.params.whtRates[0] ?? 0.1)) : 0;

    // monthly accrual comparison
    const months = new Map<string, { lender: number; borrower: number }>();
    for (const r of accL) { const m = r.postingDate!.slice(0, 7); const e = months.get(m) ?? { lender: 0, borrower: 0 }; e.lender += r.amountDc; months.set(m, e); }
    for (const r of accB) { const m = r.postingDate!.slice(0, 7); const e = months.get(m) ?? { lender: 0, borrower: 0 }; e.borrower += -r.amountDc; months.set(m, e); }
    const ordered = [...months.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const repaymentsB = P_B.filter((r) => r.amountDc > 0); // borrower Dr 251000 = repayment
    const repaymentsL = P_L.filter((r) => r.amountDc < 0);
    const drawL = P_L.filter((r) => r.amountDc > 0), drawB = P_B.filter((r) => r.amountDc < 0);
    const drawdownGap = drawL.some((l) => drawB.some((b) => Math.abs(l.amountDc + b.amountDc) < 0.01 && l.postingDate !== b.postingDate && Math.abs(daysBetween(l.postingDate!, b.postingDate!)) <= 3));
    const ratios = ordered.map(([, v]) => (v.borrower ? v.lender / v.borrower : null));
    const monthly = ordered.map(([month, v], i) => {
      const diff = r2(v.lender - v.borrower);
      let reason: string | null = null;
      if (Math.abs(diff) >= 0.01) {
        const ratio = ratios[i];
        const later = ratios.slice(i).filter((x) => x !== null) as number[];
        const earlierEqual = ratios.slice(0, i).every((x) => x !== null && Math.abs(x - 1) < 1e-4);
        if (!v.borrower) reason = 'ACCRUAL_MISSING';
        else if (!v.lender) reason = 'ACCRUAL_MISSING';
        else if (ratio !== null && Math.abs(ratio - 365 / 360) < 0.002) reason = 'DAY_COUNT_BASIS_DIFFERENCE';
        else if (repaymentsB.some((r) => r.postingDate!.slice(0, 7) === month) && !repaymentsL.some((r) => r.postingDate!.slice(0, 7) === month)) reason = 'INTEREST_ON_REPAID_PRINCIPAL';
        else if (earlierEqual && i > 0 && later.length >= 2 && later.every((x) => Math.abs(x - later[0]) < 0.002)) reason = 'RATE_RESET_NOT_APPLIED';
        else if (drawdownGap && ratios.some((x) => x !== null && Math.abs(x - 365 / 360) < 0.002)) reason = 'DAY_COUNT_BASIS_DIFFERENCE';
        else if (drawdownGap) reason = 'LOAN_DRAWDOWN_TIMING';
        else if (ratio !== null && Math.abs(ratio - 1) > 0.002) reason = 'RATE_RESET_NOT_APPLIED';
        else reason = 'ACCRUAL_MISSING';
      }
      return { month, lender: r2(v.lender), borrower: r2(v.borrower), diff, reason };
    });
    const reasons: LoanResult['reasons'] = [];
    const principalDiff = r2(principalLender - principalBorrower);
    if (Math.abs(principalDiff) >= 0.01) {
      const rep = repaymentsB.find((r) => Math.abs(r.amountDc - principalDiff) < 0.01 && !repaymentsL.some((l) => Math.abs(l.amountDc + r.amountDc) < 0.01));
      reasons.push({ code: rep ? 'LOAN_REPAYMENT_IN_TRANSIT' : 'UNCLASSIFIED', amountDc: principalDiff, text: rep ? `Repayment ${rep.amountDc.toFixed(2)} ${ccy} booked by borrower ${rep.postingDate}, not yet received by lender` : 'Principal difference not explained' });
    }
    if (drawdownGap) reasons.push({ code: 'LOAN_DRAWDOWN_TIMING', amountDc: 0, text: 'Drawdown value-dated one day apart (timing note, no balance effect at cut-off)' });
    const byReason = new Map<string, number>();
    for (const m of monthly) if (m.reason) byReason.set(m.reason, (byReason.get(m.reason) ?? 0) + m.diff);
    const accrualDiff = r2(incomeLender - expenseBorrower);
    const interestDiff = r2(interestRecLender - interestPayBorrower);
    for (const [code, amt] of byReason) reasons.push({ code, amountDc: r2(amt), text: loanReasonText(code) });
    if (Math.abs(interestDiff - accrualDiff) >= 0.01) reasons.push({ code: 'UNCLASSIFIED', amountDc: r2(interestDiff - accrualDiff), text: 'Interest settlement difference' });
    const res: LoanResult = {
      holdingLoanId: lm.holdingLoanId, borrowerLoanRef: lm.borrowerLoanRef, lender, borrower: lm.borrower, currency: ccy,
      principalLender, principalBorrower, principalDiff, interestRecLender, interestPayBorrower, interestDiff,
      incomeLender, expenseBorrower, pnlDiff: accrualDiff, interestPaidGross, whtOnInterest, monthly, reasons,
    };
    loans.push(res);
    const mk = (stream: 'LOAN' | 'INTEREST', lines: IcRecord[], bl: IcRecord[], diff: number, code: string, note: string) => groups.push({
      id: nextId(), companyA: lender, companyB: lm.borrower, stream, ruleId: stream === 'LOAN' ? 'L1' : 'L2', confidence: 90, cardinality: 'N:M', status: 'AUTO', currency: ccy,
      differenceDc: diff, differenceGc: r2(ctx.fx.toUsd(diff, ccy, asOf)), reasonCode: code, note,
      items: [...lines.map((l) => ({ recordId: l.id, side: 'A' as const, amountDc: l.amountDc })), ...bl.map((l) => ({ recordId: l.id, side: 'B' as const, amountDc: l.amountDc }))],
    });
    mk('LOAN', P_L, P_B, principalDiff, Math.abs(principalDiff) < 0.01 ? 'LOAN_MATCHED' : reasons[0].code, `${lm.holdingLoanId} ↔ ${lm.borrowerLoanRef}`);
    const topInt = [...byReason.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    mk('INTEREST', I_L, I_B, interestDiff, Math.abs(interestDiff) < 0.01 ? 'LOAN_MATCHED' : topInt?.[0] ?? 'UNCLASSIFIED', monthly.filter((m) => m.reason).map((m) => `${m.month}: ${m.diff.toFixed(2)} ${m.reason}`).join('; '));
  }
  return { loans, groups };
}

function mentions(r: IcRecord, id: string): boolean {
  const k = normKey(id);
  return [r.reference, r.assignment, r.itemText, r.headerText].some((f) => normKey(f).includes(k));
}
function loanReasonText(code: string): string {
  return ({
    DAY_COUNT_BASIS_DIFFERENCE: 'Borrower accrues Act/365 vs lender Act/360',
    RATE_RESET_NOT_APPLIED: 'Borrower did not apply the interest-rate reset',
    ACCRUAL_MISSING: 'Monthly accrual booked on one side only',
    INTEREST_ON_REPAID_PRINCIPAL: 'Cut-off month interest differs after a repayment',
    LOAN_DRAWDOWN_TIMING: 'Drawdown value dates differ',
  } as Record<string, string>)[code] ?? code;
}

// ============================== RECHARGES & SETTLEMENTS ==============================
interface PayerLine { rec: IcRecord; payer: string; ben: string; no: string; norm: string; tail: number | null; cents: number; ccy: string; date: string; groupId?: string; scenario?: string; dup?: boolean; benIds: string[] }
interface BenLine { rec: IcRecord; ben: string; tp: string | null; account: string; cents: number; ccy: string; date: string; fields: { src: 'REFERENCE' | 'ASSIGNMENT' | 'TEXT'; raw: string; norm: string; runs: number[] }[]; groupId?: string }

export function runRecharges(records: IcRecord[], companies: CompanyMaster[], params: RecoParams, fx: FxTable, nextId: () => string): { results: RechargeResult[]; groups: MatchGroup[] } {
  const asOf = params.asOfDate;
  const localCcy = new Map(companies.map((c) => [c.code, c.currency]));
  const rechargePatterns = companies.map((c) => c.patterns.recharge);
  const gl = records.filter((r) => r.dataType === 'GL' && r.postingDate && r.postingDate <= asOf && !isFcv(r));
  const isSettlement = (r: IcRecord) => /settle|receipt/i.test(`${r.headerText ?? ''} ${r.itemText ?? ''}`) || /^STL-/i.test(r.reference ?? '');

  const payers: PayerLine[] = gl.filter((r) => r.glAccount === '155000' && r.partnerCode && r.amountDc > 0 && !isSettlement(r)).map((r) => {
    const no = findRechargeNo(r, rechargePatterns) ?? (r.reference || r.assignment || r.docNo);
    const m = no.match(/(\d+)(?!.*\d)/);
    return { rec: r, payer: r.companyCode, ben: r.partnerCode!, no, norm: normKey(no), tail: m ? Number(m[1]) : null, cents: cents(r.amountDc), ccy: r.docCurrency, date: r.postingDate!, benIds: [] };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const bens: BenLine[] = gl.filter((r) => (r.glAccount === '255000' || r.glAccount === '260000') && !isSettlement(r)).map((r) => ({
    rec: r, ben: r.companyCode, tp: r.partnerCode ?? null, account: r.glAccount!, cents: cents(-r.amountDc), ccy: r.docCurrency, date: r.postingDate!,
    fields: ([['REFERENCE', r.reference], ['ASSIGNMENT', r.assignment], ['TEXT', r.itemText]] as const).filter(([, v]) => v && v.trim()).map(([src, v]) => ({ src, raw: v!, norm: normKey(v), runs: digitRuns(v).map((d) => d.value) })),
  })).sort((a, b) => a.date.localeCompare(b.date));

  const groups: MatchGroup[] = [];
  const mkGroup = (ps: PayerLine[], bs: BenLine[], rule: string, scenario: string, confidence: number, note?: string) => {
    const ccy = ps[0]?.ccy ?? bs[0]?.ccy ?? 'USD';
    const usdP = ps.reduce((a, p) => a + fx.toUsd(p.cents / 100, p.ccy, asOf), 0);
    const usdB = bs.reduce((a, b) => a + fx.toUsd(b.cents / 100, b.ccy, asOf), 0);
    const sameCcy = bs.every((b) => b.ccy === ccy);
    const diffDc = sameCcy ? (ps.reduce((a, p) => a + p.cents, 0) - bs.reduce((a, b) => a + b.cents, 0)) / 100 : 0;
    const g: MatchGroup = {
      id: nextId(), companyA: ps[0]?.payer ?? bs[0]?.tp ?? '', companyB: ps[0]?.ben ?? bs[0]?.ben ?? '', stream: 'RECHARGE', ruleId: rule, confidence,
      cardinality: ps.length === 1 && bs.length === 1 ? '1:1' : ps.length > 1 && bs.length === 1 ? 'N:1' : ps.length === 1 && bs.length > 1 ? '1:N' : ps.length === 0 ? '0:1' : bs.length === 0 ? '1:0' : 'N:M',
      status: 'AUTO', currency: ccy, differenceDc: r2(diffDc), differenceGc: r2(usdP - usdB), reasonCode: scenario, note,
      items: [...ps.map((p) => ({ recordId: p.rec.id, side: 'A' as const, amountDc: p.rec.amountDc })), ...bs.map((b) => ({ recordId: b.rec.id, side: 'B' as const, amountDc: b.rec.amountDc }))],
    };
    groups.push(g);
    for (const p of ps) { if (!p.groupId) { p.groupId = g.id; p.scenario = scenario; } p.benIds.push(...bs.map((b) => b.rec.id)); }
    for (const b of bs) b.groupId = g.id;
    return g;
  };
  // key hit: where on the beneficiary side the payer's recharge number sits
  const hit = (b: BenLine, p: PayerLine): { src: string; exact: boolean } | null => {
    for (const f of b.fields) {
      if (f.src === 'REFERENCE' && f.raw === p.no) return { src: f.src, exact: true };
      if (p.norm.length >= 6 && f.norm.includes(p.norm)) return { src: f.src, exact: false };
      // truncated reference (field length limit): the beneficiary keeps only the start of the number
      const head = f.norm.replace(/^INV(?:NO)?/, '');
      if (f.src !== 'TEXT' && head.length >= 8 && p.norm.length > head.length && p.norm.startsWith(head)) return { src: f.src, exact: false };
      if (f.src !== 'TEXT' && head.length >= 8 && p.norm.endsWith(head)) return { src: f.src, exact: false };
      if (f.src !== 'TEXT' && head.length >= 6 && dropZeros(f.raw) === dropZeros(p.no)) return { src: f.src, exact: false };
      if (p.tail !== null && p.tail >= 100 && f.runs.includes(p.tail) && f.raw.length < 40) return { src: f.src, exact: false };
    }
    return null;
  };
  const textCopied = (b: BenLine, p: PayerLine) => normKey(b.rec.itemText).length > 10 && normKey(b.rec.itemText) === normKey(p.rec.itemText);
  const scenarioFor = (b: BenLine, p: PayerLine, h: { src: string; exact: boolean }) =>
    h.src === 'REFERENCE' ? (h.exact ? 'MATCHED' : 'REF_FORMAT') : h.src === 'ASSIGNMENT' ? 'REF_FORMAT' : textCopied(b, p) ? 'REF_MISSING' : 'REF_IN_TEXT';
  const freeP = () => payers.filter((p) => !p.groupId);
  const freeB = () => bens.filter((b) => !b.groupId);
  const pairBens = (p: PayerLine) => freeB().filter((b) => b.ben === p.ben && b.tp === p.payer && b.account === '255000');

  // R1: number found + same amount & currency
  for (const p of freeP()) {
    const c = pairBens(p).filter((b) => b.ccy === p.ccy && b.cents === p.cents).map((b) => ({ b, h: hit(b, p) })).filter((x) => x.h);
    if (c.length >= 1) { const x = c[0]; mkGroup([p], [x.b], 'R1', scenarioFor(x.b, p, x.h!), x.h!.exact ? 100 : 90); }
  }
  // R2: netted posting (one beneficiary entry = 2-3 recharges)
  for (const b of freeB()) {
    if (b.account !== '255000' || !b.tp || b.cents <= 0) continue;
    const cands = freeP().filter((p) => p.payer === b.tp && p.ben === b.ben && p.ccy === b.ccy && daysBetween(p.date, b.date) >= -5 && daysBetween(p.date, b.date) <= 60);
    const keyed = cands.filter((p) => hit(b, p));
    if (keyed.length < 1) continue;
    const sub = findSubset(cands.map((p) => ({ id: p.rec.id, cents: p.cents })), b.cents, { required: keyed.length >= 2 ? keyed.map((p) => p.rec.id) : [keyed[0].rec.id], maxSize: 3, minSize: 2 });
    if (sub) mkGroup(sub.map((id) => payers.find((p) => p.rec.id === id)!), [b], 'R2', 'NETTED_POSTING', 80, `${sub.length} recharges booked as one entry`);
  }
  // R3: duplicates of matched recharges
  for (const b of freeB()) {
    if (b.account !== '255000') continue;
    const p = payers.find((x) => x.groupId && x.ben === b.ben && x.payer === b.tp && x.ccy === b.ccy && x.cents === b.cents && hit(b, x));
    // the recharge is already matched to the first booking: the duplicate item holds only the second booking
    if (p) { mkGroup([], [b], 'R3', 'DUPLICATE_POSTING', 90, `Recharge ${p.no} booked twice – already matched to the first booking`); p.benIds.push(b.rec.id); p.dup = true; }
  }
  // R4: sign reversed; R5: amount difference; R6: wrong currency
  for (const p of freeP()) {
    const keyed = pairBens(p).map((b) => ({ b, h: hit(b, p) })).filter((x) => x.h);
    const rev = keyed.find((x) => x.b.ccy === p.ccy && x.b.cents === -p.cents);
    if (rev) { mkGroup([p], [rev.b], 'R4', 'SIGN_REVERSED', 85, 'Beneficiary posted Dr IC current account / Cr expense'); continue; }
    const wc = keyed.find((x) => x.b.ccy !== p.ccy && x.b.ccy === localCcy.get(x.b.ben) && Math.abs(fx.convert(p.cents, p.ccy, x.b.ccy, x.b.date) - x.b.cents) <= Math.abs(x.b.cents) * 0.01);
    if (wc) { mkGroup([p], [wc.b], 'R6', 'WRONG_CURRENCY', 75, `Booked ${(wc.b.cents / 100).toFixed(2)} ${wc.b.ccy} vs ${(p.cents / 100).toFixed(2)} ${p.ccy}`); continue; }
    const ad = keyed.find((x) => x.b.ccy === p.ccy && x.b.cents > 0 && x.b.cents !== p.cents);
    if (ad) { mkGroup([p], [ad.b], 'R5', 'AMOUNT_DIFF', 80, `Beneficiary booked ${(ad.b.cents / 100).toFixed(2)} (${/agreed/i.test(ad.b.rec.itemText ?? '') ? 'agreed portion' : 'different amount'})`); continue; }
  }
  // R7: no number on the beneficiary side – amount, currency and date (text similarity breaks ties)
  for (const p of freeP()) {
    const c = pairBens(p).filter((b) => b.ccy === p.ccy && b.cents === p.cents && Math.abs(daysBetween(p.date, b.date)) <= params.amountDateWindowDays);
    const pick = c.length === 1 ? c[0] : c.find((b) => textSimilar(b.rec.itemText, p.rec.itemText));
    if (pick) mkGroup([p], [pick], 'R7', 'REF_MISSING', 70);
  }
  // R8 (off): booked without / with the wrong trading partner. Reconciliation is one-to-one, so a line booked to another
  // partner shows in that partner's pair, not here.
  if (false as boolean) for (const p of freeP()) {
    const c = freeB().filter((b) => b.ben === p.ben && (b.tp !== p.payer || b.account !== '255000') && b.ccy === p.ccy && b.cents === p.cents && (hit(b, p) || Math.abs(daysBetween(p.date, b.date)) <= params.amountDateWindowDays));
    const pick = c.find((b) => hit(b, p)) ?? (c.length === 1 ? c[0] : null);
    if (!pick) continue;
    const sc = pick.account === '260000' || !pick.tp ? 'NO_TRADING_PARTNER' : 'WRONG_TRADING_PARTNER';
    mkGroup([p], [pick], 'R8', sc, 75, sc === 'NO_TRADING_PARTNER' ? `Booked by ${pick.ben} to ${pick.account} without trading partner` : `Booked by ${pick.ben} against trading partner ${pick.tp}`);
  }
  // leftovers
  const timingStart = new Date(Date.parse(asOf + 'T00:00:00Z') - params.timingWindowDays * 86400000).toISOString().slice(0, 10);
  for (const p of freeP()) mkGroup([p], [], 'U', p.date > timingStart ? 'TIMING_CUTOFF' : 'NOT_BOOKED', 60);
  for (const b of freeB()) if (b.account === '255000' && b.tp) mkGroup([], [b], 'U', 'NOT_IN_PAYER_BOOKS', 60);
  for (const g of groups) if (g.cardinality === '0:1') { const b = bens.find((x) => x.rec.id === g.items[0].recordId)!; g.companyA = b.tp ?? ''; g.companyB = b.ben; g.currency = b.ccy; g.differenceDc = r2(-b.cents / 100); g.differenceGc = r2(fx.toUsd(-b.cents / 100, b.ccy, asOf)); }

  // settlements: settling company Dr 255000 vs receiving company Cr 155000
  const stlOut = gl.filter((r) => r.glAccount === '255000' && r.amountDc > 0 && isSettlement(r));
  const stlIn = gl.filter((r) => r.glAccount === '155000' && r.amountDc < 0 && isSettlement(r));
  const usedIn = new Set<string>();
  const results: RechargeResult[] = [];
  for (const o of stlOut) {
    const m = stlIn.find((i) => !usedIn.has(i.id) && i.companyCode === o.partnerCode && i.partnerCode === o.companyCode && i.docCurrency === o.docCurrency && cents(i.amountDc) === -cents(o.amountDc));
    if (m) usedIn.add(m.id);
    const diff = m ? 0 : o.amountDc;
    groups.push({
      id: nextId(), companyA: o.partnerCode ?? '', companyB: o.companyCode, stream: 'RECHARGE', ruleId: 'S1', confidence: m ? 95 : 60, cardinality: m ? '1:1' : '0:1', status: 'AUTO',
      currency: o.docCurrency, differenceDc: r2(-diff), differenceGc: r2(fx.toUsd(-diff, o.docCurrency, asOf)), reasonCode: m ? 'SETTLEMENT' : 'CASH_IN_TRANSIT', note: o.itemText ?? undefined,
      items: [...(m ? [{ recordId: m.id, side: 'A' as const, amountDc: m.amountDc }] : []), { recordId: o.id, side: 'B' as const, amountDc: o.amountDc }],
    });
    results.push({ payerRecordId: o.id, payer: o.companyCode, beneficiary: o.partnerCode ?? '', rechargeNo: o.reference ?? '', currency: o.docCurrency, amountDc: o.amountDc, beneficiaryRecordIds: m ? [m.id] : [], scenario: m ? 'SETTLEMENT' : 'SETTLEMENT_UNMATCHED', differenceDc: r2(diff) });
  }
  for (const i of stlIn.filter((x) => !usedIn.has(x.id))) {
    groups.push({ id: nextId(), companyA: i.companyCode, companyB: i.partnerCode ?? '', stream: 'RECHARGE', ruleId: 'S1', confidence: 60, cardinality: '1:0', status: 'AUTO', currency: i.docCurrency, differenceDc: r2(i.amountDc), differenceGc: r2(fx.toUsd(i.amountDc, i.docCurrency, asOf)), reasonCode: 'UNAPPLIED_CASH', note: i.itemText ?? undefined, items: [{ recordId: i.id, side: 'A', amountDc: i.amountDc }] });
  }
  for (const p of payers) {
    results.push({ payerRecordId: p.rec.id, payer: p.payer, beneficiary: p.ben, rechargeNo: p.no, currency: p.ccy, amountDc: p.rec.amountDc, beneficiaryRecordIds: [...new Set(p.benIds)], scenario: p.dup ? 'DUPLICATE_POSTING' : p.scenario ?? 'NOT_BOOKED', differenceDc: 0 });
  }
  return { results, groups };
}

function findRechargeNo(r: IcRecord, patterns: string[]): string | null {
  for (const f of [r.reference, r.assignment, r.itemText]) {
    for (const p of patterns) {
      const m = String(f ?? '').match(new RegExp(p, 'i'));
      if (m) return m[0];
    }
  }
  return null;
}
function textSimilar(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normKey(a), y = normKey(b);
  if (!x || !y) return false;
  return x === y || x.includes(y.slice(0, 20)) || y.includes(x.slice(0, 20)) || damerauLevenshtein(x.slice(0, 20), y.slice(0, 20)) <= 2;
}

/** "SG-RCH-26-00328" and "SG-RCH-26-328" compare equal. */
function dropZeros(s: string): string {
  return String(s).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map((t) => (/^\d+$/.test(t) ? String(Number(t)) : t)).join('');
}
