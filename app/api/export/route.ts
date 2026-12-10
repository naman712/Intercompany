import { apiError, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
import { exportPdf, exportXlsx } from '@/lib/server/export';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    const [a, b] = [q.get('a') ?? '', q.get('b') ?? ''].sort();
    if (!canSeePair(u, a, b)) throw new HttpError(403, 'Not allowed');
    const fmt = q.get('format') === 'pdf' ? 'pdf' : 'xlsx';
    const buf = fmt === 'pdf' ? await exportPdf(a, b) : await exportXlsx(a, b);
    await audit(u.email, 'EXPORT', `${a}-${b}`, undefined, { format: fmt });
    return new Response(buf, { headers: {
      'Content-Type': fmt === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="IC_Reco_${a}_${b}.${fmt}"`,
    } });
  } catch (e) { return apiError(e); }
}
