// How a match group is presented on the reconciliation page: perfectly matched, a suggested match to confirm,
// or not matched (with the kind of fix that closes it). Pure – used by both the page and the API.

export type Category = 'PERFECT' | 'SUGGESTED' | 'UNMATCHED';
export type Gap = 'ONLY_A' | 'ONLY_B' | 'AMOUNT' | 'WRONG_BOOKING';

/** Reasons that mean the two sides agree exactly. */
const EXACT = new Set(['MATCHED_EXACT', 'CASH_MATCHED', 'LOAN_MATCHED', 'MATCHED', 'SETTLEMENT', 'RESOLVED_BY_JE']);
/** Both sides present and agreeing in amount, but found by a looser rule – a person should confirm. */
const LOOSE = new Set([
  'MATCHED_REF_FORMAT', 'MATCHED_REF_IN_TEXT', 'MATCHED_REF_IN_ASSIGNMENT', 'MATCHED_PO_REFERENCE', 'MATCHED_REF_TYPO', 'MATCHED_AMOUNT_DATE',
  'REF_FORMAT', 'REF_IN_TEXT', 'REF_MISSING', 'CONSOLIDATED_POSTING', 'SPLIT_POSTING', 'NETTED_POSTING', 'AMT_ROUNDING',
]);
/** Booked, but booked wrongly: the fix is to reverse it (and usually re-post it correctly). */
const WRONG = new Set(['WRONG_TRADING_PARTNER', 'NON_IC_VENDOR', 'NO_TRADING_PARTNER', 'WRONG_CURRENCY', 'DUPLICATE_POSTING', 'SIGN_REVERSED']);

/** Largest difference (USD) a suggested match may carry. */
export const SUGGEST_TOLERANCE_USD = 1;

export interface GroupLike { reasonCode: string; status: string; differenceDc: number; differenceGc: number; items: { recordId: string }[] }
export interface Classified { category: Category; gap?: Gap; sideA: string[]; sideB: string[] }

/**
 * Classify a group for the pair (a, b). `companyOf` returns the company that booked a record.
 * a and b are the page's two companies, in any order.
 */
export function classify(g: GroupLike, a: string, companyOf: (recordId: string) => string | undefined): Classified {
  const ids = g.items.map((i) => i.recordId);
  const sideA = ids.filter((id) => companyOf(id) === a), sideB = ids.filter((id) => { const c = companyOf(id); return c !== undefined && c !== a; });
  const diff = Math.max(Math.abs(g.differenceDc), Math.abs(g.differenceGc));
  const both = sideA.length > 0 && sideB.length > 0;

  if (g.reasonCode === 'REVERSED_BY_JE') return { category: 'PERFECT', sideA, sideB };
  if (!both) return { category: 'UNMATCHED', gap: WRONG.has(g.reasonCode) ? 'WRONG_BOOKING' : sideA.length ? 'ONLY_A' : 'ONLY_B', sideA, sideB };
  if (WRONG.has(g.reasonCode)) return { category: 'UNMATCHED', gap: 'WRONG_BOOKING', sideA, sideB };
  if (diff < 0.005 && (EXACT.has(g.reasonCode) || g.status === 'MANUAL')) return { category: 'PERFECT', sideA, sideB };
  if (g.reasonCode === 'MATCHED_WITHIN_TOLERANCE') return { category: 'PERFECT', sideA, sideB }; // difference within the exact-match tolerance
  if (Math.abs(g.differenceGc) <= SUGGEST_TOLERANCE_USD && (LOOSE.has(g.reasonCode) || EXACT.has(g.reasonCode) || g.reasonCode.startsWith('AMT_'))) return { category: 'SUGGESTED', sideA, sideB };
  return { category: 'UNMATCHED', gap: 'AMOUNT', sideA, sideB };
}

export const CATEGORY_LABEL: Record<Category, string> = { PERFECT: 'Perfectly matched', SUGGESTED: 'Suggested matches', UNMATCHED: 'Not matched' };

export function gapLabel(gap: Gap, a: string, b: string): string {
  return { ONLY_A: `Missing in ${b}`, ONLY_B: `Missing in ${a}`, AMOUNT: 'Amount difference', WRONG_BOOKING: 'Booked incorrectly' }[gap];
}

/** What a suggested match differs in, in plain words. */
export function suggestionWhy(reasonCode: string, differenceGc: number): string {
  if (Math.abs(differenceGc) >= 0.005) return `Small difference of USD ${Math.abs(differenceGc).toFixed(2)}; references agree`;
  if (['CONSOLIDATED_POSTING', 'SPLIT_POSTING', 'NETTED_POSTING'].includes(reasonCode)) return 'Totals agree, but booked as one entry on one side and several on the other';
  if (reasonCode === 'MATCHED_AMOUNT_DATE' || reasonCode === 'REF_MISSING') return 'Amount and date agree; no reference to confirm it';
  if (reasonCode === 'MATCHED_REF_TYPO') return 'Amount agrees; reference differs by one character';
  if (reasonCode === 'MATCHED_PO_REFERENCE') return 'Amount agrees; matched on the PO number instead of the invoice number';
  return 'Amount agrees; reference written differently';
}
