import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/app/auth-forms';
import { AuthShell } from '@/components/app/auth-shell';

export const metadata: Metadata = { title: 'Parolni tiklash' };

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <ForgotPasswordForm />
    </AuthShell>
  );
}
