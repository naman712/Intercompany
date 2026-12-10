import { prisma } from '@/lib/server/db';
import { apiError, canSeePair, HttpError, requireUser } from '@/lib/server/auth';
export const dynamic = 'force-dynamic';

/** The source document behind one record: every line of the same document, as it was in the file, plus where it came from. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const u = await requireUser();
    const r = await prisma.icRecord.findUnique({ where: { id: params.id } });
    if (!r) throw new HttpError(404, 'Record not found');
    if (!canSeePair(u, r.companyCode, r.partnerCode ?? r.companyCode)) throw new HttpError(403, 'You can only open documents of pairs that include your company');
    const lines = await prisma.icRecord.findMany({
      where: { companyCode: r.companyCode, dataType: r.dataType, docNo: r.docNo, ...(r.fiscalYear ? { fiscalYear: r.fiscalYear } : {}) },
      orderBy: { lineItem: 'asc' }, select: { id: true, lineItem: true, raw: true },
    });
    const batch = r.batchId ? await prisma.ingestBatch.findUnique({ where: { id: r.batchId }, select: { source: true, fileName: true, sheetName: true, fileId: true, userName: true, createdAt: true } }) : null;
    return Response.json({
      record: { id: r.id, companyCode: r.companyCode, partnerCode: r.partnerCode, dataType: r.dataType, docType: r.docType, docNo: r.docNo, postingDate: r.postingDate, amountDc: r.amountDc, docCurrency: r.docCurrency },
      batch,
      lines: lines.map((l) => ({ id: l.id, lineItem: l.lineItem, fields: JSON.parse(l.raw) as Record<string, unknown> })),
    });
  } catch (e) { return apiError(e); }
}
