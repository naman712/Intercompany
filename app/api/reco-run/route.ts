import { prisma } from '@/lib/server/db';
import { apiError, requireUser } from '@/lib/server/auth';
import { isRunning, runAndWait } from '@/lib/server/runner';
import { audit } from '@/lib/server/audit';
import { getParams, saveParams } from '@/lib/server/config';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    await requireUser();
    const runs = await prisma.recoRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30, select: { id: true, asOfDate: true, startedBy: true, startedAt: true, finishedAt: true, status: true, trigger: true, stats: true, durationMs: true } });
    return Response.json({ running: isRunning(), runs: runs.map((r) => ({ ...r, stats: JSON.parse(r.stats) })) });
  } catch (e) { return apiError(e); }
}

/** Runs the reconciliation and answers when it has finished (a few seconds), so the page can show the new results. */
export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER']);
    const body = await req.json().catch(() => ({}));
    if (body.asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(body.asOfDate)) {
      const p = await getParams();
      if (p.asOfDate !== body.asOfDate) { await saveParams({ ...p, asOfDate: body.asOfDate }); await audit(u.email, 'SETTINGS_CHANGE', 'recoParams.asOfDate', p.asOfDate, body.asOfDate); }
    }
    await audit(u.email, 'RECO_RUN_START', 'manual');
    const id = await runAndWait(u.email, 'MANUAL');
    const run = await prisma.recoRun.findUnique({ where: { id }, select: { id: true, status: true, durationMs: true, stats: true } });
    if (run?.status === 'FAILED') return Response.json({ error: `The run failed: ${JSON.parse(run.stats).error ?? 'unknown error'}` }, { status: 500 });
    return Response.json({ id, status: run?.status, durationMs: run?.durationMs });
  } catch (e) { return apiError(e); }
}
