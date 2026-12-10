import { prisma } from '@/lib/server/db';
import { apiError, requireUser } from '@/lib/server/auth';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const u = await requireUser();
    const conns = await prisma.erpConnection.findMany({ where: u.role === 'SPECIALIST' ? { companyCode: u.companyCode! } : {}, orderBy: { companyCode: 'asc' } });
    return Response.json({ connections: conns.map(({ secretEnc, ...c }) => ({ ...c, hasSecret: !!secretEnc })) });
  } catch (e) { return apiError(e); }
}
