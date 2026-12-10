import { apiError, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
import { pairDetail, pairStatement } from '@/lib/server/pair';
import type { StreamFilter } from '@/lib/server/views';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    const a = q.get('a') ?? '', b = q.get('b') ?? '';
    if (!a || !b || a === b) throw new HttpError(400, 'Select two different companies');
    if (!canSeePair(u, a, b)) throw new HttpError(403, 'You can only see pairs that include your company');
    if (q.get('summary')) { const s = await pairStatement(a, b, (q.get('stream') ?? 'ALL') as StreamFilter); return Response.json({ statement: s?.statement ?? null }); }
    const d = await pairDetail(a, b);
    if (!d) throw new HttpError(404, 'No reconciliation run yet');
    return Response.json(d);
  } catch (e) { return apiError(e); }
}
