/**
 * Chrome of the public pages (login, registration, password recovery):
 * the capsule navigation bar, the two-line headline and the centred glass
 * window that holds the form.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ThemeProvider, ThemeToggle } from './theme';

export function AuthShell({ children, headline, kicker }: { children: ReactNode; headline?: string; kicker?: string }) {
  return (
    <ThemeProvider>
      <main className="flex min-h-dvh flex-col items-center px-4 py-5 sm:py-8">
        <nav className="glass flex h-12 w-full max-w-2xl shrink-0 items-center gap-1 rounded-full px-2 sm:px-3">
          <Link href="/login" className="flex items-center gap-2 rounded-full px-1.5 py-1">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand text-xs font-bold text-on-brand shadow-[0_0_18px_rgb(255_121_0/0.55)]">B</span>
            <span className="text-sm font-semibold tracking-tight text-fg">
              Balans <span className="text-brand">AI</span>
            </span>
          </Link>
          <div className="flex-1" />
          <ThemeToggle />
          <Link href="/login" className="hidden rounded-full px-3 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-surface-2 hover:text-fg sm:inline-flex">
            Kirish
          </Link>
          <Link href="/register" className="rounded-full px-3 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-surface-2 hover:text-fg">
            Ro‘yxatdan o‘tish
          </Link>
          <a href="/dashboard" className="rounded-full border border-border-strong bg-surface-2 px-3.5 py-1.5 text-xs font-medium text-fg transition hover:bg-surface-3">
            Demo panel
          </a>
        </nav>

        {headline && (
          <div className="mt-10 text-center sm:mt-14">
            {kicker && <p className="text-2xl font-light tracking-tight text-fg-muted sm:text-4xl">{kicker}</p>}
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg sm:text-4xl">{headline}</h1>
          </div>
        )}

        <div className="mt-8 flex w-full flex-1 items-center justify-center sm:mt-10">{children}</div>
      </main>
    </ThemeProvider>
  );
}
