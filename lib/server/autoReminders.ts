// Automatic reminders: a set number of days before the reconciliation cut-off date, every item still under
// "Not matched" gets a reminder to both companies, once per period. Settings and the "sent" marker live in the chat
// store so that every server instance sees the same.
import { prisma } from './db';
import { chatStore } from './chatStore';
import { addMessages } from './discussions';
import { getParams } from './config';
import { latestRun } from './runner';
import { classify } from '@/lib/reco/categories';
import type { SessionUser } from './auth';
import { audit } from './audit';

export interface AutoReminderSettings { enabled: boolean; daysBeforeMonthEnd: number; note: string }
export interface AutoReminderState { period: string; sentAt: string; items: number; by: string }
export const AUTO_REMINDER_DEFAULTS: AutoReminderSettings = { enabled: true, daysBeforeMonthEnd: 3, note: '' };

const SYSTEM: SessionUser = { id: 'auto-reminder', name: 'Auto reminder', email: 'auto-reminder@system', role: 'CONTROLLER', companyCode: null };

export async function autoReminderSettings(): Promise<AutoReminderSettings> {
  return { ...AUTO_REMINDER_DEFAULTS, ...(await chatStore().getMeta<Partial<AutoReminderSettings>>('autoReminderSettings', {})) };
}
export async function saveAutoReminderSettings(s: AutoReminderSettings) {
  const days = Math.round(Number(s.daysBeforeMonthEnd));
  if (!Number.isFinite(days) || days < 0 || days > 27) throw new Error('Days before the cut-off must be between 0 and 27');
  await chatStore().setMeta('autoReminderSettings', { enabled: !!s.enabled, daysBeforeMonthEnd: days, note: String(s.note ?? '').slice(0, 500) });
}

/**
 * When the reminders go out: the set number of days before the cut-off (as-of) date. Each cut-off date is its own
 * period, so moving the cut-off starts a new round of reminders. (The setting keeps its stored name
 * daysBeforeMonthEnd for compatibility; it now counts back from the cut-off.)
 */
export function reminderDate(asOfDate: string, daysBeforeCutoff: number): { period: string; date: string; cutoff: string } {
  const due = new Date(Date.parse(`${asOfDate}T00:00:00Z`) - (Number(daysBeforeCutoff) || 0) * 86400000);
  return { period: asOfDate, date: due.toISOString().slice(0, 10), cutoff: asOfDate };
}

export async function autoReminderStatus() {
  const [settings, params, state] = await Promise.all([autoReminderSettings(), getParams(), chatStore().getMeta<AutoReminderState | null>('autoReminderState', null)]);
  const when = reminderDate(params.asOfDate, settings.daysBeforeMonthEnd);
  return { settings, ...when, asOfDate: params.asOfDate, lastSent: state, sentThisPeriod: state?.period === when.period };
}

/** Items under "Not matched" in the latest run, grouped by pair: [[companyA, companyB, [recordIds per item]]]. */
async function openItems() {
  const run = await latestRun();
  if (!run) return [];
  const groups = await prisma.matchGroup.findMany({ where: { runId: run.id, status: { not: 'REJECTED' } }, select: { companyA: true, companyB: true, stream: true, reasonCode: true, status: true, differenceDc: true, differenceGc: true, items: { select: { recordId: true } } } });
  const ids = [...new Set(groups.flatMap((g) => g.items.map((i) => i.recordId)))];
  const company = new Map((await prisma.icRecord.findMany({ where: { id: { in: ids } }, select: { id: true, companyCode: true } })).map((r) => [r.id, r.companyCode]));
  const byPair = new Map<string, { a: string; b: string; items: string[][] }>();
  for (const g of groups) {
    const [a, b] = [g.companyA, g.companyB].sort();
    if (classify(g, a, (id) => company.get(id)).category !== 'UNMATCHED') continue;
    const e = byPair.get(`${a}-${b}`) ?? { a, b, items: [] };
    e.items.push(g.items.map((i) => i.recordId));
    byPair.set(`${a}-${b}`, e);
  }
  return [...byPair.values()];
}

/**
 * Sends the period's reminders if they are due and not yet sent. With force (the Group Controller's "Send now"),
 * sends them straight away whatever the date.
 */
export async function runAutoReminders(opts: { force?: boolean; by: string }) {
  const st = await autoReminderStatus();
  const today = new Date().toISOString().slice(0, 10);
  if (!opts.force) {
    if (!st.settings.enabled) return { sent: 0, skipped: 'Auto reminders are switched off' };
    if (today < st.date) return { sent: 0, skipped: `Not due until ${st.date}` };
    if (st.sentThisPeriod) return { sent: 0, skipped: `Already sent for ${st.period}` };
  }
  const pairs = await openItems();
  const body = st.settings.note.trim() || `The cut-off is on ${st.cutoff}. Please agree how to fix this item before then.`;
  let sent = 0;
  for (const p of pairs) {
    if (!p.items.length) continue;
    await addMessages(SYSTEM, { a: p.a, b: p.b, kind: 'REMINDER', body, toCompany: null }, p.items);
    sent += p.items.length;
  }
  await chatStore().setMeta('autoReminderState', { period: st.period, sentAt: new Date().toISOString(), items: sent, by: opts.by } satisfies AutoReminderState);
  await audit(opts.by === 'schedule' ? 'system' : opts.by, 'AUTO_REMINDERS_SENT', st.period, undefined, { items: sent, pairs: pairs.map((p) => `${p.a}-${p.b} (${p.items.length})`), body });
  return { sent, period: st.period };
}
