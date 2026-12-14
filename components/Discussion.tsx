'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Alert, Box, Stack, TextField, Typography } from '@neofloai/atoms';
import { BellRingingIcon, ChatsCircleIcon, GavelIcon, PaperclipIcon, XIcon } from '@neofloai/atoms/icons';
import { Button, Select, api } from './ui';
import { companyLabel } from '@/lib/labels';
import { fmtDateTime } from '@/lib/format';
import type { HeaderUser } from './AppShell';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Attachment { fileId: string; fileName: string; size: number }
export interface Thread { id: string; recordIds: string[]; unread: number; messages: any[] }
type Action = 'CREATE' | 'REVERSE' | 'DIFFERENCE' | 'ACCEPT' | 'NO_ACTION';

export const verdictText = (action: Action, company: string | null) => ({
  CREATE: `${companyLabel(company ?? '')} creates the missing entry`,
  REVERSE: `${companyLabel(company ?? '')} reverses its entry and re-posts it correctly`,
  DIFFERENCE: `${companyLabel(company ?? '')} posts a difference entry`,
  ACCEPT: 'Accept the match as it is',
  NO_ACTION: 'No entry needed – clears next period',
}[action]);

/** Conversations that concern any of these documents. */
export function threadsFor(threads: Thread[], recordIds: string[]) {
  const want = new Set(recordIds);
  return threads.filter((t) => t.recordIds.some((id) => want.has(id)));
}

/** Where the two companies stand: each company's latest verdict, and whether they agree. */
export function verdictState(msgs: any[], a: string, b: string) {
  const latest: Record<string, any> = {};
  for (const m of msgs) if (m.kind === 'VERDICT' && m.companyCode) latest[m.companyCode] = m;
  const va = latest[a], vb = latest[b];
  const same = (x: any, y: any) => x && y && x.verdict.action === y.verdict.action && (x.verdict.company ?? '') === (y.verdict.company ?? '');
  return { va, vb, agreed: same(va, vb) ? va.verdict as { action: Action; company: string | null } : null };
}

const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function Files({ files }: { files: Attachment[] }) {
  if (!files?.length) return null;
  return (
    <div className="mt-1 flex flex-col gap-0.5">
      {files.map((f) => (
        <a key={f.fileId} href={`/api/discussions/attachments/${f.fileId}`} className="inline-flex items-center gap-1 text-[11px] underline" onClick={(e) => e.stopPropagation()}>
          <PaperclipIcon size={12} /> {f.fileName} <span className="opacity-70">({fmtSize(f.size)})</span>
        </a>
      ))}
    </div>
  );
}

function Message({ m, me }: { m: any; me: HeaderUser & { id?: string } }) {
  const who = `${m.authorName}${m.companyCode ? ` · ${companyLabel(m.companyCode)}` : m.authorRole === 'CONTROLLER' ? ' · Group' : ''}`;
  if (m.kind === 'EVENT') return <div className="my-1 text-center text-[11px] text-slate-500">{m.body} · {fmtDateTime(m.createdAt)}</div>;
  if (m.kind === 'REMINDER') return (
    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
      <div className="flex items-center gap-1 font-semibold text-amber-800"><BellRingingIcon size={14} /> Reminder to {m.toCompany ? companyLabel(m.toCompany) : 'both companies'}</div>
      <div className="mt-0.5 whitespace-pre-wrap text-slate-700">{m.body}</div>
      <div className="mt-0.5 text-[10px] text-slate-500">{who} · {fmtDateTime(m.createdAt)}</div>
    </div>
  );
  if (m.kind === 'VERDICT') return (
    <div className="rounded-md border border-navy-100 bg-navy-50 px-3 py-2 text-xs">
      <div className="flex items-center gap-1 font-semibold text-navy-800"><GavelIcon size={14} /> Verdict: {verdictText(m.verdict.action, m.verdict.company)}</div>
      {m.body && <div className="mt-0.5 whitespace-pre-wrap text-slate-700">{m.body}</div>}
      <Files files={m.attachments} />
      <div className="mt-0.5 text-[10px] text-slate-500">{who} · {fmtDateTime(m.createdAt)}</div>
    </div>
  );
  const mine = m.authorId === me.id;
  return (
    <div className={clsx('flex flex-col', mine ? 'items-end' : 'items-start')}>
      <div className={clsx('max-w-[88%] rounded-lg px-3 py-1.5 text-xs', mine ? 'bg-navy-700 text-white' : 'bg-slate-100 text-slate-800')}>
        {m.body && <div className="whitespace-pre-wrap">{m.body}</div>}
        <Files files={m.attachments} />
      </div>
      <div className="mt-0.5 text-[10px] text-slate-500">{mine ? 'You' : who} · {fmtDateTime(m.createdAt)}</div>
    </div>
  );
}

/** Chat between the two companies about one item, their final verdicts, and the controller's reminders. */
export function Discussion({ a, b, missingIn = null, recordIds, threads, user, onChange }: {
  a: string; b: string; missingIn?: string | null; recordIds: string[]; threads: Thread[]; user: HeaderUser & { id?: string }; onChange: () => void;
}) {
  const mine = useMemo(() => threadsFor(threads, recordIds), [threads, recordIds]);
  const msgs = useMemo(() => mine.flatMap((t) => t.messages).sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt))), [mine]);
  const { va, vb, agreed } = verdictState(msgs, a, b);
  const party = user.role === 'SPECIALIST' && (user.companyCode === a || user.companyCode === b);
  const controller = user.role === 'CONTROLLER';
  const other = user.companyCode === a ? b : a;
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [mode, setMode] = useState<'chat' | 'verdict'>('chat');
  const [action, setAction] = useState('');
  const [to, setTo] = useState('BOTH');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // opening the item marks its conversation as read
  useEffect(() => {
    const ids = mine.filter((t) => t.unread > 0).map((t) => t.id);
    if (ids.length) api('/api/discussions/read', { method: 'POST', json: { ids } }).then(onChange).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine.map((t) => `${t.id}:${t.unread}`).join()]);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [msgs.length]);

  const actions: { value: string; label: string }[] = [
    { value: '', label: 'Choose the verdict…' },
    // a document missing in one company: that company books it, or the other reverses it if it was booked by mistake
    ...(missingIn ? [{ value: `CREATE:${missingIn}`, label: verdictText('CREATE', missingIn) }, { value: `REVERSE:${missingIn === a ? b : a}`, label: verdictText('REVERSE', missingIn === a ? b : a) }] : [a, b].flatMap((c) => [
      { value: `CREATE:${c}`, label: verdictText('CREATE', c) },
      { value: `REVERSE:${c}`, label: verdictText('REVERSE', c) },
      { value: `DIFFERENCE:${c}`, label: verdictText('DIFFERENCE', c) },
    ])),
    { value: 'ACCEPT:', label: verdictText('ACCEPT', null) },
    { value: 'NO_ACTION:', label: verdictText('NO_ACTION', null) },
  ];

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true); setErr('');
    try {
      for (const f of Array.from(list)) {
        const fd = new FormData(); fd.append('file', f);
        const r = await fetch('/api/discussions/attachments', { method: 'POST', body: fd });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? 'Upload failed');
        setFiles((x) => [...x, d]);
      }
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function send(kind: 'MESSAGE' | 'VERDICT' | 'REMINDER') {
    setBusy(true); setErr('');
    try {
      const [act, comp] = action.split(':');
      await api('/api/discussions', {
        method: 'POST', json: {
          a, b, recordIds, kind, body: text, attachments: files,
          ...(kind === 'VERDICT' ? { verdict: { action: act, company: comp || null } } : {}),
          ...(kind === 'REMINDER' ? { toCompany: to === 'BOTH' ? null : to } : {}),
        },
      });
      setText(''); setFiles([]); setAction(''); setMode('chat');
      onChange();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  const vLine = (c: string, v: any) => (
    <div className="flex gap-1"><span className="w-24 shrink-0 text-slate-500">{companyLabel(c)}</span>
      <span className={v ? 'text-slate-800' : 'italic text-slate-400'}>{v ? verdictText(v.verdict.action, v.verdict.company) : 'no verdict yet'}</span></div>
  );

  return (
    <Stack sx={{ height: '100%', minHeight: 420, gap: 1.5 }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
        <ChatsCircleIcon size={18} />
        <Typography variant="body2" sx={{ fontWeight: 600 }}>Discussion · {companyLabel(a)} ↔ {companyLabel(b)}</Typography>
      </Stack>

      <Box className={clsx('rounded-md border px-3 py-2 text-xs', agreed ? 'border-emerald-200 bg-emerald-50' : va || vb ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50')}>
        <div className="mb-1 font-semibold text-slate-700">Final verdict</div>
        {vLine(a, va)}{vLine(b, vb)}
        <div className={clsx('mt-1 font-medium', agreed ? 'text-emerald-700' : 'text-slate-600')}>
          {agreed ? `Agreed: ${verdictText(agreed.action, agreed.company)}.` : va && vb ? 'The verdicts differ – keep discussing.' : va || vb ? `Waiting for ${companyLabel(va ? b : a)} to agree.` : 'Discuss the item, then each company records its verdict.'}
        </div>
      </Box>

      <div ref={list} className="flex min-h-[160px] flex-1 flex-col gap-2 overflow-y-auto rounded-md border border-slate-200 bg-white p-2" style={{ maxHeight: 340 }}>
        {msgs.length ? msgs.map((m) => <Message key={m.id} m={m} me={user} />)
          : <div className="m-auto text-center text-xs text-slate-400">No messages yet.{party ? ` Start the conversation with ${companyLabel(other)}.` : ''}</div>}
      </div>

      {err && <Alert severity="error">{err}</Alert>}

      {party && (
        <Stack sx={{ gap: 1 }}>
          <div className="flex gap-1 text-xs">
            {(['chat', 'verdict'] as const).map((k) => (
              <button key={k} type="button" onClick={() => setMode(k)} className={clsx('rounded-full border px-3 py-1', mode === k ? 'border-navy-600 bg-navy-50 text-navy-800' : 'border-slate-200 text-slate-600')}>
                {k === 'chat' ? 'Message' : 'Final verdict'}
              </button>
            ))}
          </div>
          {mode === 'verdict' && <Select value={action} onChange={setAction} options={actions} disabled={busy} />}
          <TextField multiline minRows={2} maxRows={6} fullWidth value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
            placeholder={mode === 'chat' ? `Message ${companyLabel(other)}…` : 'Why? (optional)'}
            onKeyDown={(e) => { if (mode === 'chat' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send('MESSAGE'); } }} />
          {files.length > 0 && (
            <div className="flex flex-wrap gap-1">{files.map((f) => (
              <span key={f.fileId} className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px]">
                <PaperclipIcon size={12} />{f.fileName}
                <button type="button" aria-label={`Remove ${f.fileName}`} onClick={() => setFiles((x) => x.filter((y) => y.fileId !== f.fileId))}><XIcon size={11} /></button>
              </span>
            ))}</div>
          )}
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => fileInput.current?.click()}><PaperclipIcon size={14} /> Attach</Button>
            {mode === 'chat'
              ? <Button size="sm" disabled={busy || (!text.trim() && !files.length)} onClick={() => send('MESSAGE')}>Send</Button>
              : <Button size="sm" disabled={busy || !action} onClick={() => send('VERDICT')}>Record verdict</Button>}
          </Stack>
        </Stack>
      )}

      {controller && (
        <Stack sx={{ gap: 1 }}>
          <Typography variant="caption" color="text.secondary">As Group Controller you can remind the companies to resolve this item.</Typography>
          <Select value={to} onChange={setTo} disabled={busy} options={[{ value: 'BOTH', label: 'Remind both companies' }, { value: a, label: `Remind ${companyLabel(a)}` }, { value: b, label: `Remind ${companyLabel(b)}` }]} />
          <TextField multiline minRows={2} fullWidth value={text} onChange={(e) => setText(e.target.value)} disabled={busy} placeholder="Add a note (optional)" />
          <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
            <Button size="sm" disabled={busy} onClick={() => send('REMINDER')}><BellRingingIcon size={14} /> Send reminder</Button>
          </Stack>
        </Stack>
      )}

      {!party && !controller && <Typography variant="caption" color="text.secondary">Read-only.</Typography>}
    </Stack>
  );
}
