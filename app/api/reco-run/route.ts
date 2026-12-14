import { prisma } from '@/lib/server/db';
import { apiError, requireUser } from '@/lib/server/auth';
import { isRunning, latestRun, runAndWait } from '@/lib/server/runner';
import { audit } from '@/lib/server/audit';
import { getParams, saveParams } from '@/lib/server/config';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

export async function GET(req: Request) {
  try {
    await requireUser();
    // ?latest=1: a small key that changes whenever the results change (a run, a manual match or a manual entry). Pages
    // poll it and reload when it moves. It is built from the results, not the run id, so every server instance gives
    // the same key for the same results. Asking also makes this instance pick up changes made on other instances.
    if (new URL(req.url).searchParams.get('latest')) {
      const run = await latestRun();
      const [mm, je, moved] = await Promise.all([
        prisma.manualMatch.count(), prisma.journalEntry.count({ where: { status: 'POSTED' } }),
        run ? prisma.matchGroup.count({ where: { runId: run.id, status: { in: ['MANUAL', 'REJECTED'] } } }) : 0,
      ]);
      return Response.json({ key: run ? `${run.stats.length}:${hash(run.stats)}:${mm}:${je}:${moved}` : '' });
    }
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
