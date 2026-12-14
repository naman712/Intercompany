import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { autoReminderStatus, saveAutoReminderSettings, type AutoReminderSettings } from '@/lib/server/autoReminders';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Auto reminders are shown for the demo only: the settings can be configured, but nothing is ever sent (no daily
 * cron, no "send now"). runAutoReminders in lib/server/autoReminders.ts is kept for when sending is switched on.
 */
export async function GET() {
  try { await requireUser(); return Response.json(await autoReminderStatus()); } catch (e) { return apiError(e); }
}

/** Group Controller: save the settings, or send the reminders now. */
export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER']);
    const body = await req.json() as { action: 'SAVE'; settings: AutoReminderSettings };
    if (body.action === 'SAVE') {
      try { await saveAutoReminderSettings(body.settings); } catch (e) { throw new HttpError(400, (e as Error).message); }
      await audit(u.email, 'SETTINGS_CHANGE', 'autoReminders', undefined, body.settings);
      return Response.json(await autoReminderStatus());
    }
    throw new HttpError(400, 'Unknown action');
  } catch (e) { return apiError(e); }
}
