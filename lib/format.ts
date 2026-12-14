// Client-safe formatting helpers: thousands separators, two decimals, dd-MMM-yyyy dates.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtAmt(n: number | null | undefined, dp = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  return n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
export function fmtDate(iso: string | null | undefined | Date): string {
  if (!iso) return '–';
  const s = iso instanceof Date ? iso.toISOString() : iso;
  const [y, m, d] = s.slice(0, 10).split('-');
  if (!y || !m || !d) return s;
  return `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`; // e.g. Nov 30, 2026
}
export function fmtDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '–';
  const d = new Date(iso);
  return `${fmtDate(d.toISOString())} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export function fmtPct(n: number | null | undefined) {
  return n === null || n === undefined ? '–' : `${n.toFixed(1)}%`;
}
export const negClass = (n: number | null | undefined) => (n !== null && n !== undefined && n < -0.004 ? 'text-red-600' : '');

/**
 * A document's amount as shown in the app, debit + / credit −, so the two companies' sides of an item carry opposite
 * signs. Sales documents are stored as positive amounts (the seller's revenue, a credit), so they show negated:
 * a sales invoice −, a sales credit note +. Purchases, AR, AP and GL lines are already stored that way.
 */
export const shownAmount = (r: { dataType?: string | null; amountDc: number }) => (r.dataType === 'SALES' ? -r.amountDc : r.amountDc);
