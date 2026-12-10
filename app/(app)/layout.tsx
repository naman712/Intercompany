import AppShell from '@/components/AppShell';
import { currentUser, listProfiles } from '@/lib/server/auth';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) return <main style={{ padding: 40 }}>No users found. Run <code>npm run setup</code> to seed the demo.</main>;
  const profiles = await listProfiles();
  return <AppShell user={user} profiles={profiles}>{children}</AppShell>;
}
