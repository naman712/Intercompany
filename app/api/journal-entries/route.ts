import { prisma } from '@/lib/server/db';
import { apiError, canActOnPair, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
import { postJournal, previewJournal, type JeRequest } from '@/lib/server/journal';
export const dynamic = 'force-dynamic';

/** Journal entries posted for a pair. */
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    const a = q.get('a') ?? '', b = q.get('b') ?? '';
    if (!canSeePair(u, a, b)) throw new HttpError(403, 'You can only see pairs that include your company');
    const rows = await prisma.journalEntry.findMany({ where: { OR: [{ companyA: a, companyB: b }, { companyA: b, companyB: a }] }, orderBy: { createdAt: 'desc' } });
    return Response.json({ entries: rows.map((r) => ({ ...r, lines: JSON.parse(r.lines), createdRecordIds: JSON.parse(r.createdRecordIds), sourceRecordIds: JSON.parse(r.sourceRecordIds) })) });
  } catch (e) { return apiError(e); }
}

/** Preview (dryRun) or post a journal entry that fixes one item. */
export async function POST(req: Request) {
  try {
    const u = await requireUser(['SPECIALIST']);
    const body = await req.json() as JeRequest & { dryRun?: boolean };
    const g = await prisma.matchGroup.findUnique({ where: { id: body.groupId }, select: { companyA: true, companyB: true } });
    if (!g) throw new HttpError(404, 'This item has changed – reload the page');
    if (!canActOnPair(u, g.companyA, g.companyB)) throw new HttpError(403, 'You can only work on pairs that include your company');
    if (!['MISSING', 'DIFFERENCE', 'REVERSAL'].includes(body.kind)) throw new HttpError(400, 'Unknown entry type');
    if (body.dryRun) return Response.json({ preview: await previewJournal(body, u) });
    return Response.json(await postJournal(body, u));
  } catch (e) { return apiError(e); }
}
