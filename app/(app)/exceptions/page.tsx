import { redirect } from 'next/navigation';
/** The Exceptions workbench was replaced by the pair Reconciliation page. */
export default function Page({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const q = new URLSearchParams({ tab: 'unmatched', ...(searchParams.reason ? { reason: searchParams.reason } : {}), ...(searchParams.age && searchParams.age !== 'ALL' ? { age: searchParams.age } : {}) });
  const a = searchParams.a && searchParams.a !== 'ALL' ? searchParams.a : '', b = searchParams.b && searchParams.b !== 'ALL' ? searchParams.b : '';
  redirect(a && b && a !== b ? `/pair/${a}/${b}?${q}` : `/pair?${q}`);
}
