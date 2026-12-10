import { apiError, requireUser } from '@/lib/server/auth';
import { dashboard, type StreamFilter } from '@/lib/server/views';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    return Response.json(await dashboard(u, { a: q.get('a') ?? 'ALL', b: q.get('b') ?? 'ALL', stream: (q.get('stream') ?? 'ALL') as StreamFilter, view: q.get('view') ?? 'USD' }));
  } catch (e) { return apiError(e); }
}
