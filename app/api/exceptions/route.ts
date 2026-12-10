import { prisma } from '@/lib/server/db';
import { apiError, canActOnPair, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { latestRun } from '@/lib/server/runner';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const run = await latestRun();
    if (!run) return Response.json({ exceptions: [] });
    const q = new URL(req.url).searchParams;
    const a = q.get('a'), b = q.get('b');
    const rows = await prisma.exception.findMany({ where: { runId: run.id }, include: { comments: { orderBy: { createdAt: 'asc' } } }, orderBy: [{ ageDays: 'desc' }] });
    const list = rows.filter((e) => canSeePair(u, e.companyA, e.companyB) && (!a || a === 'ALL' || e.companyA === a || e.companyB === a) && (!b || b === 'ALL' || e.companyA === b || e.companyB === b))
      .map((e) => ({ ...e, recordIds: JSON.parse(e.recordIds) as string[] }));
    const recIds = [...new Set(list.flatMap((e) => e.recordIds))].slice(0, 5000);
    const recs = await prisma.icRecord.findMany({ where: { id: { in: recIds } }, select: { id: true, companyCode: true, dataType: true, docType: true, docNo: true, postingDate: true, reference: true, itemText: true, amountDc: true, docCurrency: true, batchId: true } });
    const batchIds = [...new Set(recs.map((r) => r.batchId).filter(Boolean))] as string[];
    const batches = await prisma.ingestBatch.findMany({ where: { id: { in: batchIds } }, select: { id: true, source: true, fileName: true, sheetName: true } });
    const bMap = new Map(batches.map((b) => [b.id, b]));
    const withSrc = recs.map(({ batchId, ...r }) => { const b = batchId ? bMap.get(batchId) : undefined; return { ...r, source: b ? { kind: b.source, fileName: b.fileName, sheetName: b.sheetName } : null }; });
    return Response.json({ exceptions: list, records: Object.fromEntries(withSrc.map((r) => [r.id, r])) });
  } catch (e) { return apiError(e); }
}

const SPECIALIST_STATUSES = ['OPEN', 'IN_PROGRESS', 'PROPOSED', 'RESOLVED'];
export async function PATCH(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER', 'SPECIALIST']);
    const body = await req.json() as { id: string; status?: string; ownerUserId?: string | null; comment?: string; proposedEntry?: string; resolutionType?: string };
    const ex = await prisma.exception.findUnique({ where: { id: body.id } });
    if (!ex) throw new HttpError(404, 'Exception not found');
    if (!canActOnPair(u, ex.companyA, ex.companyB)) throw new HttpError(403, 'You can only work on exceptions of pairs that include your company');
    const data: Record<string, unknown> = {};
    if (body.status && body.status !== ex.status) {
      if (body.status === 'ACCEPTED' && u.role !== 'CONTROLLER') throw new HttpError(403, 'Only the Group IC Controller can accept a resolution');
      if (u.role === 'SPECIALIST' && !SPECIALIST_STATUSES.includes(body.status)) throw new HttpError(403, 'Not allowed');
      if (body.status === 'PROPOSED' && !(body.proposedEntry ?? ex.proposedEntry ?? ex.suggestedEntry)) throw new HttpError(400, 'A proposed resolution needs a journal entry text');
      data.status = body.status;
      if (body.status === 'PROPOSED' && !body.proposedEntry && !ex.proposedEntry) data.proposedEntry = ex.suggestedEntry;
    }
    if (body.ownerUserId !== undefined) data.ownerUserId = body.ownerUserId || null;
    if (body.proposedEntry !== undefined) data.proposedEntry = body.proposedEntry;
    if (body.resolutionType !== undefined) data.resolutionType = body.resolutionType;
    if (Object.keys(data).length) {
      await prisma.exception.update({ where: { id: ex.id }, data });
      await audit(u.email, 'EXCEPTION_UPDATE', ex.id, { status: ex.status, ownerUserId: ex.ownerUserId, proposedEntry: ex.proposedEntry }, data);
    }
    if (body.comment?.trim()) {
      await prisma.exceptionComment.create({ data: { exceptionId: ex.id, userName: u.name, text: body.comment.trim() } });
      await audit(u.email, 'EXCEPTION_COMMENT', ex.id, undefined, { comment: body.comment.trim() });
    }
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}
