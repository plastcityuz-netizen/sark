import { Suspense } from 'react';
import type { Metadata } from 'next';
import { VerifyEmailCard } from '@/components/app/auth-forms';

export const metadata: Metadata = { title: 'Email tasdiqlash' };

export default function VerifyEmailPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4 py-10">
      <Suspense fallback={<div className="h-10 w-10 animate-spin rounded-full border-2 border-brand border-t-transparent" />}>
        <VerifyEmailCard />
      </Suspense>
    </main>
  );
}
