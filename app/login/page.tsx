import { redirect } from 'next/navigation';
// Sign-in was removed: old links land on the dashboard as the current profile.
export default function Page() { redirect('/'); }
