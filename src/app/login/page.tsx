import { Suspense } from 'react';
import type { Metadata } from 'next';
import { LoginForm } from '@/components/app/auth-forms';
import { AuthShell } from '@/components/app/auth-shell';

export const metadata: Metadata = { title: 'Tizimga kirish' };

export default function LoginPage() {
  return (
    <AuthShell kicker="Moliyaviy boshqaruv platformasi" headline="Tezroq ishlang, oqilroq qaror qabul qiling">
      <Suspense fallback={<div className="h-10 w-10 animate-spin rounded-full border-2 border-brand border-t-transparent" />}>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
