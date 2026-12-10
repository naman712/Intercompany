'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import clsx from 'clsx';
import { Amt, Badge, Button, Card, ClickCard, Kpi, Select, Spinner, api } from './ui';
import { AgeChart, ReasonChart } from './charts';
import { COMPANIES, companyLabel, DATA_TYPE_LABEL } from '@/lib/labels';
import { REASON_LABEL } from '@/lib/reco/model';
import { fmtAmt, fmtDate, fmtDateTime } from '@/lib/format';
import type { HeaderUser } from './AppShell';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Data = any;
const STREAMS = [
  { value: 'ALL', label: 'All streams' }, { value: 'TRADE', label: 'Trade' }, { value: 'OPEN_ITEM', label: 'Open items' },
  { value: 'CASH', label: 'Cash' }, { value: 'LOANS', label: 'Loans & interest' }, { value: 'RECHARGE', label: 'Recharges' },
];

const AGE_PARAM: Record<string, string> = { '0–30': '0', '31–60': '31', '61–90': '61', '> 90': '91' };

export default function Dashboard({ user }: { user: HeaderUser & { id: string } }) {
  const sp = useSearchParams();
  const router = useRouter();
  // reconciliation page link: the chosen pair, or the pair with the most to fix
  const excHref = (extra: Record<string, string>) => {
    const q = new URLSearchParams(extra);
    return pairSelected ? `/pair/${a}/${b}?${q}` : `/pair?${q}`;
  };
  const path = usePathname();
  const isSpec = user.role === 'SPECIALIST';
  const a = isSpec ? user.companyCode! : sp.get('a') ?? 'ALL';
  const b = sp.get('b') ?? 'ALL';
  const stream = sp.get('stream') ?? 'ALL';
  const view = sp.get('view') ?? 'USD';
  const mode = sp.get('mode') ?? 'BS';
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [running, setRunning] = useState(false);
  const [asOf, setAsOf] = useState('');

  const setQ = useCallback((patch: Record<string, string>) => {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === 'ALL' || v === '' || (k === 'view' && v === 'USD') || (k === 'mode' && v === 'BS')) q.delete(k); else q.set(k, v); }
    router.replace(`${path}${q.toString() ? '?' + q.toString() : ''}`, { scroll: false });
  }, [sp, router, path]);

  const load = useCallback(async () => {
    try { const d = await api<Data>(`/api/dashboard?a=${a}&b=${b}&stream=${stream}&view=${view}`); setData(d); setAsOf((x) => x || d.params.asOfDate); setErr(''); } catch (e) { setErr(String((e as Error).message)); }
  }, [a, b, stream, view]);
  useEffect(() => { load(); }, [load]);

  async function run() {
    setRunning(true);
    try {
      await api('/api/reco-run', { method: 'POST', json: { asOfDate: asOf } });
      for (let i = 0; i < 240; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const s = await api<{ running: boolean }>('/api/reco-run');
        if (!s.running) break;
      }
      await load();
    } catch (e) { setErr((e as Error).message); }
    setRunning(false);
  }

  const companyOpts = [{ value: 'ALL', label: 'All companies' }, ...COMPANIES.map((c) => ({ value: c.code, label: `${c.code} ${c.short}` }))];
  const bOpts = companyOpts.map((o) => ({ ...o, disabled: o.value !== 'ALL' && o.value === a }));
  const pairSelected = a !== 'ALL' && b !== 'ALL';

  if (!data) return <div className="p-10">{err ? <div className="text-red-600">{err}</div> : <Spinner label="Loading dashboard…" />}</div>;
  return (
    <div className="flex flex-col gap-4">
      {/* filter bar */}
      <div className="sticky -top-6 z-30 -mx-6 -mt-6 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-6 py-2.5">
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">Company A
          <Select value={a} onChange={(v) => setQ({ a: v, b: v !== 'ALL' && v === b ? 'ALL' : b })} options={companyOpts} disabled={isSpec} />
        </label>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">Company B
          <Select value={b} onChange={(v) => setQ({ b: v })} options={bOpts} />
        </label>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">As of
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} disabled={user.role !== 'CONTROLLER'} className="rounded-md border border-slate-300 px-2 py-1 text-sm disabled:bg-slate-100" />
        </label>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">Stream
          <Select value={stream} onChange={(v) => setQ({ stream: v })} options={STREAMS} />
        </label>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">Currency
          <Select value={view} onChange={(v) => setQ({ view: v })} options={[{ value: 'USD', label: 'Group (USD)' }, { value: 'DC', label: 'Document currency' }]} />
        </label>
        <div className="ml-auto flex items-center gap-3">
          {data.run && <span className="text-xs text-slate-500">Last run {fmtDateTime(data.run.finishedAt)} · as of {fmtDate(data.run.asOfDate)} · {data.run.durationMs} ms</span>}
          {pairSelected && <Link href={`/pair/${a}/${b}`}><Button variant="secondary">Reconcile {a} ↔ {b}</Button></Link>}
          {user.role === 'CONTROLLER' && <Button onClick={run} disabled={running}>{running ? 'Running…' : asOf && data.run && asOf !== data.run.asOfDate ? `Run as of ${fmtDate(asOf)}` : 'Run reconciliation'}</Button>}
        </div>
      </div>
      {err && <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
      {!data.run && <Card><div className="text-sm text-slate-600">No reconciliation has been run yet.{user.role === 'CONTROLLER' ? ' Click “Run reconciliation”.' : ''}</div></Card>}

      {/* load status strip */}
      <div className="grid grid-cols-5 gap-3">
        {data.loadStatus.map((l: any) => (
          <ClickCard key={l.code} href={`/inbox?company=${l.code}`} title={`Open the Data Inbox for ${companyLabel(l.code)}`} className={clsx('px-3 py-2', !l.lastLoad ? '!border-red-200' : l.stale ? '!border-amber-200' : '')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-navy-800">{companyLabel(l.code)}</span>
              {!l.lastLoad ? <Badge color="red">No data</Badge> : l.stale ? <Badge color="amber" title="Older than 2 days">Stale</Badge> : <Badge color="green">Fresh</Badge>}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">Last load: {l.lastLoad ? fmtDateTime(l.lastLoad) : '—'}</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {Object.entries(l.datasets).map(([t, v]: [string, any]) => (
                <span key={t} title={v ? `${DATA_TYPE_LABEL[t]}: ${v.rows} rows via ${v.source === 'API' ? 'ERP API' : 'upload'} on ${fmtDateTime(v.at)}` : `${DATA_TYPE_LABEL[t]}: not loaded`}
                  className={clsx('rounded px-1.5 py-0.5 text-[10px] font-medium', v ? (v.source === 'API' ? 'bg-sky-100 text-sky-800' : 'bg-emerald-100 text-emerald-800') : 'bg-slate-100 text-slate-400')}>
                  {DATA_TYPE_LABEL[t]}{v ? (v.source === 'API' ? ' · API' : ' · Upl') : ''}
                </span>
              ))}
            </div>
          </ClickCard>
        ))}
      </div>

      {data.kpis && (
        <div className="grid grid-cols-6 gap-3">
          <Kpi href="/inbox" title="Open the Data Inbox" label="Documents loaded" value={fmtAmt(data.kpis.documents, 0)} sub="all companies, all data types" />
          <Kpi href={excHref({ tab: 'perfect' })} title="Open the perfectly matched items" label="Seller docs matched" value={`${data.kpis.matchRate}%`} sub={`${fmtAmt(data.kpis.matchedDocs, 0)} of ${fmtAmt(data.kpis.sellerDocs, 0)} auto-matched`} tone="green" />
          <Kpi href={excHref({ tab: 'unmatched' })} title="Open the items that are not matched" label="Not matched" value={fmtAmt(data.kpis.openExceptions, 0)} tone={data.kpis.openExceptions ? 'amber' : 'green'} />
          <Kpi href={excHref({ tab: 'unmatched' })} title="Open the items behind the differences" label="Gross difference (USD)" value={fmtAmt(data.kpis.grossDifference)} sub="sum of |pair differences|" />
          <Kpi href="/runs" title="Open the run history" label="Unexplained (USD)" value={fmtAmt(data.kpis.unexplained)} tone={data.kpis.unexplained >= 1 ? 'red' : 'green'} sub={data.kpis.unexplained >= 1 ? 'includes pairs with missing data' : 'every difference explained'} />
          <Kpi href="/inbox" title="Open the Data Inbox" label="Last data load" value={(() => { const ls = data.loadStatus.filter((x: any) => x.lastLoad).map((x: any) => x.lastLoad).sort(); return ls.length ? fmtDate(ls[ls.length - 1]) : '—'; })()} sub={(() => { const st = data.loadStatus.filter((x: any) => x.stale).map((x: any) => x.code); return st.length ? <span className="text-amber-600">⚠ {st.join(', ')} older than 2 days / missing</span> : 'all companies fresh'; })()} />
        </div>
      )}

      <div className="grid grid-cols-5 gap-4">
        <Card className="col-span-3" title={<span>Intercompany matrix <span className="font-normal text-slate-500">· rows = reporting (receivable) company</span></span>}
          actions={<div className="flex rounded-md border border-slate-200 text-xs">
            {[['BS', 'Balances'], ['PL', 'P&L view']].map(([k, l]) => <button key={k} onClick={() => setQ({ mode: k })} className={clsx('px-2.5 py-1', mode === k ? 'bg-navy-700 text-white' : 'text-slate-600')}>{l}</button>)}
          </div>}>
          <Matrix data={data} a={a} b={b} mode={mode} onPick={(cell) => router.push(cell.missing ? `/inbox?company=${cell.missingCode ?? (data.loadStatus.find((l: any) => !l.lastLoad && (l.code === cell.row || l.code === cell.col))?.code ?? cell.col)}` : `/pair/${cell.row}/${cell.col}?tab=unmatched${stream !== 'ALL' ? `&stream=${stream}` : ''}`)} />
          <div className="mt-3 flex gap-4 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-emerald-100 ring-1 ring-emerald-300" /> within tolerance</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-amber-100 ring-1 ring-amber-300" /> timing items only</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-red-100 ring-1 ring-red-300" /> errors or unexplained</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-slate-100 ring-1 ring-slate-300" /> data missing</span>
          </div>
        </Card>
        <div className="col-span-2 flex flex-col gap-4">
          <Card title="Difference by reason (USD)"><ReasonChart data={data.reasons} onPick={(reason) => router.push(excHref({ tab: 'unmatched', reason }))} /></Card>
          <Card title="Not matched by age (days)"><AgeChart data={data.ages} onPick={(bucket) => router.push(excHref({ tab: 'unmatched', age: AGE_PARAM[bucket] ?? 'ALL' }))} /></Card>
        </div>
      </div>
      {pairSelected && <PairSummary a={a} b={b} stream={stream} view={view} />}
    </div>
  );
}

function Matrix({ data, a, b, mode, onPick }: { data: Data; a: string; b: string; mode: string; onPick: (cell: any) => void }) {
  const [hover, setHover] = useState<any>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0, top: 0 });
  const box = useRef<HTMLDivElement>(null);
  // place the popup next to the hovered cell (below it, or above when the cell is in the lower half) so it never hides that cell
  const showFor = (cell: any, el: HTMLElement) => {
    const c = box.current?.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (c) {
      const W = 288, left = Math.min(Math.max(r.left - c.left + r.width / 2 - W / 2, 0), c.width - W);
      setPos(r.top - c.top + r.height / 2 > c.height / 2 ? { left, bottom: c.bottom - r.top + 6 } : { left, top: r.bottom - c.top + 6 });
    }
    setHover(cell);
  };
  const codes = COMPANIES.map((c) => c.code);
  const colour = { green: 'bg-emerald-50 ring-emerald-200 hover:bg-emerald-100', amber: 'bg-amber-50 ring-amber-200 hover:bg-amber-100', red: 'bg-red-50 ring-red-200 hover:bg-red-100', grey: 'bg-slate-50 ring-slate-200 hover:bg-slate-100' } as Record<string, string>;
  return (
    <div className="relative" ref={box}>
      <table className="w-full table-fixed border-separate border-spacing-1.5">
        <thead><tr><th className="w-28" />{codes.map((c) => <th key={c} className={clsx('text-xs font-semibold', (c === a || c === b) ? 'text-navy-800' : 'text-slate-500')}>{companyLabel(c)}</th>)}</tr></thead>
        <tbody>
          {data.matrix.map((row: any[], i: number) => (
            <tr key={codes[i]}>
              <td className={clsx('text-right text-xs font-semibold', (codes[i] === a || codes[i] === b) ? 'text-navy-800' : 'text-slate-500')}>{companyLabel(codes[i])}</td>
              {row.map((cell: any) => {
                if (cell.diagonal) return <td key={cell.col} className="h-20 rounded-md bg-slate-100" />;
                if (cell.hidden) return <td key={cell.col} className="h-20 rounded-md bg-slate-100 text-center text-[10px] text-slate-400">no access</td>;
                const sel = a !== 'ALL' && b !== 'ALL' ? ([cell.row, cell.col].sort().join() === [a, b].sort().join()) : a !== 'ALL' && (cell.row === a || cell.col === a);
                const val = mode === 'PL' ? cell.pnl.difference : cell.difference;
                return (
                  <td key={cell.col} role="link" tabIndex={0} title={cell.missing ? 'Open the Data Inbox to load the missing company' : undefined} aria-label={`Open ${companyLabel(cell.row)} ↔ ${companyLabel(cell.col)}`} onClick={() => onPick(cell)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(cell); } }} onMouseEnter={(e) => showFor(cell, e.currentTarget)} onFocus={(e) => showFor(cell, e.currentTarget)} onBlur={() => setHover(null)} onMouseLeave={() => setHover(null)}
                    className={clsx('h-20 cursor-pointer rounded-md px-2 py-1.5 text-center ring-1 transition', colour[cell.colour], sel && 'outline outline-2 outline-offset-1 outline-navy-600')}>
                    {cell.missing ? <div className="text-[11px] text-slate-400">data not loaded</div> : <>
                      <div className={clsx('text-sm font-semibold tabular-nums', val < 0 ? 'text-red-600' : 'text-slate-800')}>{fmtAmt(val, 0)}</div>
                      <div className="text-[10px] text-slate-500">{mode === 'PL' ? 'income − expense' : cell.matchRate !== null ? `${cell.matchRate}% matched` : '—'}</div>
                      <div className="mt-0.5 text-[10px] text-slate-500">{cell.openExceptions} not matched</div>
                    </>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {hover && !hover.missing && (
        <div style={pos} className="pointer-events-none absolute z-20 w-72 rounded-md border border-slate-200 bg-white p-3 text-xs shadow-lg">
          <div className="mb-1 font-semibold text-navy-800">{companyLabel(hover.row)} ↔ {companyLabel(hover.col)}</div>
          <div className="mb-1 text-[10px] text-slate-500">Click the cell to open this pair</div>
          {mode === 'PL' ? <>
            <div className="flex justify-between"><span>Income {hover.row} from {hover.col}</span><Amt v={hover.pnl.incomeRow} /></div>
            <div className="flex justify-between"><span>Expense {hover.col} to {hover.row}</span><Amt v={hover.pnl.expenseCol} /></div>
            <div className="flex justify-between"><span>Income {hover.col} from {hover.row}</span><Amt v={hover.pnl.incomeCol} /></div>
            <div className="flex justify-between"><span>Expense {hover.row} to {hover.col}</span><Amt v={hover.pnl.expenseRow} /></div>
          </> : <>
            <div className="flex justify-between"><span>Balance {companyLabel(hover.row)}</span><Amt v={hover.balanceRow} /></div>
            <div className="flex justify-between"><span>Balance {companyLabel(hover.col)}</span><Amt v={hover.balanceCol} /></div>
            <div className="flex justify-between border-t border-slate-100 pt-1 font-medium"><span>Difference</span><Amt v={hover.difference} /></div>
            <div className="flex justify-between"><span>Unexplained</span><Amt v={hover.unexplained} /></div>
            <div className="mt-2 font-medium text-slate-600">Top reasons</div>
            {hover.topReasons.map((r: any) => <div key={r.reason} className="flex justify-between"><span>{REASON_LABEL[r.reason] ?? r.reason}</span><Amt v={r.amountUsd} /></div>)}
          </>}
        </div>
      )}
    </div>
  );
}

function PairSummary({ a, b, stream, view }: { a: string; b: string; stream: string; view: string }) {
  const [st, setSt] = useState<any>(null);
  useEffect(() => { api<any>(`/api/pair?a=${a}&b=${b}&stream=${stream}&summary=1`).then(setSt).catch(() => setSt(null)); }, [a, b, stream]);
  const stmt = useMemo(() => st?.statement, [st]);
  if (!stmt) return null;
  return (
    <Card title={`Reconciliation statement ${companyLabel(stmt.companyA)} ↔ ${companyLabel(stmt.companyB)} (USD @ closing rate)`} actions={<Link href={`/pair/${a}/${b}`}><Button size="sm">Open reconciliation →</Button></Link>}>
      <Statement stmt={stmt} />
    </Card>
  );
}

export function Statement({ stmt }: { stmt: any }) {
  return (
    <table className="w-full max-w-3xl text-sm">
      <tbody>
        <tr><td className="py-1">Balance per {companyLabel(stmt.companyA)}</td><td className="text-right"><Amt v={stmt.balanceA} /></td></tr>
        <tr><td className="py-1">Balance per {companyLabel(stmt.companyB)}</td><td className="text-right"><Amt v={stmt.balanceB} /></td></tr>
        <tr className="border-t border-slate-200 font-semibold"><td className="py-1">Difference (A + B)</td><td className="text-right"><Amt v={stmt.difference} /></td></tr>
        <tr><td colSpan={2} className="pt-2 text-xs font-medium uppercase tracking-wide text-slate-500">Explained by</td></tr>
        {stmt.lines.map((l: any) => (
          <tr key={l.category} className={clsx(Math.abs(l.amountUsd) < 0.005 && 'text-slate-400')}>
            <td className="py-0.5 pl-4">{l.label}
              {Object.keys(l.reasons).length > 1 && <span className="ml-2 text-[11px] text-slate-400">{Object.entries(l.reasons).filter(([, v]: any) => Math.abs(v) >= 0.01).map(([k, v]: any) => `${REASON_LABEL[k] ?? k} ${fmtAmt(v)}`).join(' · ')}</span>}
            </td>
            <td className="text-right"><Amt v={l.amountUsd} /></td>
          </tr>
        ))}
        <tr className="border-t border-slate-200 font-semibold"><td className="py-1">Total explained</td><td className="text-right"><Amt v={stmt.explained} /></td></tr>
        <tr className={clsx('font-semibold', Math.abs(stmt.unexplained) >= 0.01 ? 'text-red-600' : 'text-emerald-700')}><td className="py-1">Unexplained difference</td><td className="text-right">{fmtAmt(stmt.unexplained)}</td></tr>
        {stmt.fxDifferenceLc ? <tr className="text-xs text-slate-500"><td className="pt-1">Memo: FX difference on matched items in local currency (translated at posting-date rates)</td><td className="text-right"><Amt v={stmt.fxDifferenceLc} /></td></tr> : null}
      </tbody>
    </table>
  );
}
