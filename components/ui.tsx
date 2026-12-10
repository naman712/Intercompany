'use client';
// Shared UI primitives, drawn by @neofloai/atoms. The wrappers only translate this app's props to the Atoms API.
import React from 'react';
import NextLink from 'next/link';
import clsx from 'clsx';
import {
  Box, Button as AButton, Card as ACard, CardContent, CardHeader, CircularProgress, MenuItem, Select as ASelect, Stack,
  Tab, TableContainer, Tabs as ATabs, Tag, TextField, Typography,
} from '@neofloai/atoms';
import { fmtAmt, negClass } from '@/lib/format';

export function Card({ title, actions, children, className }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <ACard component="section" className={className}>
      {(title || actions) && (
        <CardHeader
          title={title}
          action={actions ? <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>{actions}</Stack> : undefined}
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        />
      )}
      <CardContent>{children}</CardContent>
    </ACard>
  );
}

type BtnVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
const BUTTON_MAP: Record<BtnVariant, { variant: 'primary' | 'secondary' | 'error'; appearance: 'contained' | 'outline' | 'text' }> = {
  primary: { variant: 'primary', appearance: 'contained' },
  secondary: { variant: 'secondary', appearance: 'outline' },
  danger: { variant: 'error', appearance: 'contained' },
  ghost: { variant: 'secondary', appearance: 'text' },
};
export function Button({ variant = 'primary', size = 'md', className, children, onClick, disabled, type, title }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' }) {
  const m = BUTTON_MAP[variant];
  return (
    <AButton variant={m.variant} appearance={m.appearance} size={size} className={className} onClick={onClick} disabled={disabled} type={type} title={title}>
      {children}
    </AButton>
  );
}

const TAG_MAP = { green: 'success', amber: 'warning', red: 'error', slate: 'secondary', blue: 'information', navy: 'primary' } as const;
export function Badge({ color = 'slate', children, title }: { color?: keyof typeof TAG_MAP; children: React.ReactNode; title?: string }) {
  return <Tag size="sm" appearance="outline" variant={TAG_MAP[color]} label={children} title={title} />;
}

export function Amt({ v, dp = 2, className }: { v: number | null | undefined; dp?: number; className?: string }) {
  return <span className={clsx('font-mono tabular-nums', negClass(v), className)}>{fmtAmt(v, dp)}</span>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: React.ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <ATabs value={value} onChange={(_, next) => onChange(next as T)} variant="scrollable">
      {tabs.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
    </ATabs>
  );
}

// MUI hides the label of an empty-string option, so '' travels through the field as a sentinel.
const EMPTY = '__empty__';
export function Select({ value, onChange, options, className, disabled }: { value: string; onChange: (v: string) => void; options: { value: string; label: string; disabled?: boolean }[]; className?: string; disabled?: boolean }) {
  return (
    <ASelect value={value === '' ? EMPTY : value} onChange={(e) => { const v = String(e.target.value); onChange(v === EMPTY ? '' : v); }} disabled={disabled} className={className}>
      {options.map((o) => <MenuItem key={o.value || EMPTY} value={o.value || EMPTY} disabled={o.disabled}>{o.label}</MenuItem>)}
    </ASelect>
  );
}

export function Input({ value, onChange, type, placeholder, disabled, className }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <TextField
      value={value ?? ''}
      onChange={onChange as unknown as React.ChangeEventHandler<HTMLInputElement | HTMLTextAreaElement>}
      type={type}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
    />
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <Stack direction="row" sx={{ gap: 1, alignItems: 'center', color: 'text.secondary' }}>
      <CircularProgress size={16} color="inherit" aria-label={label ?? 'Loading'} />
      {label && <Typography variant="body2">{label}</Typography>}
    </Stack>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{ border: 1, borderStyle: 'dashed', borderColor: 'divider', borderRadius: 1, p: 3, textAlign: 'center', color: 'text.secondary' }}>
      <Typography variant="body2" component="div">{children}</Typography>
    </Box>
  );
}

const KPI_TONE = { red: 'error.main', green: 'success.main', amber: 'warning.dark' } as const;
// A whole card that opens a page. Atoms draws no clickable-card state, so the hover is the theme's own
// hairline and action fill, and the card stays a real link (keyboard, middle-click, status bar).
const CLICKABLE_SX = {
  display: 'block', color: 'inherit', textDecoration: 'none', cursor: 'pointer', transition: 'border-color 120ms, background-color 120ms',
  '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
  '&:focus-visible': { outline: 2, outlineColor: 'primary.main', outlineOffset: 2 },
} as const;
export function ClickCard({ href, title, children, className }: { href: string; title?: string; children: React.ReactNode; className?: string }) {
  return <ACard component={NextLink} href={href} title={title} className={className} sx={CLICKABLE_SX}>{children}</ACard>;
}

export function Kpi({ label, value, sub, tone, href, title }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: keyof typeof KPI_TONE; href?: string; title?: string }) {
  return (
    <ACard {...(href ? { component: NextLink, href, title, sx: CLICKABLE_SX } : { component: 'article' })}>
      <CardContent>
        <Typography variant="caption" color="text.secondary" component="div">{label}</Typography>
        <Typography variant="h5" component="div" sx={{ mt: 0.5, fontVariantNumeric: 'tabular-nums', color: tone ? KPI_TONE[tone] : 'text.primary' }}>{value}</Typography>
        {sub && <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.25 }}>{sub}</Typography>}
      </CardContent>
    </ACard>
  );
}

// Dense reconciliation grids: an Atoms TableContainer around a compact table whose cells take the theme's inks and hairlines.
export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return <TableContainer className={clsx('overflow-auto', className)}><table className="w-full border-collapse text-xs">{children}</table></TableContainer>;
}
export const th = 'sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-2 py-2 text-left font-medium text-slate-500 whitespace-nowrap';
export const td = 'border-b border-slate-200 px-2 py-1.5 align-top';

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, { ...init, headers: { ...(init?.json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) }, body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}
