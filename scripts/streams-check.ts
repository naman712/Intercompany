import fs from 'fs';
import { loadWorkbookRecords } from '../lib/ingest';
import { DEFAULT_COMPANIES, DEFAULT_LOAN_MAP } from '../lib/master';
import { readAnswerKey } from '../lib/answerKey';
import { runCash } from '../lib/reco/cash';
import { runLoans, runRecharges } from '../lib/reco/gl';
import { FxTable } from '../lib/reco/model';
import { DEFAULT_PARAMS } from '../lib/types';
const recs = fs.readdirSync('seed').filter((f) => /^\d{4}_/.test(f)).flatMap((f) => loadWorkbookRecords(f, fs.readFileSync('seed/' + f), DEFAULT_COMPANIES));
const key = readAnswerKey(fs.readFileSync('seed/00_IC_Reco_Answer_Key_and_Master_Data.xlsx'));
const fx = new FxTable(key.fx);
let id = 0; const nid = () => 'G' + ++id;
const cash = runCash(recs, DEFAULT_COMPANIES, DEFAULT_PARAMS, fx, nid);
let ok = 0; const bad: string[] = [];
for (const k of key.cash) {
  const c = cash.results.find((x) => x.payer === k.payer && x.payerDocNo === k.payerDoc && x.payee === k.payee);
  const good = c && c.status === k.status && (k.receiptDoc ? c.receiptDocNo === k.receiptDoc : true) && Math.abs(c.whtDc - k.wht) < 0.01;
  if (good) ok++; else bad.push(`${k.paymentId} ${k.payer}>${k.payee} ${k.payerDoc} exp=${k.status} rcpt=${k.receiptDoc} wht=${k.wht} got=${c?.status} ${c?.receiptDocNo} wht=${c?.whtDc}`);
}
console.log('CASH', ok, '/', key.cash.length, 'engine payments', cash.results.length); console.log(bad.join('\n'));
const loans = runLoans(recs, { params: DEFAULT_PARAMS, loanMap: DEFAULT_LOAN_MAP, fx }, nid);
for (const k of key.loans) {
  const l = loans.loans.find((x) => x.holdingLoanId === k.holdingLoanId)!;
  const cmp = (n: string, a: number, b: number) => (Math.abs(a - b) < 0.01 ? '' : ` ${n}:exp ${b} got ${a}`);
  console.log('LOAN', k.holdingLoanId, cmp('pL', l.principalLender, k.principalUs) + cmp('pB', l.principalBorrower, k.principalBorrower) + cmp('iR', l.interestRecLender, k.intRec) + cmp('iP', l.interestPayBorrower, k.intPay) + cmp('inc', l.incomeLender, k.income) + cmp('exp', l.expenseBorrower, k.expense) + cmp('paid', l.interestPaidGross, k.paidGross) + cmp('wht', l.whtOnInterest, k.wht) || 'OK');
  console.log('   key reason:', k.reason); console.log('   engine:', l.reasons.map((r) => `${r.code} ${r.amountDc}`).join('; '));
}
const rc = runRecharges(recs, DEFAULT_COMPANIES, DEFAULT_PARAMS, fx, nid);
ok = 0; bad.length = 0; const conf: Record<string, Record<string, number>> = {};
const recById = new Map(recs.map((r) => [r.id, r]));
for (const k of key.gl) {
  const r = k.type === 'SETTLEMENT'
    ? rc.results.find((x) => x.payer === k.payer && x.beneficiary === k.beneficiary && x.rechargeNo === k.rechargeNo && x.currency === k.currency && Math.abs(x.amountDc - k.amount) < 0.01)
    : rc.results.find((x) => x.payer === k.payer && recById.get(x.payerRecordId)?.docNo === k.payerDoc);
  const got = r?.scenario ?? 'MISSING';
  conf[k.scenario] ??= {}; conf[k.scenario][got] = (conf[k.scenario][got] ?? 0) + 1;
  const bdocs = (r?.beneficiaryRecordIds ?? []).map((x) => recById.get(x)!.docNo).sort().join('|');
  const member = !k.beneficiaryDocs.length || bdocs === [...k.beneficiaryDocs].sort().join('|');
  if (got === k.scenario && member) ok++; else bad.push(`${k.keyId} ${k.type} ${k.payer}>${k.beneficiary} ${k.rechargeNo} ${k.currency} ${k.amount} doc=${k.payerDoc} exp=${k.scenario} [${k.beneficiaryDocs.join(',')}] got=${got} [${bdocs}]`);
}
console.log('GL', ok, '/', key.gl.length);
for (const [k, v] of Object.entries(conf)) console.log(k.padEnd(22), JSON.stringify(v));
console.log(bad.join('\n'));
