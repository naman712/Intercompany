import { currentUser } from '@/lib/server/auth';
import DataInbox from '@/components/DataInbox';
export default async function Page({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const u = (await currentUser())!;
  const company = typeof searchParams.company === 'string' ? searchParams.company : undefined;
  return <DataInbox user={u} focus={company} />;
}
