import { prisma } from '@/lib/server/db';
import { apiError, requireUser } from '@/lib/server/auth';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    const s = q.get('q')?.trim();
    const action = q.get('action');
    const rows = await prisma.auditLog.findMany({
      where: {
        ...(action && action !== 'ALL' ? { action } : {}),
        ...(s ? { OR: [{ who: { contains: s } }, { entity: { contains: s } }, { action: { contains: s } }, { after: { contains: s } }] } : {}),
        ...(u.role === 'SPECIALIST' ? { who: { in: [u.email, 'system'] } } : {}),
      },
      orderBy: { at: 'desc' }, take: 500,
    });
    const actions = (await prisma.auditLog.findMany({ distinct: ['action'], select: { action: true } })).map((a) => a.action).sort();
    return Response.json({ rows, actions });
  } catch (e) { return apiError(e); }
}
