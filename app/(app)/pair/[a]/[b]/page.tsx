import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import PairDetail from '@/components/PairDetail';
import { canSeePair, currentUser } from '@/lib/server/auth';
export default async function Page({ params }: { params: { a: string; b: string } }) {
  const u = (await currentUser())!;
  if (!canSeePair(u, params.a, params.b)) redirect('/');
  return <Suspense><PairDetail a={params.a} b={params.b} user={u} /></Suspense>;
}
