// Manual match / unmatch / accept / change reason. Manual decisions are stored in ManualMatch and survive re-runs.
import { prisma } from '@/lib/server/db';
import { apiError, canActOnPair, HttpError, requireUser, type SessionUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { latestRun } from '@/lib/server/runner';
import { checkManualMatch } from '@/lib/reco/manualMatch';
import { classify } from '@/lib/reco/categories';
import { shareAction } from '@/lib/server/sharedActions';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const u = await requireUser(['SPECIALIST']);
    const body = await req.json() as { a: string; b: string; stream: string; recordIds: string[]; reasonCode?: string; note?: string };
    if (!canActOnPair(u, body.a, body.b)) throw new HttpError(403, 'You can only match records on pairs that include your company');
    const recs = await prisma.icRecord.findMany({ where: { id: { in: body.recordIds } } });
    if (recs.length !== new Set(body.recordIds).size) throw new HttpError(400, 'Some documents were not found');
    const check = checkManualMatch(recs, body.a, body.b);
    if (!check.ok) throw new HttpError(400, check.reason!);
    const run = await latestRun();
    if (!run) throw new HttpError(400, 'Run a reconciliation first');
    const items = recs.map((r) => ({ recordId: r.id, side: r.companyCode === body.a ? 'A' : 'B' }));
    const reason = body.reasonCode || 'MATCHED_EXACT';
    const mm = await prisma.manualMatch.create({ data: { companyA: body.a, companyB: body.b, stream: body.stream, recordIds: JSON.stringify(items), reasonCode: reason, note: body.note ?? null, createdBy: u.email } });
    // release the records from their current groups in the latest run
    const affected = await prisma.matchItem.findMany({ where: { recordId: { in: body.recordIds }, group: { runId: run.id } }, select: { matchGroupId: true } });
    await prisma.matchGroup.updateMany({ where: { id: { in: [...new Set(affected.map((x) => x.matchGroupId))] } }, data: { status: 'REJECTED' } });
    const g = await prisma.matchGroup.create({
      data: {
        id: `${run.id.slice(-6)}-M-${mm.id}`, runId: run.id, companyA: body.a, companyB: body.b, stream: body.stream, ruleId: 'MANUAL', confidence: 100,
        cardinality: items.filter((i) => i.side === 'A').length > 1 && items.filter((i) => i.side === 'B').length > 1 ? 'N:M' : items.filter((i) => i.side === 'A').length > 1 ? 'N:1' : items.filter((i) => i.side === 'B').length > 1 ? '1:N' : '1:1',
        status: 'MANUAL', currency: recs[0].docCurrency, differenceDc: check.difference, differenceGc: 0, reasonCode: reason, note: body.note ?? `Manual match by ${u.name}`, createdBy: u.email,
        items: { create: recs.map((r) => ({ recordId: r.id, side: r.companyCode === body.a ? 'A' : 'B', allocatedAmountDc: r.amountDc })) },
      },
    });
    await shareAction(u, { type: 'MANUAL_MATCH', companyA: body.a, companyB: body.b, stream: body.stream, items, reasonCode: reason, note: body.note ?? null });
    await audit(u.email, 'MANUAL_MATCH', g.id, undefined, { records: body.recordIds, reason });
    return Response.json({ id: g.id });
  } catch (e) { return apiError(e); }
}

export async function PATCH(req: Request) {
  try {
    const u = await requireUser(['SPECIALIST', 'CONTROLLER']);
    const body = await req.json() as { groupId?: string; groupIds?: string[]; action: 'ACCEPT' | 'UNMATCH' | 'REASON'; reasonCode?: string };
    // one item, or several at once from the list's multi-select
    const ids = body.groupIds?.length ? body.groupIds : body.groupId ? [body.groupId] : [];
    if (!ids.length) throw new HttpError(400, 'No item given');
    if (ids.length > 500) throw new HttpError(400, 'Select at most 500 items at a time');
    const groups = await prisma.matchGroup.findMany({ where: { id: { in: ids } }, include: { items: true } });
    if (groups.length !== ids.length) throw new HttpError(404, 'Group not found');
    if (u.role === 'CONTROLLER') {
      // the Group Controller may decide suggested matches (accept, not a match, reason) – nothing else
      const recs = await prisma.icRecord.findMany({ where: { id: { in: groups.flatMap((g) => g.items.map((i) => i.recordId)) } }, select: { id: true, companyCode: true } });
      const companyOf = new Map(recs.map((r) => [r.id, r.companyCode]));
      for (const g of groups) if (classify(g, g.companyA, (id) => companyOf.get(id)).category !== 'SUGGESTED') throw new HttpError(403, 'As Group Controller you can only accept or reject suggested matches');
    } else for (const g of groups) if (!canActOnPair(u, g.companyA, g.companyB)) throw new HttpError(403, 'Not allowed on this pair');
    for (const g of groups) await applyAction(u, g, body.action, body.reasonCode);
    return Response.json({ ok: true, count: groups.length });
  } catch (e) { return apiError(e); }
}

type GroupWithItems = NonNullable<Awaited<ReturnType<typeof prisma.matchGroup.findUnique<{ where: { id: string }; include: { items: true } }>>>>;

async function applyAction(u: SessionUser, g: GroupWithItems, action: 'ACCEPT' | 'UNMATCH' | 'REASON', reasonCode?: string) {
  const items = g.items.map((i) => ({ recordId: i.recordId, side: i.side }));
  if (action === 'UNMATCH') {
    if (!items.some((i) => i.side === 'A') || !items.some((i) => i.side === 'B')) throw new HttpError(400, 'Only items with entries on both sides can be unmatched');
    await prisma.matchGroup.update({ where: { id: g.id }, data: { status: 'REJECTED' } });
    if (g.ruleId === 'MANUAL') await prisma.manualMatch.deleteMany({ where: { id: g.id.split('-M-')[1] ?? '' } });
    // keep each side apart on future runs
    for (const side of ['A', 'B']) {
      const its = items.filter((i) => i.side === side);
      if (!its.length) continue;
      await prisma.manualMatch.create({ data: { companyA: g.companyA, companyB: g.companyB, stream: g.stream, recordIds: JSON.stringify(its), reasonCode: side === 'A' ? 'NOT_BOOKED_BY_BUYER' : 'NOT_IN_SELLER_BOOKS', note: `Unmatched by ${u.name}`, createdBy: u.email } });
    }
    await shareAction(u, { type: 'GROUP_ACTION', action, companyA: g.companyA, companyB: g.companyB, stream: g.stream, items, wasManual: g.ruleId === 'MANUAL', reasonCode: g.reasonCode });
    await audit(u.email, 'UNMATCH', g.id, { reason: g.reasonCode, records: items }, undefined);
  } else if (action === 'ACCEPT' || action === 'REASON') {
    const reason = action === 'REASON' && reasonCode ? reasonCode : g.reasonCode;
    await prisma.matchGroup.update({ where: { id: g.id }, data: { status: 'MANUAL', reasonCode: reason, createdBy: u.email } });
    if (g.ruleId !== 'MANUAL') await prisma.manualMatch.create({ data: { companyA: g.companyA, companyB: g.companyB, stream: g.stream, recordIds: JSON.stringify(items), reasonCode: reason, note: action === 'ACCEPT' ? `Accepted by ${u.name}` : `Reason changed by ${u.name}`, createdBy: u.email } });
    else await prisma.manualMatch.updateMany({ where: { id: g.id.split('-M-')[1] ?? '' }, data: { reasonCode: reason } });
    await shareAction(u, { type: 'GROUP_ACTION', action, companyA: g.companyA, companyB: g.companyB, stream: g.stream, items, wasManual: g.ruleId === 'MANUAL', reasonCode: reason });
    await audit(u.email, action === 'ACCEPT' ? 'ACCEPT_MATCH' : 'CHANGE_REASON', g.id, { reason: g.reasonCode, status: g.status }, { reason, status: 'MANUAL' });
  }
}
