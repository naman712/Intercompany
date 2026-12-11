// Read models for the dashboard and pair pages, built from the latest run.
import { prisma } from './db';
import { latestRun } from './runner';
import type { CashResult, PairStatement } from '../reco/model';
import { FxTable } from '../reco/model';
import { TIMING_CODES } from '../reco/model';
import type { SessionUser } from './auth';
import { getCompanies, getFx, getParams } from './config';

export type StreamFilter = 'ALL' | 'TRADE' | 'OPEN_ITEM' | 'CASH' | 'LOANS' | 'RECHARGE';
const STMT_STREAMS: Record<StreamFilter, PairStatement['stream'][]> = {
  ALL: ['ALL'], TRADE: ['TRADE'], OPEN_ITEM: ['TRADE'], CASH: ['TRADE'], LOANS: ['LOAN', 'INTEREST'], RECHARGE: ['RECHARGE'],
};
const EX_STREAMS: Record<StreamFilter, string[] | null> = {
  ALL: null, TRADE: ['TRADE'], OPEN_ITEM: ['OPEN_ITEM'], CASH: ['CASH'], LOANS: ['LOAN', 'INTEREST'], RECHARGE: ['RECHARGE'],
};
/** Match groups behind the match rate for each stream (open items are trade invoices). */
const GROUP_STREAMS: Record<StreamFilter, string[]> = {
  ALL: ['TRADE'], TRADE: ['TRADE'], OPEN_ITEM: ['TRADE'], CASH: ['CASH'], LOANS: ['LOAN', 'INTEREST'], RECHARGE: ['RECHARGE'],
};
const CLOSED = ['RESOLVED', 'ACCEPTED'];
const r2 = (x: number) => Math.round(x * 100) / 100;

type OpenItemBalance = { companyA: string; companyB: string; currency: string; arA: number; apB: number; diff: number };
type ExLite = { companyA: string; companyB: string; stream: string; reasonCode: string; amountGc: number };

function statementOf(A: string, B: string, stream: string, balanceA: number, balanceB: number, label: string, reasons: Record<string, number>): PairStatement {
  const difference = r2(balanceA + balanceB);
  const explained = r2(Object.values(reasons).reduce((s, v) => s + v, 0));
  return {
    companyA: A, companyB: B, stream: stream as PairStatement['stream'], balanceA: r2(balanceA), balanceB: r2(balanceB), difference,
    lines: [{ category: stream, label, amountUsd: difference, reasons }], explained, unexplained: r2(difference - explained), fxDifferenceLc: 0,
  };
}

/**
 * Cash between A and B (USD at the as-of rate). Each side's balance is what it paid the other less what it has
 * recorded as received from the other, so the difference is the cash still in transit or unapplied.
 */
export function cashStatement(A: string, B: string, cash: CashResult[], fx: FxTable, asOf: string): PairStatement | null {
  const ps = cash.filter((p) => (p.payer === A && p.payee === B) || (p.payer === B && p.payee === A));
  if (!ps.length) return null;
  const bal: Record<string, number> = { [A]: 0, [B]: 0 };
  const reasons: Record<string, number> = {};
  for (const p of ps) {
    const usd = fx.toUsd(p.netDc, p.currency, asOf);
    if (!Number.isFinite(usd)) continue;
    bal[p.payer] += usd;
    if (p.reasonCode === 'CASH_MATCHED') bal[p.payee] -= usd; // received and applied
    else reasons[p.reasonCode] = r2((reasons[p.reasonCode] ?? 0) + usd);
  }
  return statementOf(A, B, 'CASH', bal[A], bal[B], 'Cash paid less cash received', reasons);
}

/**
 * Open AR / AP between A and B (USD at the as-of rate). Each side's balance is its open receivable from the other
 * less its open payable to it. The difference shown is the payment differences on open items (short payments,
 * overpayments, WHT awaited); invoice differences are already in the Trade view.
 */
export function openItemStatement(A: string, B: string, oib: OpenItemBalance[], ex: ExLite[], fx: FxTable, asOf: string): PairStatement | null {
  const rows = oib.filter((o) => (o.companyA === A && o.companyB === B) || (o.companyA === B && o.companyB === A));
  if (!rows.length) return null;
  const bal: Record<string, number> = { [A]: 0, [B]: 0 };
  for (const o of rows) {
    const ar = fx.toUsd(o.arA, o.currency, asOf), ap = fx.toUsd(o.apB, o.currency, asOf);
    if (!Number.isFinite(ar) || !Number.isFinite(ap)) continue;
    bal[o.companyA] += ar; // seller's open receivable
    bal[o.companyB] -= ap; // buyer's open payable
  }
  const reasons: Record<string, number> = {};
  for (const e of ex) if (e.stream === 'OPEN_ITEM' && [e.companyA, e.companyB].sort().join() === [A, B].sort().join()) reasons[e.reasonCode] = r2((reasons[e.reasonCode] ?? 0) + e.amountGc);
  // The open AR / AP gap as a whole equals the Trade difference; this view shows only what payments add to it.
  const st = statementOf(A, B, 'OPEN_ITEM', bal[A], bal[B], 'Payment differences on open items', reasons);
  return { ...st, difference: st.explained, unexplained: 0, lines: [{ ...st.lines[0], amountUsd: st.explained }] };
}
const MATCHED = new Set(['MATCHED_EXACT', 'MATCHED_REF_FORMAT', 'MATCHED_REF_IN_TEXT', 'MATCHED_REF_IN_ASSIGNMENT', 'MATCHED_PO_REFERENCE', 'MATCHED_REF_TYPO', 'MATCHED_AMOUNT_DATE', 'CONSOLIDATED_POSTING', 'SPLIT_POSTING', 'CASH_MATCHED', 'LOAN_MATCHED', 'MATCHED', 'REF_IN_TEXT', 'REF_FORMAT', 'REF_MISSING', 'SETTLEMENT', 'NETTED_POSTING', 'RESOLVED_BY_JE', 'REVERSED_BY_JE', 'MATCHED_WITHIN_TOLERANCE']);

/** Combine statement rows (e.g. LOAN + INTEREST) for one pair. */
export function combine(stmts: PairStatement[]): PairStatement | null {
  if (!stmts.length) return null;
  if (stmts.length === 1) return stmts[0];
  const lines = stmts[0].lines.map((l) => {
    const reasons: Record<string, number> = {};
    let amt = 0;
    for (const s of stmts) { const x = s.lines.find((y) => y.category === l.category)!; amt += x.amountUsd; for (const [k, v] of Object.entries(x.reasons)) reasons[k] = (reasons[k] ?? 0) + v; }
    return { ...l, amountUsd: Math.round(amt * 100) / 100, reasons };
  });
  const sum = (f: (s: PairStatement) => number) => Math.round(stmts.reduce((a, s) => a + f(s), 0) * 100) / 100;
  return { ...stmts[0], stream: 'ALL', balanceA: sum((s) => s.balanceA), balanceB: sum((s) => s.balanceB), difference: sum((s) => s.difference), explained: sum((s) => s.explained), unexplained: sum((s) => s.unexplained), fxDifferenceLc: sum((s) => s.fxDifferenceLc), lines };
}

export function cellColour(st: PairStatement | null, openErrors: number, tolUsd: number, tolPct: number, turnover: number): 'green' | 'amber' | 'red' | 'grey' {
  if (!st) return 'grey';
  const tol = Math.max(tolUsd, turnover * tolPct);
  if (Math.abs(st.difference) <= tol && Math.abs(st.unexplained) < 1) return 'green';
  const nonZero = st.lines.flatMap((l) => Object.entries(l.reasons).filter(([, v]) => Math.abs(v) >= 0.01).map(([k]) => k)).filter((k) => k !== 'FX_ROUNDING');
  if (Math.abs(st.unexplained) < 1 && nonZero.length && nonZero.every((k) => TIMING_CODES.has(k)) && openErrors === 0) return 'amber';
  return 'red';
}

export async function dashboard(user: SessionUser, f: { a: string; b: string; stream: StreamFilter; view: string }) {
  const run = await latestRun();
  const params = await getParams();
  const codes = (await getCompanies()).map((c) => c.code);
  const visible = (x: string, y: string) => user.role !== 'SPECIALIST' || x === user.companyCode || y === user.companyCode;

  const batches = await prisma.ingestBatch.findMany({ where: { status: 'LOADED' }, orderBy: { createdAt: 'desc' } });
  const loadStatus = codes.map((cc) => {
    const per: Record<string, { at: string; source: string; rows: number } | null> = {};
    for (const t of ['SALES', 'PURCHASE', 'AR', 'AP', 'GL']) {
      const b = batches.find((x) => x.companyCode === cc && x.dataType === t);
      per[t] = b ? { at: b.createdAt.toISOString(), source: b.source, rows: b.rowsTotal } : null;
    }
    const last = batches.find((x) => x.companyCode === cc);
    return { code: cc, lastLoad: last?.createdAt.toISOString() ?? null, stale: !last || Date.now() - last.createdAt.getTime() > 2 * 86400000, datasets: per };
  });
  const loaded = new Set(loadStatus.filter((l) => l.lastLoad).map((l) => l.code));
  const scopeCodes = [f.a, f.b].filter((c) => c && c !== 'ALL');
  const docCount = await prisma.icRecord.count(scopeCodes.length ? { where: { companyCode: { in: scopeCodes } } } : undefined);

  if (!run) return { run: null, params, loadStatus, docCount, matrix: [], kpis: null, reasons: [], ages: [], pnl: [] };
  const statements = JSON.parse(run.statements) as PairStatement[];
  const pnl = JSON.parse(run.pnl) as { a: string; b: string; income: number; expense: number; difference: number }[];
  const stats = JSON.parse(run.stats) as Record<string, number>;
  const exceptions = await prisma.exception.findMany({ where: { runId: run.id }, select: { companyA: true, companyB: true, stream: true, reasonCode: true, amountGc: true, ageDays: true, status: true } });
  const groups = await prisma.matchGroup.findMany({ where: { runId: run.id, stream: { in: GROUP_STREAMS[f.stream] } }, select: { companyA: true, companyB: true, reasonCode: true, _count: { select: { items: { where: { side: 'A' } } } } } });

  // scope for the matrix, KPIs and charts: selected pair, selected company, or everything visible
  const inScope = (x: string, y: string) => visible(x, y) && (f.a === 'ALL' || x === f.a || y === f.a) && (f.b === 'ALL' || x === f.b || y === f.b) && (f.a === 'ALL' || f.b === 'ALL' || [x, y].sort().join() === [f.a, f.b].sort().join());
  const exStreams = EX_STREAMS[f.stream];
  const fx = new FxTable(await getFx());
  const cash = f.stream === 'CASH' ? JSON.parse(run.cash) as CashResult[] : [];
  const oib = f.stream === 'OPEN_ITEM' ? JSON.parse(run.openItems) as OpenItemBalance[] : [];
  const pairStmt = (x: string, y: string) => {
    const [A, B] = [x, y].sort();
    if (f.stream === 'CASH') return cashStatement(A, B, cash, fx, run.asOfDate);
    if (f.stream === 'OPEN_ITEM') return openItemStatement(A, B, oib, exceptions, fx, run.asOfDate);
    const st = combine(statements.filter((s) => s.companyA === A && s.companyB === B && STMT_STREAMS[f.stream].includes(s.stream)));
    return st;
  };
  const turnover = (x: string, y: string) => pnl.filter((p) => (p.a === x && p.b === y) || (p.a === y && p.b === x)).reduce((s, p) => s + Math.abs(p.income), 0);
  const matrix = codes.map((row) => codes.map((col) => {
    if (row === col) return { row, col, diagonal: true };
    if (!visible(row, col)) return { row, col, hidden: true };
    if (!inScope(row, col)) return { row, col, outOfScope: true };
    const st = pairStmt(row, col);
    const flip = st && st.companyA !== row; // orient balances to the row company
    const ex = exceptions.filter((e) => ((e.companyA === row && e.companyB === col) || (e.companyA === col && e.companyB === row)) && (!exStreams || exStreams.includes(e.stream)) && !CLOSED.includes(e.status));
    const errors = ex.filter((e) => !TIMING_CODES.has(e.reasonCode)).length;
    const gs = groups.filter((g) => (g.companyA === row && g.companyB === col) || (g.companyA === col && g.companyB === row));
    const sellerDocs = gs.reduce((s, g) => s + g._count.items, 0);
    const matchedDocs = gs.filter((g) => MATCHED.has(g.reasonCode)).reduce((s, g) => s + g._count.items, 0);
    const topReasons = st ? st.lines.flatMap((l) => Object.entries(l.reasons)).filter(([k]) => k !== 'FX_ROUNDING').sort((p, q) => Math.abs(q[1]) - Math.abs(p[1])).slice(0, 3).map(([k, v]) => ({ reason: k, amountUsd: v })) : [];
    const p1 = pnl.find((p) => p.a === row && p.b === col), p2 = pnl.find((p) => p.a === col && p.b === row);
    const missing = !loaded.has(row) || !loaded.has(col);
    return {
      row, col, missing,
      difference: st?.difference ?? 0, unexplained: st?.unexplained ?? 0,
      balanceRow: st ? (flip ? st.balanceB : st.balanceA) : 0, balanceCol: st ? (flip ? st.balanceA : st.balanceB) : 0,
      matchRate: sellerDocs ? Math.round((matchedDocs / sellerDocs) * 1000) / 10 : null,
      openExceptions: ex.length, colour: missing ? 'grey' : cellColour(st, errors, params.greenToleranceUsd, params.greenTolerancePct, turnover(row, col)), topReasons,
      pnl: { incomeRow: p1?.income ?? 0, expenseCol: p1?.expense ?? 0, incomeCol: p2?.income ?? 0, expenseRow: p2?.expense ?? 0, difference: Math.round(((p1?.difference ?? 0) + (p2?.difference ?? 0)) * 100) / 100 },
    };
  }));

  const stScope = codes.flatMap((x) => codes.filter((y) => x < y && inScope(x, y)).map((y) => pairStmt(x, y))).filter(Boolean) as PairStatement[];
  const exScope = exceptions.filter((e) => inScope(e.companyA, e.companyB) && (!exStreams || exStreams.includes(e.stream)));
  const reasons = new Map<string, number>();
  for (const st of stScope) for (const l of st.lines) for (const [k, v] of Object.entries(l.reasons)) if (k !== 'FX_ROUNDING') reasons.set(k, (reasons.get(k) ?? 0) + v);
  const buckets = [{ label: '0–30', min: 0, max: 30 }, { label: '31–60', min: 31, max: 60 }, { label: '61–90', min: 61, max: 90 }, { label: '> 90', min: 91, max: 99999 }];
  const open = exScope.filter((e) => !CLOSED.includes(e.status));
  const ages = buckets.map((b) => { const xs = open.filter((e) => e.ageDays >= b.min && e.ageDays <= b.max); return { bucket: b.label, count: xs.length, amountUsd: Math.round(xs.reduce((s, e) => s + Math.abs(e.amountGc), 0)) }; });
  const gsScope = groups.filter((g) => inScope(g.companyA, g.companyB));
  const sd = gsScope.reduce((s, g) => s + g._count.items, 0);
  const md = gsScope.filter((g) => MATCHED.has(g.reasonCode)).reduce((s, g) => s + g._count.items, 0);
  const kpis = {
    documents: docCount, sellerDocs: sd, matchedDocs: md, matchRate: sd ? Math.round((md / sd) * 1000) / 10 : 0,
    openExceptions: open.length,
    grossDifference: Math.round(stScope.reduce((s, x) => s + Math.abs(x.difference), 0) * 100) / 100,
    unexplained: Math.round(stScope.reduce((s, x) => s + Math.abs(x.unexplained), 0) * 100) / 100,
  };
  return {
    run: { id: run.id, asOfDate: run.asOfDate, finishedAt: run.finishedAt, durationMs: run.durationMs, stats },
    params, loadStatus, docCount, docScope: scopeCodes, matrix, kpis,
    reasons: [...reasons.entries()].filter(([, v]) => Math.abs(v) >= 0.01).map(([reason, amountUsd]) => ({ reason, amountUsd: Math.round(amountUsd * 100) / 100 })).sort((p, q) => Math.abs(q.amountUsd) - Math.abs(p.amountUsd)),
    ages, pnl,
  };
}
