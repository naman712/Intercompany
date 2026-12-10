// Ingest pipeline shared by upload and ERP pull: detect → preview → validate → load (upsert) → auto-run.
import fs from 'fs';
import path from 'path';
import { prisma } from './db';
import { audit } from './audit';
import { getCompanies } from './config';
import { upsertRecords } from './records';
import { analyseSheets, normaliseRows, parseFile, type ColumnMapping, type DetectedDataset, type RawSheet } from '../ingest';
import type { DataType } from '../types';
import type { SessionUser } from './auth';

// Vercel's app folder is read-only: uploads go to /tmp there and last only as long as the server instance.
export const UPLOAD_DIR = process.env.VERCEL ? '/tmp/uploads' : path.join(process.cwd(), 'uploads');

export async function rememberedMappings(): Promise<Record<string, ColumnMapping>> {
  const rows = await prisma.headerMapping.findMany();
  const out: Record<string, ColumnMapping> = {};
  for (const r of rows) out[`${r.dataType}|${r.signature}`] = JSON.parse(r.mapping);
  return out;
}

export async function storeFile(fileName: string, buf: Buffer) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const f = await prisma.storedFile.create({ data: { fileName, path: '', size: buf.length } });
  const p = path.join(UPLOAD_DIR, `${f.id}_${fileName.replace(/[^\w.\-]+/g, '_')}`);
  fs.writeFileSync(p, buf);
  await prisma.storedFile.update({ where: { id: f.id }, data: { path: p } });
  return f.id;
}

export async function analyseBuffer(fileName: string, buf: Buffer) {
  const companies = await getCompanies();
  const sheets = parseFile(fileName, buf);
  const datasets = analyseSheets(sheets, companies, await rememberedMappings());
  return { sheets, datasets };
}

export interface LoadRequest { key: string; dataType: DataType; companyCode: string; mapping: ColumnMapping; include: boolean }

export async function loadDatasets(
  user: SessionUser, source: 'UPLOAD' | 'API', fileName: string, fileId: string | null, sheets: RawSheet[], detected: DetectedDataset[], requests: LoadRequest[],
) {
  const companies = await getCompanies();
  const results: { key: string; batchId?: string; status: string; message?: string; rowsNew?: number; rowsUpdated?: number; rowsUnchanged?: number; warnings?: string[] }[] = [];
  for (const req of requests.filter((r) => r.include)) {
    const d = detected.find((x) => x.key === req.key);
    if (!d) { results.push({ key: req.key, status: 'FAILED', message: 'Unknown data set' }); continue; }
    if (user.role === 'VIEWER') { results.push({ key: req.key, status: 'BLOCKED', message: 'Viewers cannot load data' }); continue; }
    if (user.role === 'SPECIALIST' && req.companyCode !== user.companyCode) {
      results.push({ key: req.key, status: 'BLOCKED', message: `This data belongs to company ${req.companyCode}. You can only load data for ${user.companyCode}.` });
      continue;
    }
    if (user.role === 'SPECIALIST') {
      const resp = await prisma.uploadResponsibility.findUnique({ where: { companyCode: req.companyCode } });
      if (resp && resp.primaryUserId !== user.id && resp.backupUserId !== user.id) {
        results.push({ key: req.key, status: 'BLOCKED', message: `You are not listed as uploader for ${req.companyCode} in the responsibility matrix.` });
        continue;
      }
    }
    const sheet = sheets.find((s) => s.sheetName === d.sheetName)!;
    const ccCol = Object.keys(req.mapping).find((k) => req.mapping[k] === 'companyCode');
    const rows = d.key.includes('#') && ccCol ? sheet.rows.filter((r) => String(r[ccCol] ?? '').trim() === req.companyCode) : sheet.rows;
    const norm = normaliseRows(rows, req.mapping, req.dataType, req.companyCode, {
      companyCurrency: companies.find((c) => c.code === req.companyCode)?.currency, knownCompanies: companies.map((c) => c.code),
    });
    if (norm.errors.length) {
      const b = await prisma.ingestBatch.create({ data: { companyCode: req.companyCode, dataType: req.dataType, source, fileName, sheetName: d.sheetName, fileId, userId: user.id, userName: user.name, detectedConfidence: d.confidence, rowsTotal: rows.length, status: 'FAILED', message: norm.errors.slice(0, 5).join('; ') } });
      results.push({ key: req.key, batchId: b.id, status: 'FAILED', message: norm.errors.slice(0, 5).join('; ') });
      continue;
    }
    const batch = await prisma.ingestBatch.create({ data: { companyCode: req.companyCode, dataType: req.dataType, source, fileName, sheetName: d.sheetName, fileId, userId: user.id, userName: user.name, detectedConfidence: d.confidence, rowsTotal: norm.records.length, warnings: norm.warnings.length, status: 'LOADING' } });
    const counts = await upsertRecords(norm.records, batch.id);
    await prisma.ingestBatch.update({ where: { id: batch.id }, data: { ...counts, status: 'LOADED', message: norm.warnings.length ? `${norm.warnings.length} warning(s): ${norm.warnings.slice(0, 3).join('; ')}` : null } });
    // remember the confirmed mapping for this company + layout
    await prisma.headerMapping.upsert({
      where: { companyCode_signature: { companyCode: req.companyCode, signature: d.headerSignature } },
      create: { companyCode: req.companyCode, signature: d.headerSignature, dataType: req.dataType, mapping: JSON.stringify(req.mapping) },
      update: { dataType: req.dataType, mapping: JSON.stringify(req.mapping) },
    });
    await audit(user.email, source === 'API' ? 'ERP_PULL' : 'UPLOAD', `${req.companyCode} ${req.dataType}`, undefined, { fileName, sheet: d.sheetName, ...counts });
    results.push({ key: req.key, batchId: batch.id, status: 'LOADED', ...counts, warnings: norm.warnings.slice(0, 10) });
  }
  return results;
}
