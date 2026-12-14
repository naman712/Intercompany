import type { CompanyMaster } from './types';

// Default master data (Appendix B). Seeded into the database; the engine reads it from the DB at run time.
export const DEFAULT_COMPANIES: CompanyMaster[] = [
  {
    code: '1000', name: 'Meridian Global Holdings Inc.', shortName: 'United States', country: 'United States', currency: 'USD', fyVariant: 'Calendar (Jan-Dec)',
    tpCode: '1000', icCustomerNo: '911000', icVendorNo: '811000',
    patterns: { invoice: 'US\\d{2}-INV-\\d{6}', creditNote: 'US\\d{2}-CRN-\\d{6}', recharge: 'RCH-US-\\d{2}-\\d{5}', loanRefs: ['LN-IN-01', 'LN-SG-01', 'LN-UK-01', 'LN-AU-01'] },
    lookalikeVendors: [{ vendorNo: '300418', name: 'Meridian Global Hldgs' }],
  },
  {
    code: '2000', name: 'Meridian Technologies India Pvt Ltd', shortName: 'India', country: 'India', currency: 'INR', fyVariant: 'Apr-Mar',
    tpCode: '2000', icCustomerNo: '912000', icVendorNo: '812000',
    patterns: { invoice: 'IN/\\d{2}-\\d{2}/\\d{6}', creditNote: 'IN/CN/\\d{2}-\\d{2}/\\d{4}', recharge: 'IN/RC/\\d{2}-\\d{2}/\\d{4}', loanRefs: ['ECB/2026/01'] },
    lookalikeVendors: [{ vendorNo: '300927', name: 'Meridian Tech India' }],
  },
  {
    code: '3000', name: 'Meridian Asia Pacific Pte Ltd', shortName: 'Singapore', country: 'Singapore', currency: 'SGD', fyVariant: 'Calendar (Jan-Dec)',
    tpCode: '3000', icCustomerNo: '913000', icVendorNo: '813000',
    patterns: { invoice: 'SG-\\d{4}-\\d{6}', creditNote: 'SG-CN-\\d{4}-\\d{5}', recharge: 'SG-RCH-\\d{2}-\\d{5}', loanRefs: ['IC-LOAN-USD-3M'] },
    lookalikeVendors: [{ vendorNo: '300355', name: 'Meridian APAC Pte' }],
  },
  {
    code: '4000', name: 'Meridian Europe Ltd', shortName: 'United Kingdom', country: 'United Kingdom', currency: 'GBP', fyVariant: 'Calendar (Jan-Dec)',
    tpCode: '4000', icCustomerNo: '914000', icVendorNo: '814000',
    patterns: { invoice: 'UKI\\d{8}', creditNote: 'UKC\\d{8}', recharge: 'UKR\\d{7}', loanRefs: ['GRP-FAC-GBP-02'] },
    lookalikeVendors: [{ vendorNo: '300781', name: 'Meridian Europe Limited' }],
  },
  {
    code: '5000', name: 'Meridian Australia Pty Ltd', shortName: 'Australia', country: 'Australia', currency: 'AUD', fyVariant: 'Jul-Jun',
    tpCode: '5000', icCustomerNo: '915000', icVendorNo: '815000',
    patterns: { invoice: 'AU-TI-\\d{2}-\\d{5}', creditNote: 'AU-CN-\\d{2}-\\d{5}', recharge: 'AU-RC-\\d{2}-\\d{4}', loanRefs: ['MGH-AU-TERM-01'] },
    lookalikeVendors: [{ vendorNo: '300502', name: 'Meridian Aust Pty Ltd' }],
  },
];

export const COMPANY_CODES = DEFAULT_COMPANIES.map((c) => c.code);
export const COMPANY_LABEL: Record<string, string> = Object.fromEntries(DEFAULT_COMPANIES.map((c) => [c.code, `${c.code} ${c.shortName}`]));

export const DEFAULT_LOAN_MAP = [
  { holdingLoanId: 'LN-IN-01', borrowerLoanRef: 'ECB/2026/01', borrower: '2000' },
  { holdingLoanId: 'LN-SG-01', borrowerLoanRef: 'IC-LOAN-USD-3M', borrower: '3000' },
  { holdingLoanId: 'LN-UK-01', borrowerLoanRef: 'GRP-FAC-GBP-02', borrower: '4000' },
  { holdingLoanId: 'LN-AU-01', borrowerLoanRef: 'MGH-AU-TERM-01', borrower: '5000' },
];

export type IcCategory =
  | 'AR_TRADE' | 'AP_TRADE' | 'LOAN_REC' | 'LOAN_PAY' | 'INT_REC' | 'INT_PAY' | 'ICCA_REC' | 'ICCA_PAY'
  | 'IC_REVENUE' | 'IC_EXPENSE' | 'INT_INCOME' | 'INT_EXPENSE' | 'IC_OTHER_INCOME' | 'RECHARGE_EXPENSE'
  | 'NON_IC_SUSPENSE' | 'NON_IC_AP' | 'OFFSET';

export const DEFAULT_COA: { account: string; description: string; category: IcCategory }[] = [
  { account: '113100', description: 'Bank - Operating Account', category: 'OFFSET' },
  { account: '121000', description: 'Trade Receivables - Intercompany', category: 'AR_TRADE' },
  { account: '121900', description: 'Trade Receivables IC - FX Valuation Adj', category: 'AR_TRADE' },
  { account: '132000', description: 'Withholding Tax Recoverable', category: 'OFFSET' },
  { account: '151000', description: 'Loans to Group Companies', category: 'LOAN_REC' },
  { account: '152000', description: 'Interest Receivable - Group Loans', category: 'INT_REC' },
  { account: '155000', description: 'IC Current Account - Recharges Receivable', category: 'ICCA_REC' },
  { account: '211000', description: 'Trade Payables - Intercompany', category: 'AP_TRADE' },
  { account: '211900', description: 'Trade Payables IC - FX Valuation Adj', category: 'AP_TRADE' },
  { account: '212000', description: 'Trade Payables - Third Party', category: 'NON_IC_AP' },
  { account: '225000', description: 'Withholding Tax Payable', category: 'OFFSET' },
  { account: '251000', description: 'Loans from Group Companies', category: 'LOAN_PAY' },
  { account: '252000', description: 'Interest Payable - Group Loans', category: 'INT_PAY' },
  { account: '255000', description: 'IC Current Account - Recharges Payable', category: 'ICCA_PAY' },
  { account: '260000', description: 'Accrued Liabilities - Other', category: 'NON_IC_SUSPENSE' },
  { account: '410000', description: 'Revenue - IC Sale of Goods', category: 'IC_REVENUE' },
  { account: '411000', description: 'Revenue - IC Services', category: 'IC_REVENUE' },
  { account: '412000', description: 'Revenue - IC Management Fees', category: 'IC_REVENUE' },
  { account: '413000', description: 'Royalty Income - IC', category: 'IC_REVENUE' },
  { account: '420000', description: 'Interest Income - Group Loans', category: 'INT_INCOME' },
  { account: '430000', description: 'Cost Recoveries - IC Recharges', category: 'IC_OTHER_INCOME' },
  { account: '440000', description: 'Guarantee Fee Income - IC', category: 'IC_OTHER_INCOME' },
  { account: '510000', description: 'Purchases - IC Goods', category: 'IC_EXPENSE' },
  { account: '520000', description: 'IC Service Charges', category: 'IC_EXPENSE' },
  { account: '521000', description: 'Royalty Expense - IC', category: 'IC_EXPENSE' },
  { account: '522000', description: 'Management Fees - IC', category: 'IC_EXPENSE' },
  { account: '620000', description: 'Interest Expense - Group Loans', category: 'INT_EXPENSE' },
  { account: '625000', description: 'Guarantee Fee Expense - IC', category: 'RECHARGE_EXPENSE' },
  { account: '640000', description: 'Travel & Accommodation', category: 'RECHARGE_EXPENSE' },
  { account: '645000', description: 'Conferences & Events', category: 'RECHARGE_EXPENSE' },
  { account: '650000', description: 'Insurance Expense', category: 'RECHARGE_EXPENSE' },
  { account: '660000', description: 'Software Subscriptions', category: 'RECHARGE_EXPENSE' },
  { account: '670000', description: 'Salaries - Seconded Staff', category: 'RECHARGE_EXPENSE' },
  { account: '680000', description: 'Audit & Professional Fees', category: 'RECHARGE_EXPENSE' },
  { account: '690000', description: 'Bank Charges', category: 'OFFSET' },
  { account: '710000', description: 'Realized FX Gain/Loss', category: 'OFFSET' },
  { account: '711000', description: 'Unrealized FX Gain/Loss', category: 'OFFSET' },
];

export const DEFAULT_COUNTER_PAIRS = [
  { receivable: '151000', payable: '251000', stream: 'LOAN' },
  { receivable: '152000', payable: '252000', stream: 'INTEREST' },
  { receivable: '155000', payable: '255000', stream: 'RECHARGE' },
  { receivable: '420000', payable: '620000', stream: 'INTEREST' },
  { receivable: '430000/440000', payable: '625000-680000', stream: 'RECHARGE' },
];

export const DEMO_USERS = [
  { name: 'Group Controller', email: 'controller@meridian.demo', role: 'CONTROLLER', companyCode: null },
  { name: 'Emily Carter', email: 'emily.carter@meridian.demo', role: 'SPECIALIST', companyCode: '1000' },
  { name: 'Rahul Sharma', email: 'rahul.sharma@meridian.demo', role: 'SPECIALIST', companyCode: '2000' },
  { name: 'Wei Tan', email: 'wei.tan@meridian.demo', role: 'SPECIALIST', companyCode: '3000' },
  { name: 'Oliver Brown', email: 'oliver.brown@meridian.demo', role: 'SPECIALIST', companyCode: '4000' },
  { name: 'Mia Wilson', email: 'mia.wilson@meridian.demo', role: 'SPECIALIST', companyCode: '5000' },
  { name: 'Audit Reviewer', email: 'auditor@meridian.demo', role: 'VIEWER', companyCode: null },
] as const;

export const DEMO_PASSWORD = 'Demo@1234';
export const ROLE_LABEL: Record<string, string> = { CONTROLLER: 'Group IC Controller', SPECIALIST: 'IC Specialist', VIEWER: 'Viewer / Auditor' };
