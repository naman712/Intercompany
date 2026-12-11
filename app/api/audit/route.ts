import { apiError, requireUser } from '@/lib/server/auth';
import { listAudit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    // specialists see their own entries and the system's; the controller and viewers see everything
    return Response.json(await listAudit({ action: q.get('action'), q: q.get('q'), onlyWho: u.role === 'SPECIALIST' ? [u.email, 'system', 'schedule'] : undefined }));
  } catch (e) { return apiError(e); }
}
