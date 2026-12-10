import fs from 'fs';
import { loadWorkbookRecords } from '../lib/ingest';
import { DEFAULT_COMPANIES, DEFAULT_LOAN_MAP } from '../lib/master';
import { readAnswerKey } from '../lib/answerKey';
import { runReconciliation } from '../lib/reco';
import { DEFAULT_PARAMS } from '../lib/types';
const recs = fs.readdirSync('seed').filter((f) => /^\d{4}_/.test(f)).flatMap((f) => loadWorkbookRecords(f, fs.readFileSync('seed/' + f), DEFAULT_COMPANIES));
const key = readAnswerKey(fs.readFileSync('seed/00_IC_Reco_Answer_Key_and_Master_Data.xlsx'));
const res = runReconciliation({ records: recs, companies: DEFAULT_COMPANIES, params: DEFAULT_PARAMS, fxRates: key.fx, loanMap: DEFAULT_LOAN_MAP });
console.log('ms', res.durationMs, res.stats);
let ok = 0, n = 0;
for (const k of key.pairBalances) {
  if (/AR vs AP/.test(k.comparison)) {
    n++;
    const o = res.openItemBalances.find((x) => x.companyA === k.a && x.companyB === k.b && x.currency === k.currency);
    const good = o && Math.abs(o.arA - k.amountA) < 0.01 && Math.abs(o.apB - k.amountB) < 0.01;
    if (good) ok++; else console.log('ARAP', k.a, k.b, k.currency, 'exp', k.amountA, k.amountB, 'got', o?.arA, o?.apB);
  } else if (/Net IC/.test(k.comparison)) {
    n++;
    const p = res.statements.find((x) => x.stream === 'ALL' && x.companyA === k.a && x.companyB === k.b);
    const good = p && Math.abs(p.balanceA - k.amountA) < 1 && Math.abs(p.balanceB - k.amountB) < 1;
    if (good) ok++; else console.log('NET', k.a, k.b, 'exp', k.amountA, k.amountB, 'got', p?.balanceA, p?.balanceB);
  }
}
const extra = res.openItemBalances.filter((o) => !key.pairBalances.some((k) => /AR vs AP/.test(k.comparison) && k.a === o.companyA && k.b === o.companyB && k.currency === o.currency));
console.log('balances ok', ok, '/', n, 'extra engine ARAP rows', extra.length, extra.slice(0, 5));
for (const p of res.statements.filter((x) => x.stream === 'ALL')) console.log(p.companyA, p.companyB, 'diff', p.difference, 'explained', p.explained, 'unexpl', p.unexplained, p.lines.filter((l) => l.amountUsd).map((l) => `${l.category}:${l.amountUsd}`).join(' '));
