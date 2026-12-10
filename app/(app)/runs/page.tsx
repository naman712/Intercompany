'use client';
import { useEffect, useState } from 'react';
import { Badge, Card, Spinner, Table, api, td, th } from '@/components/ui';
import { fmtAmt, fmtDate, fmtDateTime } from '@/lib/format';
/* eslint-disable @typescript-eslint/no-explicit-any */
export default function RunsPage() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { const load = () => api('/api/reco-run').then(setD); load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, []);
  if (!d) return <Spinner />;
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-semibold text-navy-800">Reconciliation runs {d.running && <Badge color="amber">running…</Badge>}</h1>
      <Card>
        <Table>
          <thead><tr>{['Started', 'By', 'Trigger', 'As of', 'Status', 'Duration', 'Records', 'Match groups', 'Seller docs matched', 'Payments received', 'Exceptions', 'Gross diff. USD', 'Unexplained USD'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{d.runs.map((r: any) => (
            <tr key={r.id}>
              <td className={td}>{fmtDateTime(r.startedAt)}</td><td className={td}>{r.startedBy}</td><td className={td}>{r.trigger}</td><td className={td}>{fmtDate(r.asOfDate)}</td>
              <td className={td}><Badge color={r.status === 'DONE' ? 'green' : r.status === 'RUNNING' ? 'amber' : 'red'}>{r.status}</Badge></td>
              <td className={td}>{r.durationMs ? `${r.durationMs} ms` : '–'}</td>
              <td className={td}>{fmtAmt(r.stats.records, 0)}</td><td className={td}>{fmtAmt(r.stats.groups, 0)}</td>
              <td className={td}>{r.stats.sellerDocs ? `${r.stats.sellerMatched} / ${r.stats.sellerDocs} (${r.stats.autoMatchRate}%)` : '–'}</td>
              <td className={td}>{r.stats.payments ? `${r.stats.paymentsReceived} / ${r.stats.payments}` : '–'}</td>
              <td className={td}>{fmtAmt(r.stats.exceptions, 0)}</td><td className={td}>{fmtAmt(r.stats.grossDifferenceUsd)}</td><td className={td}>{fmtAmt(r.stats.unexplainedUsd)}</td>
            </tr>
          ))}</tbody>
        </Table>
      </Card>
    </div>
  );
}
