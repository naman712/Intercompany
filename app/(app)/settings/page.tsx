import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/server/auth';
import Settings from '@/components/Settings';
export default async function Page() {
  const u = await currentUser();
  if (u?.role !== 'CONTROLLER') redirect('/');
  return <Settings />;
}
