import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { storeFile } from '@/lib/server/ingest';
export const dynamic = 'force-dynamic';

const MAX = 10 * 1024 * 1024;

/** Upload a file to attach to a message. Only the two companies' specialists write messages. */
export async function POST(req: Request) {
  try {
    await requireUser(['SPECIALIST']);
    const f = (await req.formData()).get('file');
    if (!(f instanceof File)) throw new HttpError(400, 'No file');
    if (f.size > MAX) throw new HttpError(400, 'Files can be up to 10 MB');
    const fileId = await storeFile(f.name, Buffer.from(await f.arrayBuffer()));
    return Response.json({ fileId, fileName: f.name, size: f.size });
  } catch (e) { return apiError(e); }
}
