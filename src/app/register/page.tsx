import type { Metadata } from 'next';
import { RegisterForm } from '@/components/app/auth-forms';

export const metadata: Metadata = { title: 'Ro‘yxatdan o‘tish' };

export default function RegisterPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4 py-10">
      <RegisterForm />
    </main>
  );
}
