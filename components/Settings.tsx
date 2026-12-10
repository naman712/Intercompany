'use client';
import { useCallback, useEffect, useState } from 'react';
import clsx from 'clsx';
import { Badge, Button, Card, Input, Select, Spinner, Table, Tabs, api, td, th } from './ui';
import { COMPANIES, ROLE_LABEL, companyLabel } from '@/lib/labels';
import { fmtDateTime } from '@/lib/format';

/* eslint-disable @typescript-eslint/no-explicit-any */
type T = 'users' | 'companies' | 'coa' | 'erp' | 'params' | 'norm' | 'reset';
const CATEGORIES = ['AR_TRADE', 'AP_TRADE', 'LOAN_REC', 'LOAN_PAY', 'INT_REC', 'INT_PAY', 'ICCA_REC', 'ICCA_PAY', 'IC_REVENUE', 'IC_EXPENSE', 'INT_INCOME', 'INT_EXPENSE', 'IC_OTHER_INCOME', 'RECHARGE_EXPENSE', 'NON_IC_SUSPENSE', 'NON_IC_AP', 'OFFSET'];

export default function Settings() {
  const [tab, setTab] = useState<T>('users');
  const [d, setD] = useState<any>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setD(await api('/api/settings')), []);
  useEffect(() => { load(); }, [load]);
  async function save(section: string, data: any, ok = 'Saved') {
    setMsg(null);
    try { const r = await api<any>('/api/settings', { method: 'PUT', json: { section, data } }); setMsg({ ok: true, text: ok }); await load(); return r; } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  if (!d) return <Spinner label="Loading settings…" />;
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-semibold text-navy-800">Settings</h1>
      <Tabs<T> value={tab} onChange={(t) => { setTab(t); setMsg(null); }} tabs={[
        { key: 'users', label: 'Users & upload responsibility' }, { key: 'companies', label: 'Company master' }, { key: 'coa', label: 'Chart of accounts' },
        { key: 'erp', label: 'ERP connections' }, { key: 'params', label: 'Reconciliation parameters' }, { key: 'norm', label: 'Reference normalisation' }, { key: 'reset', label: 'Reset demo' },
      ]} />
      {msg && <div className={clsx('rounded-md px-3 py-2 text-sm', msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700')}>{msg.text}</div>}
      {tab === 'users' && <Users d={d} save={save} />}
      {tab === 'companies' && <Companies d={d} save={save} />}
      {tab === 'coa' && <Coa d={d} save={save} />}
      {tab === 'erp' && <Erp d={d} save={save} />}
      {tab === 'params' && <Params d={d} save={save} />}
      {tab === 'norm' && <Norm d={d} save={save} />}
      {tab === 'reset' && <Reset />}
    </div>
  );
}

function Users({ d, save }: any) {
  const [edit, setEdit] = useState<any>(null);
  const [resp, setResp] = useState<any[]>(COMPANIES.map((c) => d.resp.find((r: any) => r.companyCode === c.code) ?? { companyCode: c.code, primaryUserId: null, backupUserId: null, exceptionOwnerId: null }));
  const userOpts = [{ value: '', label: '—' }, ...d.users.filter((u: any) => u.active && u.role !== 'VIEWER').map((u: any) => ({ value: u.id, label: u.name }))];
  const setR = (i: number, k: string, v: string) => setResp((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v || null } : r)));
  return (
    <div className="grid grid-cols-5 gap-4">
      <Card className="col-span-3" title="Users" actions={<Button size="sm" onClick={() => setEdit({ name: '', email: '', role: 'SPECIALIST', companyCode: '1000', active: true })}>Add user</Button>}>
        <Table>
          <thead><tr>{['Name', 'Email', 'Role', 'Company', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{d.users.map((u: any) => (
            <tr key={u.id}><td className={td}>{u.name}</td><td className={td}>{u.email}</td><td className={td}>{ROLE_LABEL[u.role]}</td><td className={td}>{u.companyCode ? companyLabel(u.companyCode) : 'Group (all)'}</td>
              <td className={td}>{!u.active ? <Badge>inactive</Badge> : <Badge color="green">active</Badge>}</td>
              <td className={clsx(td, 'whitespace-nowrap')}><button className="text-navy-700 underline" onClick={() => setEdit(u)}>edit</button></td></tr>
          ))}</tbody>
        </Table>
        {edit && (
          <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3 text-xs">
            <label>Name<Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className="block" /></label>
            <label>Email<Input value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} className="block w-60" /></label>
            <label>Role<Select value={edit.role} onChange={(v) => setEdit({ ...edit, role: v })} options={Object.entries(ROLE_LABEL).map(([k, l]) => ({ value: k, label: l }))} className="block" /></label>
            <label>Company<Select value={edit.companyCode ?? ''} onChange={(v) => setEdit({ ...edit, companyCode: v || null })} options={[{ value: '', label: 'Group (all)' }, ...COMPANIES.map((c) => ({ value: c.code, label: `${c.code} ${c.short}` }))]} className="block" /></label>
            <label className="flex items-center gap-1 pb-2"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> active</label>
            <Button size="sm" onClick={async () => { await save('user', edit, edit.id ? 'User updated' : 'User created'); setEdit(null); }}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          </div>
        )}
      </Card>
      <Card className="col-span-2" title="Upload responsibility matrix" actions={<Button size="sm" onClick={() => save('responsibility', resp, 'Responsibility matrix saved')}>Save</Button>}>
        <Table>
          <thead><tr>{['Company', 'Primary uploader', 'Backup uploader', 'Exception owner'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{resp.map((r, i) => (
            <tr key={r.companyCode}><td className={td}>{companyLabel(r.companyCode)}</td>
              {['primaryUserId', 'backupUserId', 'exceptionOwnerId'].map((k) => <td key={k} className={td}><Select value={r[k] ?? ''} onChange={(v) => setR(i, k, v)} options={userOpts} className="text-xs" /></td>)}</tr>
          ))}</tbody>
        </Table>
        <p className="mt-2 text-xs text-slate-500">Specialists can upload / pull only when listed as primary or backup uploader for their company. The exception owner is the default assignee for exceptions that company must act on.</p>
      </Card>
    </div>
  );
}

function Companies({ d, save }: any) {
  const [cs, setCs] = useState<any[]>(d.companies);
  const set = (i: number, patch: any) => setCs((x) => x.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="flex flex-col gap-3">
      {cs.map((c, i) => (
        <Card key={c.code} title={`${c.code} – ${c.name}`} actions={<Button size="sm" onClick={() => save('company', c, `Company ${c.code} saved`)}>Save</Button>}>
          <div className="grid grid-cols-8 gap-2 text-xs">
            {[['name', 'Name', 2], ['country', 'Country', 1], ['currency', 'Local currency', 1], ['tpCode', 'Trading partner', 1], ['icCustomerNo', 'IC customer no.', 1], ['icVendorNo', 'IC vendor no.', 1]].map(([k, l, span]) => (
              <label key={k as string} className={span === 2 ? 'col-span-2' : ''}>{l}<Input value={c[k as string]} onChange={(e) => set(i, { [k as string]: e.target.value })} className="block w-full" /></label>
            ))}
            <label>Fiscal year<Select value={c.fyVariant} onChange={(v) => set(i, { fyVariant: v })} options={['Calendar (Jan-Dec)', 'Apr-Mar', 'Jul-Jun'].map((x) => ({ value: x, label: x }))} className="block w-full" /></label>
            {[['invoice', 'Invoice no. pattern (regex)'], ['creditNote', 'Credit note pattern'], ['recharge', 'Recharge note pattern']].map(([k, l]) => (
              <label key={k} className="col-span-2">{l}<Input value={c.patterns[k]} onChange={(e) => set(i, { patterns: { ...c.patterns, [k]: e.target.value } })} className="block w-full font-mono" /></label>
            ))}
            <label className="col-span-2">Look-alike third-party vendors (vendorNo:name, …)
              <Input value={c.lookalikes.map((l: any) => `${l.vendorNo}:${l.name}`).join(', ')} onChange={(e) => set(i, { lookalikes: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [vendorNo, ...n] = s.split(':'); return { vendorNo: vendorNo.trim(), name: n.join(':').trim() }; }) })} className="block w-full" />
            </label>
          </div>
        </Card>
      ))}
    </div>
  );
}

function Coa({ d, save }: any) {
  const [coa, setCoa] = useState<any[]>(d.coa);
  const [pairs, setPairs] = useState<any[]>(d.pairs);
  return (
    <div className="grid grid-cols-3 gap-4">
      <Card className="col-span-2" title="GL account → IC category" actions={<><Button size="sm" variant="secondary" onClick={() => setCoa([...coa, { account: '', description: '', category: 'OFFSET' }])}>Add account</Button><Button size="sm" onClick={() => save('coa', { coa, pairs }, 'Chart of accounts saved')}>Save</Button></>}>
        <Table className="max-h-[600px]">
          <thead><tr>{['Account', 'Description', 'IC category', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{coa.map((c, i) => (
            <tr key={i}><td className={td}><Input value={c.account} onChange={(e) => setCoa(coa.map((x, j) => (j === i ? { ...x, account: e.target.value } : x)))} className="w-24" /></td>
              <td className={td}><Input value={c.description} onChange={(e) => setCoa(coa.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} className="w-80" /></td>
              <td className={td}><Select value={c.category} onChange={(v) => setCoa(coa.map((x, j) => (j === i ? { ...x, category: v } : x)))} options={CATEGORIES.map((k) => ({ value: k, label: k }))} className="text-xs" /></td>
              <td className={td}><button className="text-red-600" onClick={() => setCoa(coa.filter((_, j) => j !== i))}>✕</button></td></tr>
          ))}</tbody>
        </Table>
      </Card>
      <Card title="Counter-account pairs (GL stream)" actions={<Button size="sm" variant="secondary" onClick={() => setPairs([...pairs, { receivable: '', payable: '', description: '' }])}>Add pair</Button>}>
        <Table>
          <thead><tr>{['Receivable / income', 'Payable / expense', 'Stream', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{pairs.map((p, i) => (
            <tr key={i}>{['receivable', 'payable', 'description'].map((k) => <td key={k} className={td}><Input value={p[k]} onChange={(e) => setPairs(pairs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} className="w-28" /></td>)}
              <td className={td}><button className="text-red-600" onClick={() => setPairs(pairs.filter((_, j) => j !== i))}>✕</button></td></tr>
          ))}</tbody>
        </Table>
      </Card>
    </div>
  );
}

function Erp({ d, save }: any) {
  const [cs, setCs] = useState<any[]>(d.connections.map((c: any) => ({ ...c, newSecret: '' })));
  const [test, setTest] = useState<Record<string, any>>({});
  const set = (i: number, patch: any) => setCs((x) => x.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="flex flex-col gap-3">
      {cs.map((c, i) => (
        <Card key={c.companyCode} title={`${companyLabel(c.companyCode)} · ${c.systemType}`} actions={<>
          <Button size="sm" variant="secondary" onClick={async () => { setTest({ ...test, [c.companyCode]: { text: 'Testing…' } }); try { const r = await api<any>('/api/erp/test', { method: 'POST', json: { companyCode: c.companyCode } }); setTest({ ...test, [c.companyCode]: { ok: r.ok, text: r.message } }); } catch (e) { setTest({ ...test, [c.companyCode]: { ok: false, text: (e as Error).message } }); } }}>Test connection</Button>
          <Button size="sm" onClick={() => save('erp', c, `Connection ${c.companyCode} saved`)}>Save</Button></>}>
          <div className="grid grid-cols-8 gap-2 text-xs">
            <label>System<Select value={c.systemType} onChange={(v) => set(i, { systemType: v })} options={['SAP S/4HANA', 'SAP ECC', 'Oracle', 'NetSuite', 'Other'].map((x) => ({ value: x, label: x }))} className="block w-full" /></label>
            <label className="col-span-3">Base URL<Input value={c.baseUrl} onChange={(e) => set(i, { baseUrl: e.target.value })} className="block w-full font-mono" /></label>
            <label>Client<Input value={c.client ?? ''} onChange={(e) => set(i, { client: e.target.value })} className="block w-full" /></label>
            <label>Auth<Select value={c.authType} onChange={(v) => set(i, { authType: v })} options={[{ value: 'BASIC', label: 'Basic' }, { value: 'OAUTH2', label: 'OAuth2 client cred.' }, { value: 'API_KEY', label: 'API key' }]} className="block w-full" /></label>
            <label>User / client id<Input value={c.username ?? ''} onChange={(e) => set(i, { username: e.target.value })} className="block w-full" /></label>
            <label>Secret (encrypted)<Input type="password" placeholder={c.secretMasked || 'not set'} value={c.newSecret} onChange={(e) => set(i, { newSecret: e.target.value })} className="block w-full" /></label>
            <div className="col-span-5 flex items-center gap-3">Data sets: {['SALES', 'PURCHASE', 'AR', 'AP', 'GL'].map((t) => <label key={t} className="flex items-center gap-1"><input type="checkbox" checked={c.datasets.includes(t)} onChange={(e) => set(i, { datasets: e.target.checked ? [...c.datasets, t] : c.datasets.filter((x: string) => x !== t) })} />{t}</label>)}</div>
            <label className="col-span-2">Schedule (daily at, HH:MM – runs only while the app is running)<Input value={c.schedule ?? ''} placeholder="e.g. 06:00" onChange={(e) => set(i, { schedule: e.target.value })} className="block w-full" /></label>
            <div className="text-slate-500">Last pull<br />{c.lastPullAt ? fmtDateTime(c.lastPullAt) : 'never'}</div>
          </div>
          {test[c.companyCode] && <div className={clsx('mt-2 rounded px-2 py-1 text-xs', test[c.companyCode].ok === false ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800')}>{test[c.companyCode].text}</div>}
        </Card>
      ))}
    </div>
  );
}

const PARAM_FIELDS: [string, string, string][] = [
  ['asOfDate', 'Cut-off (as-of) date', 'date'], ['exactTolerance', 'Amount tolerance – exact match (DC)', 'number'], ['roundingTolerance', 'Amount tolerance – rounding (< DC)', 'number'],
  ['greenToleranceUsd', 'Green tolerance – USD', 'number'], ['greenTolerancePct', 'Green tolerance – share of pair turnover', 'number'], ['amountDateWindowDays', 'Date window for amount-only matches (± days)', 'number'],
  ['comboWindowDays', 'Window for combinations (days)', 'number'], ['comboMaxDocs', 'Max documents per combination', 'number'], ['timingWindowDays', 'Timing window before cut-off (days)', 'number'],
  ['cashInTransitBusinessDays', 'Cash in transit window (business days)', 'number'], ['bankChargeTolerance', 'Bank charge tolerance on receipts (DC)', 'number'],
];
function Params({ d, save }: any) {
  const [p, setP] = useState<any>(d.params);
  return (
    <Card title="Reconciliation parameters" actions={<Button size="sm" onClick={() => save('params', p, 'Parameters saved – used from the next run')}>Save</Button>}>
      <div className="grid max-w-3xl grid-cols-2 gap-x-6 gap-y-2 text-sm">
        {PARAM_FIELDS.map(([k, l, t]) => (
          <label key={k} className="flex items-center justify-between gap-3">{l}<Input type={t} step="any" value={p[k]} onChange={(e) => setP({ ...p, [k]: t === 'number' ? Number(e.target.value) : e.target.value })} className="w-36 text-right" /></label>
        ))}
        <label className="flex items-center justify-between gap-3">India WHT rates (comma separated)<Input value={p.whtRates.join(', ')} onChange={(e) => setP({ ...p, whtRates: e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => !isNaN(x)) })} className="w-36 text-right" /></label>
        <div className="flex items-center justify-between gap-3">FX rate source<span className="text-slate-500">Closing rates table (FX_Rates of the answer key, {d.fxCount ?? 'loaded at setup'})</span></div>
      </div>
    </Card>
  );
}

function Norm({ d, save }: any) {
  const [n, setN] = useState<any>(d.params.normalisation);
  return (
    <Card title="Reference normalisation rules (section 8.2)" actions={<Button size="sm" onClick={() => save('params', { normalisation: n }, 'Normalisation rules saved – re-run the reconciliation to see the effect on the match rate')}>Save</Button>}>
      <div className="flex max-w-4xl flex-col gap-2">
        {d.rules.map((r: any) => (
          <label key={r.key} className="flex items-start gap-3 rounded-md border border-slate-200 px-3 py-2">
            <input type="checkbox" checked={n[r.key] !== false} onChange={(e) => setN({ ...n, [r.key]: e.target.checked })} className="mt-1" />
            <div><div className="text-sm font-medium">{r.label}</div><div className="text-xs text-slate-500">{r.description}</div></div>
          </label>
        ))}
      </div>
    </Card>
  );
}

function Reset() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <Card title="Reset demo">
      <p className="mb-3 text-sm text-slate-600">Wipes all runs, batches, records, manual matches and exceptions, restores master data, users and settings, and reloads the seed files for 1000, 2000, 3000 and 5000. 4000 UK is left empty for the live upload demo.</p>
      <Button variant="danger" disabled={busy} onClick={async () => {
        if (!confirm('Reset all demo data?')) return;
        setBusy(true); setMsg('');
        try { await api('/api/reset', { method: 'POST' }); setMsg('Demo data reset. A reconciliation run has started.'); } catch (e) { setMsg((e as Error).message); }
        setBusy(false);
      }}>{busy ? 'Resetting…' : 'Reset demo data'}</Button>
      {msg && <div className="mt-2 text-sm text-navy-700">{msg}</div>}
    </Card>
  );
}
