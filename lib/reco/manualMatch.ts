/** A manual match is only allowed when both sides agree to the cent: no variance at all. */

type Rec = { companyCode: string; docCurrency: string; amountDc: number };
export type ManualMatchCheck = { ok: boolean; currency: string | null; totalA: number; totalB: number; difference: number; reason?: string };

/**
 * Totals each side in document currency (lines on a side are netted, so a reversal inside the selection counts) and
 * compares the two totals regardless of sign, since one company books a receivable and the other a payable.
 */
export function checkManualMatch(recs: Rec[], a: string, b: string): ManualMatchCheck {
  const sideA = recs.filter((r) => r.companyCode === a), sideB = recs.filter((r) => r.companyCode === b);
  const cents = (rs: Rec[]) => Math.abs(rs.reduce((s, r) => s + Math.round(r.amountDc * 100), 0));
  const ca = cents(sideA), cb = cents(sideB);
  const ccys = [...new Set(recs.map((r) => r.docCurrency))];
  const base = { currency: ccys.length === 1 ? ccys[0] : null, totalA: ca / 100, totalB: cb / 100, difference: (ca - cb) / 100 };
  if (!sideA.length || !sideB.length) return { ok: false, ...base, reason: 'Select at least one document on each side' };
  if (ccys.length > 1) return { ok: false, ...base, reason: `The documents are in different currencies (${ccys.join(', ')}); a manual match needs one currency` };
  if (ca !== cb) return { ok: false, ...base, reason: `The two sides differ by ${(Math.abs(ca - cb) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${ccys[0]}; a manual match needs the amounts to agree exactly` };
  return { ok: true, ...base };
}
