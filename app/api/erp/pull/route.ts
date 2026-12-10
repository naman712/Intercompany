import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { pullNow } from '@/lib/server/erp';
import { prisma } from '@/lib/server/db';
import { startRun } from '@/lib/server/runner';
export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER', 'SPECIALIST']);
    const { companyCode } = await req.json();
    if (u.role === 'SPECIALIST' && companyCode !== u.companyCode) throw new HttpError(403, 'You can only pull data for your own company');
    if (u.role === 'SPECIALIST') {
      const resp = await prisma.uploadResponsibility.findUnique({ where: { companyCode } });
      if (resp && resp.primaryUserId !== u.id && resp.backupUserId !== u.id) throw new HttpError(403, 'You are not listed as uploader for this company');
    }
    const result = await pullNow(companyCode, u);
    const runId = await startRun(`auto after ERP pull by ${u.email}`, 'AUTO');
    return Response.json({ result, runId });
  } catch (e) { return apiError(e); }
}
