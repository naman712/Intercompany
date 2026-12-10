import { apiError, requireUser } from '@/lib/server/auth';
import { undoJournal } from '@/lib/server/journal';
export const dynamic = 'force-dynamic';

/** Undo a posted journal entry: its records leave the books and the item reopens. */
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const u = await requireUser(['SPECIALIST']);
    await undoJournal(params.id, u);
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}
