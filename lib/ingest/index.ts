import type { DataType, IcRecord } from '../types';
import { parseFile, type RawSheet } from './parse';
import { detectDataType, mapColumns, detectCompany, confidenceBand, headerSignature, type ColumnMapping, type CompanyHint, type TypeScore } from './detect';
import { normaliseRows } from './normalise';

export * from './parse';
export * from './detect';
export * from './normalise';

export interface DetectedDataset {
  key: string; // sheetName or sheetName#company
  fileName: string;
  sheetName: string;
  dataType: DataType;
  confidence: number;
  band: 'ACCEPT' | 'REVIEW' | 'ASK';
  scores: TypeScore[];
  companyCode: string | null;
  companyMethod: string;
  headers: string[];
  headerSignature: string;
  mapping: ColumnMapping;
  rowCount: number;
  preview: Record<string, unknown>[];
}

/** Detect every worksheet of a file. Sheets holding several company codes are split into one data set per company. */
export function analyseSheets(
  sheets: RawSheet[], companies: CompanyHint[], rememberedMappings?: Record<string, ColumnMapping>,
): DetectedDataset[] {
  const out: DetectedDataset[] = [];
  for (const s of sheets) {
    if (!s.rows.length) continue;
    const { best, all } = detectDataType(s.headers, s.sheetName, s.rows);
    const sig = headerSignature(s.headers);
    const mapping = rememberedMappings?.[`${best.type}|${sig}`] ?? mapColumns(s.headers, best.type);
    const comp = detectCompany(s.rows, mapping, s.fileName, companies);
    const codes = comp.codes.length ? comp.codes : [null];
    for (const c of codes) {
      const ccCol = Object.keys(mapping).find((k) => mapping[k] === 'companyCode');
      const rows = c && ccCol && codes.length > 1 ? s.rows.filter((r) => String(r[ccCol] ?? '').trim() === c) : s.rows;
      out.push({
        key: codes.length > 1 ? `${s.sheetName}#${c}` : s.sheetName,
        fileName: s.fileName,
        sheetName: s.sheetName,
        dataType: best.type,
        confidence: best.confidence,
        band: confidenceBand(best.confidence),
        scores: all,
        companyCode: c,
        companyMethod: comp.method,
        headers: s.headers,
        headerSignature: sig,
        mapping,
        rowCount: rows.length,
        preview: rows.slice(0, 20),
      });
    }
  }
  return out;
}

export function analyseFile(fileName: string, buf: Buffer, companies: CompanyHint[], remembered?: Record<string, ColumnMapping>) {
  const sheets = parseFile(fileName, buf);
  return { sheets, datasets: analyseSheets(sheets, companies, remembered) };
}

/** Convenience for seed/tests: parse a company workbook straight to canonical records. */
export function loadWorkbookRecords(fileName: string, buf: Buffer, companies: (CompanyHint & { code: string })[]): IcRecord[] {
  const { sheets, datasets } = analyseFile(fileName, buf, companies);
  const recs: IcRecord[] = [];
  for (const d of datasets) {
    if (!d.companyCode) continue;
    const sheet = sheets.find((s) => s.sheetName === d.sheetName)!;
    const res = normaliseRows(sheet.rows, d.mapping, d.dataType, d.companyCode, {
      companyCurrency: companies.find((c) => c.code === d.companyCode)?.currency,
      knownCompanies: companies.map((c) => c.code),
    });
    recs.push(...res.records);
  }
  return recs;
}
