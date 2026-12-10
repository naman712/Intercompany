'use client';
import { NeofloThemeProvider } from '@neofloai/atoms';
export default function Providers({ children }: { children: React.ReactNode }) {
  return <NeofloThemeProvider defaultMode="light">{children}</NeofloThemeProvider>;
}
