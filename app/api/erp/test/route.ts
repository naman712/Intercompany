import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { testConnection } from '@/lib/server/erp';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER', 'SPECIALIST']);
    const { companyCode } = await req.json();
    if (u.role === 'SPECIALIST' && companyCode !== u.companyCode) throw new HttpError(403, 'You can only test your own company connection');
    const r = await testConnection(companyCode);
    await audit(u.email, 'ERP_TEST', companyCode, undefined, r);
    return Response.json(r);
  } catch (e) { return apiError(e); }
}
