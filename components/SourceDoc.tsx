'use client';
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Alert, Box, Button, CircularProgress, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@neofloai/atoms';
import { ArrowLeftIcon, DownloadSimpleIcon, FileXlsIcon, PlugsConnectedIcon } from '@neofloai/atoms/icons';
import { api } from './ui';
import { companyLabel } from '@/lib/labels';
import { fmtDateTime } from '@/lib/format';

export interface RecordSource { kind: 'UPLOAD' | 'API' | string; fileName: string; sheetName: string | null }

interface SourceDocData {
  record: { id: string; companyCode: string; partnerCode: string | null; dataType: string; docType: string | null; docNo: string; postingDate: string | null; amountDc: number; docCurrency: string };
  batch: { source: string; fileName: string; sheetName: string | null; fileId: string | null; userName: string | null; createdAt: string } | null;
  lines: { id: string; lineItem: number; fields: Record<string, unknown> }[];
}

const DATA_TYPE_LABEL: Record<string, string> = { SALES: 'Sales invoice', PURCHASE: 'Purchase invoice', AR: 'AR open item', AP: 'AP open item', GL: 'GL journal' };

/** The file a record was loaded from, as a link that opens the source document. */
export function SourceLink({ source, onOpen, compact }: { source: RecordSource | null; onOpen: () => void; compact?: boolean }) {
  if (!source) return <span className="text-slate-400">Unknown source</span>;
  const Icon = source.kind === 'API' ? PlugsConnectedIcon : FileXlsIcon;
  const full = source.kind === 'API' ? `SAP API${source.sheetName ? ` · ${source.sheetName}` : ''}` : `${source.fileName}${source.sheetName ? ` › ${source.sheetName}` : ''}`;
  const label = compact && source.kind !== 'API' ? `${shortFileName(source.fileName)}${source.sheetName ? ` › ${source.sheetName}` : ''}` : full;
  return (
    <button
      type="button"
      onClick={(ev) => { ev.stopPropagation(); onOpen(); }}
      title={`Open source document – ${full}`}
      className={clsx('inline-flex max-w-full items-center gap-1 rounded text-left text-navy-700 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy-600', compact ? 'text-[11px]' : 'text-xs')}
    >
      <Icon size={compact ? 13 : 14} className="shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function shortFileName(name: string) {
  const ext = name.match(/\.[a-z0-9]+$/i)?.[0] ?? '';
  const parts = name.slice(0, name.length - ext.length).split('_');
  return parts.length > 2 ? `${parts.slice(0, 2).join('_')}…${ext}` : name;
}
function isDateKey(k: string) { return /date|datum|budat|bldat|zfbdt/i.test(k); }
function fmtCell(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && isDateKey(k) && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toLocaleString('en-US', { maximumFractionDigits: 6 });
  return String(v);
}

/** The source document itself: where it came from and every line as it was in the file. */
export function SourceDocView({ recordId }: { recordId: string }) {
  const [data, setData] = useState<SourceDocData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setData(null); setErr('');
    api<SourceDocData>(`/api/records/${encodeURIComponent(recordId)}`).then((d) => live && setData(d)).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [recordId]);

  if (err) return <Alert severity="error">{err}</Alert>;
  if (!data) return <Stack sx={{ alignItems: 'center', py: 6 }}><CircularProgress size={28} /></Stack>;

  const { record: r, batch: b, lines } = data;
  const columns = [...new Set(lines.flatMap((l) => Object.keys(l.fields)))].filter((k) => lines.some((l) => fmtCell(k, l.fields[k]) !== ''));
  const isApi = b?.source === 'API';

  return (
    <Stack sx={{ gap: 2.5 }}>
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
        <Stack direction="row" sx={{ gap: 1.5, alignItems: 'flex-start' }}>
          <Box sx={{ color: 'primary.main', pt: 0.25 }}>{isApi ? <PlugsConnectedIcon size={22} /> : <FileXlsIcon size={22} />}</Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: 'break-all' }}>{b ? (isApi ? 'SAP API pull' : b.fileName) : 'Source not recorded'}</Typography>
            {b && (
              <Typography variant="caption" color="text.secondary" component="div">
                {b.sheetName ? `Sheet “${b.sheetName}” · ` : ''}{isApi ? 'Pulled' : 'Uploaded'}{b.userName ? ` by ${b.userName}` : ''} · {fmtDateTime(b.createdAt)}
              </Typography>
            )}
          </Box>
          {b?.fileId && (
            <Button size="sm" variant="secondary" startIcon={<DownloadSimpleIcon />} href={`/api/ingest/file/${b.fileId}`}>Download file</Button>
          )}
        </Stack>
      </Box>

      <Stack direction="row" sx={{ gap: 3, flexWrap: 'wrap' }}>
        {[
          ['Company', companyLabel(r.companyCode)],
          ['Trading partner', r.partnerCode ? companyLabel(r.partnerCode) : '—'],
          ['Document', `${r.docType ?? ''} ${r.docNo}`.trim()],
          ['Lines', String(lines.length)],
        ].map(([k, v]) => (
          <Box key={k}>
            <Typography variant="caption" color="text.secondary" component="div">{k}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>{v}</Typography>
          </Box>
        ))}
      </Stack>

      {lines.length === 1 ? (
        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 38%) 1fr', m: 0, border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
          {columns.map((k, i) => (
            <Box key={k} sx={{ display: 'contents' }}>
              <Box component="dt" sx={{ px: 1.5, py: 0.75, bgcolor: 'action.hover', borderTop: i ? 1 : 0, borderColor: 'divider' }}><Typography variant="caption" color="text.secondary">{k}</Typography></Box>
              <Box component="dd" sx={{ m: 0, px: 1.5, py: 0.75, borderTop: i ? 1 : 0, borderColor: 'divider' }}><Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{fmtCell(k, lines[0].fields[k])}</Typography></Box>
            </Box>
          ))}
        </Box>
      ) : (
        <Box sx={{ overflow: 'auto', maxHeight: '50vh', border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <table className="w-full border-collapse text-xs">
            <thead><tr>{columns.map((k) => <th key={k} className="sticky top-0 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-left font-medium text-slate-500 whitespace-nowrap">{k}</th>)}</tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className={clsx(l.id === r.id && 'bg-navy-50')}>
                  {columns.map((k) => <td key={k} className="border-b border-slate-200 px-2 py-1 whitespace-nowrap">{fmtCell(k, l.fields[k])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </Box>
      )}
      {lines.length > 1 && <Typography variant="caption" color="text.secondary">The highlighted line is the one in this exception.</Typography>}
    </Stack>
  );
}

export function sourceDocTitle(dataType: string) { return DATA_TYPE_LABEL[dataType] ?? 'Source document'; }

/** Stand-alone pop-up for a source document (used from the exceptions table). */
export function SourceDocDialog({ recordId, dataType, onClose }: { recordId: string | null; dataType?: string; onClose: () => void }) {
  return (
    <Dialog open={!!recordId} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle onClose={onClose} subtitle="As loaded from the source file">{sourceDocTitle(dataType ?? '')}</DialogTitle>
      <DialogContent dividers>{recordId && <SourceDocView recordId={recordId} />}</DialogContent>
    </Dialog>
  );
}

/** Back button for when the source document replaces another dialog's body. */
export function BackToException({ onClick }: { onClick: () => void }) {
  return <Button size="sm" appearance="text" variant="secondary" startIcon={<ArrowLeftIcon />} onClick={onClick}>Back to exception</Button>;
}
