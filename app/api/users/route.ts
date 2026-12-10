import { prisma } from '@/lib/server/db';
import { apiError, requireUser } from '@/lib/server/auth';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    await requireUser();
    const users = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true, companyCode: true }, orderBy: { name: 'asc' } });
    return Response.json({ users });
  } catch (e) { return apiError(e); }
}
