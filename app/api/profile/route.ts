import { cookies } from 'next/headers';
import { prisma } from '@/lib/server/db';
import { apiError, currentUser, HttpError, listProfiles, PROFILE_COOKIE } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';

export async function GET() {
  try { return Response.json({ current: await currentUser(), profiles: await listProfiles() }); } catch (e) { return apiError(e); }
}

export async function POST(req: Request) {
  try {
    const { userId } = await req.json() as { userId: string };
    const before = await currentUser();
    const u = await prisma.user.findFirst({ where: { id: userId, active: true } });
    if (!u) throw new HttpError(404, 'Profile not found or inactive');
    cookies().set(PROFILE_COOKIE, u.id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
    await audit(u.email, 'PROFILE_SWITCH', 'user', before ? { email: before.email } : undefined, { email: u.email, role: u.role, companyCode: u.companyCode });
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}
