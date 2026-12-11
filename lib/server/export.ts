// Excel (one tab per stream) and PDF statement export for a pair.
import { shownAmount } from '@/lib/format';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { pairDetail } from './pair';
import { REASON_LABEL, type PairStatement } from '../reco/model';
import { companyLabel } from '../labels';

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const d = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}-${MONTHS[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}` : '');

function statementRows(s: PairStatement) {
  const rows: [string, number | null][] = [
    [`Balance per ${companyLabel(s.companyA)}`, s.balanceA], [`Balance per ${companyLabel(s.companyB)}`, s.balanceB], ['Difference (A + B)', s.difference], ['Explained by:', null],
    ...s.lines.map((l) => [`   ${l.label}`, l.amountUsd] as [string, number]),
    ['Total explained', s.explained], ['Unexplained difference', s.unexplained],
  ];
  return rows;
}

export async function exportXlsx(a: string, b: string): Promise<Buffer> {
  const p = await pairDetail(a, b);
  if (!p) throw new Error('No run');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Meridian IC Reco';
  const money = '#,##0.00;[Red]-#,##0.00';
  const ws = wb.addWorksheet('Statement');
  ws.addRow([`Reconciliation statement ${companyLabel(a)} ↔ ${companyLabel(b)}`]).font = { bold: true, size: 14 };
  ws.addRow([`As of ${d(p.run.asOfDate)} · USD at closing rate`]);
  ws.addRow([]);
  for (const [l, v] of statementRows(p.statement!)) { const r = ws.addRow([l, v]); r.getCell(2).numFmt = money; if (/Difference|Total|Unexplained/.test(l)) r.font = { bold: true }; }
  ws.addRow([]);
  ws.addRow(['By stream', companyLabel(a), companyLabel(b), 'Difference', 'Unexplained']).font = { bold: true };
  for (const s of p.byStream.filter((x) => x.stream !== 'ALL')) { const r = ws.addRow([s.stream, s.balanceA, s.balanceB, s.difference, s.unexplained]); [2, 3, 4, 5].forEach((c) => (r.getCell(c).numFmt = money)); }
  ws.getColumn(1).width = 60; [2, 3, 4, 5].forEach((c) => (ws.getColumn(c).width = 18));

  const recCols = ['Company', 'Type', 'Doc type', 'Doc no', 'Line', 'Posting date', 'Reference', 'Assignment', 'Text', 'GL', 'Currency', 'Amount DC'];
  const recVals = (r: any) => [r.companyCode, r.dataType, r.docType, r.docNo, r.lineItem, d(r.postingDate), r.reference, r.assignment, r.itemText, r.glAccount, r.docCurrency, shownAmount(r)];
  for (const [name, streams] of [['Trade', ['TRADE']], ['Cash', ['CASH']], ['Loans & interest', ['LOAN', 'INTEREST']], ['Recharges', ['RECHARGE']]] as [string, string[]][]) {
    const sh = wb.addWorksheet(name);
    sh.addRow(['Group', 'Rule', 'Reason', 'Status', 'Confidence', 'Cardinality', 'Diff DC', 'Diff USD', 'Note', 'Side', ...recCols]).font = { bold: true };
    for (const g of p.groups.filter((x) => streams.includes(x.stream))) {
      for (const it of g.items) {
        const r = p.records[it.recordId];
        const row = sh.addRow([g.id, g.ruleId, REASON_LABEL[g.reasonCode] ?? g.reasonCode, g.status, g.confidence, g.cardinality, g.differenceDc, g.differenceGc, g.note ?? '', it.side, ...(r ? recVals(r) : [])]);
        [7, 8, 22].forEach((c) => (row.getCell(c).numFmt = money));
      }
    }
    sh.views = [{ state: 'frozen', ySplit: 1 }];
    sh.columns.forEach((c) => (c.width = 14));
  }
  const oi = wb.addWorksheet('Open items');
  oi.addRow(recCols).font = { bold: true };
  for (const r of p.openItems) oi.addRow(recVals(r)).getCell(12).numFmt = money;
  const ex = wb.addWorksheet('Exceptions');
  ex.addRow(['Id', 'Stream', 'Reason', 'Description', 'Amount USD', 'Amount DC', 'Currency', 'Age', 'Owner company', 'Status', 'Suggested entry', 'Proposed entry']).font = { bold: true };
  for (const e of p.exceptions) ex.addRow([e.id, e.stream, REASON_LABEL[e.reasonCode] ?? e.reasonCode, e.description, e.amountGc, e.amountDc, e.currency, e.ageDays, e.ownerCompany, e.status, e.suggestedEntry ?? '', e.proposedEntry ?? '']);
  if (p.cash.length) {
    const c = wb.addWorksheet('Payments');
    c.addRow(['Payer', 'Payee', 'Payment doc', 'Paid', 'Currency', 'Amount', 'WHT', 'Receipt doc', 'Received', 'Status']).font = { bold: true };
    for (const x of p.cash) c.addRow([x.payer, x.payee, x.payerDocNo, d(x.paymentDate), x.currency, x.grossDc, x.whtDc, x.receiptDocNo, d(x.receiptDate), x.status]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function exportPdf(a: string, b: string): Promise<Buffer> {
  const p = await pairDetail(a, b);
  if (!p || !p.statement) throw new Error('No run');
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.08, 0.13, 0.23);
  page.drawRectangle({ x: 0, y: 782, width: 595, height: 60, color: navy });
  page.drawText('Meridian Group – Intercompany reconciliation statement', { x: 40, y: 812, size: 13, font: bold, color: rgb(1, 1, 1) });
  page.drawText(`${companyLabel(a)} <-> ${companyLabel(b)}   ·   as of ${d(p.run.asOfDate)}   ·   USD at closing rate`, { x: 40, y: 794, size: 9, font, color: rgb(0.85, 0.88, 0.94) });
  let y = 750;
  const line = (label: string, v: number | null, isBold = false, indent = 0) => {
    const f = isBold ? bold : font;
    page.drawText(label.replace(/[^\x20-\x7E]/g, '-'), { x: 40 + indent, y, size: 10, font: f });
    if (v !== null) { const t = fmt(v); page.drawText(t, { x: 555 - f.widthOfTextAtSize(t, 10), y, size: 10, font: f, color: v < 0 ? rgb(0.8, 0.1, 0.1) : rgb(0, 0, 0) }); }
    y -= 18;
  };
  for (const [l, v] of statementRows(p.statement)) {
    const isB = /^Difference|^Total|^Unexplained/.test(l);
    if (isB) { page.drawLine({ start: { x: 40, y: y + 13 }, end: { x: 555, y: y + 13 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) }); }
    line(l.trim(), v, isB, l.startsWith('   ') ? 16 : 0);
  }
  y -= 10;
  page.drawText('By stream (USD)', { x: 40, y, size: 11, font: bold }); y -= 18;
  for (const s of p.byStream.filter((x) => x.stream !== 'ALL')) line(`${s.stream}: ${companyLabel(a)} ${fmt(s.balanceA)}  |  ${companyLabel(b)} ${fmt(s.balanceB)}`, s.difference, false, 0);
  y -= 10;
  page.drawText('Largest open exceptions', { x: 40, y, size: 11, font: bold }); y -= 18;
  for (const e of [...p.exceptions].sort((x, z) => Math.abs(z.amountGc) - Math.abs(x.amountGc)).slice(0, 12)) {
    line(`${(REASON_LABEL[e.reasonCode] ?? e.reasonCode)} – ${e.description.slice(0, 70)}`, e.amountGc, false, 0);
    if (y < 60) break;
  }
  page.drawText(`Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, { x: 40, y: 30, size: 8, font, color: rgb(0.5, 0.5, 0.5) });
  return Buffer.from(await doc.save());
}
