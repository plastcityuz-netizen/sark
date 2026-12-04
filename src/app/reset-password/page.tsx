import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/app/auth-forms';
import { AuthShell } from '@/components/app/auth-shell';

export const metadata: Metadata = { title: 'Yangi parol' };

export default function ResetPasswordPage() {
  return (
    <AuthShell>
      <Suspense fallback={<div className="h-10 w-10 animate-spin rounded-full border-2 border-brand border-t-transparent" />}>
        <ResetPasswordForm />
      </Suspense>
    </AuthShell>
  );
}
