// ERP connector: pulls each configured data set page by page and feeds the common ingest pipeline.
import { prisma } from './db';
import { decrypt } from './crypto';
import { audit } from './audit';
import { mockSapResponse } from './mockSap';
import { loadDatasets } from './ingest';
import { analyseSheets, parseODataPayload } from '../ingest';
import { DATASET_ENDPOINT } from '../erp/sap';
import { getCompanies } from './config';
import type { DataType } from '../types';
import type { SessionUser } from './auth';

async function call(conn: { baseUrl: string; authType: string; username: string | null; secretEnc: string | null }, endpoint: string, query: string, cc: string) {
  const secret = decrypt(conn.secretEnc);
  const auth = conn.authType === 'BASIC' ? `Basic ${Buffer.from(`${conn.username ?? ''}:${secret}`).toString('base64')}` : `Bearer ${secret}`;
  const url = `${conn.baseUrl.replace(/\/$/, '')}/${endpoint}?${query}`;
  try {
    const res = await fetch(url, { headers: { Authorization: auth, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(20000) });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body, via: 'HTTP' };
  } catch (e) {
    // the built-in mock is also reachable in-process (e.g. when the dev server runs on another port than the stored base URL)
    if (/\/api\/mock-sap\//.test(conn.baseUrl)) {
      const r = await mockSapResponse(cc, endpoint, new URLSearchParams(query), auth);
      return { ...r, via: 'in-process' };
    }
    throw e;
  }
}

export async function testConnection(cc: string) {
  const conn = await prisma.erpConnection.findUnique({ where: { companyCode: cc } });
  if (!conn) return { ok: false, message: 'No connection configured' };
  try {
    const r = await call(conn, DATASET_ENDPOINT.GL, '$top=1', cc);
    const ok = r.status === 200;
    const msg = ok ? `Connected to ${conn.systemType} (${r.via}) – ${(r.body as { d?: { __count?: string } }).d?.__count ?? '?'} GL items available` : `HTTP ${r.status}: ${JSON.stringify((r.body as { error?: { message?: { value?: string } } }).error?.message?.value ?? r.body)}`;
    await prisma.erpConnection.update({ where: { companyCode: cc }, data: { lastStatus: ok ? 'TEST_OK' : 'TEST_FAILED' } });
    return { ok, message: msg };
  } catch (e) {
    await prisma.erpConnection.update({ where: { companyCode: cc }, data: { lastStatus: 'TEST_FAILED' } });
    return { ok: false, message: `Connection failed: ${(e as Error).message}` };
  }
}

export async function pullNow(cc: string, user: SessionUser) {
  const conn = await prisma.erpConnection.findUnique({ where: { companyCode: cc } });
  if (!conn) throw new Error('No connection configured');
  const companies = await getCompanies();
  const params = JSON.parse((await prisma.setting.findUnique({ where: { key: 'recoParams' } }))?.value ?? '{}');
  const asOf = params.asOfDate ?? '2026-11-30';
  const out: { dataType: string; rows: number; result: unknown }[] = [];
  for (const t of JSON.parse(conn.datasets) as DataType[]) {
    const endpoint = DATASET_ENDPOINT[t];
    const results: Record<string, unknown>[] = [];
    for (let skip = 0; skip < 100000; skip += 500) {
      const q = `$top=500&$skip=${skip}&${t === 'AR' || t === 'AP' ? `asOf=${asOf}` : `from=2026-01-01&to=${asOf}`}`;
      const r = await call(conn, endpoint, q, cc);
      if (r.status !== 200) throw new Error(`${endpoint}: HTTP ${r.status}`);
      const page = ((r.body as { d?: { results?: Record<string, unknown>[] } }).d?.results ?? []);
      results.push(...page);
      if (page.length < 500) break;
    }
    const name = `${cc}_${endpoint}`;
    const sheet = parseODataPayload(name, { d: { results } });
    if (!sheet.rows.length) { out.push({ dataType: t, rows: 0, result: 'no rows' }); continue; }
    const det = analyseSheets([sheet], companies);
    const loads = det.map((d) => ({ key: d.key, dataType: d.dataType, companyCode: d.companyCode ?? cc, mapping: d.mapping, include: true }));
    const res = await loadDatasets(user, 'API', `${conn.systemType} ${SAPNAME(endpoint)}`, null, [sheet], det, loads);
    out.push({ dataType: t, rows: results.length, result: res.map((x, i) => ({ ...x, detectedType: det[i]?.dataType, confidence: det[i]?.confidence, company: det[i]?.companyCode })) });
  }
  await prisma.erpConnection.update({ where: { companyCode: cc }, data: { lastPullAt: new Date(), lastStatus: 'PULL_OK' } });
  await audit(user.email, 'ERP_PULL_DONE', cc, undefined, out.map((o) => ({ dataType: o.dataType, rows: o.rows })));
  return out;
}
const SAPNAME = (e: string) => `/${e}`;
