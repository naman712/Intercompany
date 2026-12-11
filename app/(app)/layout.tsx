import AppShell from '@/components/AppShell';
import { currentUser, listProfiles } from '@/lib/server/auth';
import { getCompanies } from '@/lib/server/config';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) return <main style={{ padding: 40 }}>No users found. Run <code>npm run setup</code> to seed the demo.</main>;
  const [profiles, companies] = await Promise.all([listProfiles(), getCompanies()]);
  return <AppShell user={user} profiles={profiles} companies={companies.map((c) => ({ code: c.code, short: c.shortName, currency: c.currency }))}>{children}</AppShell>;
}
