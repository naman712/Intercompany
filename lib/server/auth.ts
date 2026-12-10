// No sign-in: the demo runs as a chosen profile. The profile is a user id in a cookie, switched from the
// account menu (POST /api/profile). Roles and company scope are still enforced on every route from it.
import { cookies } from 'next/headers';
import { prisma } from './db';

export type Role = 'CONTROLLER' | 'SPECIALIST' | 'VIEWER';
export interface SessionUser { id: string; name: string; email: string; role: Role; companyCode: string | null }

export const PROFILE_COOKIE = 'ic_profile';
const SELECT = { id: true, name: true, email: true, role: true, companyCode: true } as const;

/** The active profile: the cookie's user if it is still active, otherwise the Group Controller. */
export async function currentUser(): Promise<SessionUser | null> {
  const id = cookies().get(PROFILE_COOKIE)?.value;
  const u = (id && await prisma.user.findFirst({ where: { id, active: true }, select: SELECT }))
    || await prisma.user.findFirst({ where: { role: 'CONTROLLER', active: true }, orderBy: { email: 'asc' }, select: SELECT });
  return (u as SessionUser | null) ?? null;
}

export async function listProfiles(): Promise<SessionUser[]> {
  const rows = await prisma.user.findMany({ where: { active: true }, select: SELECT });
  const order: Record<string, number> = { CONTROLLER: 0, SPECIALIST: 1, VIEWER: 2 };
  return (rows as SessionUser[]).sort((a, b) => order[a.role] - order[b.role] || (a.companyCode ?? '').localeCompare(b.companyCode ?? '') || a.name.localeCompare(b.name));
}

export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function requireUser(roles?: Role[]): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) throw new HttpError(401, 'No active profile – run npm run setup to seed users');
  if (roles && !roles.includes(u.role)) throw new HttpError(403, 'Not allowed for your role');
  return u;
}

/** May this user see the pair? Specialists only pairs including their own company. */
export function canSeePair(u: SessionUser, a: string, b: string) {
  return u.role !== 'SPECIALIST' || a === u.companyCode || b === u.companyCode;
}
/** Reconciliation decisions (match, entries, verdicts) belong to the two companies' specialists. The Group Controller only oversees and sends reminders. */
export function canActOnPair(u: SessionUser, a: string, b: string) {
  return u.role === 'SPECIALIST' && (a === u.companyCode || b === u.companyCode);
}

export function apiError(e: unknown) {
  const status = e instanceof HttpError ? e.status : 500;
  const message = e instanceof Error ? e.message : String(e);
  if (status === 500) console.error(e);
  return Response.json({ error: message }, { status });
}
