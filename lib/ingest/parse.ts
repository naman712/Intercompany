// File parsing: every worksheet (or CSV) becomes one raw data set. Server-side only.
import * as XLSX from 'xlsx';
import Papa from 'papaparse';

export interface RawSheet {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: Record<string, unknown>[];
}

export function parseFile(fileName: string, buf: Buffer | Uint8Array): RawSheet[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = Buffer.from(buf).toString('utf8');
    const res = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true, dynamicTyping: false });
    const headers = (res.meta.fields ?? []).map((h) => h.trim());
    return [{ fileName, sheetName: fileName.replace(/\.csv$/i, ''), headers, rows: res.data }];
  }
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: false, raw: true });
  const out: RawSheet[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const arr = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    const hIdx = arr.findIndex((r) => Array.isArray(r) && r.filter((c) => c !== null && String(c).trim() !== '').length >= 3);
    if (hIdx < 0) continue;
    const headers = (arr[hIdx] as unknown[]).map((h, i) => (h === null ? `Column ${i + 1}` : String(h).trim()));
    const rows: Record<string, unknown>[] = [];
    for (const r of arr.slice(hIdx + 1)) {
      if (!Array.isArray(r) || r.every((c) => c === null || String(c).trim() === '')) continue;
      const o: Record<string, unknown> = {};
      headers.forEach((h, i) => (o[h] = r[i] ?? null));
      rows.push(o);
    }
    out.push({ fileName, sheetName: name, headers, rows });
  }
  return out;
}

/** SAP OData payload { d: { results: [...] } } → raw sheet. */
export function parseODataPayload(name: string, payload: { d?: { results?: Record<string, unknown>[] } } | Record<string, unknown>[]): RawSheet {
  const results = Array.isArray(payload) ? payload : payload.d?.results ?? [];
  const headers = results.length ? Object.keys(results[0]).filter((k) => k !== '__metadata') : [];
  const rows = results.map((r) => {
    const o: Record<string, unknown> = {};
    for (const h of headers) o[h] = r[h];
    return o;
  });
  return { fileName: name, sheetName: name, headers, rows };
}
