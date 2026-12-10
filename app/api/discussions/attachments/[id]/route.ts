import fs from 'node:fs';
import { prisma } from '@/lib/server/db';
import { apiError, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
export const dynamic = 'force-dynamic';

/** Download an attachment – only for users who can see the pair whose conversation holds it. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const u = await requireUser();
    const msg = await prisma.discussionMessage.findFirst({ where: { attachments: { contains: `"${params.id}"` } }, include: { discussion: true } });
    if (!msg || !canSeePair(u, msg.discussion.companyA, msg.discussion.companyB)) throw new HttpError(404, 'Attachment not found');
    const f = await prisma.storedFile.findUnique({ where: { id: params.id } });
    if (!f || !fs.existsSync(f.path)) throw new HttpError(404, 'Attachment not found');
    return new Response(fs.readFileSync(f.path), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.fileName)}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}` } });
  } catch (e) { return apiError(e); }
}
