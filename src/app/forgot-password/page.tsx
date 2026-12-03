import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/app/auth-forms';

export const metadata: Metadata = { title: 'Parolni tiklash' };

export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4 py-10">
      <ForgotPasswordForm />
    </main>
  );
}
