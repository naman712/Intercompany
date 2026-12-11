import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { chatStore } from '@/lib/server/chatStore';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';

/** Upload a file to attach to a message. Only the two companies' specialists write messages. */
export async function POST(req: Request) {
  try {
    const u = await requireUser(['SPECIALIST']);
    const store = chatStore();
    const f = (await req.formData()).get('file');
    if (!(f instanceof File)) throw new HttpError(400, 'No file');
    if (f.size > store.maxAttachmentBytes) throw new HttpError(400, `Files can be up to ${store.maxAttachmentBytes / 1024 / 1024} MB`);
    const fileId = await store.saveAttachment(f.name, Buffer.from(await f.arrayBuffer()), u.id);
    await audit(u.email, 'ATTACHMENT_UPLOAD', fileId, undefined, { fileName: f.name, size: f.size });
    return Response.json({ fileId, fileName: f.name, size: f.size });
  } catch (e) { return apiError(e); }
}
