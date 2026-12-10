import fs from 'fs';
import { prisma } from '@/lib/server/db';
import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { analyseBuffer } from '@/lib/server/ingest';
import { startRun } from '@/lib/server/runner';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const u = await requireUser();
    const batches = await prisma.ingestBatch.findMany({ where: u.role === 'SPECIALIST' ? { companyCode: u.companyCode! } : {}, orderBy: { createdAt: 'desc' }, take: 200 });
    const counts = await prisma.icRecord.groupBy({ by: ['companyCode', 'dataType'], _count: { _all: true } });
    return Response.json({ batches, counts });
  } catch (e) { return apiError(e); }
}

export async function DELETE(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER']);
    const id = new URL(req.url).searchParams.get('id');
    const b = await prisma.ingestBatch.findUnique({ where: { id: id ?? '' } });
    if (!b) throw new HttpError(404, 'Batch not found');
    const recs = await prisma.icRecord.findMany({ where: { batchId: b.id }, select: { id: true } });
    const ids = recs.map((r) => r.id);
    for (let i = 0; i < ids.length; i += 500) await prisma.derivedKey.deleteMany({ where: { recordId: { in: ids.slice(i, i + 500) } } });
    await prisma.icRecord.deleteMany({ where: { batchId: b.id } });
    await prisma.ingestBatch.update({ where: { id: b.id }, data: { status: 'DELETED', message: `${ids.length} record(s) removed by ${u.email}` } });
    await audit(u.email, 'BATCH_DELETE', b.id, { companyCode: b.companyCode, dataType: b.dataType, fileName: b.fileName }, { recordsRemoved: ids.length });
    await startRun(`auto after batch delete by ${u.email}`, 'AUTO');
    return Response.json({ removed: ids.length });
  } catch (e) { return apiError(e); }
}

/** Re-detect a stored upload (returns detection only). */
export async function POST(req: Request) {
  try {
    await requireUser(['CONTROLLER', 'SPECIALIST']);
    const { fileId } = await req.json();
    const f = await prisma.storedFile.findUnique({ where: { id: fileId } });
    if (!f || !fs.existsSync(f.path)) throw new HttpError(404, 'Stored file not found');
    const { datasets } = await analyseBuffer(f.fileName, fs.readFileSync(f.path));
    return Response.json({ fileId, datasets: datasets.map((d) => ({ ...d, preview: d.preview.slice(0, 5) })) });
  } catch (e) { return apiError(e); }
}
