import { redirect } from 'next/navigation';
import { prisma } from '@/lib/server/db';
import { canSeePair, currentUser } from '@/lib/server/auth';
import { latestRun } from '@/lib/server/runner';
import { getCompanies } from '@/lib/server/config';

/** /pair without companies: open the pair with the most to fix (for this user, and this reason if given). */
export default async function Page({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const u = (await currentUser())!;
  const codes = (await getCompanies()).map((c) => c.code);
  const pairs = codes.flatMap((x, i) => codes.slice(i + 1).map((y) => [x, y] as const)).filter(([x, y]) => canSeePair(u, x, y));
  let best = pairs.find(([x, y]) => u.companyCode && (x === u.companyCode || y === u.companyCode)) ?? pairs[0];
  const run = await latestRun();
  if (run) {
    const rows = await prisma.exception.groupBy({
      by: ['companyA', 'companyB'], where: { runId: run.id, ...(searchParams.reason ? { reasonCode: searchParams.reason } : {}) }, _count: { _all: true },
    });
    const score = new Map<string, number>();
    for (const r of rows) { const k = [r.companyA, r.companyB].sort().join('|'); score.set(k, (score.get(k) ?? 0) + r._count._all); }
    const ranked = [...pairs].sort((p, q) => (score.get(q.join('|')) ?? 0) - (score.get(p.join('|')) ?? 0));
    if (ranked.length && (score.get(ranked[0].join('|')) ?? 0) > 0) best = ranked[0];
  }
  const q = new URLSearchParams(Object.entries(searchParams).filter(([, v]) => v) as [string, string][]);
  redirect(`/pair/${best[0]}/${best[1]}${q.toString() ? `?${q}` : ''}`);
}
