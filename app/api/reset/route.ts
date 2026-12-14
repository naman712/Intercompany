import { apiError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { loadSeedFiles, seedMaster, wipeTransactional } from '@/lib/server/seedCore';
import { runAndWait } from '@/lib/server/runner';
import { resetSharedActions } from '@/lib/server/sharedActions';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export async function POST() {
  try {
    const u = await requireUser(['CONTROLLER']);
    await wipeTransactional();
    await seedMaster();
    await loadSeedFiles();
    await resetSharedActions(); // other server instances reset on their next request
    await audit(u.email, 'RESET_DEMO', 'all', undefined, { reloaded: 'seed files (all companies)' });
    const runId = await runAndWait(`reset by ${u.email}`); // finish before answering: Vercel freezes work after the response
    return Response.json({ ok: true, runId });
  } catch (e) { return apiError(e); }
}
