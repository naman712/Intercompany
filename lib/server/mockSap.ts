// Mock SAP OData service backed by the seed workbooks.
import fs from 'fs';
import path from 'path';
import { prisma } from './db';
import { decrypt } from './crypto';
import { SEED_DIR, companyFile } from './seedCore';
import { analyseFile } from '../ingest';
import { toIsoDate } from '../ingest/normalise';
import { DEFAULT_COMPANIES } from '../master';
import { SAP_FIELDS, SAP_SERVICE, ENDPOINT_TYPE } from '../erp/sap';
import type { CanonicalField } from '../ingest/detect';

const cache = new Map<string, Record<string, unknown>[]>();
const DATE_FIELDS = new Set<CanonicalField>(['postingDate', 'docDate', 'dueDate', 'clearingDate']);

function sapRows(cc: string, endpoint: string): Record<string, unknown>[] | null {
  const type = ENDPOINT_TYPE[endpoint];
  if (!type) return null;
  const key = `${cc}|${endpoint}`;
  if (cache.has(key)) return cache.get(key)!;
  const f = companyFile(cc);
  if (!f) return [];
  const { sheets, datasets } = analyseFile(f, fs.readFileSync(path.join(SEED_DIR, f)), DEFAULT_COMPANIES);
  const d = datasets.find((x) => x.dataType === type);
  if (!d) return [];
  const sheet = sheets.find((s) => s.sheetName === d.sheetName)!;
  const names = SAP_FIELDS[type];
  const rows = sheet.rows.map((r, i) => {
    const o: Record<string, unknown> = { __metadata: { type: `${SAP_SERVICE[type]}.${endpoint}Type`, uri: `/api/mock-sap/${cc}/${endpoint}(${i})` } };
    for (const [src, field] of Object.entries(d.mapping)) {
      if (!field) continue;
      const sap = names[field];
      if (!sap || sap in o) continue;
      let v = r[src];
      if (DATE_FIELDS.has(field)) { const iso = toIsoDate(v); v = iso ? `/Date(${Date.parse(iso + 'T00:00:00Z')})/` : null; }
      o[sap] = v ?? null;
    }
    return o;
  });
  cache.set(key, rows);
  return rows;
}

export async function checkMockAuth(cc: string, header: string | null): Promise<boolean> {
  const conn = await prisma.erpConnection.findUnique({ where: { companyCode: cc } });
  if (!conn || !header) return false;
  const secret = decrypt(conn.secretEnc);
  if (header.startsWith('Basic ')) {
    const [user, pass] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':');
    return user === conn.username && pass === secret;
  }
  if (header.startsWith('Bearer ')) return header.slice(7) === secret;
  return false;
}

export async function mockSapResponse(cc: string, endpoint: string, search: URLSearchParams, auth: string | null): Promise<{ status: number; body: unknown }> {
  if (!(await checkMockAuth(cc, auth))) return { status: 401, body: { error: { code: '401', message: { lang: 'en', value: 'Authentication failed: invalid user or secret for this connection' } } } };
  if (!DEFAULT_COMPANIES.some((c) => c.code === cc)) return { status: 404, body: { error: { code: '404', message: { lang: 'en', value: `Company code ${cc} not found` } } } };
  let rows = sapRows(cc, endpoint);
  if (!rows) return { status: 404, body: { error: { code: '404', message: { lang: 'en', value: `Unknown entity set ${endpoint}` } } } };
  const dateOf = (r: Record<string, unknown>) => toIsoDate(r.PostingDate ?? r.BillingDocumentDate);
  const from = search.get('from'), to = search.get('to') ?? search.get('asOf');
  if (from) rows = rows.filter((r) => (dateOf(r) ?? '') >= from);
  if (to) rows = rows.filter((r) => (dateOf(r) ?? '') <= to);
  const accounts = search.get('accounts');
  if (accounts) { const set = new Set(accounts.split(',')); rows = rows.filter((r) => set.has(String(r.GLAccount ?? ''))); }
  const total = rows.length;
  const skip = Number(search.get('$skip') ?? 0), top = Math.min(Number(search.get('$top') ?? 1000), 5000);
  const page = rows.slice(skip, skip + top);
  const body: Record<string, unknown> = { d: { results: page, __count: String(total) } };
  if (skip + top < total) (body.d as Record<string, unknown>).__next = `/api/mock-sap/${cc}/${endpoint}?$skip=${skip + top}&$top=${top}`;
  return { status: 200, body };
}
