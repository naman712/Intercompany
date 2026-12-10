import fs from 'fs';
import { loadWorkbookRecords } from '../lib/ingest';
import { DEFAULT_COMPANIES } from '../lib/master';
import { readAnswerKey, reasonToScenario } from '../lib/answerKey';
import { runTrade } from '../lib/reco/trade';
import { FxTable } from '../lib/reco/model';
import { DEFAULT_PARAMS } from '../lib/types';
const recs = fs.readdirSync('seed').filter((f) => /^\d{4}_/.test(f)).flatMap((f) => loadWorkbookRecords(f, fs.readFileSync('seed/' + f), DEFAULT_COMPANIES));
const key = readAnswerKey(fs.readFileSync('seed/00_IC_Reco_Answer_Key_and_Master_Data.xlsx'));
let id = 0;
const t0 = Date.now();
const out = runTrade(recs, DEFAULT_COMPANIES, DEFAULT_PARAMS, new FxTable(key.fx), () => 'G' + ++id);
console.log('trade ms', Date.now() - t0, 'groups', out.groups.length);
const byId = new Map(out.classification.map((c) => [c.sellerRecordId, c]));
const recById = new Map(recs.map((r) => [r.id, r]));
let ok = 0; const conf: Record<string, Record<string, number>> = {}; const bad: string[] = [];
for (const k of key.invoices) {
  const rid = `${k.sellerCc}-SALES-${k.sellerFiDoc}-1`;
  const c = byId.get(rid);
  const got = c ? reasonToScenario(c.reasonCode, k.docKind === 'CN') : 'MISSING';
  conf[k.scenario] ??= {}; conf[k.scenario][got] = (conf[k.scenario][got] ?? 0) + 1;
  let member = true;
  if (k.scenario === 'CONSOLIDATED_POSTING' && c) {
    const bdocs = c.buyerRecordIds.map((x) => recById.get(x)!.docNo).sort().join('|');
    member = bdocs === [...k.buyerDocs].sort().join('|');
  }
  if (got === k.scenario && member) ok++;
  else bad.push(`${k.keyId} ${k.invoiceNo} ${k.sellerCc}>${k.buyerCc} ${k.currency} ${k.amount} exp=${k.scenario}${k.variant ? '(' + k.variant + ')' : ''} got=${got}${member ? '' : '(members)'} buyer=${k.buyerDocs.join(',')} engineBuyer=${c?.buyerRecordIds.map((x) => recById.get(x)!.docNo).join(',')}`);
}
console.log('accuracy', ok, '/', key.invoices.length, (ok / key.invoices.length * 100).toFixed(2) + '%');
for (const [k, v] of Object.entries(conf)) console.log(k.padEnd(22), JSON.stringify(v));
console.log(bad.slice(0, Number(process.argv[2] ?? 60)).join('\n'));
