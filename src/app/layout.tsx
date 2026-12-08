import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';
import { ToastProvider } from '@/components/ui/controls';
import { AuroraBackground } from '@/components/app/aurora';

export const metadata: Metadata = {
  title: { default: 'FINEXPERT — moliyaviy boshqaruv platformasi', template: '%s · FINEXPERT' },
  description: 'Buxgalteriya, ombor, ishlab chiqarish, HR va soliq hisobotlarini sun’iy intellekt yordamida boshqaring.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#050505' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uz" suppressHydrationWarning className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <head>
        {/* applies the stored day/night theme before the first paint */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('balans-theme-v2');if(t==='light'||t==='dark'){var r=document.documentElement;r.classList.toggle('light',t==='light');r.classList.toggle('dark',t==='dark')}}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-dvh text-fg antialiased">
        <AuroraBackground />
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
