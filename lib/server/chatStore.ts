// Where conversations, read markers and message attachments are kept.
//
// With Firebase configured (FIREBASE_SERVICE_ACCOUNT, or FIRESTORE_EMULATOR_HOST for local tests) everything lives in
// Firestore, so every server instance and every user sees the same chat at once. Without it, the app's own database
// is used, which is fine on a single machine.
import fs from 'node:fs';
import { prisma } from './db';
import { storeFile } from './ingest';
import { getSetting, setSetting } from './config';

export interface Attachment { fileId: string; fileName: string; size: number }
export interface ChatMessage {
  id: string; discussionId: string; kind: string; authorId: string; authorName: string; authorRole: string; companyCode: string | null;
  body: string; verdict: { action: string; company: string | null } | null; toCompany: string | null; attachments: Attachment[]; createdAt: string;
}
export interface ChatThread { id: string; companyA: string; companyB: string; recordIds: string[]; messages: ChatMessage[] }
export type NewMessage = Omit<ChatMessage, 'id' | 'discussionId' | 'createdAt'>;
export interface RecentMessage extends ChatMessage { companyA: string; companyB: string; recordIds: string[] }
export interface StoredAttachment { fileName: string; data: Buffer; companies: string[] | null; uploaderId: string | null }

export interface ChatStore {
  /** All conversations for a pair, oldest message first. */
  threads(a: string, b: string): Promise<ChatThread[]>;
  /** When the user last read each conversation (ms since epoch), by conversation id. */
  readsFor(userId: string): Promise<Map<string, number>>;
  markRead(userId: string, threadIds: string[]): Promise<void>;
  /** The conversation for these records – one that already covers any of them (widened), else a new one. */
  threadFor(a: string, b: string, recordIds: string[], known?: ChatThread[]): Promise<ChatThread>;
  addMessage(thread: ChatThread, m: NewMessage): Promise<ChatMessage>;
  /** Changes whenever anything is written in the pair's conversations; cheap to read. */
  version(a: string, b: string): Promise<string>;
  /** Changes whenever anything is written in any conversation; cheap to read (drives notifications). */
  globalVersion(): Promise<string>;
  /** The latest messages across all pairs, newest first, with their conversation's pair and records. */
  recent(limit: number): Promise<RecentMessage[]>;
  saveAttachment(fileName: string, data: Buffer, uploaderId: string): Promise<string>;
  getAttachment(fileId: string): Promise<StoredAttachment | null>;
  clear(): Promise<void>;
  /** Small shared settings and markers (e.g. auto reminders), kept next to the chat so every server sees the same. */
  getMeta<T>(key: string, fallback: T): Promise<T>;
  setMeta(key: string, value: unknown): Promise<void>;
  readonly maxAttachmentBytes: number;
}

export const pairKey = (a: string, b: string) => [a, b].sort().join('-');

/* ----------------------------------------------------------------------------------------- the app's own database */

const prismaStore: ChatStore = {
  maxAttachmentBytes: 10 * 1024 * 1024,
  async threads(a, b) {
    const rows = await prisma.discussion.findMany({ where: pairWhere(a, b), include: { messages: { orderBy: { createdAt: 'asc' } } } });
    return rows.map((t) => ({
      id: t.id, companyA: t.companyA, companyB: t.companyB, recordIds: JSON.parse(t.recordIds),
      messages: t.messages.map((m) => ({
        id: m.id, discussionId: m.discussionId, kind: m.kind, authorId: m.authorId, authorName: m.authorName, authorRole: m.authorRole, companyCode: m.companyCode,
        body: m.body, verdict: m.verdict ? JSON.parse(m.verdict) : null, toCompany: m.toCompany, attachments: JSON.parse(m.attachments), createdAt: m.createdAt.toISOString(),
      })),
    }));
  },
  async readsFor(userId) {
    const rows = await prisma.discussionRead.findMany({ where: { userId } });
    return new Map(rows.map((r) => [r.discussionId, r.readAt.getTime()]));
  },
  async markRead(userId, ids) {
    const now = new Date();
    for (const id of ids) await prisma.discussionRead.upsert({ where: { userId_discussionId: { userId, discussionId: id } }, update: { readAt: now }, create: { userId, discussionId: id, readAt: now } });
  },
  async threadFor(a, b, recordIds) {
    const all = await prisma.discussion.findMany({ where: pairWhere(a, b), orderBy: { createdAt: 'asc' } });
    const want = new Set(recordIds);
    const hit = all.find((d) => (JSON.parse(d.recordIds) as string[]).some((id) => want.has(id)));
    const t = !hit
      ? await prisma.discussion.create({ data: { companyA: a, companyB: b, recordIds: JSON.stringify([...want]) } })
      : await prisma.discussion.update({ where: { id: hit.id }, data: { recordIds: JSON.stringify([...new Set([...JSON.parse(hit.recordIds), ...want])]) } });
    return { id: t.id, companyA: t.companyA, companyB: t.companyB, recordIds: JSON.parse(t.recordIds), messages: [] };
  },
  async addMessage(t, m) {
    const row = await prisma.discussionMessage.create({
      data: {
        discussionId: t.id, kind: m.kind, authorId: m.authorId, authorName: m.authorName, authorRole: m.authorRole, companyCode: m.companyCode, body: m.body,
        verdict: m.verdict ? JSON.stringify(m.verdict) : null, toCompany: m.toCompany, attachments: JSON.stringify(m.attachments),
      },
    });
    return { ...m, id: row.id, discussionId: t.id, createdAt: row.createdAt.toISOString() };
  },
  async version(a, b) {
    const [last, n] = await Promise.all([
      prisma.discussionMessage.findFirst({ where: { discussion: pairWhere(a, b) }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      prisma.discussionMessage.count({ where: { discussion: pairWhere(a, b) } }),
    ]);
    return `${n}-${last?.createdAt.getTime() ?? 0}`;
  },
  async globalVersion() {
    const [last, n] = await Promise.all([prisma.discussionMessage.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }), prisma.discussionMessage.count()]);
    return `${n}-${last?.createdAt.getTime() ?? 0}`;
  },
  async recent(limit) {
    const rows = await prisma.discussionMessage.findMany({ orderBy: { createdAt: 'desc' }, take: limit, include: { discussion: true } });
    return rows.map((r) => ({
      id: r.id, discussionId: r.discussionId, kind: r.kind, authorId: r.authorId, authorName: r.authorName, authorRole: r.authorRole, companyCode: r.companyCode, body: r.body,
      verdict: r.verdict ? JSON.parse(r.verdict) : null, toCompany: r.toCompany, attachments: JSON.parse(r.attachments), createdAt: r.createdAt.toISOString(),
      companyA: r.discussion.companyA, companyB: r.discussion.companyB, recordIds: JSON.parse(r.discussion.recordIds),
    }));
  },
  async saveAttachment(fileName, data) { return storeFile(fileName, data); },
  async getAttachment(fileId) {
    const f = await prisma.storedFile.findUnique({ where: { id: fileId } });
    if (!f || !fs.existsSync(f.path)) return null;
    const msg = await prisma.discussionMessage.findFirst({ where: { attachments: { contains: `"${fileId}"` } }, include: { discussion: true } });
    return { fileName: f.fileName, data: fs.readFileSync(f.path), companies: msg ? [msg.discussion.companyA, msg.discussion.companyB] : null, uploaderId: null };
  },
  async getMeta(key, fallback) { return getSetting(`chat:${key}`, fallback); },
  async setMeta(key, value) { await setSetting(`chat:${key}`, value); },
  async clear() {
    await prisma.discussionRead.deleteMany();
    await prisma.discussionMessage.deleteMany();
    await prisma.discussion.deleteMany();
  },
};

function pairWhere(a: string, b: string) { return { OR: [{ companyA: a, companyB: b }, { companyA: b, companyB: a }] }; }

/* ------------------------------------------------------------------------------------------------------ Firestore */

// Collections: chatThreads, chatMessages (pairKey + discussionId on each), chatReads (id userId_threadId),
// chatPairs (version per pair), chatFiles (+ chatFiles/{id}/chunks for the bytes, 512 KB per chunk).
const CHUNK = 512 * 1024;

/**
 * The service-account key, from FIREBASE_SERVICE_ACCOUNT (the key file's JSON, or the same base64-encoded on one
 * line), or from FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.
 */
export function serviceAccount(env: Record<string, string | undefined> = process.env): { projectId: string; clientEmail: string; privateKey: string } | null {
  const raw = env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (raw) {
    let text = raw.replace(/^['"]([\s\S]*)['"]$/, '$1').trim();
    if (!text.startsWith('{')) {
      try { text = Buffer.from(text, 'base64').toString('utf8').trim(); } catch { /* reported below */ }
    }
    let json: Record<string, string> | undefined;
    try { json = JSON.parse(text); } catch {
      // a key pasted through some editors has its \n escapes turned into real line breaks inside the private key
      try { json = JSON.parse(text.replace(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----\s*/, (k) => k.replace(/\r?\n/g, '\\n'))); } catch (e) {
        throw new Error(`FIREBASE_SERVICE_ACCOUNT could not be read (${(e as Error).message}). Paste the key base64-encoded on one line instead – see the README.`);
      }
    }
    if (!json?.project_id || !json?.client_email || !json?.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email or private_key – use the whole service-account key file');
    return { projectId: json.project_id, clientEmail: json.client_email, privateKey: json.private_key };
  }
  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    return { projectId: env.FIREBASE_PROJECT_ID, clientEmail: env.FIREBASE_CLIENT_EMAIL, privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') };
  }
  return null;
}

export async function firestore() {
  const { getApps, initializeApp, cert } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (!getApps().length) {
    const sa = serviceAccount();
    if (sa) initializeApp({ credential: cert(sa), projectId: sa.projectId });
    else initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID ?? 'demo-ic-reco' });
    getFirestore().settings({ ignoreUndefinedProperties: true });
  }
  return getFirestore();
}

const firestoreStore: ChatStore = {
  // Vercel rejects request bodies over 4.5 MB, so uploads stay under that.
  maxAttachmentBytes: 4 * 1024 * 1024,
  async threads(a, b) {
    const db = await firestore();
    const key = pairKey(a, b);
    const [ts, ms] = await Promise.all([db.collection('chatThreads').where('pairKey', '==', key).get(), db.collection('chatMessages').where('pairKey', '==', key).get()]);
    const byThread = new Map<string, ChatMessage[]>();
    for (const d of ms.docs) {
      const m = { id: d.id, ...(d.data() as Omit<ChatMessage, 'id'> & { pairKey?: string }) };
      delete m.pairKey;
      const list = byThread.get(m.discussionId) ?? [];
      list.push(m as ChatMessage);
      byThread.set(m.discussionId, list);
    }
    return ts.docs.map((d) => {
      const t = d.data();
      return { id: d.id, companyA: t.companyA, companyB: t.companyB, recordIds: t.recordIds, messages: (byThread.get(d.id) ?? []).sort((x, y) => x.createdAt.localeCompare(y.createdAt)) };
    });
  },
  async readsFor(userId) {
    const db = await firestore();
    const rows = await db.collection('chatReads').where('userId', '==', userId).get();
    return new Map(rows.docs.map((d) => [d.get('threadId') as string, Date.parse(d.get('readAt'))]));
  },
  async markRead(userId, ids) {
    if (!ids.length) return;
    const db = await firestore();
    const batch = db.batch();
    const readAt = new Date().toISOString();
    for (const id of ids) batch.set(db.collection('chatReads').doc(`${userId}_${id}`), { userId, threadId: id, readAt });
    await batch.commit();
  },
  async threadFor(a, b, recordIds, known) {
    const db = await firestore();
    const key = pairKey(a, b);
    const all = known ?? (await db.collection('chatThreads').where('pairKey', '==', key).get()).docs.map((d) => ({ id: d.id, ...d.data() } as ChatThread));
    const want = new Set(recordIds);
    const hit = all.find((t) => t.recordIds.some((id) => want.has(id)));
    if (hit) {
      const merged = [...new Set([...hit.recordIds, ...want])];
      if (merged.length !== hit.recordIds.length) {
        await db.collection('chatThreads').doc(hit.id).update({ recordIds: merged });
        hit.recordIds = merged;
      }
      return hit;
    }
    const ref = db.collection('chatThreads').doc();
    const t: ChatThread = { id: ref.id, companyA: a, companyB: b, recordIds: [...want], messages: [] };
    await ref.set({ pairKey: key, companyA: a, companyB: b, recordIds: t.recordIds, createdAt: new Date().toISOString() });
    known?.push(t);
    return t;
  },
  async addMessage(t, m) {
    const db = await firestore();
    const { FieldValue } = await import('firebase-admin/firestore');
    const key = pairKey(t.companyA, t.companyB);
    const ref = db.collection('chatMessages').doc();
    const msg: ChatMessage = { ...m, id: ref.id, discussionId: t.id, createdAt: new Date().toISOString() };
    const { id: _id, ...data } = msg;
    void _id;
    const batch = db.batch();
    batch.set(ref, { ...data, pairKey: key });
    batch.set(db.collection('chatPairs').doc(key), { version: FieldValue.increment(1), updatedAt: msg.createdAt }, { merge: true });
    batch.set(db.collection('chatPairs').doc('_all'), { version: FieldValue.increment(1), updatedAt: msg.createdAt }, { merge: true });
    // attachments become visible to both companies of the pair once they are posted
    for (const f of m.attachments) batch.set(db.collection('chatFiles').doc(f.fileId), { companies: [t.companyA, t.companyB] }, { merge: true });
    await batch.commit();
    return msg;
  },
  async version(a, b) {
    const db = await firestore();
    const d = await db.collection('chatPairs').doc(pairKey(a, b)).get();
    return d.exists ? `${d.get('version')}-${d.get('updatedAt')}` : '0';
  },
  async globalVersion() {
    const db = await firestore();
    const d = await db.collection('chatPairs').doc('_all').get();
    return d.exists ? `${d.get('version')}-${d.get('updatedAt')}` : '0';
  },
  async recent(limit) {
    const db = await firestore();
    const ms = await db.collection('chatMessages').orderBy('createdAt', 'desc').limit(limit).get();
    const ids = [...new Set(ms.docs.map((d) => d.get('discussionId') as string))];
    const ts = ids.length ? await db.getAll(...ids.map((id) => db.collection('chatThreads').doc(id))) : [];
    const thread = new Map(ts.filter((t) => t.exists).map((t) => [t.id, t.data()!]));
    return ms.docs.flatMap((d) => {
      const { pairKey: _k, ...m } = d.data() as Omit<ChatMessage, 'id'> & { pairKey?: string };
      void _k;
      const t = thread.get(m.discussionId);
      return t ? [{ ...m, id: d.id, companyA: t.companyA, companyB: t.companyB, recordIds: t.recordIds }] : [];
    });
  },
  async saveAttachment(fileName, data, uploaderId) {
    const db = await firestore();
    const ref = db.collection('chatFiles').doc();
    const batch = db.batch();
    const chunks = Math.max(1, Math.ceil(data.length / CHUNK));
    batch.set(ref, { fileName, size: data.length, chunks, uploaderId, companies: null, createdAt: new Date().toISOString() });
    for (let i = 0; i < chunks; i++) batch.set(ref.collection('chunks').doc(String(i).padStart(4, '0')), { data: data.subarray(i * CHUNK, (i + 1) * CHUNK) });
    await batch.commit();
    return ref.id;
  },
  async getAttachment(fileId) {
    const db = await firestore();
    const ref = db.collection('chatFiles').doc(fileId);
    const f = await ref.get();
    if (!f.exists) return null;
    const parts = (await ref.collection('chunks').get()).docs.sort((x, y) => x.id.localeCompare(y.id));
    return { fileName: f.get('fileName'), data: Buffer.concat(parts.map((d) => Buffer.from(d.get('data')))), companies: f.get('companies') ?? null, uploaderId: f.get('uploaderId') ?? null };
  },
  async getMeta<T>(key: string, fallback: T) {
    const db = await firestore();
    const d = await db.collection('chatMeta').doc(key).get();
    return d.exists ? (JSON.parse(d.get('value')) as T) : fallback;
  },
  async setMeta(key, value) {
    const db = await firestore();
    await db.collection('chatMeta').doc(key).set({ value: JSON.stringify(value), updatedAt: new Date().toISOString() });
  },
  async clear() {
    const db = await firestore();
    for (const name of ['chatMessages', 'chatThreads', 'chatReads', 'chatPairs', 'chatFiles', 'chatMeta']) await db.recursiveDelete(db.collection(name));
  },
};

export const usesFirestore = () => !!(process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_PRIVATE_KEY || process.env.FIRESTORE_EMULATOR_HOST);
export const chatStore = (): ChatStore => (usesFirestore() ? firestoreStore : prismaStore);
