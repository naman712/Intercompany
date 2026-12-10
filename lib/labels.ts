// Client-safe labels.
export const COMPANIES = [
  { code: '1000', short: 'US', currency: 'USD' },
  { code: '2000', short: 'India', currency: 'INR' },
  { code: '3000', short: 'Singapore', currency: 'SGD' },
  { code: '4000', short: 'UK', currency: 'GBP' },
  { code: '5000', short: 'Australia', currency: 'AUD' },
];
export const companyLabel = (code: string) => { const c = COMPANIES.find((x) => x.code === code); return c ? `${c.code} ${c.short}` : code; };
export const ROLE_LABEL: Record<string, string> = { CONTROLLER: 'Group IC Controller', SPECIALIST: 'IC Specialist', VIEWER: 'Viewer / Auditor' };
export const STREAM_LABEL: Record<string, string> = { ALL: 'All streams', TRADE: 'Trade', OPEN_ITEM: 'Open items', CASH: 'Cash', LOAN: 'Loans', INTEREST: 'Interest', LOANS: 'Loans & interest', RECHARGE: 'Recharges' };
export const DATA_TYPE_LABEL: Record<string, string> = { SALES: 'Sales', PURCHASE: 'Purchases', AR: 'AR', AP: 'AP', GL: 'GL' };
export { REASON_LABEL } from './reco/model';
