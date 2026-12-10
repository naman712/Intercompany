'use client';
import { useCallback, useEffect, useState } from 'react';
import { Card, Input, Select, Spinner, Table, api, td, th } from '@/components/ui';
import { fmtDateTime } from '@/lib/format';
/* eslint-disable @typescript-eslint/no-explicit-any */
export default function AuditPage() {
  const [d, setD] = useState<any>(null);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('ALL');
  const load = useCallback(() => api(`/api/audit?q=${encodeURIComponent(q)}&action=${action}`).then(setD), [q, action]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-semibold text-navy-800">Audit log</h1>
      <Card>
        <div className="mb-3 flex gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search user, entity, details…" className="w-80" />
          <Select value={action} onChange={setAction} options={[{ value: 'ALL', label: 'All actions' }, ...((d?.actions ?? []) as string[]).map((a) => ({ value: a, label: a }))]} />
        </div>
        {!d ? <Spinner /> : (
          <Table className="max-h-[70vh]">
            <thead><tr>{['When', 'Who', 'Action', 'Entity', 'Before', 'After'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{d.rows.map((r: any) => (
              <tr key={r.id}><td className={td}>{fmtDateTime(r.at)}</td><td className={td}>{r.who}</td><td className={td}>{r.action}</td><td className={td}>{r.entity}</td>
                <td className={`${td} max-w-[280px] truncate font-mono text-[10px]`} title={r.before ?? ''}>{r.before}</td><td className={`${td} max-w-[360px] truncate font-mono text-[10px]`} title={r.after ?? ''}>{r.after}</td></tr>
            ))}</tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
