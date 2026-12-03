import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
import { ToastProvider } from '@/components/ui/controls';

export const metadata: Metadata = {
  title: { default: 'Balans AI — moliyaviy boshqaruv platformasi', template: '%s · Balans AI' },
  description: 'Buxgalteriya, ombor, ishlab chiqarish, HR va soliq hisobotlarini sun’iy intellekt yordamida boshqaring.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#4f46e5' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uz" suppressHydrationWarning>
      <body className="min-h-dvh bg-bg text-fg antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
