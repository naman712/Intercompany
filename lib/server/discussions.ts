// Conversations between the two companies about one item, with verdicts, reminders and journal-entry events.
// Storage is in chatStore (Firestore when configured, else the app's database); the rules live here.
import { prisma } from './db';
import { HttpError, canSeePair, type SessionUser } from './auth';
import { companyLabel } from '@/lib/labels';
import { chatStore, type Attachment, type ChatMessage, type ChatThread } from './chatStore';

export type { Attachment } from './chatStore';
export type MessageKind = 'MESSAGE' | 'VERDICT' | 'REMINDER' | 'EVENT';
export type VerdictAction = 'CREATE' | 'REVERSE' | 'DIFFERENCE' | 'ACCEPT' | 'NO_ACTION';
type NewInput = {
  a: string; b: string; recordIds: string[]; kind: MessageKind; body: string;
  verdict?: { action: VerdictAction; company: string | null }; toCompany?: string | null; attachments?: Attachment[];
};

export async function listDiscussions(u: SessionUser, a: string, b: string) {
  if (!canSeePair(u, a, b)) throw new HttpError(403, 'You can only see pairs that include your company');
  const store = chatStore();
  const [threads, readAt] = await Promise.all([store.threads(a, b), store.readsFor(u.id)]);
  return threads.map((t) => ({
    id: t.id, recordIds: t.recordIds,
    unread: t.messages.filter((m) => m.authorId !== u.id && Date.parse(m.createdAt) > (readAt.get(t.id) ?? 0)).length,
    messages: t.messages,
  }));
}

/** A token that changes whenever anything is written in this pair's conversations, so pages poll cheaply. */
export async function discussionsVersion(u: SessionUser, a: string, b: string) {
  if (!canSeePair(u, a, b)) throw new HttpError(403, 'You can only see pairs that include your company');
  return chatStore().version(a, b);
}

async function validate(u: SessionUser, input: NewInput) {
  const { a, b } = input;
  if (!input.recordIds?.length) throw new HttpError(400, 'No item given');
  const recs = await prisma.icRecord.findMany({ where: { id: { in: input.recordIds } }, select: { companyCode: true } });
  if (!recs.length || recs.some((r) => r.companyCode !== a && r.companyCode !== b)) throw new HttpError(400, 'These documents are not in this pair');
  const party = u.role === 'SPECIALIST' && (u.companyCode === a || u.companyCode === b);
  if (input.kind === 'REMINDER') {
    if (u.role !== 'CONTROLLER') throw new HttpError(403, 'Only the Group Controller sends reminders');
  } else if (input.kind === 'MESSAGE' || input.kind === 'VERDICT') {
    if (!party) throw new HttpError(403, u.role === 'CONTROLLER' ? 'The Group Controller can only send reminders' : 'Only the two companies’ specialists can write here');
  } else if (input.kind !== 'EVENT') throw new HttpError(400, 'Unknown message type');
  const body = (input.body ?? '').trim();
  if (input.kind === 'MESSAGE' && !body && !input.attachments?.length) throw new HttpError(400, 'Write a message or attach a file');
  if (input.kind === 'VERDICT') {
    const v = input.verdict;
    if (!v || !['CREATE', 'REVERSE', 'DIFFERENCE', 'ACCEPT', 'NO_ACTION'].includes(v.action)) throw new HttpError(400, 'Choose a verdict');
    if (['CREATE', 'REVERSE', 'DIFFERENCE'].includes(v.action) && v.company !== a && v.company !== b) throw new HttpError(400, 'Choose which company books the entry');
  }
  return body;
}

async function write(u: SessionUser, input: NewInput, body: string, known?: ChatThread[]): Promise<ChatMessage> {
  const store = chatStore();
  const t = await store.threadFor(input.a, input.b, input.recordIds, known);
  const m = await store.addMessage(t, {
    kind: input.kind, authorId: u.id, authorName: u.name, authorRole: u.role, companyCode: u.companyCode,
    body: body || (input.kind === 'REMINDER' ? 'Please look at this item and agree how to fix it.' : ''),
    verdict: input.kind === 'VERDICT' ? input.verdict ?? null : null,
    toCompany: input.kind === 'REMINDER' ? input.toCompany ?? null : null,
    attachments: input.attachments ?? [],
  });
  // what you write yourself counts as read
  await store.markRead(u.id, [t.id]);
  return m;
}

export async function addMessage(u: SessionUser, input: NewInput) {
  return write(u, input, await validate(u, input));
}

/** The same message (e.g. a reminder) on several items of one pair. */
export async function addMessages(u: SessionUser, base: Omit<NewInput, 'recordIds'>, items: string[][]) {
  const inputs = items.map((recordIds) => ({ ...base, recordIds }));
  const bodies: string[] = [];
  for (const i of inputs) bodies.push(await validate(u, i));
  const known = await chatStore().threads(base.a, base.b);
  // ten at a time: each item is its own conversation, so they do not get in each other's way
  const out: ChatMessage[] = [];
  for (let i = 0; i < inputs.length; i += 10) out.push(...await Promise.all(inputs.slice(i, i + 10).map((x, j) => write(u, x, bodies[i + j], known))));
  return out;
}

export async function markRead(u: SessionUser, ids: string[]) {
  await chatStore().markRead(u.id, ids);
}

/** System note in the item's conversation, e.g. when a journal entry is posted or undone. */
export async function addEvent(u: SessionUser, a: string, b: string, recordIds: string[], text: string) {
  if (!recordIds.length) return;
  const store = chatStore();
  const t = await store.threadFor(a, b, recordIds);
  await store.addMessage(t, { kind: 'EVENT', authorId: u.id, authorName: u.name, authorRole: u.role, companyCode: u.companyCode, body: text, verdict: null, toCompany: null, attachments: [] });
}

export const VERDICT_TEXT = (action: VerdictAction, company: string | null) => ({
  CREATE: `${companyLabel(company ?? '')} creates the missing entry`,
  REVERSE: `${companyLabel(company ?? '')} reverses its entry and re-posts it correctly`,
  DIFFERENCE: `${companyLabel(company ?? '')} posts a difference entry`,
  ACCEPT: 'Accept the match as it is',
  NO_ACTION: 'No entry needed – timing difference, clears next period',
}[action]);
