'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import clsx from 'clsx';
import { Alert, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@neofloai/atoms';
import { Amt, Badge, Button, Card, Empty, Input, Select, Spinner, Table, Tabs, api, td, th } from './ui';
import { Statement } from './Dashboard';
import { COMPANIES, companyLabel, STREAM_LABEL } from '@/lib/labels';
import { MatchDialog } from './MatchDetail';
import { JournalTable } from './JournalForm';
import { threadsFor, verdictState, type Thread } from './Discussion';
import { BellRingingIcon, ChatCircleIcon } from '@neofloai/atoms/icons';
import { REASON_LABEL } from '@/lib/reco/model';
import { classify, gapLabel, suggestionWhy, type Category, type Classified, type Gap } from '@/lib/reco/categories';
import { fmtAmt, fmtDate, fmtDateTime } from '@/lib/format';
import type { HeaderUser } from './AppShell';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'perfect' | 'suggested' | 'unmatched' | 'journals' | 'openitems';
const TAB_CAT: Record<string, Category> = { perfect: 'PERFECT', suggested: 'SUGGESTED', unmatched: 'UNMATCHED' };
const STREAMS: { value: string; label: string; streams: string[] }[] = [
  { value: 'ALL', label: 'All streams', streams: [] }, { value: 'TRADE', label: 'Trade', streams: ['TRADE'] }, { value: 'CASH', label: 'Cash', streams: ['CASH'] },
  { value: 'LOANS', label: 'Loans & interest', streams: ['LOAN', 'INTEREST'] }, { value: 'RECHARGE', label: 'Recharges', streams: ['RECHARGE'] },
];
const AGES = [{ value: 'ALL', label: 'Any age' }, { value: '0', label: '0–30 days' }, { value: '31', label: '31–60 days' }, { value: '61', label: '61–90 days' }, { value: '91', label: '> 90 days' }];
const BAND = ['bg-white', 'bg-slate-50'];
type Item = { g: any; cls: Classified; age: number };
const daysBetween = (x: string, y: string) => Math.round((Date.parse(y) - Date.parse(x)) / 86400000);

export default function PairDetail({ a, b, user }: { a: string; b: string; user: HeaderUser & { id: string } }) {
  const sp = useSearchParams();
  const router = useRouter();
  const [A, B] = [a, b].sort();
  const initTab = (sp.get('tab') ?? 'unmatched') as Tab;
  const [tab, setTab] = useState<Tab>(['perfect', 'suggested', 'unmatched', 'journals', 'openitems'].includes(initTab) ? initTab : 'unmatched');
  const [stream, setStream] = useState(sp.get('stream') && STREAMS.some((s) => s.value === sp.get('stream')) ? sp.get('stream')! : 'ALL');
  const [gap, setGap] = useState<Gap | 'ALL'>((sp.get('gap') as Gap) ?? 'ALL');
  const [reason, setReason] = useState(sp.get('reason') ?? 'ALL');
  const [age, setAge] = useState(sp.get('age') ?? 'ALL');
  const [q, setQ] = useState('');
  const [data, setData] = useState<any>(null);
  const [jes, setJes] = useState<any[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const load = useCallback(async () => {
    try {
      const [d, j, t] = await Promise.all([api<any>(`/api/pair?a=${A}&b=${B}`), api<any>(`/api/journal-entries?a=${A}&b=${B}`), api<any>(`/api/discussions?a=${A}&b=${B}`)]);
      setData(d); setJes(j.entries); setThreads(t.threads);
    } catch (e) { setErr((e as Error).message); }
  }, [A, B]);
  useEffect(() => { load(); }, [load]);
  const loadThreads = useCallback(() => { api<any>(`/api/discussions?a=${A}&b=${B}`).then((t) => setThreads(t.threads)).catch(() => {}); }, [A, B]);
  // pick up the other company's replies while the page is open
  useEffect(() => {
    const t = setInterval(loadThreads, 15000);
    // and refresh at once when the user comes back to this tab or window
    const onShow = () => { if (document.visibilityState === 'visible') loadThreads(); };
    window.addEventListener('focus', onShow); document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(t); window.removeEventListener('focus', onShow); document.removeEventListener('visibilitychange', onShow); };
  }, [loadThreads]);
  const canAct = user.role === 'SPECIALIST' && (user.companyCode === A || user.companyCode === B);

  const items = useMemo((): Item[] => {
    if (!data) return [];
    const companyOf = (id: string) => data.records[id]?.companyCode;
    return data.groups.filter((g: any) => g.status !== 'REJECTED').map((g: any): Item => {
      const dates = g.items.map((i: any) => data.records[i.recordId]?.postingDate).filter(Boolean).sort();
      return { g, cls: classify(g, A, companyOf), age: dates.length ? Math.max(0, daysBetween(dates[0], data.run.asOfDate)) : 0 };
    });
  }, [data, A]);

  const inStream = (g: any) => stream === 'ALL' || STREAMS.find((s) => s.value === stream)!.streams.includes(g.stream);
  const counts = useMemo(() => {
    const c: Record<string, number> = { PERFECT: 0, SUGGESTED: 0, UNMATCHED: 0, ONLY_A: 0, ONLY_B: 0, AMOUNT: 0, WRONG_BOOKING: 0 };
    for (const it of items) if (inStream(it.g)) { c[it.cls.category]++; if (it.cls.gap) c[it.cls.gap]++; }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, stream]);

  if (err) return <Alert severity="error">{err}</Alert>;
  if (!data) return <Spinner label="Loading reconciliation…" />;

  const go = (na: string, nb: string) => {
    // a specialist's pair always includes their own company
    if (user.role === 'SPECIALIST' && user.companyCode && na !== user.companyCode && nb !== user.companyCode) { if (na !== A) nb = user.companyCode; else na = user.companyCode; }
    if (na && nb && na !== nb) router.push(`/pair/${na}/${nb}?tab=${tab}`);
  };
  const visibleCompanies = COMPANIES.map((c) => ({ value: c.code, label: companyLabel(c.code) }));
  const ccy = (c: string) => COMPANIES.find((x) => x.code === c)?.currency ?? '';
  const posted = jes.filter((j) => j.status === 'POSTED').length;
  const unread = threads.reduce((n, t) => n + t.unread, 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-navy-800">Reconciliation</h1>
        <div className="flex items-center gap-2 text-sm text-slate-600">
          Company A <Select value={A} onChange={(v) => go(v, v === B ? A : B)} options={visibleCompanies} />
          ↔ Company B <Select value={B} onChange={(v) => go(v === A ? B : A, v)} options={visibleCompanies} />
        </div>
        <span className="text-sm text-slate-500">{ccy(A)} / {ccy(B)} · as of {fmtDate(data.run.asOfDate)}</span>
        <div className="ml-auto flex gap-2">
          <a href={`/api/export?a=${A}&b=${B}&format=xlsx`}><Button variant="secondary">Export Excel</Button></a>
          <a href={`/api/export?a=${A}&b=${B}&format=pdf`}><Button variant="secondary">Statement PDF</Button></a>
        </div>
      </div>
      {user.role === 'SPECIALIST' && user.companyCode !== A && user.companyCode !== B && <Alert severity="info">This pair does not include your company – view only.</Alert>}
      {user.role === 'CONTROLLER' && <Alert severity="info">You are overseeing this pair. The two companies’ specialists agree and post the fixes; you can send them reminders from any item.</Alert>}

      <div className="grid grid-cols-4 gap-3">
        {([
          ['perfect', 'Perfectly matched', counts.PERFECT, 'green', 'both companies agree'],
          ['suggested', 'Suggested matches', counts.SUGGESTED, 'amber', 'confirm or reject'],
          ['unmatched', 'Not matched', counts.UNMATCHED, counts.UNMATCHED ? 'red' : 'green', unread ? `${unread} unread message${unread === 1 ? '' : 's'}` : 'discuss, agree, fix'],
          ['journals', 'Journal entries posted', posted, 'navy', 'from this page'],
        ] as const).map(([k, label, n, tone, sub]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={clsx('rounded-lg border bg-white p-3 text-left transition hover:border-navy-600', tab === k ? 'border-navy-600 ring-1 ring-navy-600' : 'border-slate-200')}>
            <div className="text-xs text-slate-500">{label}</div>
            <div className={clsx('text-2xl font-semibold', tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-600' : tone === 'red' ? 'text-red-600' : 'text-navy-800')}>{fmtAmt(n, 0)}</div>
            <div className="text-[11px] text-slate-500">{sub}</div>
          </button>
        ))}
      </div>

      <details className="rounded-lg border border-slate-200 bg-white">
        <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-navy-800">Reconciliation statement · unexplained difference <Amt v={data.statement?.unexplained ?? 0} /> USD</summary>
        <div className="px-4 pb-4"><Statement stmt={data.statement} /></div>
      </details>

      {toast && <Alert severity="success" onClose={() => setToast('')}>{toast}</Alert>}

      <Card>
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { key: 'perfect', label: <span>Perfectly matched <Badge color="green">{counts.PERFECT}</Badge></span> },
          { key: 'suggested', label: <span>Suggested matches <Badge color="amber">{counts.SUGGESTED}</Badge></span> },
          { key: 'unmatched', label: <span>Not matched <Badge color={counts.UNMATCHED ? 'red' : 'green'}>{counts.UNMATCHED}</Badge></span> },
          { key: 'journals', label: <span>Journal entries <Badge color="navy">{jes.length}</Badge></span> },
          { key: 'openitems', label: 'Open AR / AP' },
        ]} />
        <div className="mt-3">
          {TAB_CAT[tab] && (
            <GroupList
              key={tab} cat={TAB_CAT[tab]} items={items.filter((it) => it.cls.category === TAB_CAT[tab] && inStream(it.g))}
              data={data} a={A} b={B} user={user} canAct={canAct} counts={counts} threads={threads} onThreadsChange={loadThreads}
              stream={stream} setStream={setStream} gap={gap} setGap={setGap} reason={reason} setReason={setReason} age={age} setAge={setAge} q={q} setQ={setQ}
              onChange={load} onToast={(m) => { setToast(m); load(); }}
            />
          )}
          {tab === 'journals' && <JournalList entries={jes} records={data.records} user={user} onChange={(m) => { setToast(m); load(); }} />}
          {tab === 'openitems' && <OpenItems data={data} a={A} b={B} />}
        </div>
      </Card>
    </div>
  );
}

function RecCell({ r, sel, onSel, canSel }: { r: any; sel: boolean; onSel: () => void; canSel: boolean }) {
  return (
    <div className={clsx('flex items-start gap-2 rounded px-1 py-0.5', sel && 'bg-sky-100')}>
      {canSel && <input type="checkbox" checked={sel} onChange={onSel} onClick={(e) => e.stopPropagation()} className="mt-0.5" aria-label={`Select ${r.docNo}`} />}
      <div className="flex min-w-0 flex-1 justify-between gap-2">
        <span className="truncate font-medium text-slate-700">{r.dataType} {r.docType ?? ''} {r.docNo}</span>
        <span className="whitespace-nowrap"><Amt v={r.amountDc} /> <span className="text-slate-400">{r.docCurrency}</span></span>
      </div>
    </div>
  );
}

function GroupList({ cat, items, data, a, b, user, canAct, counts, threads, onThreadsChange, stream, setStream, gap, setGap, reason, setReason, age, setAge, q, setQ, onChange, onToast }: {
  cat: Category; items: { g: any; cls: Classified; age: number }[]; data: any; a: string; b: string; user: HeaderUser & { id: string }; canAct: boolean; counts: Record<string, number>;
  threads: Thread[]; onThreadsChange: () => void;
  stream: string; setStream: (v: string) => void; gap: Gap | 'ALL'; setGap: (v: Gap | 'ALL') => void; reason: string; setReason: (v: string) => void;
  age: string; setAge: (v: string) => void; q: string; setQ: (v: string) => void; onChange: () => void; onToast: (m: string) => void;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [openG, setOpenG] = useState<{ g: any; cls: Classified } | null>(null);
  const [talk, setTalk] = useState<'ALL' | 'REMINDER' | 'UNREAD' | 'DISCUSSED' | 'AGREED'>('ALL');
  const chat = useMemo(() => {
    // A reminder stays open for a company until that company writes in the discussion after it. Specialists see
    // reminders to their own company; the controller and viewers see any open reminder.
    const mineOnly = user.role === 'SPECIALIST' ? user.companyCode : null;
    const pendingReminder = (msgs: any[]): string | null => {
      let latest: string | null = null;
      for (const r of msgs) {
        if (r.kind !== 'REMINDER') continue;
        const targets = (r.toCompany ? [r.toCompany] : [a, b]).filter((c: string) => !mineOnly || c === mineOnly);
        const open = targets.some((c: string) => !msgs.some((x) => (x.kind === 'MESSAGE' || x.kind === 'VERDICT') && x.companyCode === c && x.createdAt > r.createdAt));
        if (open && (!latest || r.createdAt > latest)) latest = r.createdAt;
      }
      return latest;
    };
    const m = new Map<string, { n: number; unread: number; agreed: boolean; verdicts: number; reminder: string | null }>();
    for (const it of items) {
      const ts = threadsFor(threads, it.g.items.map((i: any) => i.recordId));
      if (!ts.length) continue;
      const msgs = ts.flatMap((t) => t.messages);
      const v = verdictState(msgs, a, b);
      m.set(it.g.id, { n: msgs.filter((x) => x.kind !== 'EVENT').length, unread: ts.reduce((s, t) => s + t.unread, 0), agreed: !!v.agreed, verdicts: (v.va ? 1 : 0) + (v.vb ? 1 : 0), reminder: pendingReminder(msgs) });
    }
    return m;
  }, [items, threads, a, b, user.role, user.companyCode]);
  const talkOk = (k: string, c: ReturnType<typeof chat.get>) => k === 'ALL' || (k === 'REMINDER' ? !!c?.reminder : k === 'UNREAD' ? !!c?.unread : k === 'DISCUSSED' ? !!c?.n : !!c?.agreed);
  const talkCount = (k: string) => items.filter((it) => talkOk(k, chat.get(it.g.id))).length;
  const reasons = useMemo(() => [...new Set(items.map((it) => it.g.reasonCode))].sort() as string[], [items]);
  const ql = q.trim().toLowerCase();
  const ageOk = (n: number) => age === 'ALL' || (age === '0' ? n <= 30 : age === '31' ? n > 30 && n <= 60 : age === '61' ? n > 60 && n <= 90 : n > 90);
  const shown = items
    .filter((it) => cat !== 'UNMATCHED' || gap === 'ALL' || it.cls.gap === gap)
    .filter((it) => reason === 'ALL' || it.g.reasonCode === reason)
    .filter((it) => cat !== 'UNMATCHED' || ageOk(it.age))
    .filter((it) => talkOk(talk, chat.get(it.g.id)))
    .filter((it) => !ql || it.g.items.some((i: any) => { const r = data.records[i.recordId]; return r && [r.docNo, r.reference, r.invoiceNoLegal, r.assignment, r.itemText].some((v) => v && String(v).toLowerCase().includes(ql)); }))
    .sort((x, y) => {
      // Items with an open reminder come first, the most recent reminder on top.
      const rx = chat.get(x.g.id)?.reminder ?? '', ry = chat.get(y.g.id)?.reminder ?? '';
      if (rx !== ry) return ry.localeCompare(rx);
      return Math.abs(y.g.differenceGc) - Math.abs(x.g.differenceGc) || y.age - x.age || x.g.id.localeCompare(y.g.id);
    });

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg('');
    try { await fn(); setSel(new Set()); setOpenG(null); onToast(ok); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }
  const selected = [...sel];
  const selA = selected.filter((id) => data.records[id]?.companyCode === a), selB = selected.filter((id) => data.records[id]?.companyCode === b);
  const sumSel = (ids: string[]) => ids.reduce((s, id) => s + Math.abs(data.records[id]?.amountDc ?? 0), 0);
  const selectable = canAct && cat === 'UNMATCHED';
  const g0 = openG?.g;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={stream} onChange={setStream} options={STREAMS.map((s) => ({ value: s.value, label: s.label }))} />
        <Select value={reason} onChange={setReason} options={[{ value: 'ALL', label: 'All reasons' }, ...reasons.map((r) => ({ value: r, label: REASON_LABEL[r] ?? r }))]} />
        {cat === 'UNMATCHED' && <Select value={age} onChange={setAge} options={AGES} />}
        <div className="w-56"><Input value={q} onChange={(e) => setQ((e.target as HTMLInputElement).value)} placeholder="Search document or reference" /></div>
        {selectable && selected.length > 0 && <>
          <span className="ml-2 text-xs text-slate-500">Selected: {selA.length} × {a} ({fmtAmt(sumSel(selA))}) · {selB.length} × {b} ({fmtAmt(sumSel(selB))})</span>
          <Button size="sm" disabled={busy || !selA.length || !selB.length} onClick={() => act(() => api('/api/matches', { method: 'POST', json: { a, b, stream: data.records[selected[0]] ? (items.find((it) => it.g.items.some((i: any) => i.recordId === selected[0]))?.g.stream ?? 'TRADE') : 'TRADE', recordIds: selected, reasonCode: 'MATCHED_EXACT' } }), 'Manual match saved')}>Match selected</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
        </>}
        {cat !== 'PERFECT' && (
          <Select value={talk} onChange={(v) => setTalk(v as typeof talk)} options={[
            { value: 'ALL', label: 'Any discussion' }, { value: 'REMINDER', label: `Open reminders (${talkCount('REMINDER')})` }, { value: 'UNREAD', label: `Unread messages (${talkCount('UNREAD')})` },
            { value: 'DISCUSSED', label: `Being discussed (${talkCount('DISCUSSED')})` }, { value: 'AGREED', label: `Verdict agreed (${talkCount('AGREED')})` },
          ]} />
        )}
        <span className="ml-auto text-xs text-slate-500">{shown.length} item{shown.length === 1 ? '' : 's'}</span>
      </div>
      {cat === 'UNMATCHED' && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {(['ALL', 'ONLY_A', 'ONLY_B', 'AMOUNT', 'WRONG_BOOKING'] as const).map((k) => (
            <button key={k} type="button" onClick={() => setGap(k)}
              className={clsx('rounded-full border px-3 py-1 text-xs', gap === k ? 'border-navy-600 bg-navy-50 text-navy-800' : 'border-slate-200 text-slate-600 hover:border-navy-600')}>
              {k === 'ALL' ? 'All' : gapLabel(k, a, b)} <span className="text-slate-400">{k === 'ALL' ? counts.UNMATCHED : counts[k]}</span>
            </button>
          ))}
        </div>
      )}
      {msg && <Alert severity="error" sx={{ mb: 1 }}>{msg}</Alert>}
      {!shown.length ? <Empty>{cat === 'UNMATCHED' && !items.length ? 'Nothing left to fix – every item in this pair is matched.' : 'No items match these filters.'}</Empty> : (
        <Table className="max-h-[640px] rounded border border-slate-200">
          <thead><tr>
            <th className={clsx(th, 'w-[32%]')}>{companyLabel(a)}</th>
            <th className={clsx(th, 'w-[36%] text-center')}>{cat === 'UNMATCHED' ? 'What is wrong' : 'Match'}</th>
            <th className={clsx(th, 'w-[32%]')}>{companyLabel(b)}</th>
          </tr></thead>
          <tbody>
            {shown.slice(0, 400).map(({ g, cls, age: ag }, i) => {
              const recs = g.items.map((it: any) => data.records[it.recordId]).filter(Boolean);
              const left = recs.filter((r: any) => r.companyCode === a), right = recs.filter((r: any) => r.companyCode === b);
              return (
                <tr key={g.id} className={clsx(BAND[i % 2], 'cursor-pointer hover:bg-slate-100')} onClick={() => setOpenG({ g, cls })} title="Show details">
                  <td className={td}>{left.map((r: any) => <RecCell key={r.id} r={r} sel={sel.has(r.id)} onSel={() => toggle(r.id)} canSel={selectable} />)}{!left.length && <span className="text-[11px] italic text-red-500">missing in {a}</span>}</td>
                  <td className={clsx(td, 'text-center')}>
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      {cat === 'UNMATCHED' ? <Badge color="red">{gapLabel(cls.gap!, a, b)}</Badge> : <Badge color={cat === 'PERFECT' ? 'green' : 'amber'}>{REASON_LABEL[g.reasonCode] ?? g.reasonCode}</Badge>}
                      {g.status === 'MANUAL' && <Badge color="navy">{g.reasonCode === 'RESOLVED_BY_JE' || g.reasonCode === 'REVERSED_BY_JE' ? 'journal entry' : 'manual'}</Badge>}
                      {(() => {
                        const c = chat.get(g.id);
                        if (!c || (!c.n && !c.unread)) return null;
                        return (
                          <span title={c.unread ? `${c.unread} unread message${c.unread === 1 ? '' : 's'}` : `${c.n} message${c.n === 1 ? '' : 's'}`}
                            className={clsx('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium', c.unread ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600')}>
                            <ChatCircleIcon size={11} />{c.unread || c.n}
                          </span>
                        );
                      })()}
                      {chat.get(g.id)?.reminder && cat !== 'PERFECT' && (
                        <span title={`Reminder from the Group Controller on ${fmtDateTime(chat.get(g.id)!.reminder!)}`} className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          <BellRingingIcon size={11} />reminder
                        </span>
                      )}
                      {chat.get(g.id)?.agreed && cat !== 'PERFECT' && <Badge color="green">verdict agreed</Badge>}
                    </div>
                    {cat === 'UNMATCHED' && <div className="mt-0.5 text-[11px] text-slate-500">{REASON_LABEL[g.reasonCode] ?? g.reasonCode} · {ag} days</div>}
                    {cat === 'SUGGESTED' && <div className="mx-auto mt-0.5 max-w-[380px] text-[11px] text-slate-500">{suggestionWhy(g.reasonCode, g.differenceGc)}</div>}
                    {(Math.abs(g.differenceDc) >= 0.01 || Math.abs(g.differenceGc) >= 0.01) && <div className="text-[11px]">diff. <Amt v={g.differenceGc} /> USD</div>}
                  </td>
                  <td className={td}>{right.map((r: any) => <RecCell key={r.id} r={r} sel={sel.has(r.id)} onSel={() => toggle(r.id)} canSel={selectable} />)}{!right.length && <span className="text-[11px] italic text-red-500">missing in {b}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {shown.length > 400 && <div className="mt-1 text-xs text-slate-500">Showing the first 400 of {shown.length} – narrow the filters or export to Excel.</div>}
      <MatchDialog
        g={g0 ?? null} cls={openG?.cls ?? null} records={data.records} a={a} b={b} user={user} asOf={data.run.asOfDate} threads={threads} onThreadsChange={onThreadsChange}
        onClose={() => setOpenG(null)} onPosted={onToast}
        actions={canAct && g0 ? {
          busy,
          onUnmatch: () => act(() => api('/api/matches', { method: 'PATCH', json: { groupId: g0.id, action: 'UNMATCH' } }), cat === 'SUGGESTED' ? 'Marked as not a match – both sides moved to Not matched' : 'Unmatched'),
          onAccept: () => act(() => api('/api/matches', { method: 'PATCH', json: { groupId: g0.id, action: 'ACCEPT' } }), 'Match accepted – moved to Perfectly matched'),
          onReason: (reasonCode: string) => act(() => api('/api/matches', { method: 'PATCH', json: { groupId: g0.id, action: 'REASON', reasonCode } }), 'Reason changed'),
        } : undefined}
      />
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { MISSING: 'Missing entry', DIFFERENCE: 'Difference', REVERSAL: 'Reversal & re-post' };

function JournalList({ entries, records, user, onChange }: { entries: any[]; records: Record<string, any>; user: HeaderUser; onChange: (m: string) => void }) {
  const [open, setOpen] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!entries.length) return <Empty>No journal entries yet. Open an item under Not matched and choose a fix to post one.</Empty>;
  const canUndo = (j: any) => j.status === 'POSTED' && user.role === 'SPECIALIST' && user.companyCode === j.companyCode;
  async function undo() {
    setBusy(true); setErr('');
    try { await api(`/api/journal-entries/${open.id}`, { method: 'DELETE' }); setOpen(null); onChange(`Journal entry ${open.id.split('-')[1]} undone – the item is open again`); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <>
      <Table className="rounded border border-slate-200">
        <thead><tr>{['Entry', 'Posted in', 'Type', 'What for', 'Amount', 'Posting date', 'Posted by', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{entries.map((j) => (
          <tr key={j.id} className="cursor-pointer hover:bg-slate-100" onClick={() => { setErr(''); setOpen(j); }}>
            <td className={clsx(td, 'font-mono')}>{j.id.split('-')[1]}</td>
            <td className={td}>{companyLabel(j.companyCode)}</td>
            <td className={td}>{KIND_LABEL[j.kind] ?? j.kind}</td>
            <td className={clsx(td, 'max-w-[360px] truncate')} title={j.narration}>{j.narration}</td>
            <td className={clsx(td, 'text-right whitespace-nowrap')}><Amt v={j.amountDc} /> <span className="text-slate-400">{j.currency}</span></td>
            <td className={td}>{fmtDate(j.postingDate)}</td>
            <td className={td}>{j.createdByName} <span className="text-slate-400">{fmtDateTime(j.createdAt)}</span></td>
            <td className={td}><Badge color={j.status === 'POSTED' ? 'green' : 'slate'}>{j.status === 'POSTED' ? 'Posted' : 'Undone'}</Badge></td>
          </tr>
        ))}</tbody>
      </Table>
      <Dialog open={!!open} onClose={() => setOpen(null)} fullWidth maxWidth="md" scroll="paper">
        {open && <>
          <DialogTitle onClose={() => setOpen(null)} subtitle={`${KIND_LABEL[open.kind]} · posted in ${companyLabel(open.companyCode)} by ${open.createdByName} · ${fmtDateTime(open.createdAt)}`}>
            Journal entry {open.id.split('-')[1]}
          </DialogTitle>
          <DialogContent dividers>
            <Stack sx={{ gap: 2 }}>
              <Typography variant="body2">{open.narration}</Typography>
              <JournalTable blocks={open.lines} />
              <Typography variant="caption" color="text.secondary">
                Fixes: {open.sourceRecordIds.map((id: string) => records[id] ? `${records[id].companyCode} ${records[id].dataType} ${records[id].docNo}` : id).join(', ')}
              </Typography>
              {open.status !== 'POSTED' && <Alert severity="info">Undone by {open.undoneBy} on {fmtDateTime(open.undoneAt)}.</Alert>}
              {err && <Alert severity="error">{err}</Alert>}
            </Stack>
          </DialogContent>
          {canUndo(open) && (
            <DialogActions>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)} disabled={busy}>Close</Button>
              <Button size="sm" variant="secondary" onClick={undo} disabled={busy}>{busy ? 'Undoing…' : 'Undo entry'}</Button>
            </DialogActions>
          )}
        </>}
      </Dialog>
    </>
  );
}

function OpenItems({ data, a, b }: { data: any; a: string; b: string }) {
  const side = (cc: string) => data.openItems.filter((r: any) => r.companyCode === cc).sort((x: any, y: any) => (x.postingDate ?? '').localeCompare(y.postingDate ?? ''));
  const col = (cc: string) => (
    <div>
      <div className="mb-1 text-sm font-semibold text-navy-800">{companyLabel(cc)} – open AR / AP with {cc === a ? b : a}</div>
      <Table className="max-h-[600px] rounded border border-slate-200">
        <thead><tr><th className={th}>Type</th><th className={th}>Doc</th><th className={th}>Date</th><th className={th}>Reference</th><th className={th}>Text</th><th className={clsx(th, 'text-right')}>Amount</th><th className={th}>Ccy</th></tr></thead>
        <tbody>{side(cc).map((r: any) => <tr key={r.id}><td className={td}>{r.dataType} {r.docType}</td><td className={td}>{r.docNo}</td><td className={td}>{fmtDate(r.postingDate)}</td><td className={td}>{r.reference}</td><td className={clsx(td, 'max-w-[220px] truncate')} title={r.itemText}>{r.itemText}</td><td className={clsx(td, 'text-right')}><Amt v={r.amountDc} /></td><td className={td}>{r.docCurrency}</td></tr>)}</tbody>
      </Table>
    </div>
  );
  return <div className="grid grid-cols-2 gap-4">{col(a)}{col(b)}</div>;
}

