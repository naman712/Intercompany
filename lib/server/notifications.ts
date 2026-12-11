// The notification bell: new messages, verdicts and reminders in conversations the user takes part in.
import { chatStore, type RecentMessage } from './chatStore';
import { canSeePair, type SessionUser } from './auth';

export interface Notification {
  id: string; kind: string; createdAt: string; a: string; b: string; recordIds: string[]; threadId: string;
  authorName: string; companyCode: string | null; toCompany: string | null; body: string; unread: boolean;
}

/** Whether this message is news for the user: someone else wrote it, in a pair they can see, addressed to them. */
function relevant(u: SessionUser, m: RecentMessage) {
  if (m.authorId === u.id || m.kind === 'EVENT') return false;
  if (!canSeePair(u, m.companyA, m.companyB)) return false;
  if (u.role === 'SPECIALIST') {
    if (m.kind === 'REMINDER' && m.toCompany && m.toCompany !== u.companyCode) return false; // reminder to the other company
    if (m.companyCode && m.companyCode === u.companyCode) return false; // a colleague in the same company
  }
  return true;
}

export async function notificationsVersion() {
  return chatStore().globalVersion();
}

export async function notificationsFor(u: SessionUser, limit = 30): Promise<{ items: Notification[]; unread: number }> {
  const store = chatStore();
  const [recent, reads] = await Promise.all([store.recent(200), store.readsFor(u.id)]);
  const items = recent.filter((m) => relevant(u, m)).slice(0, limit).map((m) => ({
    id: m.id, kind: m.kind, createdAt: m.createdAt, a: m.companyA, b: m.companyB, recordIds: m.recordIds, threadId: m.discussionId,
    authorName: m.authorName, companyCode: m.companyCode, toCompany: m.toCompany, body: m.body.slice(0, 160),
    unread: Date.parse(m.createdAt) > (reads.get(m.discussionId) ?? 0),
  }));
  return { items, unread: items.filter((n) => n.unread).length };
}
