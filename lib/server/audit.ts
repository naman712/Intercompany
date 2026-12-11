// The audit log. With Firebase configured every entry goes to Firestore (collection auditLog), so all server
// instances write to one permanent log; otherwise to the app's database. Reset demo does not clear it.
import { prisma } from './db';
import { firestore, usesFirestore } from './chatStore';

export interface AuditRow { id: string | number; at: string; who: string; action: string; entity: string; before: string | null; after: string | null }

const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function audit(who: string, action: string, entity: string, before?: unknown, after?: unknown) {
  const row = { at: new Date().toISOString(), who, action, entity, before: json(before), after: json(after) };
  if (usesFirestore()) {
    try { await (await firestore()).collection('auditLog').add(row); return; } catch (e) {
      // never lose an entry: fall back to the local database and say so in the server log
      console.error('audit: Firestore write failed, kept locally', (e as Error).message);
    }
  }
  await prisma.auditLog.create({ data: { who, action, entity, before: row.before, after: row.after } });
}

/** Latest entries first, filtered by action, free text and (for specialists) whose entries they may see. */
export async function listAudit(f: { action?: string | null; q?: string | null; onlyWho?: string[] }, limit = 500): Promise<{ rows: AuditRow[]; actions: string[] }> {
  const s = f.q?.trim().toLowerCase();
  const keep = (r: AuditRow) => (!f.action || f.action === 'ALL' || r.action === f.action)
    && (!f.onlyWho || f.onlyWho.includes(r.who))
    && (!s || [r.who, r.entity, r.action, r.after, r.before].some((v) => v?.toLowerCase().includes(s)));
  let all: AuditRow[];
  if (usesFirestore()) {
    const snap = await (await firestore()).collection('auditLog').orderBy('at', 'desc').limit(5000).get();
    all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditRow, 'id'>) }));
  } else {
    all = (await prisma.auditLog.findMany({ orderBy: { at: 'desc' }, take: 5000 })).map((r) => ({ ...r, at: r.at.toISOString() }));
  }
  const visible = all.filter((r) => !f.onlyWho || f.onlyWho.includes(r.who));
  return { rows: all.filter(keep).slice(0, limit), actions: [...new Set(visible.map((r) => r.action))].sort() };
}
