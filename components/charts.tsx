'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtAmt } from '@/lib/format';
import { REASON_LABEL } from '@/lib/reco/model';

export function ReasonChart({ data, onPick }: { data: { reason: string; amountUsd: number }[]; onPick?: (reason: string) => void }) {
  const rows = data.slice(0, 12).map((d) => ({ ...d, label: REASON_LABEL[d.reason] ?? d.reason }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(200, rows.length * 26 + 30)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 10, right: 20 }}>
        <CartesianGrid strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} fontSize={11} />
        <YAxis type="category" dataKey="label" width={190} fontSize={11} />
        <Tooltip formatter={(v: number) => [`USD ${fmtAmt(v)}`, 'Difference']} />
        <Bar dataKey="amountUsd" radius={[0, 3, 3, 0]} cursor={onPick ? 'pointer' : undefined} onClick={(d: any) => d?.reason && onPick?.(d.reason)}>
          {rows.map((r) => <Cell key={r.reason} fill={r.amountUsd < 0 ? 'var(--mui-palette-error-main)' : 'var(--mui-palette-primary-main)'} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function AgeChart({ data, onPick }: { data: { bucket: string; count: number; amountUsd: number }[]; onPick?: (bucket: string) => void }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ left: 0, right: 10 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="bucket" fontSize={11} />
        <YAxis allowDecimals={false} fontSize={11} />
        <Tooltip formatter={(v: number, n: string) => (n === 'count' ? [v, 'Open items'] : [`USD ${fmtAmt(v, 0)}`, 'Amount'])} />
        <Bar dataKey="count" fill="var(--mui-palette-primary-main)" radius={[3, 3, 0, 0]} cursor={onPick ? 'pointer' : undefined} onClick={(d: any) => d?.bucket && onPick?.(d.bucket)} />
      </BarChart>
    </ResponsiveContainer>
  );
}
