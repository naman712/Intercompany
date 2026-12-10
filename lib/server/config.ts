// Run-time configuration read from the database (settings are never hard-coded in the engine).
import { prisma } from './db';
import type { CompanyMaster, FxRateRow, RecoParams } from '../types';
import { DEFAULT_PARAMS } from '../types';
import { DEFAULT_LOAN_MAP } from '../master';

const SHORT: Record<string, string> = { '1000': 'US', '2000': 'India', '3000': 'Singapore', '4000': 'UK', '5000': 'Australia' };

export async function getCompanies(): Promise<CompanyMaster[]> {
  const rows = await prisma.company.findMany({ orderBy: { sortOrder: 'asc' } });
  return rows.map((c) => ({
    code: c.code, name: c.name, shortName: SHORT[c.code] ?? c.country, country: c.country, currency: c.currency, fyVariant: c.fyVariant,
    tpCode: c.tpCode, icCustomerNo: c.icCustomerNo, icVendorNo: c.icVendorNo, patterns: JSON.parse(c.patterns), lookalikeVendors: JSON.parse(c.lookalikes),
  }));
}
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await prisma.setting.findUnique({ where: { key } });
  return s ? (JSON.parse(s.value) as T) : fallback;
}
export async function setSetting(key: string, value: unknown) {
  await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
}
export async function getParams(): Promise<RecoParams> {
  const p = await getSetting<Partial<RecoParams>>('recoParams', {});
  return { ...DEFAULT_PARAMS, ...p, normalisation: { ...DEFAULT_PARAMS.normalisation, ...(p.normalisation ?? {}) } };
}
export async function getLoanMap() {
  return getSetting('loanMap', DEFAULT_LOAN_MAP);
}
export async function getFx(): Promise<FxRateRow[]> {
  return (await prisma.fxRate.findMany()).map((r) => ({ date: r.date, currency: r.currency, unitsPerUsd: r.unitsPerUsd }));
}
export function companyLabel(companies: { code: string; shortName: string }[], code: string) {
  const c = companies.find((x) => x.code === code);
  return c ? `${c.code} ${c.shortName}` : code;
}
