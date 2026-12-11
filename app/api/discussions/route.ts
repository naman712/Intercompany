import { apiError, requireUser } from '@/lib/server/auth';
import { addMessage, listDiscussions } from '@/lib/server/discussions';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';

/** Every conversation for a pair, with unread counts for the current user. */
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    return Response.json({ threads: await listDiscussions(u, q.get('a') ?? '', q.get('b') ?? '') });
  } catch (e) { return apiError(e); }
}

/** Post a message, a verdict or (Group Controller) a reminder on an item. */
export async function POST(req: Request) {
  try {
    const u = await requireUser();
    const body = await req.json();
    if (body.kind === 'EVENT') return Response.json({ error: 'Not allowed' }, { status: 400 });
    // reminders on several items at once: items is a list of record-id lists, one per item
    if (body.kind === 'REMINDER' && Array.isArray(body.items)) {
      if (!body.items.length || body.items.length > 500) return Response.json({ error: 'Select between 1 and 500 items' }, { status: 400 });
      for (const recordIds of body.items as string[][]) {
        const m = await addMessage(u, { ...body, recordIds });
        await audit(u.email, 'REMINDER', m.discussionId, undefined, { body: m.body, to: m.toCompany });
      }
      return Response.json({ count: body.items.length });
    }
    const m = await addMessage(u, body);
    if (m.kind !== 'MESSAGE') await audit(u.email, m.kind === 'VERDICT' ? 'VERDICT' : 'REMINDER', m.discussionId, undefined, { body: m.body, verdict: m.verdict, to: m.toCompany });
    return Response.json({ id: m.id });
  } catch (e) { return apiError(e); }
}
