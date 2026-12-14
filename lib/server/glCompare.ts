// GL comparison for a pair: each company's intercompany balances with the other, per GL account, in USD at the closing rate.
import { prisma } from './db';
import { getCompanies, getFx, getParams } from './config';
import { fromRow } from './records';
import { DEFAULT_COA } from '../master';
import { FxTable, isOpenAt } from '../reco/model';

/** The account the other company books the same item to (receivable ↔ payable, income ↔ expense). */
export const COUNTERPART: Record<string, string> = {
  '121000': '211000', '121900': '211900', '151000': '251000', '152000': '252000', '155000': '255000',
  '410000': '510000', '411000': '520000', '412000': '522000', '413000': '521000', '420000': '620000', '440000': '625000',
};
for (const [k, v] of Object.entries({ ...COUNTERPART })) COUNTERPART[v] = k;

export async function glCompare(a: string, b: string) {
  const [params, companies, fxRows] = await Promise.all([getParams(), getCompanies(), getFx()]);
  const fx = new FxTable(fxRows);
  const asOf = params.asOfDate;
  const byCustomer = new Map(companies.map((c) => [c.icCustomerNo, c.code]));
  const byVendor = new Map(companies.map((c) => [c.icVendorNo, c.code]));
  const rows = (await prisma.icRecord.findMany({ where: { companyCode: { in: [a, b] } } })).map(fromRow);
  const bal: Record<string, Record<string, number>> = { [a]: {}, [b]: {} };
  const add = (cc: string, acct: string, usd: number) => { bal[cc][acct] = (bal[cc][acct] ?? 0) + usd; };
  for (const r of rows) {
    const other = r.companyCode === a ? b : a;
    const usd = (amt: number) => fx.toUsd(amt, r.docCurrency, asOf);
    if (r.dataType === 'AR' || r.dataType === 'AP') {
      // open receivables / payables with the other company (debit +, credit −)
      const partner = r.dataType === 'AR' ? byCustomer.get(r.customerNo ?? '') : byVendor.get(r.vendorNo ?? '');
      if (partner !== other || !isOpenAt(r, asOf)) continue;
      add(r.companyCode, r.glAccount || (r.dataType === 'AR' ? '121000' : '211000'), usd(r.amountDc));
    } else if (r.partnerCode === other && r.postingDate && r.postingDate <= asOf && r.glAccount) {
      // GL balances, and income / expense booked on the invoices (income is a credit)
      const amt = r.dataType === 'SALES' ? -r.amountDc : r.amountDc;
      add(r.companyCode, r.glAccount, usd(amt));
    }
  }
  for (const cc of [a, b]) for (const k of Object.keys(bal[cc])) bal[cc][k] = Math.round(bal[cc][k] * 100) / 100;
  const accounts = DEFAULT_COA.filter((c) => COUNTERPART[c.account]).map((c) => ({ account: c.account, description: c.description }));
  return { asOfDate: asOf, a, b, balances: bal, accounts, counterpart: COUNTERPART };
}
