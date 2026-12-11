import { apiError, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
import { chatStore } from '@/lib/server/chatStore';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';

/** Download an attachment – for users who can see the pair whose conversation holds it, or its uploader before it is sent. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const u = await requireUser();
    const f = await chatStore().getAttachment(params.id);
    const allowed = f && (f.companies ? canSeePair(u, f.companies[0], f.companies[1]) : f.uploaderId === u.id);
    if (!f || !allowed) throw new HttpError(404, 'Attachment not found');
    await audit(u.email, 'ATTACHMENT_DOWNLOAD', params.id, undefined, { fileName: f.fileName, pair: f.companies?.join('-') ?? null });
    return new Response(new Uint8Array(f.data), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.fileName)}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}` } });
  } catch (e) { return apiError(e); }
}
