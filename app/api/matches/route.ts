// Manual match / unmatch / accept / change reason. Manual decisions are stored in ManualMatch and survive re-runs.
import { prisma } from '@/lib/server/db';
import { apiError, canActOnPair, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { latestRun } from '@/lib/server/runner';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const u = await requireUser(['SPECIALIST']);
    const body = await req.json() as { a: string; b: string; stream: string; recordIds: string[]; reasonCode?: string; note?: string };
    if (!canActOnPair(u, body.a, body.b)) throw new HttpError(403, 'You can only match records on pairs that include your company');
    const recs = await prisma.icRecord.findMany({ where: { id: { in: body.recordIds } } });
    if (!recs.some((r) => r.companyCode === body.a) || !recs.some((r) => r.companyCode === body.b)) throw new HttpError(400, 'Select at least one record on each side');
    const run = await latestRun();
    if (!run) throw new HttpError(400, 'Run a reconciliation first');
    const items = recs.map((r) => ({ recordId: r.id, side: r.companyCode === body.a ? 'A' : 'B' }));
    const reason = body.reasonCode || 'MATCHED_EXACT';
    const mm = await prisma.manualMatch.create({ data: { companyA: body.a, companyB: body.b, stream: body.stream, recordIds: JSON.stringify(items), reasonCode: reason, note: body.note ?? null, createdBy: u.email } });
    // release the records from their current groups in the latest run
    const affected = await prisma.matchItem.findMany({ where: { recordId: { in: body.recordIds }, group: { runId: run.id } }, select: { matchGroupId: true } });
    await prisma.matchGroup.updateMany({ where: { id: { in: [...new Set(affected.map((x) => x.matchGroupId))] } }, data: { status: 'REJECTED' } });
    const sum = (side: string) => recs.filter((r) => (r.companyCode === body.a) === (side === 'A')).reduce((s, r) => s + Math.abs(r.amountDc), 0);
    const g = await prisma.matchGroup.create({
      data: {
        id: `${run.id.slice(-6)}-M-${mm.id}`, runId: run.id, companyA: body.a, companyB: body.b, stream: body.stream, ruleId: 'MANUAL', confidence: 100,
        cardinality: items.filter((i) => i.side === 'A').length > 1 && items.filter((i) => i.side === 'B').length > 1 ? 'N:M' : items.filter((i) => i.side === 'A').length > 1 ? 'N:1' : items.filter((i) => i.side === 'B').length > 1 ? '1:N' : '1:1',
        status: 'MANUAL', currency: recs[0].docCurrency, differenceDc: Math.round((sum('A') - sum('B')) * 100) / 100, differenceGc: 0, reasonCode: reason, note: body.note ?? `Manual match by ${u.name}`, createdBy: u.email,
        items: { create: recs.map((r) => ({ recordId: r.id, side: r.companyCode === body.a ? 'A' : 'B', allocatedAmountDc: r.amountDc })) },
      },
    });
    await audit(u.email, 'MANUAL_MATCH', g.id, undefined, { records: body.recordIds, reason });
    return Response.json({ id: g.id });
  } catch (e) { return apiError(e); }
}

export async function PATCH(req: Request) {
  try {
    const u = await requireUser(['SPECIALIST']);
    const body = await req.json() as { groupId: string; action: 'ACCEPT' | 'UNMATCH' | 'REASON'; reasonCode?: string };
    const g = await prisma.matchGroup.findUnique({ where: { id: body.groupId }, include: { items: true } });
    if (!g) throw new HttpError(404, 'Group not found');
    if (!canActOnPair(u, g.companyA, g.companyB)) throw new HttpError(403, 'Not allowed on this pair');
    const items = g.items.map((i) => ({ recordId: i.recordId, side: i.side }));
    if (body.action === 'UNMATCH') {
      await prisma.matchGroup.update({ where: { id: g.id }, data: { status: 'REJECTED' } });
      if (g.ruleId === 'MANUAL') await prisma.manualMatch.deleteMany({ where: { id: g.id.split('-M-')[1] ?? '' } });
      // keep each side apart on future runs
      for (const side of ['A', 'B']) {
        const its = items.filter((i) => i.side === side);
        if (!its.length) continue;
        await prisma.manualMatch.create({ data: { companyA: g.companyA, companyB: g.companyB, stream: g.stream, recordIds: JSON.stringify(its), reasonCode: side === 'A' ? 'NOT_BOOKED_BY_BUYER' : 'NOT_IN_SELLER_BOOKS', note: `Unmatched by ${u.name}`, createdBy: u.email } });
      }
      await audit(u.email, 'UNMATCH', g.id, { reason: g.reasonCode, records: items }, undefined);
    } else if (body.action === 'ACCEPT' || body.action === 'REASON') {
      const reason = body.action === 'REASON' && body.reasonCode ? body.reasonCode : g.reasonCode;
      await prisma.matchGroup.update({ where: { id: g.id }, data: { status: 'MANUAL', reasonCode: reason, createdBy: u.email } });
      if (g.ruleId !== 'MANUAL') await prisma.manualMatch.create({ data: { companyA: g.companyA, companyB: g.companyB, stream: g.stream, recordIds: JSON.stringify(items), reasonCode: reason, note: body.action === 'ACCEPT' ? `Accepted by ${u.name}` : `Reason changed by ${u.name}`, createdBy: u.email } });
      await audit(u.email, body.action === 'ACCEPT' ? 'ACCEPT_MATCH' : 'CHANGE_REASON', g.id, { reason: g.reasonCode, status: g.status }, { reason, status: 'MANUAL' });
    }
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}
