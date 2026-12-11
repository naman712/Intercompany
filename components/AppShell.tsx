'use client';
import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AccountMenu, Alert, Box, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader,
  MenuItem, NAVBAR_HEIGHT_PX, Navbar, Stack, Tooltip, Typography, useSidebarToggle,
} from '@neofloai/atoms';
import type { DrawerProps, SidebarResizeHandleProps, TooltipProps } from '@neofloai/atoms';
import {
  ArrowCounterClockwiseIcon, CheckIcon, ClockCounterClockwiseIcon, GearSixIcon, UserSwitchIcon, ScrollIcon, SidebarSimpleIcon, SquaresFourIcon, TrayIcon, ArrowsLeftRightIcon,
} from '@neofloai/atoms/icons';
import { Button, Spinner } from './ui';
import NotificationBell from './NotificationBell';
import { ROLE_LABEL, companyLabel, setCompanies, type CompanyLabel } from '@/lib/labels';

export type HeaderUser = ShellUser;
export interface ShellUser { name: string; email: string; role: string; companyCode: string | null }

const NAV_GLYPH_PX = 16;
const RAIL_INSET_PX = 12;
const BRAND_INSET_PX = 20;

interface NavItem { href: string; label: string; Icon: React.ComponentType<{ size?: number | string }>; controllerOnly?: boolean }
const SECTIONS: { key: string; label?: string; items: NavItem[] }[] = [
  { key: 'work', items: [
    { href: '/', label: 'Dashboard', Icon: SquaresFourIcon },
    { href: '/pair', label: 'Reconciliation', Icon: ArrowsLeftRightIcon },
    { href: '/inbox', label: 'Data Inbox', Icon: TrayIcon },
  ] },
  { key: 'control', label: 'Control', items: [
    { href: '/runs', label: 'Runs', Icon: ClockCounterClockwiseIcon },
    { href: '/audit', label: 'Audit log', Icon: ScrollIcon },
    { href: '/settings', label: 'Settings', Icon: GearSixIcon, controllerOnly: true },
  ] },
];

function isActive(path: string, href: string) {
  return href === '/' ? path === '/' : path.startsWith(href);
}

function RailContents({ user, brand, onNavigate }: { user: ShellUser; brand: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const controller = user.role === 'CONTROLLER';
  return (
    <>
      {brand && (
        <Stack sx={{ height: NAVBAR_HEIGHT_PX.sm, flexShrink: 0, justifyContent: 'center', px: `${BRAND_INSET_PX}px` }}>
          <Typography variant="body1" sx={{ fontWeight: 600, lineHeight: 1.2 }}>Meridian IC Reco</Typography>
        </Stack>
      )}
      <Stack sx={{ flex: 1, minHeight: 0, overflowY: 'auto', gap: 2, px: `${RAIL_INSET_PX}px`, py: `${RAIL_INSET_PX}px` }}>
        {SECTIONS.map((s) => {
          const items = s.items.filter((i) => !i.controllerOnly || controller);
          if (!items.length) return null;
          return (
            <List key={s.key} variant="nav" component="nav" aria-label={s.label ?? 'Main'}>
              {s.label && <ListSubheader>{s.label}</ListSubheader>}
              {items.map(({ href, label, Icon }) => {
                const selected = isActive(path, href);
                return (
                  <ListItemButton key={href} component={Link} href={href} selected={selected} aria-current={selected ? 'page' : undefined} onClick={onNavigate}>
                    <ListItemIcon><Icon size={NAV_GLYPH_PX} /></ListItemIcon>
                    <ListItemText primary={label} />
                  </ListItemButton>
                );
              })}
            </List>
          );
        })}
      </Stack>
      <Box sx={{ flexShrink: 0, px: `${BRAND_INSET_PX}px`, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
        <Typography variant="caption" color="text.secondary" component="div">Scope</Typography>
        <Typography variant="body2">{user.companyCode ? companyLabel(user.companyCode) : 'Meridian Group · all companies'}</Typography>
      </Box>
    </>
  );
}

function Rail({ user, dockProps, resizeHandleProps, resizeTooltipProps }: { user: ShellUser; dockProps: DrawerProps; resizeHandleProps: SidebarResizeHandleProps; resizeTooltipProps: Omit<TooltipProps, 'children'> }) {
  return (
    <Drawer variant="permanent" size="sm" {...dockProps} slotProps={{ paper: { sx: { position: 'relative' } } }}>
      <RailContents user={user} brand />
      <Tooltip {...resizeTooltipProps} title={resizeTooltipProps.title ?? ""}><Box {...resizeHandleProps} /></Tooltip>
    </Drawer>
  );
}

const profileScope = (p: ShellUser) => `${ROLE_LABEL[p.role]} · ${p.companyCode ? companyLabel(p.companyCode) : 'Group'}`;

export default function AppShell({ user, profiles, companies, children }: { user: ShellUser & { id: string }; profiles: (ShellUser & { id: string })[]; companies: CompanyLabel[]; children: React.ReactNode }) {
  setCompanies(companies); // before any page renders, so every picker and label knows companies added in Settings
  const sidebar = useSidebarToggle();
  const controller = user.role === 'CONTROLLER';
  const [switching, setSwitching] = React.useState<string | null>(null);
  // Switching re-renders every server page as the new profile; a reload keeps the current page when it is still allowed.
  async function switchProfile(id: string) {
    if (id === user.id) return;
    setSwitching(id);
    const res = await fetch('/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: id }) });
    if (res.ok) window.location.reload(); else setSwitching(null);
  }
  return (
    <Stack direction="row" sx={{ height: '100vh' }}>
      <Rail user={user} dockProps={sidebar.dockProps} resizeHandleProps={sidebar.resizeHandleProps} resizeTooltipProps={sidebar.resizeTooltipProps} />
      <Stack sx={{ flex: 1, minWidth: 0 }}>
        <Navbar>
          <IconButton variant="secondary" appearance="text" size="sm" {...sidebar.toggleProps}><SidebarSimpleIcon /></IconButton>
          <Box sx={{ flex: 1 }} />
          {controller && <ResetDemo />}
          <NotificationBell userId={user.id} />
          <AccountMenu
            user={{ name: user.name, email: user.email, role: profileScope(user) }}
            showThemeSwitch={false}
            labels={{ trigger: 'Profile' }}
          >
            <ListSubheader>Switch profile</ListSubheader>
            {profiles.map((p) => (
              <MenuItem key={p.id} selected={p.id === user.id} disabled={switching !== null} onClick={() => switchProfile(p.id)} sx={{ height: 'auto', py: 0.75, alignItems: 'flex-start' }}>
                {p.id === user.id ? <CheckIcon size={16} /> : switching === p.id ? <UserSwitchIcon size={16} /> : <Box component="span" sx={{ width: 16, flexShrink: 0 }} />}
                <Box component="span" sx={{ display: 'flex', flexDirection: 'column' }}>
                  <span>{p.name}</span>
                  <Typography component="span" variant="caption" color="text.secondary">{profileScope(p)}</Typography>
                </Box>
              </MenuItem>
            ))}
            <Divider />
            {controller && <MenuItem component={Link} href="/settings"><GearSixIcon size={16} />Settings</MenuItem>}
            <MenuItem component={Link} href="/audit"><ScrollIcon size={16} />Audit log</MenuItem>
          </AccountMenu>
        </Navbar>
        <Box component="main" sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 3, py: 3 }}>{children}</Box>
      </Stack>
      <Drawer size="sm" {...sidebar.peekProps}>
        <RailContents user={user} brand={false} onNavigate={sidebar.closePeek} />
      </Drawer>
    </Stack>
  );
}

/** Header button (Group Controller): wipe and reload the demo data, re-run the reconciliation, then reload the page. */
function ResetDemo() {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  async function reset() {
    setBusy(true); setErr('');
    try {
      const res = await fetch('/api/reset', { method: 'POST' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Reset failed (${res.status})`);
      window.location.reload();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <>
      <Tooltip title="Reset demo data">
        <IconButton variant="secondary" appearance="text" size="sm" aria-label="Reset demo data" onClick={() => { setErr(''); setOpen(true); }} sx={{ mr: 1 }}><ArrowCounterClockwiseIcon /></IconButton>
      </Tooltip>
      <Dialog open={open} onClose={() => !busy && setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle onClose={busy ? undefined : () => setOpen(false)}>Reset demo data?</DialogTitle>
        <DialogContent>
          {busy ? <Spinner label="Resetting and re-running the reconciliation… this takes a few seconds." /> : (
            <Typography variant="body2" color="text.secondary">
              Wipes all runs, uploads, manual matches, manual entries and chat, restores the master data, users and settings,
              reloads the seed files for all companies and runs the reconciliation again. This cannot be undone.
            </Typography>
          )}
          {err && <Alert severity="error" sx={{ mt: 2 }}>{err}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={reset}>{busy ? 'Resetting…' : 'Reset demo data'}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
