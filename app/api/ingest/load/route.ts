import fs from 'fs';
import { prisma } from '@/lib/server/db';
import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { analyseBuffer, loadDatasets, type LoadRequest } from '@/lib/server/ingest';
import { startRun } from '@/lib/server/runner';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER', 'SPECIALIST']);
    const body = await req.json() as { fileId: string; requests: LoadRequest[] };
    const f = await prisma.storedFile.findUnique({ where: { id: body.fileId } });
    if (!f || !fs.existsSync(f.path)) throw new HttpError(404, 'Uploaded file not found – please upload again');
    const { sheets, datasets } = await analyseBuffer(f.fileName, fs.readFileSync(f.path));
    const results = await loadDatasets(u, 'UPLOAD', f.fileName, f.id, sheets, datasets, body.requests);
    let runId: string | null = null;
    if (results.some((r) => r.status === 'LOADED')) runId = await startRun(`auto after upload by ${u.email}`, 'AUTO');
    return Response.json({ results, runId });
  } catch (e) { return apiError(e); }
}
