'use client';
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Badge, Card, Kpi, Spinner, Table, api, td, th } from './ui';
import { fmtAmt, fmtDateTime } from '@/lib/format';
/* eslint-disable @typescript-eslint/no-explicit-any */
export default function Accuracy() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api('/api/accuracy').then(setD); }, []);
  if (!d) return <Spinner />;
  const a = d.accuracy;
  if (!a) return <Card><div className="text-sm text-slate-600">No accuracy result yet – run a reconciliation (the answer key must be in /seed).</div></Card>;
  const partial = d.run?.stats?.records < 5000;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <h1 className="text-xl font-semibold text-navy-800">Accuracy vs answer key</h1>
        <span className="text-sm text-slate-500">Latest run {fmtDateTime(d.run.finishedAt)} · the answer key is used only for scoring, never as matching input</span>
      </div>
      {partial && <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Not all company files are loaded (e.g. 4000 UK) – documents of missing companies count as misses. Load every company for the full score (<code>npm run accuracy</code> scores all six files offline).</div>}
      <div className="grid grid-cols-6 gap-3">
        <Kpi label="Overall agreement" value={`${a.overall.pct}%`} sub={`${a.overall.correct} / ${a.overall.total} · target ≥ 95%`} tone={a.overall.pct >= 95 ? 'green' : 'red'} />
        <Kpi label="Trade (invoices)" value={`${a.trade.pct}%`} sub={`${a.trade.correct} / ${a.trade.total}`} tone={a.trade.pct >= 95 ? 'green' : 'red'} />
        <Kpi label="Cash (payments)" value={`${a.cash.pct}%`} sub={`${a.cash.correct} / ${a.cash.total}`} tone={a.cash.pct >= 95 ? 'green' : 'red'} />
        <Kpi label="Loans (to the cent)" value={`${a.loans.pct}%`} sub={`${a.loans.correct} / ${a.loans.total} checks`} tone={a.loans.pct === 100 ? 'green' : 'red'} />
        <Kpi label="Recharges" value={`${a.recharges.pct}%`} sub={`${a.recharges.correct} / ${a.recharges.total}`} tone={a.recharges.pct >= 95 ? 'green' : 'red'} />
        <Kpi label="Pair balances" value={`${a.balances.pct}%`} sub={`${a.balances.correct} / ${a.balances.total} · unexplained USD ${fmtAmt(a.unexplainedUsd)}`} tone={a.balances.pct >= 95 ? 'green' : 'amber'} />
      </div>
      <Card title="Must be 100%">
        <div className="flex gap-3">{a.mustBe100.map((m: any) => <div key={m.scenario} className={clsx('rounded-md px-3 py-2 text-sm ring-1', m.ok ? 'bg-emerald-50 ring-emerald-200' : 'bg-amber-50 ring-amber-200')}><div className="font-semibold">{m.scenario}</div><div>{m.pct}% {m.ok ? '✓' : '– see misses below'}</div></div>)}</div>
      </Card>
      <div className="grid grid-cols-2 gap-4">
        <Card title="Trade – agreement per scenario">
          <Table>
            <thead><tr>{['Scenario (key)', 'Documents', 'Agree', 'Recall', 'Confusion'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{a.trade.byScenario.map((s: any) => <tr key={s.scenario}><td className={td}>{s.scenario}</td><td className={td}>{s.total}</td><td className={td}>{s.correct}</td><td className={td}><Badge color={s.pct === 100 ? 'green' : s.pct >= 95 ? 'amber' : 'red'}>{s.pct}%</Badge></td><td className={clsx(td, 'text-[11px] text-slate-500')}>{Object.entries(s.confusion).map(([k, v]) => `${k}: ${v}`).join(', ')}</td></tr>)}</tbody>
          </Table>
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Recharges – agreement per scenario">
            <Table>
              <thead><tr>{['Scenario', 'Count', 'Agree', 'Recall'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{a.recharges.byScenario.map((s: any) => <tr key={s.scenario}><td className={td}>{s.scenario}</td><td className={td}>{s.total}</td><td className={td}>{s.correct}</td><td className={td}><Badge color={s.pct === 100 ? 'green' : 'amber'}>{s.pct}%</Badge></td></tr>)}</tbody>
            </Table>
          </Card>
          <Card title="Loans – field checks (to the cent)">
            <Table>
              <thead><tr>{['Loan', 'Field', 'Key', 'Engine', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{a.loans.rows.flatMap((r: any) => r.checks.map((c: any) => <tr key={r.loan + c.field}><td className={td}>{r.loan}</td><td className={td}>{c.field}</td><td className={clsx(td, 'text-right')}>{fmtAmt(c.expected)}</td><td className={clsx(td, 'text-right')}>{fmtAmt(c.got)}</td><td className={td}>{c.ok ? '✓' : '✗'}</td></tr>))}</tbody>
            </Table>
          </Card>
        </div>
      </div>
      <Card title={`Differences to the key (${a.trade.misses.length + a.cash.misses.length + a.recharges.misses.length + a.balances.misses.length})`}>
        <Table className="max-h-[400px]">
          <thead><tr>{['Area', 'Item', 'Detail'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {a.trade.misses.map((m: any) => <tr key={m.keyId}><td className={td}>Trade</td><td className={td}>{m.keyId} {m.invoiceNo} ({m.pair})</td><td className={td}>expected {m.expected}, engine {m.got}</td></tr>)}
            {a.cash.misses.map((m: string) => <tr key={m}><td className={td}>Cash</td><td className={td} colSpan={2}>{m}</td></tr>)}
            {a.recharges.misses.map((m: string) => <tr key={m}><td className={td}>Recharge</td><td className={td} colSpan={2}>{m}</td></tr>)}
            {a.balances.misses.map((m: string) => <tr key={m}><td className={td}>Balance</td><td className={td} colSpan={2}>{m}</td></tr>)}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
