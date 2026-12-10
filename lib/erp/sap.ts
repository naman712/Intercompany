// Canonical field → SAP OData property names used by the mock SAP API (and understood by the detector).
import type { DataType } from '../types';
import type { CanonicalField } from '../ingest/detect';

export const DATASET_ENDPOINT: Record<DataType, string> = {
  SALES: 'billing-documents', PURCHASE: 'supplier-invoices', AR: 'customer-items', AP: 'supplier-items', GL: 'gl-items',
};
export const ENDPOINT_TYPE: Record<string, DataType> = Object.fromEntries(Object.entries(DATASET_ENDPOINT).map(([k, v]) => [v, k as DataType]));
export const SAP_SERVICE: Record<DataType, string> = {
  SALES: 'API_BILLING_DOCUMENT_SRV', PURCHASE: 'API_SUPPLIERINVOICE_PROCESS_SRV', AR: 'API_OPLACCTGDOCITEMCUBE_SRV', AP: 'API_OPLACCTGDOCITEMCUBE_SRV', GL: 'API_JOURNALENTRYITEMBASIC_SRV',
};

const COMMON: Partial<Record<CanonicalField, string>> = {
  companyCode: 'CompanyCode', fiscalYear: 'FiscalYear', postingDate: 'PostingDate', docDate: 'DocumentDate', dueDate: 'NetDueDate', partnerCode: 'PartnerCompany',
  reference: 'DocumentReferenceID', assignment: 'AssignmentReference', itemText: 'DocumentItemText', docCurrency: 'TransactionCurrency', amountDc: 'AmountInTransactionCurrency',
  localCurrency: 'CompanyCodeCurrency', amountLc: 'AmountInCompanyCodeCurrency', amountGc: 'AmountInGlobalCurrency', clearingDoc: 'ClearingAccountingDocument', clearingDate: 'ClearingDate',
  docType: 'AccountingDocumentType', postingKey: 'PostingKey', exchangeRate: 'ExchangeRate', docNo: 'AccountingDocument', lineItem: 'AccountingDocumentItem', glAccount: 'GLAccount',
  customerNo: 'Customer', vendorNo: 'Supplier', vendorName: 'SupplierName', customerName: 'CustomerName', headerText: 'AccountingDocumentHeaderText', status: 'IsOpen',
  offsetAccounts: 'OffsettingAccount', debitCredit: 'DebitCreditCode', paymentBlock: 'PaymentBlockingReason', paymentStatus: 'PaymentStatus',
};
export const SAP_FIELDS: Record<DataType, Partial<Record<CanonicalField, string>>> = {
  SALES: { ...COMMON, billingDoc: 'BillingDocument', docType: 'BillingDocumentType', invoiceNoLegal: 'DocumentReferenceID', reference: undefined, postingDate: 'BillingDocumentDate', docDate: undefined, customerNo: 'SoldToParty', poNumber: 'PurchaseOrderByCustomer', itemText: 'BillingDocumentItemText', amountDc: 'TotalGrossAmount', amountLc: 'GrossAmountInCompanyCodeCurrency', glAccount: 'RevenueGLAccount', refInvoiceNo: 'PrecedingDocument' },
  PURCHASE: { ...COMMON, billingDoc: 'SupplierInvoice', vendorNo: 'InvoicingParty', reference: 'SupplierInvoiceIDByInvcgParty', poNumber: 'PurchaseOrder', glAccount: 'ExpenseGLAccount', amountDc: 'InvoiceGrossAmount' },
  AR: { ...COMMON, glAccount: 'ReconciliationAccount' },
  AP: { ...COMMON, glAccount: 'ReconciliationAccount' },
  GL: { ...COMMON },
};
