import Link from 'next/link';
import { ArrowLeft, LayoutDashboard } from 'lucide-react';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4">
      <div className="card w-full max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-lg font-bold text-brand">404</div>
        <h1 className="text-lg font-semibold text-fg">Sahifa topilmadi</h1>
        <p className="mt-1 text-sm text-fg-muted">Manzil noto‘g‘ri yoki sahifa ko‘chirilgan. Boshqaruv panelidan davom eting.</p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Link href="/dashboard" className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-medium text-on-brand hover:bg-brand-hover">
            <LayoutDashboard className="h-4 w-4" /> Boshqaruv paneli
          </Link>
          <Link href="/login" className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border px-4 text-[13px] font-medium text-fg hover:bg-surface-2">
            <ArrowLeft className="h-4 w-4" /> Kirish sahifasi
          </Link>
        </div>
      </div>
    </main>
  );
}
