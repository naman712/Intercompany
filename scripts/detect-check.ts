import fs from 'fs';
import { analyseFile, loadWorkbookRecords } from '../lib/ingest';
import { DEFAULT_COMPANIES } from '../lib/master';
for (const f of fs.readdirSync('seed').filter((f) => /^\d{4}_/.test(f))) {
  const buf = fs.readFileSync('seed/' + f);
  const { datasets } = analyseFile(f, buf, DEFAULT_COMPANIES);
  for (const d of datasets) {
    const unm = Object.entries(d.mapping).filter(([, v]) => !v).map(([k]) => k);
    console.log(f.slice(0, 4), d.sheetName.padEnd(10), d.dataType.padEnd(9), (d.confidence * 100).toFixed(0) + '%', d.companyCode, d.companyMethod, d.rowCount, 'unmapped:', unm.join('; '));
  }
  const recs = loadWorkbookRecords(f, buf, DEFAULT_COMPANIES);
  console.log('  records', recs.length, JSON.stringify(recs.find((r) => r.dataType === 'PURCHASE')).slice(0, 400));
}
