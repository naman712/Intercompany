'use client';
// Bell in the top bar: new messages, verdicts and reminders for the signed-in user, updated every few seconds
// without a page refresh. A new one also pops up briefly. Clicking one opens that item on the pair page.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Box, Divider, IconButton, Menu, MenuItem, Tooltip, Typography } from '@neofloai/atoms';
import { BellIcon, BellRingingIcon, ChatCircleTextIcon, GavelIcon, XIcon } from '@neofloai/atoms/icons';
import { companyLabel } from '@/lib/labels';

interface Note {
  id: string; kind: string; createdAt: string; a: string; b: string; recordIds: string[]; threadId: string;
  authorName: string; companyCode: string | null; toCompany: string | null; body: string; unread: boolean;
}

const POLL_MS = 3000;

const title = (n: Note) => n.kind === 'REMINDER'
  ? `Reminder from ${n.authorName}${n.toCompany ? ` to ${companyLabel(n.toCompany)}` : ''}`
  : n.kind === 'VERDICT' ? `${n.authorName} recorded a verdict` : `${n.authorName}${n.companyCode ? ` · ${companyLabel(n.companyCode)}` : ''}`;
const Icon = ({ kind }: { kind: string }) => (kind === 'REMINDER' ? <BellRingingIcon size={16} /> : kind === 'VERDICT' ? <GavelIcon size={16} /> : <ChatCircleTextIcon size={16} />);
const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
export const itemHref = (n: { a: string; b: string; recordIds: string[] }) => `/pair/${n.a}/${n.b}?open=${encodeURIComponent(n.recordIds[0] ?? '')}`;

export default function NotificationBell({ userId }: { userId: string }) {
  const router = useRouter();
  const [notes, setNotes] = React.useState<Note[]>([]);
  const [unread, setUnread] = React.useState(0);
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const [toast, setToast] = React.useState<Note | null>(null);
  const version = React.useRef<string | null>(null);
  const seen = React.useRef<Set<string> | null>(null); // ids already shown, so only new ones pop up

  const poll = React.useCallback(async (force = false) => {
    try {
      const res = await fetch(`/api/notifications${!force && version.current ? `?v=${encodeURIComponent(version.current)}` : ''}`, { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      // The profile was switched in another tab (they share the cookie): reload so this page shows that profile too.
      if (d.userId && d.userId !== userId) { window.location.reload(); return; }
      version.current = d.version;
      if (d.same) return;
      const items = d.items as Note[];
      if (seen.current) {
        const fresh = items.find((n) => n.unread && !seen.current!.has(n.id));
        if (fresh) setToast(fresh);
      }
      seen.current = new Set(items.map((n) => n.id));
      setNotes(items);
      setUnread(d.unread);
    } catch { /* offline for a moment – try again on the next tick */ }
  }, [userId]);

  React.useEffect(() => {
    poll(true);
    const t = setInterval(() => { if (document.visibilityState === 'visible') poll(); }, POLL_MS);
    const wake = () => { if (document.visibilityState === 'visible') poll(); };
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(t); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); };
  }, [poll]);

  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  async function markRead(threadIds: string[]) {
    if (!threadIds.length) return;
    setNotes((ns) => ns.map((n) => (threadIds.includes(n.threadId) ? { ...n, unread: false } : n)));
    setUnread((u) => Math.max(0, u - notes.filter((n) => n.unread && threadIds.includes(n.threadId)).length));
    await fetch('/api/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadIds }) }).catch(() => undefined);
    poll(true);
  }
  function open(n: Note) {
    setAnchor(null); setToast(null);
    markRead([n.threadId]);
    router.push(itemHref(n));
  }

  return (
    <>
      <Tooltip title={unread ? `${unread} unread` : 'Notifications'}>
        <IconButton variant="secondary" appearance="text" size="sm" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={(e) => setAnchor(e.currentTarget)} sx={{ mr: 0.5 }}>
          <Badge badgeContent={unread} max={99} color="error" invisible={!unread}><BellIcon /></Badge>
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 380, maxHeight: 480 } } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>Notifications</Typography>
          {unread > 0 && <button type="button" className="text-xs font-medium text-navy-700 hover:underline" onClick={() => markRead([...new Set(notes.filter((n) => n.unread).map((n) => n.threadId))])}>Mark all read</button>}
        </Box>
        <Divider />
        {!notes.length && <Box sx={{ px: 2, py: 3 }}><Typography variant="body2" color="text.secondary">No messages or reminders yet.</Typography></Box>}
        {notes.map((n) => (
          <MenuItem key={n.id} onClick={() => open(n)} sx={{ height: 'auto', alignItems: 'flex-start', gap: 1.25, py: 1, whiteSpace: 'normal', bgcolor: n.unread ? 'action.hover' : undefined }}>
            <Box sx={{ mt: 0.25, color: n.kind === 'REMINDER' ? 'warning.main' : 'text.secondary' }}><Icon kind={n.kind} /></Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: n.unread ? 600 : 400 }}>{title(n)}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{ago(n.createdAt)}</Typography>
              </Box>
              <Typography variant="caption" color="text.secondary" component="div">{companyLabel(n.a)} ↔ {companyLabel(n.b)}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{n.body}</Typography>
            </Box>
            {n.unread && <Box sx={{ mt: 0.75, width: 8, height: 8, borderRadius: '50%', bgcolor: 'error.main', flexShrink: 0 }} />}
          </MenuItem>
        ))}
      </Menu>
      {toast && (
        <div role="status" aria-live="polite" className="fixed right-4 top-16 z-[1400] w-[360px] rounded-lg border border-slate-200 bg-white shadow-lg">
          <button type="button" onClick={() => open(toast)} className="flex w-full items-start gap-2.5 p-3 text-left">
            <span className={toast.kind === 'REMINDER' ? 'mt-0.5 text-amber-600' : 'mt-0.5 text-slate-500'}><Icon kind={toast.kind} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-slate-800">{title(toast)}</span>
              <span className="block text-xs text-slate-500">{companyLabel(toast.a)} ↔ {companyLabel(toast.b)} · click to open</span>
              <span className="mt-0.5 line-clamp-2 block text-sm text-slate-600">{toast.body}</span>
            </span>
          </button>
          <button type="button" aria-label="Dismiss" onClick={() => setToast(null)} className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"><XIcon size={14} /></button>
        </div>
      )}
    </>
  );
}
