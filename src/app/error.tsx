'use client';

import Link from 'next/link';
import { AlertCircle, RotateCcw } from 'lucide-react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4">
      <div className="card w-full max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-danger-soft text-danger">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-fg">Xatolik yuz berdi</h1>
        <p className="mt-1 text-sm text-fg-muted">{error.message || 'Sahifani yuklashda muammo chiqdi.'}</p>
        {error.digest && <p className="mt-1 text-[11px] text-fg-subtle">Kod: {error.digest}</p>}
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <button onClick={reset} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-medium text-on-brand hover:bg-brand-hover">
            <RotateCcw className="h-4 w-4" /> Qayta urinish
          </button>
          <Link href="/dashboard" className="inline-flex h-9 items-center justify-center rounded-lg border border-border px-4 text-[13px] font-medium text-fg hover:bg-surface-2">
            Boshqaruv paneli
          </Link>
        </div>
      </div>
    </main>
  );
}
