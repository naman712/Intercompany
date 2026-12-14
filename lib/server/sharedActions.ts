// On Vercel each server instance works on its own copy of the database, so a manual match or a manual entry made on
// one instance would never reach the others. Every such decision is therefore also written to a shared log in
// Firestore; before an instance shows results it replays the decisions it has not applied yet and re-runs.
// Locally (no Firestore) there is one database and this does nothing.
import { prisma } from './db';
import { getSetting, setSetting } from './config';
import type { SessionUser } from './auth';

export type Item = { recordId: string; side: string };
export type SharedAction =
  | { type: 'MANUAL_MATCH'; companyA: string; companyB: string; stream: string; items: Item[]; reasonCode: string; note: string | null }
  | { type: 'GROUP_ACTION'; action: 'ACCEPT' | 'UNMATCH' | 'REASON'; companyA: string; companyB: string; stream: string; items: Item[]; wasManual: boolean; reasonCode: string }
  | { type: 'JE_POST'; req: Record<string, unknown>; groupRecordIds: string[]; companyA: string; companyB: string; docNo: string }
  | { type: 'JE_UNDO'; id: string };
type Stored = { id: string; at: string; by: SessionUser; action: SharedAction };

const APPLIED = 'sharedActions:applied';
const RESET_SEEN = 'sharedActions:resetSeen';
const COLLECTION = 'icActions';

/** Where the log lives: Firestore on Vercel; none locally (one database). Tests can swap in their own. */
export interface ActionLog {
  append(id: string, row: Omit<Stored, 'id'>): Promise<void>;
  all(): Promise<Stored[]>;
  clear(): Promise<void>;
  getResetAt(): Promise<string | null>;
  setResetAt(at: string): Promise<void>;
}
const firestoreLog: ActionLog = {
  async append(id, row) { const { firestore } = await import('./chatStore'); await (await firestore()).collection(COLLECTION).doc(id).set(row); },
  async all() {
    const { firestore } = await import('./chatStore');
    const rows = await (await firestore()).collection(COLLECTION).orderBy('at').get();
    return rows.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Stored, 'id'>) }));
  },
  async clear() { const { firestore } = await import('./chatStore'); const db = await firestore(); await db.recursiveDelete(db.collection(COLLECTION)); },
  async getResetAt() { const { chatStore } = await import('./chatStore'); return chatStore().getMeta<string | null>('resetAt', null); },
  async setResetAt(at) { const { chatStore } = await import('./chatStore'); await chatStore().setMeta('resetAt', at); },
};
let override: ActionLog | null | undefined;
export function useActionLog(log: ActionLog | null) { override = log; lastSync = 0; }
async function actionLog(): Promise<ActionLog | null> {
  if (override !== undefined) return override;
  const { usesFirestore } = await import('./chatStore');
  return usesFirestore() ? firestoreLog : null;
}

/** Record a decision just made on this instance, so the other instances apply it too. */
export async function shareAction(by: SessionUser, action: SharedAction) {
  const log = await actionLog();
  if (!log) return;
  try {
    const at = new Date().toISOString();
    const id = `${at.replace(/[^0-9]/g, '')}-${Math.random().toString(36).slice(2, 8)}`;
    await log.append(id, { at, by: { id: by.id, name: by.name, email: by.email, role: by.role, companyCode: by.companyCode }, action: JSON.parse(JSON.stringify(action)) });
    const applied = await getSetting<string[]>(APPLIED, []);
    await setSetting(APPLIED, [...applied, id]);
  } catch (e) { console.error('shareAction', (e as Error).message); }
}

let syncing: Promise<boolean> | null = null;
let lastSync = 0;

/** Apply the decisions made on other instances that this one has not seen. True when anything changed. */
export function syncSharedActions(): Promise<boolean> {
  if (syncing) return syncing;
  if (Date.now() - lastSync < 2500) return Promise.resolve(false);
  lastSync = Date.now();
  syncing = (async () => {
    try {
      const log = await actionLog();
      if (!log) return false;
      let changed = false;
      // a reset done on another instance: start again from the demo data here too
      const resetAt = await log.getResetAt();
      if (resetAt && resetAt !== await getSetting<string | null>(RESET_SEEN, null)) {
        const { wipeTransactional, seedMaster, loadSeedFiles } = await import('./seedCore');
        await wipeTransactional({ keepShared: true });
        await seedMaster();
        await loadSeedFiles();
        await setSetting(RESET_SEEN, resetAt);
        await setSetting(APPLIED, []);
        changed = true;
      }
      const applied = new Set(await getSetting<string[]>(APPLIED, []));
      const todo = (await log.all()).filter((s) => !applied.has(s.id));
      if (!todo.length) return changed;
      for (const s of todo) {
        try { await replay(s); } catch (e) { console.error('replay', s.action.type, (e as Error).message); }
        applied.add(s.id);
      }
      await setSetting(APPLIED, [...applied]);
      return true;
    } catch (e) {
      console.error('syncSharedActions', (e as Error).message);
      return false;
    } finally { syncing = null; }
  })();
  return syncing;
}

/** After a reset: clear the shared log and tell the other instances to reset too. */
export async function resetSharedActions() {
  await setSetting(APPLIED, []);
  const log = await actionLog();
  if (!log) return;
  await log.clear();
  const at = new Date().toISOString();
  await log.setResetAt(at);
  await setSetting(RESET_SEEN, at);
}

const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every((v) => y.includes(v));
const idsOf = (json: string) => (JSON.parse(json) as Item[]).map((i) => i.recordId);

async function replay({ by, action: a }: Stored) {
  if (a.type === 'MANUAL_MATCH') {
    await prisma.manualMatch.create({ data: { companyA: a.companyA, companyB: a.companyB, stream: a.stream, recordIds: JSON.stringify(a.items), reasonCode: a.reasonCode, note: a.note, createdBy: by.email } });
  } else if (a.type === 'GROUP_ACTION') {
    const ids = a.items.map((i) => i.recordId);
    const mine = (await prisma.manualMatch.findMany({ where: { companyA: a.companyA, companyB: a.companyB } })).filter((m) => sameSet(idsOf(m.recordIds), ids));
    if (a.action === 'UNMATCH') {
      if (mine.length) await prisma.manualMatch.deleteMany({ where: { id: { in: mine.map((m) => m.id) } } });
      for (const side of ['A', 'B']) {
        const its = a.items.filter((i) => i.side === side);
        if (its.length) await prisma.manualMatch.create({ data: { companyA: a.companyA, companyB: a.companyB, stream: a.stream, recordIds: JSON.stringify(its), reasonCode: side === 'A' ? 'NOT_BOOKED_BY_BUYER' : 'NOT_IN_SELLER_BOOKS', note: `Unmatched by ${by.name}`, createdBy: by.email } });
      }
    } else if (mine.length) {
      await prisma.manualMatch.updateMany({ where: { id: { in: mine.map((m) => m.id) } }, data: { reasonCode: a.reasonCode } });
    } else {
      await prisma.manualMatch.create({ data: { companyA: a.companyA, companyB: a.companyB, stream: a.stream, recordIds: JSON.stringify(a.items), reasonCode: a.reasonCode, note: a.action === 'ACCEPT' ? `Accepted by ${by.name}` : `Reason changed by ${by.name}`, createdBy: by.email } });
    }
  } else if (a.type === 'JE_POST') {
    const { postJournal } = await import('./journal');
    const { localLatestRun } = await import('./runner');
    const run = await localLatestRun();
    if (!run) return;
    // the item's id differs per instance: find it by its records
    const g = await prisma.matchGroup.findFirst({ where: { runId: run.id, status: { not: 'REJECTED' }, items: { some: { recordId: { in: a.groupRecordIds } } } } });
    if (!g) return;
    await postJournal({ ...(a.req as object), groupId: g.id } as never, by, { replay: true, docNo: a.docNo });
  } else if (a.type === 'JE_UNDO') {
    const { undoJournal } = await import('./journal');
    const je = await prisma.journalEntry.findUnique({ where: { id: a.id } });
    if (je?.status === 'POSTED') await undoJournal(a.id, by, { replay: true });
  }
}
