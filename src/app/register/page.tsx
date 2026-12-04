import type { Metadata } from 'next';
import { RegisterForm } from '@/components/app/auth-forms';
import { AuthShell } from '@/components/app/auth-shell';

export const metadata: Metadata = { title: 'Ro‘yxatdan o‘tish' };

export default function RegisterPage() {
  return (
    <AuthShell>
      <RegisterForm />
    </AuthShell>
  );
}
