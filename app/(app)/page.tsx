import { Suspense } from 'react';
import Dashboard from '@/components/Dashboard';
import { currentUser } from '@/lib/server/auth';
export default async function Page() {
  const u = (await currentUser())!;
  return <Suspense><Dashboard user={u} /></Suspense>;
}
