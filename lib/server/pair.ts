import { prisma } from './db';
import { latestRun } from './runner';
import { getCompanies, getParams } from './config';
import { fromRow } from './records';
import { combine, type StreamFilter } from './views';
import type { CashResult, LoanResult, PairStatement, RechargeResult } from '../reco/model';
import { isOpenAt } from '../reco/model';

const STMT: Record<string, PairStatement['stream'][]> = { ALL: ['ALL'], TRADE: ['TRADE'], OPEN_ITEM: ['TRADE'], CASH: ['TRADE'], LOANS: ['LOAN', 'INTEREST'], RECHARGE: ['RECHARGE'] };

export async function pairStatement(a: string, b: string, stream: StreamFilter) {
  const run = await latestRun();
  if (!run) return null;
  const [A, B] = [a, b].sort();
  const sts = (JSON.parse(run.statements) as PairStatement[]).filter((s) => s.companyA === A && s.companyB === B);
  return { run, statement: combine(sts.filter((s) => STMT[stream].includes(s.stream))), byStream: sts };
}

export async function pairDetail(a: string, b: string) {
  const base = await pairStatement(a, b, 'ALL');
  if (!base) return null;
  const { run } = base;
  const params = await getParams();
  const companies = await getCompanies();
  const inPair = (x: string, y: string) => (x === a && y === b) || (x === b && y === a);
  const groups = (await prisma.matchGroup.findMany({ where: { runId: run.id, OR: [{ companyA: a, companyB: b }, { companyA: b, companyB: a }] }, include: { items: true } }))
    .filter((g) => g.status !== 'REJECTED');
  const recIds = new Set(groups.flatMap((g) => g.items.map((i) => i.recordId)));
  // open AR/AP items between the two companies
  const ca = companies.find((c) => c.code === a)!, cb = companies.find((c) => c.code === b)!;
  const openRows = await prisma.icRecord.findMany({
    where: { OR: [
      { companyCode: a, dataType: 'AR', customerNo: cb.icCustomerNo }, { companyCode: b, dataType: 'AR', customerNo: ca.icCustomerNo },
      { companyCode: a, dataType: 'AP', vendorNo: cb.icVendorNo }, { companyCode: b, dataType: 'AP', vendorNo: ca.icVendorNo },
    ] },
  });
  const openItems = openRows.map(fromRow).filter((r) => isOpenAt(r, params.asOfDate));
  const rows = await prisma.icRecord.findMany({ where: { id: { in: [...recIds] } } });
  const records = Object.fromEntries(rows.map((r) => [r.id, fromRow(r)]));
  const cash = (JSON.parse(run.cash) as CashResult[]).filter((c) => inPair(c.payer, c.payee));
  const loans = (JSON.parse(run.loans) as LoanResult[]).filter((l) => inPair(l.lender, l.borrower));
  const recharges = (JSON.parse(run.recharges) as RechargeResult[]).filter((r) => inPair(r.payer, r.beneficiary));
  const exceptions = await prisma.exception.findMany({ where: { runId: run.id, OR: [{ companyA: a, companyB: b }, { companyA: b, companyB: a }] }, include: { comments: true }, orderBy: { amountGc: 'desc' } });
  const openItemBalances = (JSON.parse(run.openItems) as { companyA: string; companyB: string; currency: string; arA: number; apB: number; diff: number }[]).filter((o) => inPair(o.companyA, o.companyB));
  return { run: { id: run.id, asOfDate: run.asOfDate }, statement: base.statement, byStream: base.byStream, groups, records, openItems, cash, loans, recharges, exceptions, openItemBalances };
}
