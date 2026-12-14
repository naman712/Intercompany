'use client';
// Dashboard: one company's intercompany GL balances against the other company's, account by account.
// Picking an account for company A picks the account company B books the same items to (receivable ↔ payable, income ↔ expense).
import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Button, Card, Select, Spinner, api } from './ui';
import { COMPANIES, companyLabel } from '@/lib/labels';
import { fmtAmt, fmtDate } from '@/lib/format';

type Data = { asOfDate: string; a: string; b: string; balances: Record<string, Record<string, number>>; accounts: { account: string; description: string }[]; counterpart: Record<string, string> };
const TH = 'border-b border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-500 whitespace-nowrap';
const TD = 'border-b border-slate-100 px-3 py-2 text-[12.5px] align-middle';

export function GlCompare({ defaultA, defaultB, lockA }: { defaultA: string; defaultB: string; lockA?: boolean }) {
  const [a, setA] = useState(defaultA);
  const [b, setB] = useState(defaultB);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [lines, setLines] = useState<string[]>([]); // company A's account on each line

  useEffect(() => { setA(defaultA); }, [defaultA]);
  useEffect(() => { if (defaultB !== defaultA) setB(defaultB); }, [defaultB, defaultA]);

  useEffect(() => {
    if (a === b) return;
    let live = true;
    setErr('');
    api<Data>(`/api/gl-compare?a=${a}&b=${b}`).then((d) => {
      if (!live) return;
      setData(d);
      // start with every account pair that has a balance on either side
      setLines(d.accounts.map((x) => x.account).filter((x) => (d.balances[a]?.[x] ?? 0) !== 0 || (d.balances[b]?.[d.counterpart[x]] ?? 0) !== 0));
    }).catch((e) => live && setErr(String(e.message ?? e)));
    return () => { live = false; };
  }, [a, b]);

  const desc = useMemo(() => Object.fromEntries((data?.accounts ?? []).map((x) => [x.account, x.description])), [data]);
  const opts = (data?.accounts ?? []).map((x) => ({ value: x.account, label: x.description }));
  const isBs = (acct: string) => /^[12]/.test(acct); // balance sheet; 4xx–6xx are income and expense
  const companies = COMPANIES.map((c) => ({ value: c.code, label: companyLabel(c.code) }));
  const amtA = (acct: string) => data?.balances[a]?.[acct] ?? 0;
  const amtB = (acct: string) => data?.balances[b]?.[data.counterpart[acct]] ?? 0;
  const totalOf = (bs: boolean) => lines.filter((x) => isBs(x) === bs).reduce((s, x) => ({ a: s.a + amtA(x), b: s.b + amtB(x) }), { a: 0, b: 0 });
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const amt = (n: number) => <span className={clsx('tabular-nums', n < 0 && 'text-red-700')}>{fmtAmt(n)}</span>;

  return (
    <Card title="GL Comparison"
      actions={<div className="flex items-center gap-2 text-sm text-slate-600">
        <span>Company A</span>
        <Select value={a} onChange={(v) => { setA(v); if (v === b) setB(a); }} options={companies} disabled={lockA} />
        <span className="ml-2">Company B</span>
        <Select value={b} onChange={(v) => { if (v === a) { if (lockA) return; setA(b); } setB(v); }} options={companies.filter((c) => !lockA || c.value !== a)} />
      </div>}>
      {err ? <div className="text-sm text-red-700">{err}</div> : !data || data.a !== a || data.b !== b ? <Spinner /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th colSpan={3} className={clsx(TH, 'text-navy-800')}>{companyLabel(a)}</th>
                  <th colSpan={3} className={clsx(TH, 'border-l text-navy-800')}>{companyLabel(b)}</th>
                  <th className={clsx(TH, 'border-l')} />
                  <th className={TH} />
                </tr>
                <tr>
                  <th className={TH}>GL Code</th><th className={TH}>Particulars</th><th className={clsx(TH, 'text-right')}>Amount (USD)</th>
                  <th className={clsx(TH, 'border-l')}>GL Code</th><th className={TH}>Particulars</th><th className={clsx(TH, 'text-right')}>Amount (USD)</th>
                  <th className={clsx(TH, 'border-l text-right')}>Difference</th><th className={clsx(TH, 'w-8')} />
                </tr>
              </thead>
              <tbody>
                {[true, false].map((bs) => {
                  const rows = lines.map((acct, i) => ({ acct, i })).filter((x) => isBs(x.acct) === bs);
                  if (!rows.length) return null;
                  const t = totalOf(bs);
                  return [
                    <tr key={`h${bs}`}><td colSpan={8} className="bg-white px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{bs ? 'Balance sheet' : 'Profit & loss'}</td></tr>,
                    ...rows.map(({ acct, i }) => {
                      const cp = data.counterpart[acct];
                      return (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className={clsx(TD, 'tabular-nums')}>{acct}</td>
                          <td className={clsx(TD, 'min-w-[260px]')}>
                            <Select value={acct} onChange={(v) => setLines((ls) => ls.map((x, j) => (j === i ? v : x)))} options={opts} className="w-full" />
                          </td>
                          <td className={clsx(TD, 'text-right')}>{amt(amtA(acct))}</td>
                          <td className={clsx(TD, 'border-l tabular-nums')}>{cp}</td>
                          <td className={TD}>{desc[cp]}</td>
                          <td className={clsx(TD, 'text-right')}>{amt(amtB(acct))}</td>
                          <td className={clsx(TD, 'border-l text-right font-medium')}>{amt(r2(amtA(acct) + amtB(acct)))}</td>
                          <td className={TD}><button type="button" className="text-slate-400 hover:text-red-700" title="Remove line" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>×</button></td>
                        </tr>
                      );
                    }),
                    <tr key={`t${bs}`} className="bg-slate-50 font-semibold">
                      <td className={TD} /><td className={TD}>Total {bs ? 'balance sheet' : 'profit & loss'}</td><td className={clsx(TD, 'text-right')}>{amt(r2(t.a))}</td>
                      <td className={clsx(TD, 'border-l')} /><td className={TD} /><td className={clsx(TD, 'text-right')}>{amt(r2(t.b))}</td>
                      <td className={clsx(TD, 'border-l text-right')}>{amt(r2(t.a + t.b))}</td><td className={TD} />
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <Button size="sm" variant="ghost" onClick={() => setLines((ls) => [...ls, data.accounts.find((x) => !ls.includes(x.account))?.account ?? data.accounts[0].account])}>+ Add line</Button>
            <span>As of {fmtDate(data.asOfDate)} · USD at closing rate · debit +, credit − · Difference = {companyLabel(a)} + {companyLabel(b)}</span>
          </div>
        </>
      )}
    </Card>
  );
}
