/** Shown instead of a module page when the signed-in role lacks its permission. */
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { Card } from '@/components/ui/primitives';

export function AccessDenied({ permission }: { permission: string }) {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <ShieldAlert className="mx-auto h-8 w-8 text-warning" />
      <h1 className="mt-3 text-base font-semibold text-fg">Ruxsat etilmagan</h1>
      <p className="mt-1 text-xs leading-5 text-fg-muted">
        Ushbu bo‘limni ko‘rish uchun hisobingizda huquq yo‘q ({permission}). Kerak bo‘lsa, kompaniya direktori bilan bog‘laning.
      </p>
      <Link href="/dashboard" className="mt-4 inline-flex h-9 items-center rounded-lg bg-brand px-4 text-xs font-medium text-on-brand hover:bg-brand-hover">
        Boshqaruv paneliga qaytish
      </Link>
    </Card>
  );
}
