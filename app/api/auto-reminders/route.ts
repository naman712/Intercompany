import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { autoReminderStatus, runAutoReminders, saveAutoReminderSettings, type AutoReminderSettings } from '@/lib/server/autoReminders';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Daily check (Vercel Cron, see vercel.json): sends the period's reminders once they are due. With CRON_SECRET set,
 * Vercel sends it as a bearer token and other callers are refused. With ?status=1, a signed-in user gets the status.
 */
export async function GET(req: Request) {
  try {
    if (new URL(req.url).searchParams.get('status')) { await requireUser(); return Response.json(await autoReminderStatus()); }
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) throw new HttpError(401, 'Not allowed');
    return Response.json(await runAutoReminders({ by: 'schedule' }));
  } catch (e) { return apiError(e); }
}

/** Group Controller: save the settings, or send the reminders now. */
export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER']);
    const body = await req.json() as { action: 'SAVE'; settings: AutoReminderSettings } | { action: 'SEND_NOW' };
    if (body.action === 'SAVE') {
      try { await saveAutoReminderSettings(body.settings); } catch (e) { throw new HttpError(400, (e as Error).message); }
      await audit(u.email, 'SETTINGS_CHANGE', 'autoReminders', undefined, body.settings);
      return Response.json(await autoReminderStatus());
    }
    if (body.action === 'SEND_NOW') {
      const r = await runAutoReminders({ force: true, by: u.email });
      return Response.json({ ...r, status: await autoReminderStatus() });
    }
    throw new HttpError(400, 'Unknown action');
  } catch (e) { return apiError(e); }
}
