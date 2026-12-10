// Cash reconciliation (section 8.5): payer AP payment lines (KZ) vs payee AR receipt lines (DZ).
import type { CompanyMaster, IcRecord, RecoParams } from '../types';
import type { CashResult, FxTable, MatchGroup } from './model';
import { businessDaysBetween, daysBetween, r2 } from './model';
import { cents } from './keys';

interface Payment { payer: string; payee: string; docNo: string; ccy: string; date: string; gross: number; lines: IcRecord[] }
interface Receipt { payee: string; payer: string; docNo: string; ccy: string; date: string; gross: number; net: number; other: number; wht: number; onAccount: boolean; cleared: boolean; lines: IcRecord[]; used?: boolean }

export function runCash(records: IcRecord[], companies: CompanyMaster[], params: RecoParams, fx: FxTable, nextId: () => string): { results: CashResult[]; groups: MatchGroup[] } {
  const asOf = params.asOfDate;
  const byVendor = new Map(companies.map((c) => [c.icVendorNo, c.code]));
  const byCustomer = new Map(companies.map((c) => [c.icCustomerNo, c.code]));

  const payMap = new Map<string, Payment>();
  for (const r of records) {
    if (r.dataType !== 'AP' || r.docType !== 'KZ' || !r.postingDate || r.postingDate > asOf) continue;
    const payee = byVendor.get(r.vendorNo ?? '') ?? r.partnerCode;
    if (!payee) continue;
    const k = `${r.companyCode}|${payee}|${r.docNo}`;
    const p = payMap.get(k) ?? { payer: r.companyCode, payee, docNo: r.docNo, ccy: r.docCurrency, date: r.postingDate, gross: 0, lines: [] };
    p.gross += r.amountDc;
    p.lines.push(r);
    payMap.set(k, p);
  }
  const recMap = new Map<string, Receipt>();
  for (const r of records) {
    if (r.dataType !== 'AR' || r.docType !== 'DZ' || !r.postingDate || r.postingDate > asOf) continue;
    const payer = byCustomer.get(r.customerNo ?? '') ?? r.partnerCode;
    if (!payer) continue;
    const k = `${r.companyCode}|${payer}|${r.docNo}`;
    const q = recMap.get(k) ?? { payee: r.companyCode, payer, docNo: r.docNo, ccy: r.docCurrency, date: r.postingDate, gross: 0, net: 0, other: 0, wht: 0, onAccount: false, cleared: false, lines: [] };
    const text = r.itemText ?? '';
    const isTds = /TDS|withholding|WHT/i.test(text);
    if (r.amountDc < 0 && !isTds) q.gross += -r.amountDc;
    q.net += -r.amountDc;
    if (isTds) q.wht += r.amountDc;
    else if (r.amountDc > 0) q.other += r.amountDc;
    if (/on account/i.test(text)) q.onAccount = true;
    if (/^clearing/i.test(text)) q.cleared = true;
    q.lines.push(r);
    recMap.set(k, q);
  }
  const receipts = [...recMap.values()];
  const results: CashResult[] = [];
  const groups: MatchGroup[] = [];
  const payments = [...payMap.values()].sort((a, b) => a.date.localeCompare(b.date) || a.payer.localeCompare(b.payer));
  for (const p of payments) {
    const cands = receipts.filter((q) => !q.used && q.payee === p.payee && q.payer === p.payer && q.ccy === p.ccy && daysBetween(p.date, q.date) >= 0 && businessDaysBetween(p.date, q.date) <= params.cashInTransitBusinessDays);
    // the payment equals either the cleared gross (clearing line) or the net cash after residual lines (short-paid / TDS)
    const amounts = (q: Receipt) => [q.gross, q.net, q.gross - q.other, q.gross - q.wht];
    const exact = cands.filter((q) => amounts(q).some((a) => cents(a) === cents(p.gross)));
    const near = cands.filter((q) => Math.min(...amounts(q).map((a) => Math.abs(a - p.gross))) <= params.bankChargeTolerance);
    const q = exact[0] ?? (near.length === 1 ? near[0] : null);
    const base: Omit<CashResult, 'status' | 'reasonCode' | 'receiptDocNo' | 'receiptDate' | 'receiptDc' | 'bankChargesDc'> = {
      paymentId: `${p.payer}-${p.docNo}-${p.payee}`, payer: p.payer, payee: p.payee, currency: p.ccy, paymentDate: p.date, payerDocNo: p.docNo,
      grossDc: r2(p.gross), whtDc: 0, netDc: r2(p.gross),
    };
    if (q) {
      q.used = true;
      const status: CashResult['status'] = q.onAccount && !q.cleared ? 'UNAPPLIED_ON_ACCOUNT' : 'RECEIVED';
      const res: CashResult = { ...base, whtDc: r2(q.wht), netDc: r2(p.gross - q.wht), receiptDocNo: q.docNo, receiptDate: q.date, receiptDc: r2(q.gross - q.wht), bankChargesDc: null, status, reasonCode: status === 'RECEIVED' ? 'CASH_MATCHED' : 'UNAPPLIED_CASH' };
      results.push(res);
      groups.push({
        id: nextId(), companyA: p.payee, companyB: p.payer, stream: 'CASH', ruleId: status === 'RECEIVED' ? 'C1' : 'C2', confidence: exact.length ? 95 : 80, cardinality: '1:1', status: 'AUTO',
        currency: p.ccy, differenceDc: r2(q.gross - p.gross), differenceGc: r2(fx.toUsd(q.gross - p.gross, p.ccy, asOf)), reasonCode: res.reasonCode,
        note: status === 'UNAPPLIED_ON_ACCOUNT' ? 'Receipt posted on account – invoices still open at payee' : q.wht ? `WHT ${q.wht.toFixed(2)} deducted – certificate awaited` : undefined,
        items: [...q.lines.map((l) => ({ recordId: l.id, side: 'A' as const, amountDc: l.amountDc })), ...p.lines.map((l) => ({ recordId: l.id, side: 'B' as const, amountDc: l.amountDc }))],
      });
    } else {
      const inTransit = businessDaysBetween(p.date, asOf) <= params.cashInTransitBusinessDays;
      const status: CashResult['status'] = inTransit ? 'IN_TRANSIT' : 'UNMATCHED';
      const res: CashResult = { ...base, receiptDocNo: null, receiptDate: null, receiptDc: null, bankChargesDc: null, status, reasonCode: inTransit ? 'CASH_IN_TRANSIT' : 'NOT_IN_SELLER_BOOKS' };
      results.push(res);
      groups.push({
        id: nextId(), companyA: p.payee, companyB: p.payer, stream: 'CASH', ruleId: 'C3', confidence: 70, cardinality: '0:1', status: 'AUTO', currency: p.ccy,
        differenceDc: r2(-p.gross), differenceGc: r2(fx.toUsd(-p.gross, p.ccy, asOf)), reasonCode: res.reasonCode,
        note: inTransit ? `Paid ${p.date} by ${p.payer}; not received by ${p.payee} at cut-off` : 'Payment without receipt',
        items: p.lines.map((l) => ({ recordId: l.id, side: 'B' as const, amountDc: l.amountDc })),
      });
    }
  }
  for (const q of receipts.filter((x) => !x.used)) {
    groups.push({
      id: nextId(), companyA: q.payee, companyB: q.payer, stream: 'CASH', ruleId: 'C4', confidence: 60, cardinality: '1:0', status: 'AUTO', currency: q.ccy,
      differenceDc: r2(q.gross), differenceGc: r2(fx.toUsd(q.gross, q.ccy, asOf)), reasonCode: 'UNAPPLIED_CASH', note: 'Receipt without matching payer payment',
      items: q.lines.map((l) => ({ recordId: l.id, side: 'A' as const, amountDc: l.amountDc })),
    });
  }
  return { results, groups };
}
