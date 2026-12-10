// Shared by `npm run setup` (prisma/seed.ts) and the "Reset demo" action.
import fs from 'fs';
import path from 'path';
import { prisma } from './db';
import { encrypt } from './crypto';
import { DEFAULT_COA, DEFAULT_COMPANIES, DEFAULT_COUNTER_PAIRS, DEFAULT_LOAN_MAP, DEMO_USERS } from '../master';
import { DEFAULT_PARAMS } from '../types';
import { readAnswerKey } from '../answerKey';
import { analyseFile, normaliseRows } from '../ingest';
import { upsertRecords } from './records';

export const SEED_DIR = path.join(process.cwd(), 'seed');
export const NOT_SEEDED = '4000'; // left for the live upload demo
export const mockSecret = (cc: string) => `mock-sap-${cc}-secret`;
export const mockUser = (cc: string) => `IC_RECO_${cc}`;

export function companyFile(cc: string) {
  return fs.readdirSync(SEED_DIR).find((f) => f.startsWith(`${cc}_`) && f.endsWith('.xlsx')) ?? null;
}

export async function seedMaster() {
  for (const [i, c] of DEFAULT_COMPANIES.entries()) {
    const data = { name: c.name, country: c.country, currency: c.currency, fyVariant: c.fyVariant, tpCode: c.tpCode, icCustomerNo: c.icCustomerNo, icVendorNo: c.icVendorNo, patterns: JSON.stringify(c.patterns), lookalikes: JSON.stringify(c.lookalikeVendors), sortOrder: i };
    await prisma.company.upsert({ where: { code: c.code }, create: { code: c.code, ...data }, update: data });
  }
  const hash = ''; // no sign-in: users are profiles chosen from the account menu
  for (const u of DEMO_USERS) {
    await prisma.user.upsert({ where: { email: u.email }, create: { name: u.name, email: u.email, role: u.role, companyCode: u.companyCode, passwordHash: hash }, update: { name: u.name, role: u.role, companyCode: u.companyCode, passwordHash: hash, active: true, failedAttempts: 0, lockedUntil: null } });
  }
  const users = await prisma.user.findMany();
  const ctrl = users.find((u) => u.role === 'CONTROLLER')!;
  for (const c of DEFAULT_COMPANIES) {
    const spec = users.find((u) => u.companyCode === c.code);
    await prisma.uploadResponsibility.upsert({ where: { companyCode: c.code }, create: { companyCode: c.code, primaryUserId: spec?.id, backupUserId: ctrl.id, exceptionOwnerId: spec?.id }, update: { primaryUserId: spec?.id, backupUserId: ctrl.id, exceptionOwnerId: spec?.id } });
  }
  await prisma.coaMapping.deleteMany();
  await prisma.coaMapping.createMany({ data: DEFAULT_COA });
  await prisma.counterPair.deleteMany();
  await prisma.counterPair.createMany({ data: DEFAULT_COUNTER_PAIRS.map((p) => ({ receivable: p.receivable, payable: p.payable, description: p.stream })) });
  const base = process.env.NEXTAUTH_URL ?? 'http://localhost:3000';
  for (const c of DEFAULT_COMPANIES) {
    const data = { systemType: 'SAP S/4HANA', baseUrl: `${base}/api/mock-sap/${c.code}`, client: '100', authType: 'BASIC', username: mockUser(c.code), secretEnc: encrypt(mockSecret(c.code)), datasets: JSON.stringify(['SALES', 'PURCHASE', 'AR', 'AP', 'GL']), schedule: null, lastPullAt: null, lastStatus: null };
    await prisma.erpConnection.upsert({ where: { companyCode: c.code }, create: { companyCode: c.code, ...data }, update: data });
  }
  for (const [key, value] of Object.entries({ recoParams: DEFAULT_PARAMS, loanMap: DEFAULT_LOAN_MAP })) {
    await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
  }
  const keyFile = path.join(SEED_DIR, '00_IC_Reco_Answer_Key_and_Master_Data.xlsx');
  if (fs.existsSync(keyFile)) {
    const key = readAnswerKey(fs.readFileSync(keyFile));
    await prisma.fxRate.deleteMany();
    for (let i = 0; i < key.fx.length; i += 500) await prisma.fxRate.createMany({ data: key.fx.slice(i, i + 500) });
  }
}

export async function wipeTransactional() {
  await prisma.exceptionComment.deleteMany();
  await prisma.exception.deleteMany();
  await prisma.matchItem.deleteMany();
  await prisma.matchGroup.deleteMany();
  await prisma.recoRun.deleteMany();
  await prisma.manualMatch.deleteMany();
  await prisma.journalEntry.deleteMany();
  await prisma.discussionRead.deleteMany();
  await prisma.discussionMessage.deleteMany();
  await prisma.discussion.deleteMany();
  await prisma.derivedKey.deleteMany();
  await prisma.icRecord.deleteMany();
  await prisma.ingestBatch.deleteMany();
  await prisma.headerMapping.deleteMany();
  await prisma.storedFile.deleteMany();
  await prisma.erpConnection.updateMany({ data: { lastPullAt: null, lastStatus: null } });
}

/** Load every company file except the demo one, through the same detect/normalise/upsert pipeline. */
export async function loadSeedFiles(log: (s: string) => void = () => {}) {
  const companies = DEFAULT_COMPANIES;
  for (const c of companies) {
    if (c.code === NOT_SEEDED) continue;
    const f = companyFile(c.code);
    if (!f) continue;
    const buf = fs.readFileSync(path.join(SEED_DIR, f));
    const { sheets, datasets } = analyseFile(f, buf, companies);
    for (const d of datasets) {
      if (!d.companyCode) continue;
      const sheet = sheets.find((s) => s.sheetName === d.sheetName)!;
      const norm = normaliseRows(sheet.rows, d.mapping, d.dataType, d.companyCode, { companyCurrency: c.currency, knownCompanies: companies.map((x) => x.code) });
      const batch = await prisma.ingestBatch.create({ data: { companyCode: d.companyCode, dataType: d.dataType, source: 'UPLOAD', fileName: f, sheetName: d.sheetName, userName: 'seed', detectedConfidence: d.confidence, rowsTotal: norm.records.length, warnings: norm.warnings.length, status: 'LOADING' } });
      const counts = await upsertRecords(norm.records, batch.id);
      await prisma.ingestBatch.update({ where: { id: batch.id }, data: { ...counts, status: 'LOADED' } });
      log(`  ${d.companyCode} ${d.dataType.padEnd(8)} ${String(norm.records.length).padStart(5)} rows (confidence ${(d.confidence * 100).toFixed(0)}%)`);
    }
  }
}
