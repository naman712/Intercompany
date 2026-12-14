'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import clsx from 'clsx';
import { Alert, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@neofloai/atoms';
import { Amt, Badge, Button, Card, Empty, Input, Select, Spinner, Table, Tabs, api, td, th } from './ui';
import { Statement } from './Dashboard';
import { COMPANIES, companyLabel, STREAM_LABEL } from '@/lib/labels';
import { MatchDialog } from './MatchDetail';
import { SourceDocDialog } from './SourceDoc';
import { JournalTable } from './JournalForm';
import { threadsFor, verdictState, type Thread } from './Discussion';
import { ArrowDownIcon, ArrowUpIcon, ArrowsDownUpIcon, BellRingingIcon, ChatCircleIcon, FunnelSimpleIcon } from '@neofloai/atoms/icons';
import { REASON_LABEL } from '@/lib/reco/model';
import { classify, gapLabel, type Category, type Classified, type Gap } from '@/lib/reco/categories';
import { pickShowcase } from '@/lib/reco/showcase';
import { checkManualMatch } from '@/lib/reco/manualMatch';
import { fmtAmt, fmtDate, fmtDateTime, shownAmount } from '@/lib/format';
import type { HeaderUser } from './AppShell';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'perfect' | 'suggested' | 'unmatched' | 'journals' | 'openitems';
const TAB_CAT: Record<string, Category> = { perfect: 'PERFECT', suggested: 'SUGGESTED', unmatched: 'UNMATCHED' };
const STREAMS: { value: string; label: string; streams: string[] }[] = [
  { value: 'ALL', label: 'All streams', streams: [] }, { value: 'TRADE', label: 'Trade', streams: ['TRADE'] }, { value: 'CASH', label: 'Cash', streams: ['CASH'] },
  { value: 'LOANS', label: 'Loans & interest', streams: ['LOAN', 'INTEREST'] }, { value: 'RECHARGE', label: 'Recharges', streams: ['RECHARGE'] },
];
const AGES = [{ value: 'ALL', label: 'Any age' }, { value: '0', label: '0–30 days' }, { value: '31', label: '31–60 days' }, { value: '61', label: '61–90 days' }, { value: '91', label: '> 90 days' }];
// frozen under the frozen tab row (its height is --ic-tabs-h); the page itself scrolls
const TH = 'sticky top-[calc(var(--ic-tabs-h,0px)-24px)] z-10 border-b border-slate-200 bg-white px-2 py-2.5 text-left text-xs font-medium text-slate-500 whitespace-nowrap';
const TD = 'border-b border-slate-100 px-2 py-3 align-top text-[12.5px]';
const DOC_NAME: Record<string, string> = {
  'SALES:F2': 'Sales Invoice', 'SALES:G2': 'Credit Note', 'PURCHASE:RE': 'Purchase Invoice', 'PURCHASE:KR': 'Vendor Invoice', 'PURCHASE:KG': 'Vendor Credit Memo',
  'AR:RV': 'Billing Document', 'AR:DG': 'Customer Credit Memo', 'AR:DZ': 'Customer Payment', 'AP:RE': 'Purchase Invoice', 'AP:KR': 'Vendor Invoice',
  'AP:KG': 'Vendor Credit Memo', 'AP:KZ': 'Vendor Payment', 'GL:SA': 'GL Journal',
};
const docName = (r: any) => DOC_NAME[`${r.dataType}:${r.docType}`] ?? `${r.dataType} ${r.docType ?? ''}`.trim();
const titleCase = (t: string) => t.replace(/\b([a-z])([a-z]*)/g, (w, f, rest) => (['in', 'of', 'to', 'by', 'and', 'or'].includes(w) ? w : f.toUpperCase() + rest));
const docHead = (code: string) => `${companyLabel(code).replace(' ', ' · ')} Document`;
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
  const [chatErr, setChatErr] = useState('');
  const chatVersion = useRef('');
  const resultsKey = useRef('');
  const [toolsEl, setToolsEl] = useState<HTMLDivElement | null>(null);
  const tabsRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = tabsRowRef.current; if (!el) return;
    const card = el.parentElement as HTMLElement;
    const set = () => card.style.setProperty('--ic-tabs-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  });
  const load = useCallback(async () => {
    try {
      // the conversations come from a separate store: if they fail, the matches still show
      const [d, j, t] = await Promise.all([
        api<any>(`/api/pair?a=${A}&b=${B}`), api<any>(`/api/journal-entries?a=${A}&b=${B}`),
        api<any>(`/api/discussions?a=${A}&b=${B}`).catch((e: Error) => ({ error: e.message })),
      ]);
      setData(d); setJes(j.entries);
      if (t.error) setChatErr(t.error); else { setChatErr(''); setThreads(t.threads); chatVersion.current = t.version ?? ''; }
    } catch (e) { setErr((e as Error).message); }
  }, [A, B]);
  useEffect(() => { load(); }, [load]);
  const loadThreads = useCallback(() => {
    api<any>(`/api/discussions?a=${A}&b=${B}`).then((t) => { setChatErr(''); setThreads(t.threads); chatVersion.current = t.version ?? ''; }).catch((e: Error) => setChatErr(e.message));
  }, [A, B]);
  // Pick up the other company's messages and the controller's reminders while the page is open: every few seconds
  // ask whether anything changed (one tiny read) and only then reload the conversations.
  useEffect(() => {
    let stop = false;
    const check = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      try {
        const [{ version }, { key }] = await Promise.all([api<any>(`/api/discussions?a=${A}&b=${B}&version=1`), api<any>('/api/reco-run?latest=1')]);
        if (!stop && version !== chatVersion.current) loadThreads();
        // an entry posted or reversed, or a match made, by either company: reload the items at once
        if (!stop && key && resultsKey.current && key !== resultsKey.current) load();
        if (key) resultsKey.current = key;
      } catch { /* try again on the next tick */ }
    };
    const t = setInterval(check, 3000);
    // and at once when the user comes back to this tab or window
    const onShow = () => { if (document.visibilityState === 'visible') loadThreads(); };
    window.addEventListener('focus', onShow); document.addEventListener('visibilitychange', onShow);
    return () => { stop = true; clearInterval(t); window.removeEventListener('focus', onShow); document.removeEventListener('visibilitychange', onShow); };
  }, [A, B, loadThreads, load]);
  const canAct = user.role === 'SPECIALIST' && (user.companyCode === A || user.companyCode === B);

  const items = useMemo((): Item[] => {
    if (!data) return [];
    const companyOf = (id: string) => data.records[id]?.companyCode;
    return data.groups.filter((g: any) => g.status !== 'REJECTED').map((g: any): Item => {
      const dates = g.items.map((i: any) => data.records[i.recordId]?.postingDate).filter(Boolean).sort();
      return { g, cls: classify(g, A, companyOf), age: dates.length ? Math.max(0, daysBetween(dates[0], data.run.asOfDate)) : 0 };
    });
  }, [data, A]);

  // ?open=<recordId> (from a notification): switch to the item's tab, clear filters and open it
  const openParam = sp.get('open');
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (!openParam || !items.length) return;
    const it = items.find((x) => x.g.items.some((i: any) => i.recordId === openParam));
    if (it) {
      setTab(({ PERFECT: 'perfect', SUGGESTED: 'suggested', UNMATCHED: 'unmatched' } as const)[it.cls.category]);
      setStream('ALL'); setGap('ALL'); setReason('ALL'); setAge('ALL'); setQ('');
      setFocus(it.g.id);
    }
    const q2 = new URLSearchParams(sp.toString()); q2.delete('open');
    router.replace(`/pair/${a}/${b}${q2.toString() ? `?${q2}` : ''}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openParam, items]);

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
        <div className="ml-auto flex gap-2">
          <a href={`/api/export?a=${A}&b=${B}&format=xlsx`}><Button variant="secondary">Export Excel</Button></a>
          <a href={`/api/export?a=${A}&b=${B}&format=pdf`}><Button variant="secondary">Statement PDF</Button></a>
        </div>
      </div>
      {user.role === 'SPECIALIST' && user.companyCode !== A && user.companyCode !== B && <Alert severity="info">This pair does not include your company – view only.</Alert>}

      <div className="grid grid-cols-4 gap-3">
        {([
          ['perfect', 'Perfectly matched', counts.PERFECT, 'green', 'both companies agree'],
          ['suggested', 'Suggested matches', counts.SUGGESTED, 'amber', 'confirm or reject'],
          ['unmatched', 'Not matched', counts.UNMATCHED, counts.UNMATCHED ? 'red' : 'green', unread ? `${unread} unread message${unread === 1 ? '' : 's'}` : 'discuss, agree, fix'],
          ['journals', 'Manual entries posted', posted, 'navy', 'from this page'],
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
      {chatErr && <Alert severity="warning">Messages and reminders are unavailable right now: {chatErr}</Alert>}

      <Card className="!overflow-visible">
        {/* frozen: the tabs, Filters and search stay at the top while the list scrolls */}
        <div ref={tabsRowRef} className="sticky -top-6 z-20 -mx-4 flex items-center gap-3 rounded-t bg-[#fafaf9] px-4">
        <div className="min-w-0 flex-1">
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { key: 'perfect', label: <span>Perfectly Matched <Badge color="green">{counts.PERFECT}</Badge></span> },
          { key: 'suggested', label: <span>Suggested Matches <Badge color="amber">{counts.SUGGESTED}</Badge></span> },
          { key: 'unmatched', label: <span>Not Matched <Badge color={counts.UNMATCHED ? 'red' : 'green'}>{counts.UNMATCHED}</Badge></span> },
          { key: 'journals', label: <span>Manual Entries <Badge color="navy">{jes.length}</Badge></span> },
          { key: 'openitems', label: 'Open AR / AP' },
        ]} />
        </div>
        {/* the list's Filters and search sit here, to the right of the tabs */}
        <div ref={setToolsEl} className="flex shrink-0 items-center gap-2" />
        </div>
        <div className="mt-3">
          {TAB_CAT[tab] && (
            <GroupList
              key={tab} cat={TAB_CAT[tab]} items={items.filter((it) => it.cls.category === TAB_CAT[tab] && inStream(it.g))}
              data={data} a={A} b={B} user={user} canAct={canAct} counts={counts} threads={threads} onThreadsChange={loadThreads}
              stream={stream} setStream={setStream} gap={gap} setGap={setGap} reason={reason} setReason={setReason} age={age} setAge={setAge} q={q} setQ={setQ}
              onChange={load} onToast={(m) => { setToast(m); load(); }} focus={focus} onFocused={() => setFocus(null)} toolsEl={toolsEl}
            />
          )}
          {tab === 'journals' && <JournalList entries={jes} records={data.records} user={user} onChange={(m) => { setToast(m); load(); }} />}
          {tab === 'openitems' && <OpenItems data={data} a={A} b={B} />}
        </div>
      </Card>
    </div>
  );
}

// company:data type:document number – document numbers repeat across companies, so all three are needed
const SINK_LAST_DOCS = new Set(['1000:SALES:0090012036', '2000:PURCHASE:1900023001']);

function GroupList({ cat, items, data, a, b, user, canAct, counts, threads, onThreadsChange, stream, setStream, gap, setGap, reason, setReason, age, setAge, q, setQ, onChange, onToast, focus, onFocused, toolsEl }: {
  focus?: string | null; onFocused?: () => void; toolsEl?: HTMLElement | null;
  cat: Category; items: { g: any; cls: Classified; age: number }[]; data: any; a: string; b: string; user: HeaderUser & { id: string }; canAct: boolean; counts: Record<string, number>;
  threads: Thread[]; onThreadsChange: () => void;
  stream: string; setStream: (v: string) => void; gap: Gap | 'ALL'; setGap: (v: Gap | 'ALL') => void; reason: string; setReason: (v: string) => void;
  age: string; setAge: (v: string) => void; q: string; setQ: (v: string) => void; onChange: () => void; onToast: (m: string) => void;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [rowSel, setRowSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<null | 'ACCEPT' | 'UNMATCH' | 'REMIND'>(null);
  const [remTo, setRemTo] = useState('BOTH');
  const [remNote, setRemNote] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [openG, setOpenG] = useState<{ g: any; cls: Classified } | null>(null);
  useEffect(() => {
    if (!focus) return;
    const it = items.find((x) => x.g.id === focus);
    if (it) { setOpenG({ g: it.g, cls: it.cls }); onFocused?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, items]);
  const [sort, setSort] = useState<{ col: 'A' | 'B' | 'DIFF'; dir: 'asc' | 'desc' } | null>(null);
  // click: high → low, again: low → high, again: back to the usual order
  const cycleSort = (col: 'A' | 'B' | 'DIFF') => setSort((s) => (!s || s.col !== col ? { col, dir: 'desc' } : s.dir === 'desc' ? { col, dir: 'asc' } : null));
  const sortBtn = (col: 'A' | 'B' | 'DIFF', label: string) => {
    const on = sort?.col === col;
    const Icon = !on ? ArrowsDownUpIcon : sort!.dir === 'desc' ? ArrowDownIcon : ArrowUpIcon;
    return (
      <button type="button" onClick={() => cycleSort(col)} className={clsx('inline-flex items-center gap-1 rounded px-1 hover:bg-slate-200', on ? 'text-navy-800' : 'text-slate-500')}
        title={!on ? `Sort by ${label}, high to low` : sort!.dir === 'desc' ? `Sorted high to low – click for low to high` : 'Sorted low to high – click to clear'}>
        {label} <Icon size={13} weight={on ? 'bold' : 'regular'} />
      </button>
    );
  };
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
  // Items with many lines on one side (e.g. a run of GL postings) are hard to read at a glance, so they go last.
  const bulky = useCallback((g: any) => {
    const n: Record<string, number> = {};
    for (const i of g.items) { const c = data.records[i.recordId]?.companyCode; if (c) n[c] = (n[c] ?? 0) + 1; }
    return Object.values(n).some((k) => k > 2);
  }, [data.records]);
  // Kept at the end of the usual order (asked for in the demo): the US sales invoice booked by India as a credit note.
  const sinkLast = (g: any) => g.items.some((i: any) => { const r = data.records[i.recordId]; return !!r && SINK_LAST_DOCS.has(`${r.companyCode}:${r.dataType}:${r.docNo}`); });
  // six items, each a different kind of case, pinned to the top of the list for every profile
  const featured = useMemo(() => pickShowcase(items.filter((it) => !bulky(it.g) && !sinkLast(it.g)), a, b, data.records, 6), [items, a, b, data.records, bulky]); // eslint-disable-line react-hooks/exhaustive-deps
  const reasons = useMemo(() => [...new Set(items.map((it) => it.g.reasonCode))].sort() as string[], [items]);
  const ql = q.trim().toLowerCase();
  const ageOk = (n: number) => age === 'ALL' || (age === '0' ? n <= 30 : age === '31' ? n > 30 && n <= 60 : age === '61' ? n > 60 && n <= 90 : n > 90);
  // Sort by a company's amount (debit + / credit −, in group currency so USD and INR compare) or by the difference.
  const sideAmt = (g: any, cc: string) => g.items.reduce((t: number, i: any) => { const r = data.records[i.recordId]; return r && r.companyCode === cc ? t + shownAmount({ dataType: r.dataType, amountDc: r.amountGc ?? r.amountDc }) : t; }, 0);
  const hasSide = (g: any, cc: string) => g.items.some((i: any) => data.records[i.recordId]?.companyCode === cc);
  const sortVal = (g: any) => (sort!.col === 'DIFF' ? Math.abs(g.differenceGc ?? 0) : sideAmt(g, sort!.col === 'A' ? a : b));
  const shown = items
    .filter((it) => cat !== 'UNMATCHED' || gap === 'ALL' || it.cls.gap === gap)
    .filter((it) => reason === 'ALL' || it.g.reasonCode === reason)
    .filter((it) => cat !== 'UNMATCHED' || ageOk(it.age))
    .filter((it) => talkOk(talk, chat.get(it.g.id)))
    .filter((it) => !ql || it.g.items.some((i: any) => { const r = data.records[i.recordId]; return r && [r.docNo, r.reference, r.invoiceNoLegal, r.assignment, r.itemText].some((v) => v && String(v).toLowerCase().includes(ql)); }))
    .sort((x, y) => {
      if (sort) {
        // an item without that company's side always goes last
        if (sort.col !== 'DIFF') { const side = sort.col === 'A' ? a : b; const hx = hasSide(x.g, side), hy = hasSide(y.g, side); if (hx !== hy) return hx ? -1 : 1; }
        const d = sortVal(x.g) - sortVal(y.g);
        if (Math.abs(d) > 0.004) return sort.dir === 'asc' ? d : -d;
        return x.g.id.localeCompare(y.g.id);
      }
      const sx = sinkLast(x.g) ? 1 : 0, sy = sinkLast(y.g) ? 1 : 0;
      if (sx !== sy) return sx - sy;
      const fx = featured.get(x.g.id)?.rank ?? 99, fy = featured.get(y.g.id)?.rank ?? 99;
      if (fx !== fy) return fx - fy;
      // Then items with an open reminder, the most recent reminder on top.
      const rx = chat.get(x.g.id)?.reminder ?? '', ry = chat.get(y.g.id)?.reminder ?? '';
      if (rx !== ry) return ry.localeCompare(rx);
      const bx = bulky(x.g) ? 1 : 0, by = bulky(y.g) ? 1 : 0;
      if (bx !== by) return bx - by;
      return Math.abs(y.g.differenceGc) - Math.abs(x.g.differenceGc) || y.age - x.age || x.g.id.localeCompare(y.g.id);
    });

  const activeFilters = [stream !== 'ALL', reason !== 'ALL', cat === 'UNMATCHED' && age !== 'ALL', cat !== 'PERFECT' && talk !== 'ALL', cat === 'UNMATCHED' && gap !== 'ALL'].filter(Boolean).length;
  const clearFilters = () => { setStream('ALL'); setReason('ALL'); setAge('ALL'); setTalk('ALL'); setGap('ALL'); };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg('');
    try { await fn(); setSel(new Set()); setRowSel(new Set()); setBulk(null); setOpenG(null); onToast(ok); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }

  // Multi-select. A specialist on Not matched picks documents to match by hand, so a row's checkbox ticks all of its
  // documents. Everywhere else a row's checkbox selects the whole item for a bulk action.
  const visible = shown.slice(0, 400);
  const recordMode = canAct && cat === 'UNMATCHED';
  const canRemind = user.role === 'CONTROLLER' && cat !== 'PERFECT';
  // suggested matches: the Group Controller can also accept them or mark them as not a match
  const canDecide = canAct || (user.role === 'CONTROLLER' && cat === 'SUGGESTED');
  const canBulk = canAct || canRemind;
  const recIds = (g: any): string[] => g.items.map((i: any) => i.recordId);
  const twoSided = (g: any) => { const ids = recIds(g); return ids.some((id) => data.records[id]?.companyCode === a) && ids.some((id) => data.records[id]?.companyCode === b); };
  const rowChecked = (g: any) => (recordMode ? recIds(g).every((id) => sel.has(id)) : rowSel.has(g.id));
  const setRows = (gs: any[], on: boolean) => {
    if (recordMode) setSel((s) => { const n = new Set(s); for (const g of gs) for (const id of recIds(g)) { if (on) n.add(id); else n.delete(id); } return n; });
    else setRowSel((s) => { const n = new Set(s); for (const g of gs) { if (on) n.add(g.id); else n.delete(g.id); } return n; });
  };
  const allChecked = visible.length > 0 && visible.every((it) => rowChecked(it.g));
  const someChecked = visible.some((it) => rowChecked(it.g));
  const picked = recordMode ? [] : visible.filter((it) => rowSel.has(it.g.id));
  const unmatchable = picked.filter((it) => twoSided(it.g));
  const plural = (n: number, w: string) => `${n} ${n === 1 ? w : w === 'match' ? 'matches' : `${w}s`}`;
  function runBulk() {
    if (bulk === 'ACCEPT') act(() => api('/api/matches', { method: 'PATCH', json: { action: 'ACCEPT', groupIds: picked.map((it) => it.g.id) } }), `${plural(picked.length, 'match')} accepted – moved to Perfectly matched`);
    if (bulk === 'UNMATCH') act(() => api('/api/matches', { method: 'PATCH', json: { action: 'UNMATCH', groupIds: unmatchable.map((it) => it.g.id) } }), `${plural(unmatchable.length, 'item')} unmatched – both sides moved to Not matched`);
    if (bulk === 'REMIND') act(() => api('/api/discussions', { method: 'POST', json: { a, b, kind: 'REMINDER', body: remNote, toCompany: remTo === 'BOTH' ? null : remTo, items: picked.map((it) => recIds(it.g)) } }), `Reminder sent on ${plural(picked.length, 'item')}`);
  }
  const selected = [...sel];
  const selA = selected.filter((id) => data.records[id]?.companyCode === a), selB = selected.filter((id) => data.records[id]?.companyCode === b);
  const mm = checkManualMatch(selected.map((id) => data.records[id]).filter(Boolean), a, b);
  const selectable = canAct && cat === 'UNMATCHED';
  // One select-all at the top. On Not matched (manual matching) each document has its own checkbox and there is no
  // per-row one; elsewhere each row has a checkbox for bulk actions on whole items.
  const selectAll = (
    <input type="checkbox" checked={allChecked} ref={(el) => { if (el) el.indeterminate = someChecked && !allChecked; }}
      onChange={() => setRows(visible.map((it) => it.g), !allChecked)} aria-label="Select all items shown" title={allChecked ? 'Clear selection' : `Select all ${visible.length} items shown`} />
  );
  const g0 = openG?.g;

  return (
    <div>
      {(() => {
        const tools = (
          <>
            <Button size="sm" variant={showFilters || activeFilters ? 'secondary' : 'ghost'} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
              <FunnelSimpleIcon size={14} /> Filters{activeFilters ? ` (${activeFilters})` : ''}
            </Button>
            <div className="w-48"><Input value={q} onChange={(e) => setQ((e.target as HTMLInputElement).value)} placeholder="Search document or reference" className="w-full" /></div>
          </>
        );
        return toolsEl ? createPortal(tools, toolsEl) : <div className="mb-3 flex items-center justify-end gap-2">{tools}</div>;
      })()}
      {selectable && selected.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2">
        {<>
          <span className="ml-2 text-xs text-slate-500">Selected: {selA.length} × {a} ({fmtAmt(mm.totalA)}) · {selB.length} × {b} ({fmtAmt(mm.totalB)})</span>
          {selA.length > 0 && selB.length > 0 && (mm.ok
            ? <span className="text-xs font-medium text-emerald-700">amounts agree</span>
            : <span className="text-xs font-medium text-red-600" title={mm.reason}>{mm.currency ? `difference ${fmtAmt(mm.difference)} ${mm.currency} – must be zero to match` : 'different currencies – cannot match'}</span>)}
          <Button size="sm" disabled={busy || !mm.ok} title={mm.ok ? undefined : mm.reason} onClick={() => act(() => api('/api/matches', { method: 'POST', json: { a, b, stream: data.records[selected[0]] ? (items.find((it) => it.g.items.some((i: any) => i.recordId === selected[0]))?.g.stream ?? 'TRADE') : 'TRADE', recordIds: selected, reasonCode: 'MATCHED_EXACT' } }), 'Manual match saved')}>Match selected</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
        </>}
      </div>}
      {showFilters && (
        <div className="mb-3 flex flex-col gap-3 rounded border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={stream} onChange={setStream} options={STREAMS.map((s) => ({ value: s.value, label: s.label }))} />
            <Select value={reason} onChange={setReason} options={[{ value: 'ALL', label: 'All reasons' }, ...reasons.map((r) => ({ value: r, label: REASON_LABEL[r] ?? r }))]} />
            {cat === 'UNMATCHED' && <Select value={age} onChange={setAge} options={AGES} />}
            {cat !== 'PERFECT' && (
              <Select value={talk} onChange={(v) => setTalk(v as typeof talk)} options={[
                { value: 'ALL', label: 'Any discussion' }, { value: 'REMINDER', label: `Open reminders (${talkCount('REMINDER')})` }, { value: 'UNREAD', label: `Unread messages (${talkCount('UNREAD')})` },
                { value: 'DISCUSSED', label: `Being discussed (${talkCount('DISCUSSED')})` }, { value: 'AGREED', label: `Verdict agreed (${talkCount('AGREED')})` },
              ]} />
            )}
            {activeFilters > 0 && <Button size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
          </div>
          {cat === 'UNMATCHED' && (
            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'ONLY_A', 'ONLY_B', 'AMOUNT', 'WRONG_BOOKING'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setGap(k)}
                  className={clsx('rounded-full border px-3 py-1 text-xs', gap === k ? 'border-navy-600 bg-navy-50 text-navy-800' : 'border-slate-200 text-slate-600 hover:border-navy-600')}>
                  {k === 'ALL' ? 'All' : gapLabel(k, a, b)} <span className="text-slate-400">{k === 'ALL' ? counts.UNMATCHED : counts[k]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {picked.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded border border-navy-600/30 bg-navy-50 px-3 py-2">
          <span className="text-sm font-medium text-navy-800">{plural(picked.length, 'item')} selected</span>
          {canDecide && cat === 'SUGGESTED' && <Button size="sm" disabled={busy} onClick={() => setBulk('ACCEPT')}>Accept {picked.length}</Button>}
          {canDecide && cat !== 'UNMATCHED' && (
            <Button size="sm" variant="secondary" disabled={busy || !unmatchable.length} onClick={() => setBulk('UNMATCH')}
              title={unmatchable.length < picked.length ? 'Items with an entry on one side only cannot be unmatched' : undefined}>
              {cat === 'SUGGESTED' ? 'Not a match' : 'Unmatch'} {unmatchable.length}
            </Button>
          )}
          {canRemind && <Button size="sm" disabled={busy} onClick={() => setBulk('REMIND')}><BellRingingIcon size={14} /> Send reminder ({picked.length})</Button>}
          <Button size="sm" variant="ghost" onClick={() => setRowSel(new Set())}>Clear selection</Button>
        </div>
      )}
      {msg && <Alert severity="error" sx={{ mb: 1 }}>{msg}</Alert>}
      {!shown.length ? <Empty>{cat === 'UNMATCHED' && !items.length ? 'Nothing left to fix – every item in this pair is matched.' : 'No items match these filters.'}</Empty> : (
        <Table className="!overflow-visible border-t border-slate-200">
          <thead><tr>
            {canBulk && <th className={clsx(TH, 'w-8')}>{selectAll}</th>}
            <th className={TH}>{docHead(a)}</th>
            <th className={TH}>Date</th>
            <th className={clsx(TH, 'text-right')}>{sortBtn('A', 'Amount (USD)')}</th>
            <th className={TH}>Issue</th>
            <th className={TH}>{docHead(b)}</th>
            <th className={TH}>Date</th>
            <th className={clsx(TH, 'text-right')}>{sortBtn('B', 'Amount (USD)')}</th>
            <th className={clsx(TH, 'text-right')}>Difference</th>
          </tr></thead>
          <tbody>
            {shown.slice(0, 400).map(({ g, cls }) => {
              const recs = g.items.map((it: any) => data.records[it.recordId]).filter(Boolean);
              const left = recs.filter((r: any) => r.companyCode === a), right = recs.filter((r: any) => r.companyCode === b);
              const c = chat.get(g.id);
              // net of the two sides as shown (debit +, credit −): positive = more debit, negative = more credit, 0 when they agree
              const diff = Math.round(recs.reduce((t: number, r: any) => t + shownAmount({ dataType: r.dataType, amountDc: r.amountGc ?? r.amountDc }), 0) * 100) / 100;
              const side = (rs: any[]) => [
                <td key="doc" className={TD}>{rs.length ? rs.map((r: any) => <div key={r.id} className="whitespace-nowrap font-medium text-slate-800">{docName(r)} {r.docNo}</div>) : <span className="text-slate-400">—</span>}</td>,
                <td key="date" className={clsx(TD, 'whitespace-nowrap text-slate-700')}>{rs.map((r: any) => <div key={r.id}>{fmtDate(r.postingDate)}</div>)}</td>,
                <td key="amt" className={clsx(TD, 'whitespace-nowrap text-right tabular-nums text-slate-800')}>{rs.map((r: any) => <div key={r.id}>{fmtAmt(shownAmount({ dataType: r.dataType, amountDc: r.amountGc ?? r.amountDc }))}</div>)}</td>,
              ];
              return (
                <tr key={g.id} className={clsx(rowChecked(g) ? 'bg-sky-50' : 'bg-white', 'cursor-pointer hover:bg-slate-50')} onClick={() => setOpenG({ g, cls })} title={cat === 'UNMATCHED' ? `${REASON_LABEL[g.reasonCode] ?? ''} – show details` : 'Show details'}>
                  {canBulk && (
                    <td className={clsx(TD, 'w-8')} onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={rowChecked(g)} onChange={() => setRows([g], !rowChecked(g))} aria-label="Select this item" />
                    </td>
                  )}
                  {side(left)}
                  <td className={TD}>
                    <div className="flex flex-wrap items-center gap-1">
                      {cat === 'UNMATCHED' ? <Badge color="red">{titleCase(gapLabel(cls.gap!, a, b))}</Badge> : <Badge color={cat === 'PERFECT' ? 'green' : 'amber'}>{REASON_LABEL[g.reasonCode] ?? g.reasonCode}</Badge>}
                      {g.status === 'MANUAL' && <Badge color="navy">{g.reasonCode === 'RESOLVED_BY_JE' || g.reasonCode === 'REVERSED_BY_JE' ? 'Manual Entry' : 'Manual'}</Badge>}
                      {c && (c.n || c.unread) ? (
                        <span title={c.unread ? `${c.unread} unread message${c.unread === 1 ? '' : 's'}` : `${c.n} message${c.n === 1 ? '' : 's'}`}
                          className={clsx('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium', c.unread ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600')}>
                          <ChatCircleIcon size={11} />{c.unread || c.n}
                        </span>
                      ) : null}
                      {c?.reminder && cat !== 'PERFECT' && (
                        <span title={`Reminder sent ${fmtDateTime(c.reminder)}`} className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-amber-800"><BellRingingIcon size={11} /></span>
                      )}
                      {c?.agreed && cat !== 'PERFECT' && <Badge color="green">Verdict Agreed</Badge>}
                    </div>
                  </td>
                  {side(right)}
                  <td className={clsx(TD, 'whitespace-nowrap text-right tabular-nums text-slate-800')} title={Math.abs(diff) < 0.005 ? 'Both sides agree' : diff > 0 ? 'More debit than credit' : 'More credit than debit'}>{fmtAmt(Math.abs(diff) < 0.005 ? 0 : diff)}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {shown.length > 0 && <div className="mt-2 text-right text-xs text-slate-500">{shown.length > 400 ? `Showing the first 400 of ${shown.length} – narrow the filters or export to Excel.` : `${shown.length} item${shown.length === 1 ? '' : 's'}`}</div>}
      <Dialog open={!!bulk} onClose={() => setBulk(null)} fullWidth maxWidth="sm">
        <DialogTitle onClose={() => setBulk(null)}>
          {bulk === 'ACCEPT' ? `Accept ${plural(picked.length, 'match')}?` : bulk === 'UNMATCH' ? `${cat === 'SUGGESTED' ? 'Reject' : 'Unmatch'} ${plural(unmatchable.length, 'item')}?` : `Send a reminder on ${plural(picked.length, 'item')}`}
        </DialogTitle>
        <DialogContent>
          {bulk === 'ACCEPT' && <Typography variant="body2">The selected suggestions move to Perfectly matched and stay matched on future runs.</Typography>}
          {bulk === 'UNMATCH' && <Typography variant="body2">Both sides of each item move to Not matched and are kept apart on future runs.{unmatchable.length < picked.length ? ` ${plural(picked.length - unmatchable.length, 'item')} with an entry on one side only will be skipped.` : ''}</Typography>}
          {bulk === 'REMIND' && (
            <Stack sx={{ gap: 1.5, pt: 0.5 }}>
              <Select value={remTo} onChange={setRemTo} disabled={busy} options={[{ value: 'BOTH', label: 'Remind both companies' }, { value: a, label: `Remind ${companyLabel(a)}` }, { value: b, label: `Remind ${companyLabel(b)}` }]} />
              <Input value={remNote} onChange={(e) => setRemNote((e.target as HTMLInputElement).value)} placeholder="Add a note (optional)" />
              <Typography variant="body2" color="text.secondary">Each item gets its own reminder in its discussion and moves to the top of the list for the companies reminded.</Typography>
            </Stack>
          )}
          {msg && <Alert severity="error" sx={{ mt: 1 }}>{msg}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button size="sm" variant="ghost" onClick={() => setBulk(null)} disabled={busy}>Cancel</Button>
          <Button size="sm" onClick={runBulk} disabled={busy}>{busy ? 'Working…' : bulk === 'ACCEPT' ? 'Accept' : bulk === 'UNMATCH' ? (cat === 'SUGGESTED' ? 'Reject' : 'Unmatch') : 'Send reminders'}</Button>
        </DialogActions>
      </Dialog>
      <MatchDialog
        g={g0 ?? null} cls={openG?.cls ?? null} records={data.records} a={a} b={b} user={user} asOf={data.run.asOfDate} threads={threads} onThreadsChange={onThreadsChange}
        onClose={() => setOpenG(null)} onPosted={onToast}
        actions={canDecide && g0 ? {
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
  if (!entries.length) return <Empty>No manual entries yet. Open an item under Not matched and choose a fix to post one.</Empty>;
  const canUndo = (j: any) => j.status === 'POSTED' && user.role === 'SPECIALIST' && user.companyCode === j.companyCode;
  async function undo() {
    setBusy(true); setErr('');
    try { await api(`/api/journal-entries/${open.id}`, { method: 'DELETE' }); setOpen(null); onChange(`Manual entry ${open.id.split('-')[1]} undone – the item is open again`); }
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
            Manual entry {open.id.split('-')[1]}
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
  const [open, setOpen] = useState<any>(null);
  const side = (cc: string) => data.openItems.filter((r: any) => r.companyCode === cc).sort((x: any, y: any) => (x.postingDate ?? '').localeCompare(y.postingDate ?? ''));
  const col = (cc: string) => (
    <div>
      <div className="mb-1 text-sm font-semibold text-navy-800">{companyLabel(cc)} – open AR / AP with {cc === a ? b : a}</div>
      <Table className="max-h-[600px] rounded border border-slate-200">
        <thead><tr><th className={th}>Document</th><th className={th}>Date</th><th className={th}>Reference</th><th className={th}>Text</th><th className={clsx(th, 'text-right')}>Amount</th></tr></thead>
        <tbody>{side(cc).map((r: any) => (
          // the full text wraps onto the next lines; clicking a row opens the document as loaded from its source file
          <tr key={r.id} className="cursor-pointer hover:bg-slate-50" title="Show the source document" onClick={() => setOpen(r)}>
            <td className={clsx(td, 'whitespace-nowrap')}><span className="text-slate-400">{r.dataType} {r.docType}</span> {r.docNo}</td><td className={clsx(td, 'whitespace-nowrap')}>{fmtDate(r.postingDate)}</td>
            <td className={clsx(td, 'whitespace-nowrap')}>{r.reference}</td><td className={clsx(td, 'min-w-[100px] whitespace-normal break-words')}>{r.itemText}</td>
            <td className={clsx(td, 'whitespace-nowrap text-right')}><Amt v={shownAmount(r)} /> <span className="text-slate-400">{r.docCurrency}</span></td>
          </tr>
        ))}</tbody>
      </Table>
    </div>
  );
  return <>
    <div className="grid grid-cols-2 gap-4">{col(a)}{col(b)}</div>
    <SourceDocDialog recordId={open?.id ?? null} dataType={open?.dataType} onClose={() => setOpen(null)} />
  </>;
}

