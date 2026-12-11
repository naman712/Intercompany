import type { Classified } from './categories';
import { REASON_LABEL } from './model';

/* Key use cases: for every pair and tab, five items that each show a different kind of case are pinned to the top of
 * the list. Which kinds a pair features varies from pair to pair, so each pair of companies shows a different mix. */

type Rec = { docNo?: string; docType?: string | null; docCurrency?: string | null; localCurrency?: string | null; dataType?: string };
type GroupLike = { id: string; stream: string; reasonCode: string; differenceGc: number; items: { recordId: string }[] };
export type UseCase = { key: string; label: string };

const CREDIT_NOTE = new Set(['G2', 'KG', 'DG']);
const PAYMENT = new Set(['KZ', 'DZ']);
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const reason = (code: string) => REASON_LABEL[code] ?? code.replace(/_/g, ' ').toLowerCase();

/** What kind of case an item is, independent of which company is shown on the left. */
export function useCase(g: GroupLike, cls: Classified, records: Record<string, Rec>): UseCase {
  if (cls.category === 'UNMATCHED') {
    const gap = cls.gap === 'ONLY_A' || cls.gap === 'ONLY_B' ? 'MISSING' : cls.gap!;
    return { key: `${gap}:${g.reasonCode}`, label: reason(g.reasonCode) };
  }
  if (cls.category === 'SUGGESTED') return { key: `${g.stream}:${g.reasonCode}`, label: reason(g.reasonCode) };
  const recs = g.items.map((i) => records[i.recordId]).filter(Boolean);
  if (g.reasonCode === 'RESOLVED_BY_JE' || g.reasonCode === 'REVERSED_BY_JE') return { key: 'JE', label: 'Closed by a manual entry' };
  if (g.stream === 'LOAN' || g.stream === 'INTEREST') return { key: 'LOAN', label: 'Intercompany loan or interest' };
  if (g.stream === 'CASH') return recs.length > 2 ? { key: 'CASH_CHARGES', label: 'Payment with a small bank-charge line' } : { key: 'CASH', label: 'Cash settlement' };
  if (g.stream === 'RECHARGE') return g.reasonCode === 'SETTLEMENT' ? { key: 'RECHARGE_PAID', label: 'Recharge settled in cash' } : { key: 'RECHARGE', label: 'Cost recharge' };
  if (recs.some((r) => CREDIT_NOTE.has(r.docType ?? ''))) return { key: 'CREDIT_NOTE', label: 'Credit note' };
  if (recs.some((r) => PAYMENT.has(r.docType ?? ''))) return { key: 'PAID_INVOICE', label: 'Invoice and its payment' };
  // invoiced in a currency that is neither company's own
  const locals = new Set(recs.map((r) => r.localCurrency).filter(Boolean));
  const third = recs.find((r) => r.docCurrency && locals.size > 1 && !locals.has(r.docCurrency));
  if (third?.docCurrency === 'USD') return { key: 'GROUP_CCY_INVOICE', label: 'Invoice in the group currency (USD)' };
  if (third) return { key: 'THIRD_CCY_INVOICE', label: 'Invoice in a third currency' };
  // one side holds the invoice as several lines
  const docs = new Set(recs.map((r) => `${r.dataType}|${r.docNo}`));
  if (recs.length > docs.size) return { key: 'MULTI_LINE_INVOICE', label: 'Multi-line invoice' };
  const seller = recs.find((r) => r.dataType === 'SALES' || r.dataType === 'AR');
  if (seller && recs.some((r) => r.docCurrency !== seller.localCurrency)) return { key: 'FX_INVOICE', label: 'Invoice in the seller’s currency, booked in the buyer’s' };
  return { key: 'INVOICE', label: 'Invoice – same reference both sides' };
}

/**
 * Picks the pinned items for one tab of one pair: up to five, each a different kind of case. The kinds are taken in
 * an order that depends on the pair, so pairs with the same kinds still feature different ones. Within a kind the item with the largest difference (then the largest amount) is shown.
 * Returns the item id → its position (0–4) and use case.
 */
export function pickShowcase<T extends { g: GroupLike; cls: Classified }>(
  items: T[], a: string, b: string, records: Record<string, Rec & { amountGc?: number | null }>, size = 5,
): Map<string, { rank: number } & UseCase> {
  const byKey = new Map<string, { uc: UseCase; items: T[] }>();
  for (const it of items) {
    const uc = useCase(it.g, it.cls, records);
    const e = byKey.get(uc.key) ?? { uc, items: [] };
    e.items.push(it);
    byKey.set(uc.key, e);
  }
  const weight = (it: T) => Math.abs(it.g.differenceGc) * 1e6 + it.g.items.reduce((s, i) => s + Math.abs(records[i.recordId]?.amountGc ?? 0), 0);
  for (const e of byKey.values()) e.items.sort((x, y) => weight(y) - weight(x) || x.g.id.localeCompare(y.g.id));

  // a stable, pair-specific order of the kinds, so different pairs feature different ones
  const pair = [a, b].sort().join('-');
  const shuffled = [...byKey.keys()].sort((x, y) => hash(`${pair}|${x}`) - hash(`${pair}|${y}`) || x.localeCompare(y));
  // Spread over the visible families first (on Not matched the badge: missing / amount / booked incorrectly; on
  // Suggested the stream), so the top rows look different, then take the remaining kinds.
  const family = (k: string) => k.split(':')[0];
  const families = [...new Set(shuffled.map(family))];
  const order: string[] = [];
  for (let i = 0; order.length < shuffled.length; i++) for (const f of families) { const k = shuffled.filter((x) => family(x) === f)[i]; if (k) order.push(k); }
  const out = new Map<string, { rank: number } & UseCase>();
  // one item per kind first; if a pair has fewer than five kinds, take a second item of each kind, and so on
  for (let round = 0; out.size < size && order.some((k) => byKey.get(k)!.items.length > round); round++) {
    for (const k of order) {
      const e = byKey.get(k)!;
      if (out.size >= size) break;
      if (e.items[round]) out.set(e.items[round].g.id, { rank: out.size, ...e.uc });
    }
  }
  return out;
}

