import { apiError, requireUser } from '@/lib/server/auth';
import { markRead } from '@/lib/server/discussions';
import { notificationsFor, notificationsVersion } from '@/lib/server/notifications';
export const dynamic = 'force-dynamic';

/** The bell polls with ?v=<version it has>; when nothing was written anywhere since, the answer is tiny. */
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const have = new URL(req.url).searchParams.get('v');
    const version = await notificationsVersion();
    if (have && have === version) return Response.json({ version, same: true });
    return Response.json({ version, ...(await notificationsFor(u)) });
  } catch (e) { return apiError(e); }
}

/** Mark conversations read (one notification, or all of them). */
export async function POST(req: Request) {
  try {
    const u = await requireUser();
    const { threadIds } = await req.json() as { threadIds: string[] };
    await markRead(u, (threadIds ?? []).slice(0, 200));
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}
