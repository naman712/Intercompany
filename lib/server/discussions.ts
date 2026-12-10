// Conversations between the two companies about one item, with verdicts, reminders and journal-entry events.
import { prisma } from './db';
import { HttpError, canSeePair, type SessionUser } from './auth';
import { companyLabel } from '@/lib/labels';

export type MessageKind = 'MESSAGE' | 'VERDICT' | 'REMINDER' | 'EVENT';
export type VerdictAction = 'CREATE' | 'REVERSE' | 'DIFFERENCE' | 'ACCEPT' | 'NO_ACTION';
export interface Attachment { fileId: string; fileName: string; size: number }

const pairWhere = (a: string, b: string) => ({ OR: [{ companyA: a, companyB: b }, { companyA: b, companyB: a }] });

/** The conversation for these records: an existing one that shares any record (widened to cover all), else a new one. */
async function threadFor(a: string, b: string, recordIds: string[]) {
  const all = await prisma.discussion.findMany({ where: pairWhere(a, b), orderBy: { createdAt: 'asc' } });
  const want = new Set(recordIds);
  const hit = all.find((d) => (JSON.parse(d.recordIds) as string[]).some((id) => want.has(id)));
  if (!hit) return prisma.discussion.create({ data: { companyA: a, companyB: b, recordIds: JSON.stringify([...want]) } });
  const ids = new Set<string>([...JSON.parse(hit.recordIds), ...want]);
  return prisma.discussion.update({ where: { id: hit.id }, data: { recordIds: JSON.stringify([...ids]) } });
}

export async function listDiscussions(u: SessionUser, a: string, b: string) {
  if (!canSeePair(u, a, b)) throw new HttpError(403, 'You can only see pairs that include your company');
  const [threads, reads] = await Promise.all([
    prisma.discussion.findMany({ where: pairWhere(a, b), include: { messages: { orderBy: { createdAt: 'asc' } } } }),
    prisma.discussionRead.findMany({ where: { userId: u.id } }),
  ]);
  const readAt = new Map(reads.map((r) => [r.discussionId, r.readAt.getTime()]));
  return threads.map((t) => ({
    id: t.id, recordIds: JSON.parse(t.recordIds) as string[],
    unread: t.messages.filter((m) => m.authorId !== u.id && m.createdAt.getTime() > (readAt.get(t.id) ?? 0)).length,
    messages: t.messages.map((m) => ({ ...m, verdict: m.verdict ? JSON.parse(m.verdict) : null, attachments: JSON.parse(m.attachments) as Attachment[] })),
  }));
}

export async function addMessage(u: SessionUser, input: {
  a: string; b: string; recordIds: string[]; kind: MessageKind; body: string;
  verdict?: { action: VerdictAction; company: string | null }; toCompany?: string | null; attachments?: Attachment[];
}) {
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
  const t = await threadFor(a, b, input.recordIds);
  const m = await prisma.discussionMessage.create({
    data: {
      discussionId: t.id, kind: input.kind, authorId: u.id, authorName: u.name, authorRole: u.role, companyCode: u.companyCode,
      body: body || (input.kind === 'REMINDER' ? 'Please look at this item and agree how to fix it.' : ''),
      verdict: input.kind === 'VERDICT' ? JSON.stringify(input.verdict) : null,
      toCompany: input.kind === 'REMINDER' ? input.toCompany ?? null : null,
      attachments: JSON.stringify(input.attachments ?? []),
    },
  });
  // what you write yourself counts as read
  await markRead(u, [t.id]);
  return m;
}

export async function markRead(u: SessionUser, ids: string[]) {
  const now = new Date();
  for (const id of ids) await prisma.discussionRead.upsert({ where: { userId_discussionId: { userId: u.id, discussionId: id } }, update: { readAt: now }, create: { userId: u.id, discussionId: id, readAt: now } });
}

/** System note in the item's conversation, e.g. when a journal entry is posted or undone. */
export async function addEvent(u: SessionUser, a: string, b: string, recordIds: string[], text: string) {
  if (!recordIds.length) return;
  const t = await threadFor(a, b, recordIds);
  await prisma.discussionMessage.create({ data: { discussionId: t.id, kind: 'EVENT', authorId: u.id, authorName: u.name, authorRole: u.role, companyCode: u.companyCode, body: text } });
}

export const VERDICT_TEXT = (action: VerdictAction, company: string | null) => ({
  CREATE: `${companyLabel(company ?? '')} creates the missing entry`,
  REVERSE: `${companyLabel(company ?? '')} reverses its entry and re-posts it correctly`,
  DIFFERENCE: `${companyLabel(company ?? '')} posts a difference entry`,
  ACCEPT: 'Accept the match as it is',
  NO_ACTION: 'No entry needed – timing difference, clears next period',
}[action]);
