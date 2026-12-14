'use client';
import clsx from 'clsx';

/** yyyy-mm-dd → mm-dd-yyyy */
export const toMdy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}` : '');

/**
 * Date field that always shows the chosen date as mm-dd-yyyy, whatever the browser's language. The value stays
 * yyyy-mm-dd. Clicking anywhere on it opens the browser's own date picker.
 */
export function DateInput({ value, onChange, disabled, className }: { value: string; onChange: (v: string) => void; disabled?: boolean; className?: string }) {
  return (
    <span className={clsx('relative inline-flex items-center rounded-md border border-slate-300 bg-white px-2 py-1 text-sm', disabled && 'bg-slate-100 text-slate-500', className)}>
      <span className={clsx('pointer-events-none select-none', !value && 'text-slate-400')}>{toMdy(value) || 'mm-dd-yyyy'}</span>
      <svg aria-hidden className="pointer-events-none ml-auto h-4 w-4 pl-1 text-slate-500" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="3" width="12" height="11" rx="1.5" /><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" /></svg>
      <input
        type="date" value={value} disabled={disabled} aria-label="Date (mm-dd-yyyy)"
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* older browsers open it themselves */ } }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
      />
    </span>
  );
}
