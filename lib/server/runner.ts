// DB-backed reconciliation run: load records + settings, run the engine, persist groups/exceptions/statements.
import { prisma } from './db';
import { audit } from './audit';
import { getCompanies, getFx, getLoanMap, getParams } from './config';
import type { RecoParams } from '../types';
import { loadAllRecords } from './records';
import { runReconciliation, pnlByPair, type MatchGroup } from '../reco';
import { readAnswerKey } from '../answerKey';
import { scoreAgainstKey } from '../accuracy';
import fs from 'fs';
import path from 'path';

let running: Promise<string> | null = null;

export async function startRun(startedBy: string, trigger: 'MANUAL' | 'AUTO'): Promise<string> {
  if (running) return running;
  const params = await getParams();
  const run = await prisma.recoRun.create({ data: { asOfDate: params.asOfDate, startedBy, status: 'RUNNING', trigger, parameters: JSON.stringify(params) } });
  running = (async () => {
    try {
      await execute(run.id);
      await publishRun(params).catch((e) => console.error('publishRun', (e as Error).message));
      return run.id;
    } catch (e) {
      console.error(e);
      await prisma.recoRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), stats: JSON.stringify({ error: String(e) }) } });
      return run.id;
    } finally {
      running = null;
    }
  })();
  return run.id;
}

export function isRunning() { return running !== null; }

/** Start a run (or join the one in progress) and wait for it to finish. */
export async function runAndWait(startedBy: string, trigger: 'MANUAL' | 'AUTO' = 'AUTO'): Promise<string> {
  await startRun(startedBy, trigger);
  const p = running;
  return p ? await p : (await latestRun())?.id ?? '';
}

async function execute(runId: string) {
  const [companies, params, fxRates, loanMap, records] = await Promise.all([getCompanies(), getParams(), getFx(), getLoanMap(), loadAllRecords()]);
  const manual = await prisma.manualMatch.findMany();
  const recIds = new Set(records.map((r) => r.id));
  const manualGroups: MatchGroup[] = manual.map((m): MatchGroup => {
    const items = (JSON.parse(m.recordIds) as { recordId: string; side: 'A' | 'B' }[]).filter((i) => recIds.has(i.recordId));
    const amt = (side: 'A' | 'B') => items.filter((i) => i.side === side).reduce((s, i) => s + (records.find((r) => r.id === i.recordId)?.amountDc ?? 0), 0);
    const ccy = records.find((r) => r.id === items[0]?.recordId)?.docCurrency ?? 'USD';
    return {
      id: `M-${m.id}`, companyA: m.companyA, companyB: m.companyB, stream: m.stream as MatchGroup['stream'], ruleId: 'MANUAL', confidence: 100,
      cardinality: items.filter((i) => i.side === 'A').length > 1 ? 'N:1' : items.filter((i) => i.side === 'B').length > 1 ? '1:N' : '1:1',
      status: 'MANUAL', currency: ccy, differenceDc: Math.round((Math.abs(amt('A')) - Math.abs(amt('B'))) * 100) / 100, differenceGc: 0, reasonCode: m.reasonCode, note: m.note ?? `Manual match by ${m.createdBy}`,
      items: items.map((i) => ({ recordId: i.recordId, side: i.side, amountDc: records.find((r) => r.id === i.recordId)?.amountDc ?? 0 })),
    };
  }).filter((g) => g.items.length);
  const res = runReconciliation({ records, companies, params, fxRates, loanMap, manualGroups });
  const pnl = pnlByPair(records, companies, fxRates, params.asOfDate);

  // accuracy vs answer key (only when the key is present in /seed)
  let accuracy: string | null = null;
  const keyPath = path.join(process.cwd(), 'seed', '00_IC_Reco_Answer_Key_and_Master_Data.xlsx');
  if (fs.existsSync(keyPath)) {
    try { accuracy = JSON.stringify(scoreAgainstKey(records, res, readAnswerKey(fs.readFileSync(keyPath)))); } catch (e) { console.error('accuracy', e); }
  }

  // persist groups & items (replace this run's rows)
  const prefix = runId.slice(-6);
  const gid = (id: string) => `${prefix}-${id}`;
  const groupRows = res.groups.map((g) => ({
    id: gid(g.id), runId, companyA: g.companyA, companyB: g.companyB, stream: g.stream, ruleId: g.ruleId, confidence: g.confidence, cardinality: g.cardinality,
    status: g.status, currency: g.currency, differenceDc: g.differenceDc, differenceGc: g.differenceGc, reasonCode: g.reasonCode, note: g.note ?? null,
  }));
  for (let i = 0; i < groupRows.length; i += 400) await prisma.matchGroup.createMany({ data: groupRows.slice(i, i + 400) });
  const itemRows = res.groups.flatMap((g) => g.items.map((it) => ({ matchGroupId: gid(g.id), recordId: it.recordId, side: it.side, allocatedAmountDc: it.amountDc })));
  for (let i = 0; i < itemRows.length; i += 800) await prisma.matchItem.createMany({ data: itemRows.slice(i, i + 800) });

  // exceptions: carry workflow state from the previous run by fingerprint
  const owners = new Map((await prisma.uploadResponsibility.findMany()).map((r) => [r.companyCode, r.exceptionOwnerId]));
  const prevRun = await prisma.recoRun.findFirst({ where: { status: 'DONE' }, orderBy: { startedAt: 'desc' } });
  const prev = prevRun ? await prisma.exception.findMany({ where: { runId: prevRun.id }, include: { comments: true } }) : [];
  const prevByFp = new Map(prev.map((e) => [e.fingerprint, e]));
  for (const ex of res.exceptions) {
    const fp = `${ex.stream}|${ex.reasonCode}|${[...ex.recordIds].sort().join(',')}`;
    const p = prevByFp.get(fp);
    const id = `${prefix}-${ex.id}`;
    await prisma.exception.create({
      data: {
        id, runId, companyA: ex.companyA, companyB: ex.companyB, stream: ex.stream, recordIds: JSON.stringify(ex.recordIds), groupId: ex.groupId ? gid(ex.groupId) : null,
        reasonCode: ex.reasonCode, amountGc: ex.amountGc, amountDc: ex.amountDc, currency: ex.currency, ageDays: ex.ageDays, ownerCompany: ex.ownerCompany,
        ownerUserId: p?.ownerUserId ?? owners.get(ex.ownerCompany) ?? null, status: p?.status ?? 'OPEN', resolutionType: p?.resolutionType ?? null, proposedEntry: p?.proposedEntry ?? null,
        description: ex.description, suggestedEntry: ex.suggestedEntry ?? null, fingerprint: fp,
      },
    });
    if (p?.comments.length) await prisma.exceptionComment.createMany({ data: p.comments.map((c) => ({ exceptionId: id, userName: c.userName, text: c.text, createdAt: c.createdAt })) });
  }
  await prisma.recoRun.update({
    where: { id: runId },
    data: {
      status: 'DONE', finishedAt: new Date(), durationMs: res.durationMs, stats: JSON.stringify(res.stats), statements: JSON.stringify(res.statements), cash: JSON.stringify(res.cash),
      loans: JSON.stringify(res.loans), recharges: JSON.stringify(res.recharges), openItems: JSON.stringify(res.openItemBalances), pnl: JSON.stringify(pnl),
      sellerCls: JSON.stringify(res.sellerClassification), accuracy,
    },
  });
  // keep only the last 5 runs' detail rows
  const old = await prisma.recoRun.findMany({ where: { status: { in: ['DONE', 'FAILED'] } }, orderBy: { startedAt: 'desc' }, skip: 5, select: { id: true } });
  if (old.length) {
    const ids = old.map((o) => o.id);
    await prisma.matchGroup.deleteMany({ where: { runId: { in: ids } } });
    await prisma.exception.deleteMany({ where: { runId: { in: ids } } });
    await prisma.recoRun.updateMany({ where: { id: { in: ids } }, data: { statements: '[]', cash: '[]', loans: '[]', recharges: '[]', openItems: '[]', pnl: '[]', sellerCls: '[]' } });
  }
  await audit('system', 'RECO_RUN', runId, undefined, res.stats);
}

const localLatest = () => prisma.recoRun.findFirst({ where: { status: 'DONE' }, orderBy: { startedAt: 'desc' } });
export const localLatestRun = localLatest;

/** Fingerprint of the parameters a run used, so instances can tell whether their results are current. */
const fingerprint = (params: string | RecoParams) => JSON.stringify(typeof params === 'string' ? JSON.parse(params) : params);

/** After a run, tell the other server instances which parameters the latest results use. */
async function publishRun(params: RecoParams) {
  const { chatStore, usesFirestore } = await import('./chatStore');
  if (usesFirestore()) await chatStore().setMeta('latestRun', { params: fingerprint(params), at: new Date().toISOString() });
}

let lastCheck = 0;
/**
 * The latest finished run. On Vercel each server instance has its own database; when a run with other parameters
 * finished on another instance, this one re-runs with them first so every page shows the same results.
 */
export async function latestRun() {
  // matches and manual entries made on other instances: apply them and re-run, so every page shows them at once
  const { syncSharedActions } = await import('./sharedActions');
  if (await syncSharedActions()) { await runAndWait('system'); return localLatest(); }
  const run = await localLatest();
  if (Date.now() - lastCheck < 10_000) return run;
  lastCheck = Date.now();
  try {
    const { chatStore, usesFirestore } = await import('./chatStore');
    if (!usesFirestore()) return run;
    const shared = await chatStore().getMeta<{ params: string; at: string } | null>('latestRun', null);
    if (!shared || (run && fingerprint(run.parameters) === shared.params)) return run;
    if (fingerprint(await getParams()) !== shared.params) return run; // parameters changed since; wait for the next run
    await runAndWait('system');
    return localLatest();
  } catch (e) {
    console.error('latestRun: could not check other instances', (e as Error).message);
    return run;
  }
}
