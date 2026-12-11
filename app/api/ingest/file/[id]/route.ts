import fs from 'fs';
import { prisma } from '@/lib/server/db';
import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const u = await requireUser();
    const f = await prisma.storedFile.findUnique({ where: { id: params.id } });
    if (!f || !fs.existsSync(f.path)) throw new HttpError(404, 'File not found');
    if (u.role === 'SPECIALIST') {
      const b = await prisma.ingestBatch.findFirst({ where: { fileId: f.id } });
      if (b && b.companyCode !== u.companyCode) throw new HttpError(403, 'Not your company');
    }
    await audit(u.email, 'SOURCE_FILE_DOWNLOAD', f.id, undefined, { fileName: f.fileName });
    return new Response(fs.readFileSync(f.path), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${f.fileName.replace(/"/g, '')}"` } });
  } catch (e) { return apiError(e); }
}
