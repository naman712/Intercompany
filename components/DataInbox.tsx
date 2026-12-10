'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Badge, Button, Card, Empty, Select, Spinner, Table, api, td, th } from './ui';
import { COMPANIES, companyLabel, DATA_TYPE_LABEL } from '@/lib/labels';
import { fmtAmt, fmtDateTime } from '@/lib/format';
import type { HeaderUser } from './AppShell';

/* eslint-disable @typescript-eslint/no-explicit-any */
const TYPES = ['SALES', 'PURCHASE', 'AR', 'AP', 'GL'];

export default function DataInbox({ user, focus }: { user: HeaderUser & { id: string }; focus?: string }) {
  const [batches, setBatches] = useState<any>(null);
  const [conns, setConns] = useState<any[]>([]);
  const loadBatches = useCallback(async () => setBatches(await api('/api/ingest/batches')), []);
  useEffect(() => { loadBatches(); api<any>('/api/erp').then((d) => setConns(d.connections)); }, [loadBatches]);
  const canLoad = user.role !== 'VIEWER';
  const myCodes = user.role === 'SPECIALIST' ? [user.companyCode!] : COMPANIES.map((c) => c.code);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <h1 className="text-xl font-semibold text-navy-800">Data Inbox</h1>
        <span className="text-sm text-slate-500">Both inputs run the same pipeline: detect → preview → validate → load (upsert). A reconciliation runs automatically after each load.</span>
      </div>
      {batches && <LoadedSummary counts={batches.counts} codes={myCodes} />}
      <div className="grid grid-cols-2 gap-4">
        <Card title="Pull from ERP">
          {!canLoad ? <Empty>Read-only access.</Empty> : <div className="flex flex-col gap-3">{conns.map((c) => <ErpRow key={c.companyCode} c={c} focused={c.companyCode === focus} onDone={() => { loadBatches(); api<any>('/api/erp').then((d) => setConns(d.connections)); }} />)}</div>}
        </Card>
        <Card title="Upload files">{canLoad ? <Uploader user={user} onDone={loadBatches} /> : <Empty>Read-only access.</Empty>}</Card>
      </div>
      <Card title="Batch history">{batches ? <BatchHistory batches={batches.batches} user={user} onChange={loadBatches} /> : <Spinner />}</Card>
    </div>
  );
}

function LoadedSummary({ counts, codes }: { counts: any[]; codes: string[] }) {
  return (
    <div className="grid grid-cols-5 gap-3">
      {codes.map((cc) => {
        const rows = counts.filter((c) => c.companyCode === cc);
        const total = rows.reduce((s, r) => s + r._count._all, 0);
        return (
          <div key={cc} className={clsx('rounded-lg border bg-white px-3 py-2 shadow-sm', total ? 'border-slate-200' : 'border-red-200')}>
            <div className="flex justify-between text-sm font-semibold text-navy-800">{companyLabel(cc)} {total ? <Badge color="green">{fmtAmt(total, 0)} rows</Badge> : <Badge color="red">no data</Badge>}</div>
            <div className="mt-1 flex flex-wrap gap-1">{TYPES.map((t) => { const n = rows.find((r) => r.dataType === t)?._count._all; return <span key={t} className={clsx('rounded px-1.5 py-0.5 text-[10px]', n ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400')}>{DATA_TYPE_LABEL[t]} {n ?? 0}</span>; })}</div>
          </div>
        );
      })}
    </div>
  );
}

function ErpRow({ c, onDone, focused }: { c: any; onDone: () => void; focused?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [focused]);
  const [busy, setBusy] = useState<'' | 'test' | 'pull'>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string; detail?: any[] } | null>(null);
  async function test() {
    setBusy('test'); setMsg(null);
    try { const r = await api<any>('/api/erp/test', { method: 'POST', json: { companyCode: c.companyCode } }); setMsg({ ok: r.ok, text: r.message }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy('');
  }
  async function pull() {
    setBusy('pull'); setMsg({ ok: true, text: 'Pulling Sales, Purchases, AR, AP and GL through the SAP OData API…' });
    try {
      const r = await api<any>('/api/erp/pull', { method: 'POST', json: { companyCode: c.companyCode } });
      setMsg({ ok: true, text: `Pull complete – reconciliation started automatically.`, detail: r.result });
      onDone();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy('');
  }
  return (
    <div ref={ref} className={clsx('rounded-md border p-3', focused ? 'border-navy-600 bg-navy-50' : 'border-slate-200')}>
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <div className="text-sm font-semibold text-navy-800">{companyLabel(c.companyCode)} · {c.systemType}</div>
          <div className="text-[11px] text-slate-500">{c.baseUrl} · client {c.client ?? '—'} · {c.authType} · last pull {c.lastPullAt ? fmtDateTime(c.lastPullAt) : 'never'}</div>
        </div>
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
        <Button size="sm" disabled={!!busy} onClick={pull}>{busy === 'pull' ? 'Pulling…' : 'Pull now'}</Button>
      </div>
      {msg && <div className={clsx('mt-2 rounded px-2 py-1 text-xs', msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700')}>
        {busy === 'pull' && <span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-emerald-300 border-t-emerald-700 align-middle" />}{msg.text}
        {msg.detail && <div className="mt-1 grid grid-cols-5 gap-1">{msg.detail.map((d: any) => {
          const r = Array.isArray(d.result) ? d.result[0] : null;
          return <div key={d.dataType} className="rounded bg-white px-1.5 py-1 ring-1 ring-emerald-100"><div className="font-semibold">{DATA_TYPE_LABEL[d.dataType]}</div>{r ? <>{r.status === 'LOADED' ? <div>{r.rowsNew} new · {r.rowsUpdated} upd · {r.rowsUnchanged} same</div> : <div className="text-red-600">{r.message}</div>}<div className="text-slate-500">detected {DATA_TYPE_LABEL[r.detectedType]} {Math.round((r.confidence ?? 0) * 100)}% · {r.company}</div></> : <div>{String(d.result)}</div>}</div>;
        })}</div>}
      </div>}
    </div>
  );
}

function Uploader({ user, onDone }: { user: HeaderUser; onDone: () => void }) {
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [analysis, setAnalysis] = useState<any>(null);
  const [choices, setChoices] = useState<Record<string, any>>({});
  const [results, setResults] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  async function upload(files: FileList | File[]) {
    setBusy(true); setErr(''); setResults(null); setAnalysis(null);
    const fd = new FormData();
    for (const f of Array.from(files)) fd.append('files', f);
    try {
      const res = await fetch('/api/ingest/analyse', { method: 'POST', body: fd });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setAnalysis(d);
      const ch: Record<string, any> = {};
      for (const f of d.files) for (const ds of f.datasets ?? []) ch[`${f.fileId}|${ds.key}`] = { dataType: ds.dataType, companyCode: ds.companyCode ?? '', mapping: ds.mapping, include: !ds.blocked && !!ds.companyCode };
      setChoices(ch);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  async function confirm() {
    setBusy(true); setErr('');
    const all: any[] = [];
    try {
      for (const f of analysis.files.filter((x: any) => x.fileId)) {
        const requests = f.datasets.map((ds: any) => ({ key: ds.key, ...choices[`${f.fileId}|${ds.key}`] }));
        const r = await api<any>('/api/ingest/load', { method: 'POST', json: { fileId: f.fileId, requests } });
        all.push(...r.results.map((x: any) => ({ ...x, fileName: f.fileName })));
      }
      setResults(all); setAnalysis(null); onDone();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="flex flex-col gap-3">
      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files); }}
        onClick={() => input.current?.click()}
        className={clsx('flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition', drag ? 'border-navy-600 bg-navy-50' : 'border-slate-300 hover:border-navy-600')}>
        <div className="text-sm font-medium text-slate-700">Drop .xlsx / .xls / .csv files here or click to browse</div>
        <div className="mt-1 text-xs text-slate-500">Every worksheet is detected separately (data type, company and column mapping){user.role === 'SPECIALIST' ? ` · you can load data for ${user.companyCode} only` : ''}</div>
        <input ref={input} type="file" multiple accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files && upload(e.target.files)} />
      </div>
      {busy && <Spinner label={analysis ? 'Loading…' : 'Detecting…'} />}
      {err && <div className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
      {analysis && (
        <div className="flex flex-col gap-3">
          {analysis.files.map((f: any) => (
            <div key={f.fileName} className="rounded-md border border-slate-200">
              <div className="border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-sm font-semibold">{f.fileName} {f.error && <span className="font-normal text-red-600">– {f.error}</span>}</div>
              {(f.datasets ?? []).map((ds: any) => <DatasetPreview key={ds.key} ds={ds} fields={analysis.fields} required={analysis.required} value={choices[`${f.fileId}|${ds.key}`]} onChange={(v) => setChoices((c) => ({ ...c, [`${f.fileId}|${ds.key}`]: v }))} />)}
            </div>
          ))}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAnalysis(null)}>Cancel</Button>
            <Button disabled={busy || !Object.values(choices).some((c: any) => c.include)} onClick={confirm}>Confirm and load</Button>
          </div>
        </div>
      )}
      {results && (
        <Table className="rounded border border-slate-200">
          <thead><tr>{['File', 'Data set', 'Status', 'New', 'Updated', 'Unchanged', 'Message'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{results.map((r, i) => <tr key={i}><td className={td}>{r.fileName}</td><td className={td}>{r.key}</td><td className={td}><Badge color={r.status === 'LOADED' ? 'green' : 'red'}>{r.status}</Badge></td><td className={td}>{r.rowsNew ?? ''}</td><td className={td}>{r.rowsUpdated ?? ''}</td><td className={td}>{r.rowsUnchanged ?? ''}</td><td className={clsx(td, 'max-w-[300px]')}>{r.message ?? (r.warnings?.length ? `${r.warnings.length} warning(s): ${r.warnings[0]}` : '')}</td></tr>)}</tbody>
        </Table>
      )}
    </div>
  );
}

function DatasetPreview({ ds, fields, required, value, onChange }: { ds: any; fields: Record<string, string[]>; required: Record<string, string[]>; value: any; onChange: (v: any) => void }) {
  const [open, setOpen] = useState(false);
  const band = ds.band === 'ACCEPT' ? 'green' : ds.band === 'REVIEW' ? 'amber' : 'red';
  const mapped = new Set(Object.values(value.mapping).filter(Boolean));
  const missing = (required[value.dataType] ?? []).filter((f: string) => !mapped.has(f) && !(f === 'docType' && !['AR', 'AP'].includes(value.dataType)));
  return (
    <div className={clsx('border-b border-slate-100 px-3 py-2 last:border-0', ds.blocked && 'bg-red-50')}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input type="checkbox" checked={value.include} disabled={!!ds.blocked} onChange={(e) => onChange({ ...value, include: e.target.checked })} />
        <span className="font-medium">Sheet “{ds.sheetName}”</span>
        <span className="text-slate-400">→</span>
        <Select value={value.dataType} onChange={(t) => onChange({ ...value, dataType: t })} options={TYPES.map((t) => ({ value: t, label: DATA_TYPE_LABEL[t] }))} className={clsx(ds.band !== 'ACCEPT' && 'ring-2 ring-amber-300')} />
        <Badge color={band} title={ds.scores.map((s: any) => `${s.type} ${Math.round(s.confidence * 100)}%`).join(' · ')}>{Math.round(ds.confidence * 100)}% {ds.band === 'ACCEPT' ? 'accepted' : ds.band === 'REVIEW' ? 'please check' : 'please choose'}</Badge>
        <span className="text-slate-500">company</span>
        <Select value={value.companyCode} onChange={(c) => onChange({ ...value, companyCode: c })} options={[{ value: '', label: '?' }, ...COMPANIES.map((c) => ({ value: c.code, label: `${c.code} ${c.short}` }))]} />
        <span className="text-xs text-slate-400">({ds.companyMethod})</span>
        <span className="text-xs text-slate-500">{fmtAmt(ds.rowCount, 0)} rows</span>
        <button className="ml-auto text-xs text-navy-700 underline" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} mapping & preview</button>
      </div>
      {ds.blocked && <div className="mt-1 text-xs font-medium text-red-700">⛔ {ds.blocked}</div>}
      {missing.length > 0 && <div className="mt-1 text-xs text-red-600">Required fields not mapped: {missing.join(', ')}</div>}
      {open && (
        <div className="mt-2">
          <div className="overflow-auto">
            <table className="text-[11px]">
              <thead><tr>{ds.headers.map((h: string) => <th key={h} className="whitespace-nowrap border border-slate-200 bg-slate-50 px-1.5 py-1 text-left font-medium">
                <div>{h}</div>
                <select value={value.mapping[h] ?? ''} onChange={(e) => onChange({ ...value, mapping: { ...value.mapping, [h]: e.target.value || null } })} className={clsx('mt-0.5 rounded border px-0.5 text-[10px]', value.mapping[h] ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200')}>
                  <option value="">(ignore)</option>
                  {(fields[value.dataType] ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </th>)}</tr></thead>
              <tbody>{ds.preview.map((r: any, i: number) => <tr key={i}>{ds.headers.map((h: string) => <td key={h} className="whitespace-nowrap border border-slate-100 px-1.5 py-0.5">{String(r[h] ?? '')}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function BatchHistory({ batches, user, onChange }: { batches: any[]; user: HeaderUser; onChange: () => void }) {
  const [f, setF] = useState('ALL');
  const list = batches.filter((b) => f === 'ALL' || b.companyCode === f);
  async function del(id: string) {
    if (!confirm('Delete this batch and the records it loaded? A reconciliation re-run starts automatically.')) return;
    await api(`/api/ingest/batches?id=${id}`, { method: 'DELETE' }); onChange();
  }
  if (!batches.length) return <Empty>No batches yet.</Empty>;
  return (
    <div>
      <div className="mb-2"><Select value={f} onChange={setF} options={[{ value: 'ALL', label: 'All companies' }, ...COMPANIES.map((c) => ({ value: c.code, label: `${c.code} ${c.short}` }))]} /></div>
      <Table className="max-h-[480px] rounded border border-slate-200">
        <thead><tr>{['When', 'Company', 'Data type', 'Source', 'File / sheet', 'User', 'Confidence', 'Rows', 'New', 'Updated', 'Unchanged', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{list.map((b) => (
          <tr key={b.id}>
            <td className={td}>{fmtDateTime(b.createdAt)}</td><td className={td}>{companyLabel(b.companyCode)}</td><td className={td}>{DATA_TYPE_LABEL[b.dataType]}</td>
            <td className={td}><Badge color={b.source === 'API' ? 'blue' : 'slate'}>{b.source === 'API' ? 'ERP API' : 'Upload'}</Badge></td>
            <td className={clsx(td, 'max-w-[260px] truncate')} title={`${b.fileName} / ${b.sheetName ?? ''}`}>{b.fileName}{b.sheetName ? ` / ${b.sheetName}` : ''}</td>
            <td className={td}>{b.userName ?? '—'}</td><td className={td}>{Math.round(b.detectedConfidence * 100)}%</td>
            <td className={td}>{b.rowsTotal}</td><td className={td}>{b.rowsNew}</td><td className={td}>{b.rowsUpdated}</td><td className={td}>{b.rowsUnchanged}</td>
            <td className={td}><Badge color={b.status === 'LOADED' ? 'green' : b.status === 'DELETED' ? 'slate' : 'red'} title={b.message ?? ''}>{b.status}</Badge>{b.warnings ? <span className="ml-1 text-[10px] text-amber-600" title={b.message ?? ''}>{b.warnings} warn.</span> : null}</td>
            <td className={clsx(td, 'whitespace-nowrap')}>
              {b.fileId && <a className="text-navy-700 underline" href={`/api/ingest/file/${b.fileId}`}>file</a>}
              {user.role === 'CONTROLLER' && b.status === 'LOADED' && <button className="ml-2 text-red-600 underline" onClick={() => del(b.id)}>delete</button>}
            </td>
          </tr>
        ))}</tbody>
      </Table>
    </div>
  );
}
