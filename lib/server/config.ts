// Run-time configuration read from the database (settings are never hard-coded in the engine).
import { prisma } from './db';
import type { CompanyMaster, FxRateRow, RecoParams } from '../types';
import { DEFAULT_PARAMS } from '../types';
import { DEFAULT_LOAN_MAP } from '../master';
import { setCompanies } from '../labels';

/** A company added in Settings → Company master. Kept in the shared store so every server instance has it. */
export interface AddedCompany { code: string; name: string; shortName: string; country: string; currency: string; fyVariant: string; tpCode: string; icCustomerNo: string; icVendorNo: string }

const SHORT: Record<string, string> = { '1000': 'United States', '2000': 'India', '3000': 'Singapore', '4000': 'United Kingdom', '5000': 'Australia' };

export async function addedCompanies(): Promise<AddedCompany[]> {
  const { chatStore } = await import('./chatStore'); // late import: chatStore reads settings from this module
  return chatStore().getMeta<AddedCompany[]>('addedCompanies', []);
}

/** Copies companies added on any server into this server's database (each Vercel instance has its own copy). */
async function syncAddedCompanies() {
  let added: AddedCompany[] = [];
  try { added = await addedCompanies(); } catch (e) { console.error('companies: could not read added companies', (e as Error).message); }
  if (!added.length) return added;
  const have = new Set((await prisma.company.findMany({ select: { code: true } })).map((c) => c.code));
  const max = (await prisma.company.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0;
  for (const [i, c] of added.filter((x) => !have.has(x.code)).entries()) {
    const { shortName: _s, ...data } = c;
    await prisma.company.create({ data: { ...data, patterns: JSON.stringify({ invoice: '', creditNote: '', recharge: '', loanRefs: [] }), lookalikes: '[]', sortOrder: max + 1 + i } });
  }
  return added;
}

export async function getCompanies(): Promise<CompanyMaster[]> {
  const added = await syncAddedCompanies();
  const shortOf = new Map(added.map((c) => [c.code, c.shortName]));
  const rows = await prisma.company.findMany({ orderBy: { sortOrder: 'asc' } });
  const list = rows.map((c) => ({
    code: c.code, name: c.name, shortName: SHORT[c.code] ?? shortOf.get(c.code) ?? c.country, country: c.country, currency: c.currency, fyVariant: c.fyVariant,
    tpCode: c.tpCode, icCustomerNo: c.icCustomerNo, icVendorNo: c.icVendorNo, patterns: JSON.parse(c.patterns), lookalikeVendors: JSON.parse(c.lookalikes),
  }));
  setCompanies(list.map((c) => ({ code: c.code, short: c.shortName, currency: c.currency })));
  return list;
}
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await prisma.setting.findUnique({ where: { key } });
  return s ? (JSON.parse(s.value) as T) : fallback;
}
export async function setSetting(key: string, value: unknown) {
  await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
}
/** Reconciliation parameters. With Firebase configured they live in the shared store, so every server uses the same. */
async function storedParams(): Promise<Partial<RecoParams>> {
  const { chatStore, usesFirestore } = await import('./chatStore'); // late import: chatStore reads settings from this module
  if (!usesFirestore()) return getSetting<Partial<RecoParams>>('recoParams', {});
  const shared = await chatStore().getMeta<Partial<RecoParams> | null>('recoParams', null);
  return shared ?? getSetting<Partial<RecoParams>>('recoParams', {});
}
export async function saveParams(p: RecoParams) {
  const { chatStore, usesFirestore } = await import('./chatStore');
  await setSetting('recoParams', p);
  if (usesFirestore()) await chatStore().setMeta('recoParams', p);
}
export async function getParams(): Promise<RecoParams> {
  const p = await storedParams();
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
