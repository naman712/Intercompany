import { apiError, requireUser } from '@/lib/server/auth';
import { addMessage, addMessages, discussionsVersion, listDiscussions } from '@/lib/server/discussions';
import { audit } from '@/lib/server/audit';
export const dynamic = 'force-dynamic';

/** Every conversation for a pair, with unread counts for the current user. */
export async function GET(req: Request) {
  try {
    const u = await requireUser();
    const q = new URL(req.url).searchParams;
    const a = q.get('a') ?? '', b = q.get('b') ?? '';
    // ?version=1 answers only whether anything changed, so open pages can check every few seconds
    if (q.get('version')) return Response.json({ version: await discussionsVersion(u, a, b) });
    const [threads, version] = await Promise.all([listDiscussions(u, a, b), discussionsVersion(u, a, b)]);
    return Response.json({ threads, version });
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
      const { items, ...base } = body;
      const ms = await addMessages(u, base, items as string[][]);
      for (const m of ms) await audit(u.email, 'REMINDER', m.discussionId, undefined, { body: m.body, to: m.toCompany });
      return Response.json({ count: body.items.length });
    }
    const m = await addMessage(u, body);
    if (m.kind !== 'MESSAGE') await audit(u.email, m.kind === 'VERDICT' ? 'VERDICT' : 'REMINDER', m.discussionId, undefined, { body: m.body, verdict: m.verdict, to: m.toCompany });
    return Response.json({ id: m.id });
  } catch (e) { return apiError(e); }
}
