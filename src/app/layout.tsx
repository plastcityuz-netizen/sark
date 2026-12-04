import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
import { ToastProvider } from '@/components/ui/controls';

export const metadata: Metadata = {
  title: { default: 'Balans AI — moliyaviy boshqaruv platformasi', template: '%s · Balans AI' },
  description: 'Buxgalteriya, ombor, ishlab chiqarish, HR va soliq hisobotlarini sun’iy intellekt yordamida boshqaring.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#000000' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uz" suppressHydrationWarning>
      <head>
        {/* applies the stored day/night theme before the first paint */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('balans-theme');if(t==='light'||t==='dark'){var r=document.documentElement;r.classList.toggle('light',t==='light');r.classList.toggle('dark',t==='dark')}}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-dvh bg-bg text-fg antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
