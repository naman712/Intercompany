'use client';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Checkbox, CircularProgress, Stack, TextField, Typography } from '@neofloai/atoms';
import { ArrowLeftIcon } from '@neofloai/atoms/icons';
import { Button, Select, api } from './ui';
import { companyLabel } from '@/lib/labels';
import { fmtAmt } from '@/lib/format';
import type { HeaderUser } from './AppShell';
import { DateInput } from './DateInput';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type JeKind = 'MISSING' | 'DIFFERENCE' | 'REVERSAL';
interface Line { account: string; name: string; debit: number; credit: number; note?: string }
interface Preview { kind: JeKind; companyCode: string; currency: string; amount: number; narration: string; postingDate: string; blocks: { title: string; currency: string; lines: Line[] }[]; resolves: boolean; warnings: string[] }

export const KIND_TITLE: Record<JeKind, string> = { MISSING: 'Create the missing entry', DIFFERENCE: 'Post a difference entry', REVERSAL: 'Reverse and re-post' };

const refOf = (r: any) => r.invoiceNoLegal ?? r.reference ?? r.docNo;
const isBuyerSide = (r: any) => r.dataType === 'PURCHASE' || r.dataType === 'AP' || (r.dataType === 'GL' && String(r.glAccount ?? '').startsWith('2'));

/** Which company a fix should be posted in, before the user changes it. */
export function defaultCompany(kind: JeKind, left: any[], right: any[], a: string, b: string): string {
  if (kind === 'MISSING') return left.length ? b : a;
  if (kind === 'REVERSAL') {
    const wrongPartner = (rs: any[], other: string) => rs.some((r) => r.partnerCode !== other);
    if (wrongPartner(right, a) && !wrongPartner(left, b)) return b;
    if (wrongPartner(left, b) && !wrongPartner(right, a)) return a;
  }
  if (right.some(isBuyerSide)) return b;
  if (left.some(isBuyerSide)) return a;
  return b;
}

function defaultNarration(kind: JeKind, g: any, src: any[], target: string, other: string, reason: string) {
  const ref = src[0] ? refOf(src[0]) : '';
  if (kind === 'MISSING') return `Book ${other} document ${ref} not recorded in ${target}`;
  if (kind === 'DIFFERENCE') return `Align ${ref} with ${other} – ${reason.toLowerCase()}`;
  return g.reasonCode === 'DUPLICATE_POSTING' ? `Reverse duplicate posting of ${ref}` : `Reverse ${ref} (${reason.toLowerCase()}) and re-post to ${other}`;
}

/** Manual entry in the house style: one block per entry, Dr/Cr columns, navy header band. */
export function JournalTable({ blocks }: { blocks: Preview['blocks'] }) {
  return (
    <div className="overflow-hidden rounded border border-slate-200">
      <table className="w-full table-fixed border-collapse text-xs">
        <thead>
          <tr className="bg-navy-800 text-left text-white">
            <th className="px-2 py-1.5 font-semibold">Account</th>
            <th className="w-28 px-2 py-1.5 text-right font-semibold">Debit</th>
            <th className="w-28 px-2 py-1.5 text-right font-semibold">Credit</th>
          </tr>
        </thead>
        {blocks.map((b, i) => (
          <tbody key={i} className={i ? 'border-t-2 border-slate-300' : ''}>
            <tr><td colSpan={3} className="bg-slate-50 px-2 py-1 font-medium text-slate-700">{b.title} <span className="font-normal text-slate-500">· {b.currency}</span></td></tr>
            {b.lines.map((l, j) => (
              <tr key={j} className="border-t border-slate-100">
                <td className={l.credit ? 'py-1 pl-8 pr-2' : 'px-2 py-1'}>
                  <div>{l.name}</div>
                  {l.note && <div className="text-[10px] text-slate-500">{l.note}</div>}
                </td>
                <td className="px-2 py-1 text-right font-mono tabular-nums">{l.debit ? fmtAmt(l.debit) : ''}</td>
                <td className="px-2 py-1 text-right font-mono tabular-nums">{l.credit ? fmtAmt(l.credit) : ''}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export function JournalForm({ kind, preferCompany, g, records, a, b, user, asOf, reasonLabel, onBack, onPosted }: {
  kind: JeKind; preferCompany?: string; g: any; records: Record<string, any>; a: string; b: string; user: HeaderUser; asOf: string; reasonLabel: string;
  onBack: () => void; onPosted: (msg: string) => void;
}) {
  const recs = g.items.map((it: any) => records[it.recordId]).filter(Boolean);
  const left = recs.filter((r: any) => r.companyCode === a), right = recs.filter((r: any) => r.companyCode === b);
  const [company, setCompany] = useState(() => {
    if (preferCompany) return preferCompany;
    const d = defaultCompany(kind, left, right, a, b);
    // a specialist can only post in their own books – start there when the fix allows it
    if (user.role === 'SPECIALIST' && kind !== 'MISSING' && (user.companyCode === a || user.companyCode === b)) return user.companyCode!;
    return d;
  });
  const other = company === a ? b : a;
  const mine = recs.filter((r: any) => r.companyCode === company), theirs = recs.filter((r: any) => r.companyCode === other);
  const [date, setDate] = useState(asOf);
  const [narration, setNarration] = useState(() => defaultNarration(kind, g, kind === 'MISSING' ? theirs : mine, company, other, reasonLabel));
  const [amount, setAmount] = useState('');
  const [reverseIds, setReverseIds] = useState<string[]>(() => mine.map((r: any) => r.id));
  const [repost, setRepost] = useState(g.reasonCode !== 'DUPLICATE_POSTING');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { setReverseIds(recs.filter((r: any) => r.companyCode === company).map((r: any) => r.id)); setAmount(''); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [company]);

  const blocked = user.role !== 'SPECIALIST' || user.companyCode !== company;
  const amountEditable = kind === 'DIFFERENCE' || (kind === 'MISSING' && theirs.length === 1);
  const body = useMemo(() => ({
    groupId: g.id, kind, companyCode: company, postingDate: date, narration,
    ...(amountEditable && amount.trim() !== '' && !Number.isNaN(Number(amount)) ? { amount: Number(amount) } : {}),
    ...(kind === 'REVERSAL' ? { reverseIds, repost } : {}),
  }), [g.id, kind, company, date, narration, amount, amountEditable, reverseIds, repost]);

  useEffect(() => {
    if (blocked) { setPreview(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api<{ preview: Preview }>('/api/journal-entries', { method: 'POST', json: { ...body, dryRun: true } })
        .then((d) => { if (live) { setPreview(d.preview); setErr(''); if (amount === '' && amountEditable) setAmount(String(Math.abs(d.preview.amount))); } })
        .catch((e) => live && (setPreview(null), setErr((e as Error).message)));
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, blocked]);

  async function post() {
    setBusy(true); setErr('');
    try {
      const r = await api<{ id: string; docNo: string; resolves: boolean }>('/api/journal-entries', { method: 'POST', json: body });
      onPosted(`Manual entry ${r.docNo} posted in ${companyLabel(company)}${r.resolves ? ' – item matched' : ''}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const companyOptions = (kind === 'MISSING' ? [company] : [a, b]).map((c) => ({
    value: c, label: companyLabel(c), disabled: kind !== 'MISSING' && !recs.some((r: any) => r.companyCode === c),
  }));

  return (
    <Stack sx={{ gap: 2.5 }}>
      <Box><Button size="sm" variant="ghost" onClick={onBack}><ArrowLeftIcon size={14} /> Back to item</Button></Box>

      <Stack direction="row" sx={{ gap: 2, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Box>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>Post in the books of</Typography>
          <Select value={company} onChange={setCompany} options={companyOptions} disabled={kind === 'MISSING' || busy} />
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>Posting date</Typography>
          <DateInput value={date} onChange={setDate} disabled={busy} className="h-10 w-40" />
        </Box>
        {amountEditable && (
          <TextField label={`Amount (${preview?.currency ?? (kind === 'MISSING' ? theirs[0]?.docCurrency : mine[0]?.docCurrency) ?? ''})`} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} disabled={busy} />
        )}
      </Stack>
      <TextField label="What is this entry for?" fullWidth value={narration} onChange={(e) => setNarration(e.target.value)} disabled={busy} />

      {kind === 'REVERSAL' && (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>Entries to reverse in {companyLabel(company)}</Typography>
          {mine.map((r: any) => (
            <Stack key={r.id} direction="row" sx={{ alignItems: 'center', gap: 1 }}>
              <Checkbox checked={reverseIds.includes(r.id)} onChange={(e) => setReverseIds((ids) => (e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id)))} disabled={busy} />
              <Typography variant="body2">{r.dataType} {r.docType ?? ''} {r.docNo} · {refOf(r)} · partner {r.partnerCode || '—'}{r.vendorNo ? ` · vendor ${r.vendorNo}` : ''} · {fmtAmt(r.amountDc)} {r.docCurrency}</Typography>
            </Stack>
          ))}
          <Stack direction="row" sx={{ alignItems: 'center', gap: 1, mt: 1 }}>
            <Checkbox checked={repost} onChange={(e) => setRepost(e.target.checked)} disabled={busy || !theirs.length} />
            <Typography variant="body2">Re-post it correctly against {companyLabel(other)}, matching {other}’s document</Typography>
          </Stack>
        </Box>
      )}

      {blocked ? (
        <Alert severity="info">
          {user.role !== 'SPECIALIST' ? 'Only the two companies’ specialists post entries.' : `Only ${companyLabel(company)}’s team can post in its books. Agree the fix in the discussion and they will post it.`}
        </Alert>
      ) : (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>Manual entry</Typography>
          {preview ? <JournalTable blocks={preview.blocks} /> : !err && <Stack sx={{ alignItems: 'center', py: 3 }}><CircularProgress size={22} /></Stack>}
        </Box>
      )}
      {preview?.warnings.map((w) => <Alert key={w} severity="warning">{w}</Alert>)}
      {preview && !preview.warnings.length && (preview.resolves
        ? <Alert severity="success">After posting, the two companies agree and this item moves to Perfectly matched.</Alert>
        : <Alert severity="info">The wrong entry is reversed. The other company’s document stays open until it is matched.</Alert>)}
      {err && <Alert severity="error">{err}</Alert>}

      <Stack direction="row" sx={{ justifyContent: 'flex-end', gap: 0.5 }}>
        <Button size="sm" variant="ghost" onClick={onBack} disabled={busy}>Cancel</Button>
        <Button size="sm" onClick={post} disabled={busy || blocked || !preview || !narration.trim() || (kind === 'REVERSAL' && !reverseIds.length)}>
          {busy ? 'Posting…' : preview?.resolves ? 'Post entry and match' : 'Post entry'}
        </Button>
      </Stack>
    </Stack>
  );
}
