'use client';
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Alert, Box, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@neofloai/atoms';
import { ArrowLeftIcon, CheckCircleIcon, InfoIcon, WarningCircleIcon } from '@neofloai/atoms/icons';
import { Amt, Badge, Button, Select } from './ui';
import { SourceDocView, sourceDocTitle } from './SourceDoc';
import { JournalForm, KIND_TITLE, type JeKind } from './JournalForm';
import { Discussion, threadsFor, verdictState, verdictText, type Thread } from './Discussion';
import type { HeaderUser } from './AppShell';
import { gapLabel, suggestionWhy, type Classified, type Gap } from '@/lib/reco/categories';
import { companyLabel, STREAM_LABEL } from '@/lib/labels';
import { REASON_LABEL } from '@/lib/reco/model';
import { fmtAmt, fmtDate, shownAmount } from '@/lib/format';

/** Plain-English description of each matching rule. */
const RULE_TEXT: Record<string, string> = {
  P1: 'The buyer’s reference is exactly the seller’s invoice number, and the amounts are equal.',
  P2: 'The reference matches the seller’s invoice number once spaces, dashes, case and leading zeros are ignored.',
  P3: 'The seller’s invoice number was found inside the buyer’s assignment field or line text.',
  P4: 'The buyer’s reference is the seller’s customer PO number.',
  P5: 'The reference is one character away from the seller’s invoice number (a typo), and the amounts are equal.',
  P6: 'The reference matches, but the amounts are different.',
  P7: 'One buyer entry equals the exact total of several seller invoices.',
  P8: 'One seller invoice was booked by the buyer as several entries that add up to it.',
  P9: 'The buyer booked the same invoice a second time.',
  P10: 'The reference matches, but the buyer booked it in a different currency. Compared in USD.',
  P11: 'No reference matched, but the amount and currency are the same and the dates are within 20 days.',
  P12: 'Reference and amount match, but the buyer booked it against the wrong vendor or trading partner.',
  U: 'No matching document was found on the other side.',
  C1: 'The payment matches the invoice amount (gross, net or net of withholding tax).',
  C2: 'Cash was received but not applied to an invoice, or withholding tax is still to be certified.',
  C3: 'The payment is in transit, short, or over the invoice amount.',
  C4: 'Cash was received with no invoice applied to it.',
  L1: 'Loan drawdowns and repayments are compared per loan.',
  L2: 'Monthly interest accruals are compared per loan and month.',
  R1: 'The recharge number was found on the other side with the same amount and currency.',
  R2: 'One entry on the receiving side equals two or three recharges together.',
  R3: 'The same recharge was booked twice.',
  R4: 'Same amount, but booked with the opposite sign.',
  R5: 'The recharge number matches, but the amounts are different.',
  R6: 'The recharge number matches, but it was booked in a different currency.',
  R7: 'No number to match on; matched by amount, currency and date.',
  R8: 'Booked without a trading partner, or with the wrong one.',
  S1: 'An intercompany current-account settlement, matched on reference and amount.',
  MANUAL: 'Matched by hand by a user.',
};

const CARD_TEXT = (c: string, a: string, b: string) => {
  const [x, y] = c.split(':');
  const n = (v: string) => (v === 'N' || v === 'M' ? 'several' : v);
  return `${n(x)} document${x === '1' ? '' : 's'} in ${a} ↔ ${n(y)} in ${b}`;
};

const norm = (s?: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
const refOf = (r: any) => r.invoiceNoLegal ?? r.reference ?? r.docNo;
const days = (x?: string | null, y?: string | null) => (x && y ? Math.round(Math.abs(Date.parse(x) - Date.parse(y)) / 86400000) : null);

type Check = { label: string; ok: boolean | null; detail: React.ReactNode };

function buildChecks(left: any[], right: any[], a: string, b: string, g: any): Check[] {
  if (!left.length || !right.length) {
    const missing = !left.length ? a : b;
    // a duplicate: the other company's document is already matched to the first booking, so it is not shown again
    if (g.reasonCode === 'DUPLICATE_POSTING') return [{ label: 'Counterpart', ok: false, detail: `${companyLabel(missing)}’s document is already matched to the first booking (see Perfectly matched). This second booking has no counterpart.` }];
    return [{ label: 'Counterpart', ok: false, detail: `No matching document found in ${companyLabel(missing)}’s books.` }];
  }
  const checks: Check[] = [];
  // Reference
  const refs = left.map(refOf).filter(Boolean) as string[];
  const fields = right.flatMap((r) => [r.reference, r.invoiceNoLegal, r.refInvoiceNo, r.assignment, r.itemText, r.headerText, r.poNumber]).filter(Boolean) as string[];
  const exact = refs.some((x) => fields.includes(x));
  const clean = !exact && refs.some((x) => fields.some((f) => norm(f) === norm(x)));
  const inText = !exact && !clean && refs.some((x) => norm(x).length > 3 && fields.some((f) => norm(f).includes(norm(x))));
  const po = left.map((r) => r.poNumber).filter(Boolean) as string[];
  const poHit = !exact && !clean && !inText && po.some((p) => fields.some((f) => norm(f).includes(norm(p))));
  checks.push({
    label: 'Reference',
    ok: exact || clean || inText || poHit ? true : g.ruleId === 'P5' ? true : null,
    detail: exact ? `Same reference on both sides (${refs[0]}).`
      : clean ? 'Same reference once spaces, dashes and leading zeros are ignored.'
      : inText ? `${a}’s invoice number appears in ${b}’s assignment or text.`
      : poHit ? `${b} quoted ${a}’s customer PO number.`
      : g.ruleId === 'P5' ? 'Reference differs by one character (typo).'
      : 'Not matched on reference.',
  });
  // Amount
  const sum = (rs: any[]) => rs.reduce((s, r) => s + Math.abs(r.amountDc), 0);
  const sa = sum(left), sb = sum(right);
  const ccyA = [...new Set(left.map((r) => r.docCurrency))].join('/'), ccyB = [...new Set(right.map((r) => r.docCurrency))].join('/');
  const sameCcy = ccyA === ccyB;
  const amtOk = Math.abs(g.differenceDc) < 0.01 && Math.abs(g.differenceGc) < 0.01;
  checks.push({
    label: 'Amount',
    ok: amtOk,
    detail: <>{fmtAmt(sa)} {ccyA} vs {fmtAmt(sb)} {ccyB}{amtOk ? ' – equal.' : <> – difference <Amt v={sameCcy ? g.differenceDc : g.differenceGc} /> {sameCcy ? g.currency : 'USD'}.</>}</>,
  });
  checks.push({ label: 'Currency', ok: sameCcy, detail: sameCcy ? `Both in ${ccyA}.` : `${a} in ${ccyA}, ${b} in ${ccyB}.` });
  // Date
  const gaps = left.flatMap((l) => right.map((r) => days(l.postingDate, r.postingDate))).filter((x): x is number => x !== null);
  if (gaps.length) {
    const gap = Math.max(...gaps);
    checks.push({ label: 'Dates', ok: gap <= 20, detail: gap === 0 ? 'Posted on the same day.' : `Posted ${gap} day${gap === 1 ? '' : 's'} apart.` });
  }
  // Trading partner
  const tpOk = left.every((r) => !r.partnerCode || r.partnerCode === b) && right.every((r) => r.partnerCode === a);
  const bad = right.find((r) => r.partnerCode !== a);
  checks.push({
    label: 'Trading partner',
    ok: tpOk,
    detail: tpOk ? `Each side names the other as trading partner.` : `${b} booked it with trading partner ${bad?.partnerCode || 'blank'}${bad?.vendorNo ? ` (vendor ${bad.vendorNo}${bad.vendorName ? ` ${bad.vendorName}` : ''})` : ''}.`,
  });
  return checks;
}

function CheckRow({ c }: { c: Check }) {
  const Icon = c.ok === true ? CheckCircleIcon : c.ok === false ? WarningCircleIcon : InfoIcon;
  return (
    <Stack direction="row" sx={{ gap: 1.25, py: 0.75, borderBottom: 1, borderColor: 'divider', alignItems: 'flex-start' }}>
      <Box sx={{ color: c.ok === true ? 'success.main' : c.ok === false ? 'error.main' : 'text.secondary', pt: '2px' }}><Icon size={16} weight="fill" /></Box>
      <Typography variant="body2" sx={{ fontWeight: 600, width: 120, flexShrink: 0 }}>{c.label}</Typography>
      <Typography variant="body2" color="text.secondary">{c.detail}</Typography>
    </Stack>
  );
}

function DocTable({ title, recs, onOpen }: { title: string; recs: any[]; onOpen: (id: string) => void }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>{title}</Typography>
      {!recs.length ? <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>No document</Typography> : (
        <Stack sx={{ gap: 1 }}>
          {recs.map((r) => (
            <Box
              key={r.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpen(r.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(r.id); } }}
              sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.25, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: 2, outlineColor: 'primary.main' } }}
            >
              <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.dataType} {r.docType ?? ''} {r.docNo}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}><Amt v={shownAmount(r)} /> {r.docCurrency}</Typography>
              </Stack>
              <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25, m: 0, mt: 0.75 }}>
                {[
                  ['Posting date', fmtDate(r.postingDate)],
                  ['Reference', refOf(r)],
                  r.assignment && ['Assignment', r.assignment],
                  r.poNumber && ['PO', r.poNumber],
                  ['Trading partner', r.partnerCode || '—'],
                  r.vendorNo && ['Vendor', `${r.vendorNo}${r.vendorName ? ` · ${r.vendorName}` : ''}`],
                  r.customerNo && ['Customer', r.customerNo],
                  r.itemText && ['Text', r.itemText],
                ].filter(Boolean).map((row) => {
                  const [k, v] = row as [string, string];
                  return (
                    <Box key={k} sx={{ display: 'contents' }}>
                      <Typography component="dt" variant="caption" color="text.secondary">{k}</Typography>
                      <Typography component="dd" variant="caption" sx={{ m: 0, wordBreak: 'break-word' }}>{v}</Typography>
                    </Box>
                  );
                })}
              </Box>
              <Typography variant="caption" color="primary" sx={{ display: 'block', mt: 0.75 }}>View full document →</Typography>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

export interface MatchActions { busy: boolean; onUnmatch: () => void; onAccept: () => void; onReason: (reasonCode: string) => void }

const GAP_TEXT: Record<Gap, (a: string, b: string) => string> = {
  ONLY_A: (a, b) => `${companyLabel(a)} booked this, but ${companyLabel(b)} has no matching entry.`,
  ONLY_B: (a, b) => `${companyLabel(b)} booked this, but ${companyLabel(a)} has no matching entry.`,
  AMOUNT: () => 'Both companies booked it, but the amounts do not agree.',
  WRONG_BOOKING: () => 'It was booked, but against the wrong partner, vendor or currency, or booked twice.',
};

/** Pop-up for one item: both sides, why they were (or were not) matched, and the fixes. */
export function MatchDialog({ g, cls, records, a, b, user, asOf, actions, threads, onThreadsChange, onPosted, onClose }: {
  g: any | null; cls: Classified | null; records: Record<string, any>; a: string; b: string; user: HeaderUser & { id?: string }; asOf: string;
  actions?: MatchActions; threads: Thread[]; onThreadsChange: () => void; onPosted: (msg: string) => void; onClose: () => void;
}) {
  const [doc, setDoc] = useState<string | null>(null);
  const [fix, setFix] = useState<JeKind | null>(null);
  const [newReason, setNewReason] = useState<string>('');
  useEffect(() => { setNewReason(g?.reasonCode ?? ''); setFix(null); setDoc(null); }, [g]);
  const close = () => { setDoc(null); setFix(null); onClose(); };
  if (!g || !cls) return null;
  const recs = g.items.map((it: any) => records[it.recordId]).filter(Boolean);
  const left = recs.filter((r: any) => r.companyCode === a), right = recs.filter((r: any) => r.companyCode === b);
  const checks = buildChecks(left, right, a, b, g);
  const reason = REASON_LABEL[g.reasonCode] ?? g.reasonCode;
  const tag = cls.category === 'PERFECT' ? <Badge color="green">Perfectly matched</Badge>
    : cls.category === 'SUGGESTED' ? <Badge color="amber">Suggested match</Badge>
    : <Badge color="red">{gapLabel(cls.gap!, a, b)}</Badge>;
  const missingIn = cls.gap === 'ONLY_A' ? b : a;
  const fixes: { kind: JeKind; label: string; company: string }[] = cls.category !== 'UNMATCHED' ? []
    : cls.gap === 'ONLY_A' || cls.gap === 'ONLY_B' ? [{ kind: 'MISSING', label: `Create entry in ${companyLabel(missingIn)}`, company: missingIn }]
    : cls.gap === 'AMOUNT' ? [{ kind: 'DIFFERENCE', label: 'Post difference entry', company: '' }, { kind: 'REVERSAL', label: 'Reverse and re-post', company: '' }]
    : [{ kind: 'REVERSAL', label: g.reasonCode === 'DUPLICATE_POSTING' ? 'Reverse the duplicate' : 'Reverse and re-post', company: '' }];
  // Each company posts only in its own books: the buttons offer only the fixes the logged-in specialist can post.
  const own = user.role === 'SPECIALIST' && (user.companyCode === a || user.companyCode === b) ? user.companyCode! : null;
  const ownHasDocs = !!own && recs.some((r: any) => r.companyCode === own);
  const myFixes: { kind: JeKind; label: string; extra?: boolean }[] = !own ? [] : fixes.flatMap((f) => {
    // a missing entry is normally booked by the company that lacks it; the company that has the document can still
    // reverse it (secondary option) when it booked it by mistake
    if (f.kind === 'MISSING') return f.company === own ? [f] : [{ kind: 'REVERSAL' as JeKind, label: `Reverse entry in ${companyLabel(own)}` }];
    return ownHasDocs ? [{ ...f, label: `${f.label} in ${companyLabel(own)}` }] : [];
  });
  // On every item, in every tab, a company can reverse its own document(s) – a secondary option, never the suggestion.
  if (own && ownHasDocs && !myFixes.some((f) => f.kind === 'REVERSAL')) myFixes.unshift({ kind: 'REVERSAL', label: `Reverse entry in ${companyLabel(own)}`, extra: true });
  const otherFixer = fixes.length && !myFixes.some((f) => f.kind === fixes[0].kind) ? (fixes[0].company || (own === a ? b : a)) : null;
  const recordIds = g.items.map((it: any) => it.recordId);
  const agreed = verdictState(threadsFor(threads, recordIds).flatMap((t) => t.messages), a, b).agreed;
  const agreedKind: JeKind | null = agreed ? ({ CREATE: 'MISSING', REVERSE: 'REVERSAL', DIFFERENCE: 'DIFFERENCE' } as Record<string, JeKind>)[agreed.action] ?? null : null;

  return (
    <Dialog open={!!g} onClose={close} fullWidth maxWidth={doc || fix ? 'md' : 'lg'} scroll="paper">
      {doc ? (<>
        <DialogTitle onClose={close} subtitle="As loaded from the source file">{sourceDocTitle(records[doc]?.dataType ?? '')}</DialogTitle>
        <DialogContent dividers>
          <Stack sx={{ gap: 2 }}>
            <Box><Button size="sm" variant="ghost" onClick={() => setDoc(null)}><ArrowLeftIcon size={14} /> Back to item</Button></Box>
            <SourceDocView recordId={doc} />
          </Stack>
        </DialogContent>
      </>) : fix ? (<>
        <DialogTitle onClose={close} subtitle={`${reason} · ${companyLabel(a)} ↔ ${companyLabel(b)}`}>{KIND_TITLE[fix]}</DialogTitle>
        <DialogContent dividers>
          <JournalForm kind={fix} preferCompany={own ?? undefined} g={g} records={records} a={a} b={b} user={user} asOf={asOf} reasonLabel={reason} onBack={() => setFix(null)} onPosted={(m) => { close(); onPosted(m); }} />
        </DialogContent>
      </>) : (<>
        <DialogTitle onClose={close} subtitle={`${STREAM_LABEL[g.stream] ?? g.stream} · ${companyLabel(a)} ↔ ${companyLabel(b)}`}>
          <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            {reason}
            {tag}
            {g.status === 'MANUAL' && <Badge color="navy">manual</Badge>}
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          <Stack direction={{ xs: 'column', lg: 'row' }} sx={{ gap: 3, alignItems: 'stretch' }}>
          <Stack sx={{ gap: 3, flex: 1, minWidth: 0 }}>
            {agreed && cls.category !== 'PERFECT' && (
              <Alert severity="success" title="Both companies agreed">
                {verdictText(agreed.action, agreed.company)}.{agreedKind && agreed.company ? (user.role === 'SPECIALIST' && user.companyCode === agreed.company ? ' Post the entry below to reconcile it.' : ` Waiting for ${companyLabel(agreed.company)} to post the entry.`) : ''}
              </Alert>
            )}
            {cls.category === 'SUGGESTED' && (
              <Alert severity="warning" title="Why it needs a look">{suggestionWhy(g.reasonCode, g.differenceGc)}. Accept it if it is the same transaction, or mark it as not a match.</Alert>
            )}
            {cls.category === 'UNMATCHED' && (
              <Alert severity="error" title={gapLabel(cls.gap!, a, b)}>
                {GAP_TEXT[cls.gap!](a, b)} {fixes.length ? `Suggested fix: ${fixes[0].label}.` : ''}
              </Alert>
            )}
            <Box sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>{cls.category === 'UNMATCHED' ? 'What the matching found' : 'How it was matched'}</Typography>
              <Typography variant="body2">{RULE_TEXT[g.ruleId] ?? 'Matched by the reconciliation engine.'}</Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                Rule {g.ruleId} · {CARD_TEXT(g.cardinality, a, b)}
              </Typography>
              {g.note && <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>Note: {g.note}</Typography>}
            </Box>

            <Box>
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>What was compared</Typography>
              {checks.map((c) => <CheckRow key={c.label} c={c} />)}
            </Box>

            <Stack direction={{ xs: 'column', md: 'row' }} sx={{ gap: 2 }}>
              <DocTable title={companyLabel(a)} recs={left} onOpen={setDoc} />
              <DocTable title={companyLabel(b)} recs={right} onOpen={setDoc} />
            </Stack>
          </Stack>
          <Box sx={{ width: { xs: '100%', lg: 380 }, flexShrink: 0, borderLeft: { lg: 1 }, borderColor: { lg: 'divider' }, pl: { lg: 3 } }}>
            <Discussion a={a} b={b} missingIn={cls.category === 'UNMATCHED' && (cls.gap === 'ONLY_A' || cls.gap === 'ONLY_B') ? missingIn : null} recordIds={recordIds} threads={threads} user={user} onChange={onThreadsChange} />
          </Box>
          </Stack>
        </DialogContent>
        {actions && (
          <DialogActions sx={{ justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
            {cls.category !== 'PERFECT' ? (
              <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>
                <Typography variant="body2" color="text.secondary">Reason</Typography>
                <Select value={newReason} onChange={setNewReason} disabled={actions.busy}
                  options={Object.entries(REASON_LABEL).map(([k, l]) => ({ value: k, label: l }))} />
                {newReason !== g.reasonCode && <Button size="sm" variant="secondary" disabled={actions.busy} onClick={() => actions.onReason(newReason)}>Save reason</Button>}
              </Stack>
            ) : <span />}
            <Stack direction="row" sx={{ gap: 0.5, flexWrap: 'wrap' }}>
              {left.length > 0 && right.length > 0 && (
                <Button size="sm" variant={cls.category === 'SUGGESTED' ? 'secondary' : 'ghost'} disabled={actions.busy} onClick={actions.onUnmatch}>
                  {cls.category === 'SUGGESTED' ? 'Not a match' : 'Unmatch'}
                </Button>
              )}
              {cls.category === 'SUGGESTED' && <Button size="sm" disabled={actions.busy} onClick={actions.onAccept}>Accept match</Button>}
              {otherFixer && own && (
                <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center', mr: 1 }}>
                  {fixes[0]?.kind === 'MISSING' ? `${companyLabel(otherFixer)} should book the missing entry – ask them in the discussion. Reverse only if you booked it by mistake.` : `${companyLabel(otherFixer)} posts the suggested fix. Agree it in the discussion.`}
                </Typography>
              )}
              {myFixes.map((f, i) => (
                <Button key={f.kind} size="sm" variant={(agreedKind ? f.kind === agreedKind && agreed?.company === own : !f.extra && i === myFixes.length - 1 && !otherFixer) ? 'primary' : 'secondary'} disabled={actions.busy} onClick={() => setFix(f.kind)}>{f.label}{agreedKind === f.kind && agreed?.company === own ? ' (agreed)' : ''}</Button>
              )).reverse()}
            </Stack>
          </DialogActions>
        )}
      </>)}
    </Dialog>
  );
}

export const matchRowClass = (clickable: boolean) => clsx(clickable && 'cursor-pointer hover:bg-slate-100');
