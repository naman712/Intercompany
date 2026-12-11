// Runs the Firestore chat store against a small in-memory stand-in for the Firestore Admin SDK.
import { beforeAll, describe, expect, it, vi } from 'vitest';

type Data = Record<string, any>;
const docs = new Map<string, Data>(); // full path -> data
let nextId = 0;

class Inc { constructor(public n: number) {} }
const snap = (path: string) => {
  const data = docs.get(path);
  return { id: path.split('/').pop()!, exists: !!data, data: () => data, get: (f: string) => data?.[f] };
};
const docRef = (path: string): any => ({
  id: path.split('/').pop(),
  path,
  get: async () => snap(path),
  set: async (d: Data, o?: { merge?: boolean }) => write(path, d, o?.merge),
  update: async (d: Data) => write(path, d, true),
  collection: (name: string) => colRef(`${path}/${name}`),
});
const childrenOf = (path: string) => [...docs.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'));
const colRef = (path: string): any => ({
  doc: (id?: string) => docRef(`${path}/${id ?? `auto${++nextId}`}`),
  get: async () => ({ docs: childrenOf(path).map(snap) }),
  where: (f: string, _op: '==', v: unknown) => ({ get: async () => ({ docs: childrenOf(path).map(snap).filter((s) => s.data()?.[f] === v) }) }),
});
function write(path: string, d: Data, merge?: boolean) {
  const cur = merge ? { ...(docs.get(path) ?? {}) } : {};
  for (const [k, v] of Object.entries(d)) cur[k] = v instanceof Inc ? (cur[k] ?? 0) + v.n : v;
  docs.set(path, cur);
}
const db = {
  collection: colRef,
  settings: () => {},
  batch: () => { const ops: (() => void)[] = []; return { set: (r: any, d: Data, o?: any) => ops.push(() => write(r.path, d, o?.merge)), commit: async () => ops.forEach((f) => f()) }; },
  recursiveDelete: async (c: any) => { const p = c.doc('x').path.replace(/\/x$/, ''); for (const k of [...docs.keys()]) if (k.startsWith(`${p}/`)) docs.delete(k); },
};
vi.mock('firebase-admin/app', () => ({ getApps: () => [1], initializeApp: () => {}, cert: () => ({}) }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => db, FieldValue: { increment: (n: number) => new Inc(n) } }));
vi.mock('../lib/server/db', () => ({ prisma: {} }));
vi.mock('../lib/server/ingest', () => ({ storeFile: async () => 'x' }));

let store: import('../lib/server/chatStore').ChatStore;
beforeAll(async () => {
  process.env.FIRESTORE_EMULATOR_HOST = 'fake:1';
  const m = await import('../lib/server/chatStore');
  expect(m.usesFirestore()).toBe(true);
  store = m.chatStore();
});

const msg = (body: string, extra: Data = {}) => ({ kind: 'MESSAGE', authorId: 'u1', authorName: 'Emily', authorRole: 'SPECIALIST', companyCode: '1000', body, verdict: null, toCompany: null, attachments: [], ...extra });

describe('Firestore chat store', () => {
  it('keeps one conversation per item, widened when records overlap, for either pair order', async () => {
    const t1 = await store.threadFor('1000', '2000', ['r1']);
    await store.addMessage(t1, msg('first'));
    const t2 = await store.threadFor('2000', '1000', ['r1', 'r2']);
    expect(t2.id).toBe(t1.id);
    await store.addMessage(t2, msg('second'));
    const ts = await store.threads('2000', '1000');
    expect(ts).toHaveLength(1);
    expect(ts[0].recordIds.sort()).toEqual(['r1', 'r2']);
    expect(ts[0].messages.map((m) => m.body)).toEqual(['first', 'second']);
  });

  it('changes the pair version on every write', async () => {
    const v1 = await store.version('1000', '2000');
    const t = await store.threadFor('1000', '2000', ['r9']);
    await store.addMessage(t, msg('again'));
    expect(await store.version('2000', '1000')).not.toBe(v1);
  });

  it('records when a user last read a conversation', async () => {
    const [t] = await store.threads('1000', '2000');
    await store.markRead('u2', [t.id]);
    expect((await store.readsFor('u2')).get(t.id)).toBeGreaterThan(0);
    expect((await store.readsFor('u3')).size).toBe(0);
  });

  it('stores attachments in chunks and opens them to the pair once posted', async () => {
    const data = Buffer.alloc(1_300_000, 7);
    const id = await store.saveAttachment('big.bin', data, 'u1');
    let f = await store.getAttachment(id);
    expect(f!.companies).toBeNull();
    expect(f!.uploaderId).toBe('u1');
    const t = await store.threadFor('1000', '2000', ['r1']);
    await store.addMessage(t, msg('see file', { attachments: [{ fileId: id, fileName: 'big.bin', size: data.length }] }));
    f = await store.getAttachment(id);
    expect(f!.companies).toEqual(['1000', '2000']);
    expect(Buffer.compare(f!.data, data)).toBe(0);
  });

  it('clears everything', async () => {
    await store.clear();
    expect(await store.threads('1000', '2000')).toEqual([]);
    expect(await store.version('1000', '2000')).toBe('0');
  });
});
