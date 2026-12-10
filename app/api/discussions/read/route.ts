import { apiError, requireUser } from '@/lib/server/auth';
import { markRead } from '@/lib/server/discussions';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const u = await requireUser();
    const { ids } = await req.json() as { ids: string[] };
    await markRead(u, (ids ?? []).slice(0, 50));
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}
