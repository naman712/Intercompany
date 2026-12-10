import { prisma } from '@/lib/server/db';
import { apiError, requireUser } from '@/lib/server/auth';
import { isRunning, startRun } from '@/lib/server/runner';
import { audit } from '@/lib/server/audit';
import { getParams, setSetting } from '@/lib/server/config';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireUser();
    const runs = await prisma.recoRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30, select: { id: true, asOfDate: true, startedBy: true, startedAt: true, finishedAt: true, status: true, trigger: true, stats: true, durationMs: true } });
    return Response.json({ running: isRunning(), runs: runs.map((r) => ({ ...r, stats: JSON.parse(r.stats) })) });
  } catch (e) { return apiError(e); }
}

export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER']);
    const body = await req.json().catch(() => ({}));
    if (body.asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(body.asOfDate)) {
      const p = await getParams();
      if (p.asOfDate !== body.asOfDate) { await setSetting('recoParams', { ...p, asOfDate: body.asOfDate }); await audit(u.email, 'SETTINGS_CHANGE', 'recoParams.asOfDate', p.asOfDate, body.asOfDate); }
    }
    const id = await startRun(u.email, 'MANUAL');
    await audit(u.email, 'RECO_RUN_START', id);
    return Response.json({ id });
  } catch (e) { return apiError(e); }
}
