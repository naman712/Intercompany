import { apiError, requireUser } from '@/lib/server/auth';
import { latestRun } from '@/lib/server/runner';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    await requireUser(['CONTROLLER']);
    const run = await latestRun();
    return Response.json({ run: run ? { id: run.id, finishedAt: run.finishedAt, asOfDate: run.asOfDate, stats: JSON.parse(run.stats) } : null, accuracy: run?.accuracy ? JSON.parse(run.accuracy) : null });
  } catch (e) { return apiError(e); }
}
