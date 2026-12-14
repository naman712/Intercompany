import { apiError, requireUser } from '@/lib/server/auth';
import { glCompare } from '@/lib/server/glCompare';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  try {
    await requireUser();
    const q = new URL(req.url).searchParams;
    const a = q.get('a'), b = q.get('b');
    if (!a || !b || a === b) return Response.json({ error: 'Pick two different companies' }, { status: 400 });
    return Response.json(await glCompare(a, b));
  } catch (e) { return apiError(e); }
}
