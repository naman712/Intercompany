import './globals.css';
import Providers from '@/components/Providers';
export const metadata = { title: 'Meridian IC Reco', description: 'Intercompany reconciliation' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
