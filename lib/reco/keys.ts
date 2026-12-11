// Key extraction and normalisation (section 8.2). Pure functions, unit-tested in tests/keys.test.ts.

/** Upper-case, trim, keep only A-Z and 0-9. */
export function normKey(s: string | null | undefined): string {
  return String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Last run of digits with leading zeros removed ("IN/26-27/001845" → 1845). */
export function numericTail(s: string | null | undefined): number | null {
  const m = String(s ?? '').match(/(\d+)(?!.*\d)/);
  if (!m) return null;
  return Number(m[1]);
}

/** All runs of 4+ digits (after stripping leading zeros the value must still have 4+ digits). */
export function digitRuns(s: string | null | undefined, minLen = 4): { raw: string; value: number }[] {
  const out: { raw: string; value: number }[] = [];
  for (const m of String(s ?? '').matchAll(/\d+/g)) {
    const raw = m[0];
    const v = Number(raw);
    if (String(v).length >= minLen && raw.length <= 9) out.push({ raw, value: v });
  }
  return out;
}

/** Strip leading invoice words ("INV", "Inv#", "Invoice no.", "Ref") before prefix matching. */
export function stripInvoicePrefix(s: string): string {
  return s.replace(/^\s*(?:(?:inv(?:oice)?|ref|debit note|dn)\s*(?:no\.?|number|#)?\s*[:#.]?\s*)/i, '');
}

/**
 * Prefix key for references cut at 16 characters (SAP XBLNR limit) or texts cut at 50 characters.
 * Returns the normalised fragment that a seller number must START with, or null.
 */
export function prefixKey(s: string | null | undefined, limit: number): string | null {
  const raw = String(s ?? '');
  if (raw.length !== limit) return null;
  if (limit === 16) {
    const p = normKey(stripInvoicePrefix(raw));
    return p.length >= 6 ? p : null;
  }
  // long text: the last token may be cut
  const tokens = raw.split(/[\s,;]+/).filter(Boolean);
  const last = tokens[tokens.length - 1];
  const p = normKey(stripInvoicePrefix(last ?? ''));
  return p.length >= 4 ? p : null;
}

/** Range keys: "00020456-0002046" → [20456, 20469]. A cut second number is a prefix of the upper bound. */
export function rangeKeys(s: string | null | undefined, maxSpan = 60): { lo: number; hi: number }[] {
  const out: { lo: number; hi: number }[] = [];
  for (const m of String(s ?? '').matchAll(/(\d{4,})\s*-\s*(\d{3,})/g)) {
    const a = m[1];
    let b = m[2];
    if (b.length < a.length) b = b + '9'.repeat(a.length - b.length);
    const lo = Number(a);
    const hi = Number(b);
    if (hi > lo && hi - lo <= maxSpan && String(lo).length >= 4) out.push({ lo, hi });
  }
  return out;
}

/** List keys: "Inv 001845/001846/001848" or "UKI00020455, UKI00020458" → one tail per number. */
export function listKeys(s: string | null | undefined): number[] {
  const text = String(s ?? '');
  if (!/[/,;]|\band\b|\+/.test(text)) return [];
  const runs = digitRuns(text).map((r) => r.value);
  return runs.length >= 2 ? runs : [];
}

/** Statement keys: SOA OCT26, "statement of account", "consolidated n invoices". */
export function isStatementKey(s: string | null | undefined): boolean {
  return /\bSOA\s*[A-Z]{3}\s*\d{2}\b|statement/i.test(String(s ?? ''));
}
export function isConsolidatedText(s: string | null | undefined): boolean {
  return /consolidated\s+\d+\s+(invoices|docs|documents|items)|\binv(oices)?\s+\d{3,}\s*\/\s*\d{3,}/i.test(String(s ?? ''));
}

/** PO key: strip a leading "PO". */
export function poKey(s: string | null | undefined): string | null {
  const k = String(s ?? '').trim().replace(/^PO\s*#?\s*/i, '');
  return /^\d{6,}$/.test(k) ? k : null;
}

/** Apply company number patterns (raw and separator-free forms) and return the normalised hits. */
export function extractPatternHits(text: string | null | undefined, patterns: string[]): string[] {
  const s = String(text ?? '');
  if (!s) return [];
  const hits = new Set<string>();
  const upper = s.toUpperCase();
  const normText = normKey(s);
  for (const p of patterns) {
    if (!p) continue;
    try {
      for (const m of upper.matchAll(new RegExp(p, 'gi'))) hits.add(normKey(m[0]));
      const np = p.replace(/\\\//g, '').replace(/[-/ ]/g, '');
      for (const m of normText.matchAll(new RegExp(np, 'gi'))) hits.add(m[0].toUpperCase());
    } catch {
      /* invalid user pattern: ignore */
    }
  }
  return [...hits];
}

/** Restricted Damerau-Levenshtein distance (optimal string alignment). */
export function damerauLevenshtein(a: string, b: string): number {
  const n = a.length, m = b.length;
  if (Math.abs(n - m) > 2) return 3;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[n][m];
}

/** Amount difference sub-classification for P6. */
export function classifyAmountDiff(seller: number, buyer: number, roundingTolerance = 1): 'AMT_ROUNDING' | 'AMT_TRANSPOSITION' | 'AMT_PRICE_DISPUTE' | 'AMT_OTHER' {
  const diff = Math.round((seller - buyer) * 100);
  if (Math.abs(diff) <= Math.round(roundingTolerance * 100)) return 'AMT_ROUNDING';
  if (isTransposition(seller, buyer)) return 'AMT_TRANSPOSITION';
  const s = Math.abs(seller), b = Math.abs(buyer);
  if (b < s && (s - b) / s >= 0.01 && (s - b) / s <= 0.15) return 'AMT_PRICE_DISPUTE';
  return 'AMT_OTHER';
}

export function isTransposition(a: number, b: number): boolean {
  const ca = Math.round(Math.abs(a) * 100), cb = Math.round(Math.abs(b) * 100);
  if (ca === cb || (ca - cb) % 9 !== 0) return false;
  const da = String(ca).split('').sort().join(''), db = String(cb).split('').sort().join('');
  return da === db;
}

export const cents = (x: number) => Math.round(x * 100);
