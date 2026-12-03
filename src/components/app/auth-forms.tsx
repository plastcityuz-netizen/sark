'use client';

/** Login and registration forms (client components). */
import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, Loader2, Play } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';

const DEMO_ACCOUNTS = [
  { email: 'direktor@balans.uz', role: 'Direktor' },
  { email: 'buxgalter@balans.uz', role: 'Buxgalter' },
  { email: 'sotuv@balans.uz', role: 'Sotuv menejeri' },
  { email: 'ombor@balans.uz', role: 'Ombor mudiri' },
  { email: 'hr@balans.uz', role: 'HR menejeri' },
];

const input = 'h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg placeholder:text-fg-subtle focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none';
const label = 'mb-1 block text-xs font-medium text-fg-muted';

export function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next') || '/dashboard';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post('/auth/login', { email, password });
      // only same-origin paths (rejects protocol-relative `//host` values)
      window.location.assign(next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kirishda xatolik yuz berdi');
      setLoading(false);
    }
  };

  return (
    <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-2xl border border-border bg-surface shadow-xl md:grid-cols-2">
      <div className="hidden flex-col justify-between bg-gradient-to-br from-brand to-indigo-900 p-8 text-white md:flex">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 text-sm font-bold">B</span>
            <span className="text-base font-semibold">Balans AI</span>
          </div>
          <h1 className="mt-8 text-2xl font-semibold leading-snug">Moliyaviy boshqaruvni bir oynada ko‘ring</h1>
          <p className="mt-3 text-sm leading-6 text-white/80">
            Buxgalteriya, ombor, ishlab chiqarish, HR va soliqlar — barchasi jonli ma’lumotlardan ishlaydi. AI CFO esa har bir ko‘rsatkichni izohlab beradi.
          </p>
        </div>
        <ul className="space-y-2 text-xs text-white/80">
          <li>• Double-entry buxgalteriya yadrosi</li>
          <li>• 10 ta hisobot, Excel / PDF eksport</li>
          <li>• Ovozli AI yordamchi</li>
        </ul>
      </div>

      <div className="p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-fg">Tizimga kirish</h2>
        <p className="mt-1 text-xs text-fg-muted">Email va parolingizni kiriting.</p>
        <form onSubmit={submit} className="mt-5 space-y-3.5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <label className="block">
            <span className={label}>Email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="direktor@balans.uz" className={input} />
          </label>
          <label className="block">
            <span className={label}>Parol</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="••••••••" className={input} />
          </label>
          <button type="submit" disabled={loading} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-brand text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-60">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
            Kirish
          </button>
        </form>

        <div className="mt-5 rounded-xl border border-border bg-surface-2/60 p-3">
          <div className="text-xs font-semibold text-fg">Demo hisoblar</div>
          <p className="mt-0.5 text-[11px] text-fg-muted">Parol: <code className="rounded bg-surface px-1">Balans2026!</code> — bosing va email to‘ladi.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DEMO_ACCOUNTS.map((a) => (
              <button key={a.email} type="button" onClick={() => { setEmail(a.email); setPassword('Balans2026!'); }} className="rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] text-fg-muted transition hover:border-brand/40 hover:text-brand">
                {a.role}
              </button>
            ))}
          </div>
          <a href="/dashboard" className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-surface text-xs font-medium text-fg transition hover:bg-surface-2">
            <Play className="h-3.5 w-3.5 text-brand" /> Ro‘yxatdan o‘tish shart emas — demo panelni ochish
          </a>
        </div>

        <p className="mt-4 text-center text-xs text-fg-muted">
          Hisobingiz yo‘qmi?{' '}
          <Link href="/register" className="font-medium text-brand hover:underline">Ro‘yxatdan o‘tish</Link>
        </p>
      </div>
    </div>
  );
}

export function RegisterForm() {
  const [values, setValues] = useState({ fullName: '', email: '', password: '', companyName: '', stir: '', phone: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post('/auth/register', values);
      window.location.assign('/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ro‘yxatdan o‘tishda xatolik');
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-xl sm:p-8">
      <div className="mb-5 flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-sm font-bold text-white">B</span>
        <div>
          <h1 className="text-lg font-semibold text-fg">Yangi hisob yaratish</h1>
          <p className="text-xs text-fg-muted">Kompaniyangiz va direktorga birinchi hisob.</p>
        </div>
      </div>
      <form onSubmit={submit} className="space-y-3.5">
        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <label className="block"><span className={label}>Ism-sharif *</span><input value={values.fullName} onChange={set('fullName')} required placeholder="Azizbek Karimov" className={input} /></label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block"><span className={label}>Email *</span><input type="email" value={values.email} onChange={set('email')} required placeholder="ism@kompaniya.uz" className={input} /></label>
          <label className="block"><span className={label}>Parol * (kamida 8 belgi)</span><input type="password" value={values.password} onChange={set('password')} required minLength={8} placeholder="••••••••" className={input} /></label>
        </div>
        <label className="block"><span className={label}>Kompaniya nomi *</span><input value={values.companyName} onChange={set('companyName')} required placeholder="ELEKTRO QURILMA MCHJ" className={input} /></label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block"><span className={label}>STIR</span><input value={values.stir} onChange={set('stir')} placeholder="301234567" className={input} /></label>
          <label className="block"><span className={label}>Telefon</span><input value={values.phone} onChange={set('phone')} placeholder="+998 90 000 00 00" className={input} /></label>
        </div>
        <button type="submit" disabled={loading} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-brand text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-60">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          Ro‘yxatdan o‘tish
        </button>
      </form>
      <p className="mt-4 text-center text-xs text-fg-muted">
        Hisobingiz bormi? <Link href="/login" className="font-medium text-brand hover:underline">Kirish</Link>
      </p>
    </div>
  );
}
