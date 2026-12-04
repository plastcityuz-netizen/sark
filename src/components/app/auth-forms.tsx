'use client';

/**
 * Login, registration, password recovery and email verification forms
 * (client components).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Mail, Play, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';

const DEMO_ACCOUNTS = [
  { email: 'direktor@balans.uz', role: 'Direktor' },
  { email: 'buxgalter@balans.uz', role: 'Bosh buxgalter' },
  { email: 'hisobchi@balans.uz', role: 'Buxgalter' },
  { email: 'sotuv@balans.uz', role: 'Sotuv menejeri' },
  { email: 'ombor@balans.uz', role: 'Ombor mudiri' },
  { email: 'hr@balans.uz', role: 'HR menejeri' },
  { email: 'kassir@balans.uz', role: 'Kassir' },
  { email: 'haydovchi@balans.uz', role: 'Haydovchi' },
  { email: 'auditor@balans.uz', role: 'Auditor' },
  { email: 'xodim@balans.uz', role: 'Xodim' },
  { email: 'admin@balans.uz', role: 'Tizim administratori' },
];

const input =
  'h-11 w-full rounded-full border border-border bg-surface-2/60 px-4 text-sm text-fg placeholder:text-fg-subtle focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none';
const label = 'mb-1 block text-xs font-medium text-fg-muted';
const primaryBtn =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-brand text-sm font-medium text-on-brand shadow-[0_0_24px_-8px_rgb(255_121_0/0.8)] transition hover:bg-brand-hover disabled:opacity-60';

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function BrandMark({ tone = 'brand' }: { tone?: 'brand' | 'dark' }) {
  return (
    <span
      className={`flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold ${
        tone === 'brand' ? 'bg-brand text-on-brand shadow-[0_0_18px_rgb(255_121_0/0.55)]' : 'bg-surface/20 text-fg'
      }`}
    >
      B
    </span>
  );
}

/** Password strength: 0–4. */
function strengthOf(password: string): number {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score += 1;
  if (/[A-Za-z]/.test(password) && /[0-9]/.test(password)) score += 1;
  if (password.length >= 12) score += 1;
  if (/[^A-Za-z0-9]/.test(password) || /[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  return score;
}

const STRENGTH = [
  { text: 'Juda zaif', tone: 'bg-danger' },
  { text: 'Zaif', tone: 'bg-danger' },
  { text: 'O‘rtacha', tone: 'bg-warning' },
  { text: 'Yaxshi', tone: 'bg-success' },
  { text: 'Kuchli', tone: 'bg-success' },
];

function PasswordStrength({ password }: { password: string }) {
  const score = strengthOf(password);
  if (!password) return null;
  return (
    <div className="mt-1.5">
      <div className="flex gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i < score ? STRENGTH[score].tone : 'bg-surface-3'}`} />
        ))}
      </div>
      <p className="mt-1 text-[11px] text-fg-subtle">Parol kuchi: {STRENGTH[score].text}</p>
    </div>
  );
}

/* ───────────── Login ───────────── */

export function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next') || '/dashboard';
  const reset = params.get('reset');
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
    <div className="glass grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-3xl shadow-2xl md:grid-cols-2">
      <div className="hidden flex-col justify-between bg-gradient-to-br from-brand-soft via-accent-soft to-surface-2 p-8 md:flex">
        <div>
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <span className="text-base font-semibold text-fg">Balans AI</span>
          </div>
          <h1 className="mt-8 text-2xl font-semibold leading-snug text-fg">Moliyaviy boshqaruvni bir oynada ko‘ring</h1>
          <p className="mt-3 text-sm leading-6 text-fg-muted">
            Buxgalteriya, ombor, ishlab chiqarish, HR va soliqlar — barchasi jonli ma’lumotlardan ishlaydi. AI CFO esa har bir ko‘rsatkichni izohlab beradi.
          </p>
        </div>
        <ul className="space-y-2 text-xs text-fg-muted">
          <li>• Double-entry buxgalteriya yadrosi</li>
          <li>• 10 ta hisobot, Excel / PDF eksport</li>
          <li>• Ovozli AI yordamchi va 3D robot</li>
          <li>• 11 ta rol va ruxsatlar tizimi</li>
        </ul>
      </div>

      <div className="p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-fg">Tizimga kirish</h2>
        <p className="mt-1 text-xs text-fg-muted">Email va parolingizni kiriting.</p>
        {reset === '1' && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Parol yangilandi. Yangi parolingiz bilan kiring.</span>
          </div>
        )}
        <form onSubmit={submit} className="mt-5 space-y-3.5">
          <ErrorBox message={error} />
          <label className="block">
            <span className={label}>Email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="direktor@balans.uz" className={input} />
          </label>
          <label className="block">
            <span className="flex items-center justify-between">
              <span className={label}>Parol</span>
              <Link href="/forgot-password" className="mb-1 text-xs font-medium text-brand hover:underline">
                Parolni unutdingizmi?
              </Link>
            </span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="••••••••" className={input} />
          </label>
          <button type="submit" disabled={loading} className={primaryBtn}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
            Kirish
          </button>
        </form>

        <div className="mt-5 rounded-2xl border border-border bg-surface-2/60 p-3">
          <div className="text-xs font-semibold text-fg">Demo hisoblar</div>
          <p className="mt-0.5 text-[11px] text-fg-muted">
            Parol: <code className="rounded bg-surface px-1">Balans2026!</code> — bosing va email to‘ladi.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                key={a.email}
                type="button"
                onClick={() => {
                  setEmail(a.email);
                  setPassword('Balans2026!');
                }}
                className="rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] text-fg-muted transition hover:border-brand/40 hover:text-brand"
              >
                {a.role}
              </button>
            ))}
          </div>
          <a
            href="/dashboard"
            className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-border-strong bg-surface-2/60 text-xs font-medium text-fg transition hover:bg-surface-3"
          >
            <Play className="h-3.5 w-3.5 text-brand" /> Ro‘yxatdan o‘tish shart emas — demo panelni ochish
          </a>
        </div>

        <p className="mt-4 text-center text-xs text-fg-muted">
          Hisobingiz yo‘qmi?{' '}
          <Link href="/register" className="font-medium text-brand hover:underline">
            Ro‘yxatdan o‘tish
          </Link>
        </p>
      </div>
    </div>
  );
}

/* ───────────── Registration ───────────── */

interface RegisterResult {
  ok: boolean;
  verificationRequired?: boolean;
  previewUrl?: string | null;
}

export function RegisterForm() {
  const [values, setValues] = useState({ fullName: '', email: '', password: '', confirmPassword: '', companyName: '', stir: '', phone: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RegisterResult | null>(null);
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const mismatch = values.confirmPassword.length > 0 && values.password !== values.confirmPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch) {
      setError('Parollar mos kelmadi');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.post<RegisterResult>('/auth/register', values);
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ro‘yxatdan o‘tishda xatolik');
    } finally {
      setLoading(false);
    }
  };

  if (result) {
    return (
      <div className="w-full max-w-lg glass rounded-3xl p-6 shadow-2xl sm:p-8">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-success-soft text-success">
            <Mail className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-fg">Emailni tasdiqlang</h1>
            <p className="text-xs text-fg-muted">{values.email} manziliga havola yuborildi.</p>
          </div>
        </div>
        <p className="mt-4 text-xs leading-5 text-fg-muted">
          Hisobingiz yaratildi va 14 kunlik sinov davri boshlandi. Pochtangizdagi havolani ochib, email manzilingizni tasdiqlang — havola 3 kun amal qiladi.
        </p>
        {result.previewUrl && (
          <div className="mt-4 rounded-xl border border-border bg-surface-2/60 p-3">
            <div className="text-xs font-semibold text-fg">Sinov rejimi</div>
            <p className="mt-0.5 text-[11px] leading-5 text-fg-muted">
              SMTP sozlanmagan, shuning uchun xat shu yerda ko‘rsatilmoqda:{' '}
              <a href={result.previewUrl} className="font-medium text-brand hover:underline">
                tasdiqlash havolasini ochish
              </a>
            </p>
          </div>
        )}
        <a href="/dashboard" className={`mt-5 ${primaryBtn}`}>
          <ArrowRight className="h-4 w-4" /> Boshqaruv paneliga o‘tish
        </a>
      </div>
    );
  }

  return (
    <div className="w-full max-w-lg glass rounded-3xl p-6 shadow-2xl sm:p-8">
      <div className="mb-5 flex items-center gap-2.5">
        <BrandMark />
        <div>
          <h1 className="text-lg font-semibold text-fg">Yangi hisob yaratish</h1>
          <p className="text-xs text-fg-muted">Kompaniyangiz va direktorga birinchi hisob. 14 kun bepul sinov.</p>
        </div>
      </div>
      <form onSubmit={submit} className="space-y-3.5">
        <ErrorBox message={error} />
        <label className="block">
          <span className={label}>Ism-sharif *</span>
          <input value={values.fullName} onChange={set('fullName')} required autoComplete="name" placeholder="Azizbek Karimov" className={input} />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={label}>Email *</span>
            <input type="email" value={values.email} onChange={set('email')} required autoComplete="email" placeholder="ism@kompaniya.uz" className={input} />
          </label>
          <label className="block">
            <span className={label}>Telefon</span>
            <input value={values.phone} onChange={set('phone')} autoComplete="tel" placeholder="+998 90 000 00 00" className={input} />
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={label}>Parol * (kamida 8 belgi)</span>
            <input type="password" value={values.password} onChange={set('password')} required minLength={8} autoComplete="new-password" placeholder="••••••••" className={input} />
            <PasswordStrength password={values.password} />
          </label>
          <label className="block">
            <span className={label}>Parolni tasdiqlang *</span>
            <input
              type="password"
              value={values.confirmPassword}
              onChange={set('confirmPassword')}
              required
              autoComplete="new-password"
              placeholder="••••••••"
              className={`${input} ${mismatch ? 'border-danger' : ''}`}
            />
            {mismatch && <p className="mt-1 text-[11px] text-danger">Parollar mos kelmadi</p>}
          </label>
        </div>
        <label className="block">
          <span className={label}>Kompaniya nomi *</span>
          <input value={values.companyName} onChange={set('companyName')} required placeholder="ELEKTRO QURILMA MCHJ" className={input} />
        </label>
        <label className="block">
          <span className={label}>STIR</span>
          <input value={values.stir} onChange={set('stir')} placeholder="301234567" className={input} />
        </label>
        <button type="submit" disabled={loading} className={primaryBtn}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          Ro‘yxatdan o‘tish
        </button>
      </form>
      <p className="mt-4 text-center text-xs text-fg-muted">
        Hisobingiz bormi?{' '}
        <Link href="/login" className="font-medium text-brand hover:underline">
          Kirish
        </Link>
      </p>
    </div>
  );
}

/* ───────────── Password recovery ───────────── */

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="w-full max-w-md glass rounded-3xl p-6 shadow-2xl sm:p-8">
      <div className="mb-5 flex items-center gap-2.5">
        <BrandMark />
        <div>
          <h1 className="text-lg font-semibold text-fg">{title}</h1>
          {subtitle && <p className="text-xs text-fg-muted">{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ previewUrl?: string | null } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post<{ ok: boolean; previewUrl?: string | null }>('/auth/forgot-password', { email });
      setSent(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'So‘rovda xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  };

  if (sent) {
    return (
      <AuthCard title="Xat yuborildi" subtitle="Parolni tiklash bo‘yicha ko‘rsatma">
        <div className="flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Agar {email} manzili ro‘yxatdan o‘tgan bo‘lsa, parolni tiklash havolasi yuborildi. Havola 1 kun amal qiladi.</span>
        </div>
        {sent.previewUrl && (
          <div className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3">
            <div className="text-xs font-semibold text-fg">Sinov rejimi</div>
            <p className="mt-0.5 text-[11px] leading-5 text-fg-muted">
              SMTP sozlanmagan, shuning uchun xat shu yerda ko‘rsatilmoqda:{' '}
              <a href={sent.previewUrl} className="font-medium text-brand hover:underline">
                tiklash havolasini ochish
              </a>
            </p>
          </div>
        )}
        <Link href="/login" className={`mt-5 ${primaryBtn}`}>
          <ArrowRight className="h-4 w-4" /> Kirish sahifasiga qaytish
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Parolni tiklash" subtitle="Email manzilingizni kiriting">
      <form onSubmit={submit} className="space-y-3.5">
        <ErrorBox message={error} />
        <label className="block">
          <span className={label}>Email</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="ism@kompaniya.uz" className={input} />
        </label>
        <button type="submit" disabled={loading} className={primaryBtn}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
          Tiklash havolasini yuborish
        </button>
      </form>
      <p className="mt-4 text-center text-xs text-fg-muted">
        Parolingizni esladingizmi?{' '}
        <Link href="/login" className="font-medium text-brand hover:underline">
          Kirish
        </Link>
      </p>
    </AuthCard>
  );
}

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch) {
      setError('Parollar mos kelmadi');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.post('/auth/reset-password', { token, password, confirmPassword });
      window.location.assign('/login?reset=1');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Parolni yangilab bo‘lmadi');
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <AuthCard title="Havola yaroqsiz" subtitle="Parolni tiklash">
        <ErrorBox message="Tiklash havolasi topilmadi yoki to‘liq emas. Iltimos, yangi havola so‘rang." />
        <Link href="/forgot-password" className={`mt-5 ${primaryBtn}`}>
          <Mail className="h-4 w-4" /> Yangi havola olish
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Yangi parol" subtitle="Kamida 8 ta belgi, harf va raqam">
      <form onSubmit={submit} className="space-y-3.5">
        <ErrorBox message={error} />
        <label className="block">
          <span className={label}>Yangi parol</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" placeholder="••••••••" className={input} />
          <PasswordStrength password={password} />
        </label>
        <label className="block">
          <span className={label}>Parolni tasdiqlang</span>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            autoComplete="new-password"
            placeholder="••••••••"
            className={`${input} ${mismatch ? 'border-danger' : ''}`}
          />
          {mismatch && <p className="mt-1 text-[11px] text-danger">Parollar mos kelmadi</p>}
        </label>
        <button type="submit" disabled={loading} className={primaryBtn}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
          Parolni saqlash
        </button>
      </form>
      <p className="mt-3 text-center text-[11px] text-fg-subtle">Barcha qurilmalardagi sessiyalar tugatiladi.</p>
    </AuthCard>
  );
}

/* ───────────── Email verification ───────────── */

export function VerifyEmailCard() {
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'failed'>(token ? 'loading' : 'failed');
  const [message, setMessage] = useState<string | null>(token ? null : 'Tasdiqlash havolasi topilmadi.');
  const requested = useRef(false);

  useEffect(() => {
    if (!token || requested.current) return;
    requested.current = true;
    api
      .post('/auth/verify-email', { token })
      .then(() => setState('done'))
      .catch((err) => {
        setState('failed');
        setMessage(err instanceof ApiError ? err.message : 'Tasdiqlashda xatolik yuz berdi');
      });
  }, [token]);

  const [resend, setResend] = useState<string | null>(null);
  const resendLink = async () => {
    try {
      const res = await api.post<{ previewUrl?: string | null }>('/auth/resend-verification', {});
      setResend(res.previewUrl ?? 'Yangi havola emailingizga yuborildi.');
    } catch (err) {
      setResend(err instanceof ApiError ? err.message : 'Yuborib bo‘lmadi');
    }
  };

  const done = useMemo(() => state === 'done', [state]);

  return (
    <AuthCard title="Email tasdiqlash" subtitle="Balans AI hisobingiz">
      {state === 'loading' && (
        <div className="flex items-center gap-2 text-sm text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Tekshirilmoqda…
        </div>
      )}
      {done && (
        <div className="flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Email manzilingiz muvaffaqiyatli tasdiqlandi.</span>
        </div>
      )}
      {state === 'failed' && (
        <>
          <ErrorBox message={message} />
          <button onClick={() => void resendLink()} className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border text-xs font-medium text-fg hover:bg-surface-2">
            <Mail className="h-3.5 w-3.5" /> Yangi havolani yuborish
          </button>
          {resend && (
            <p className="mt-2 text-[11px] leading-5 text-fg-muted">
              {resend.startsWith('http') ? (
                <a href={resend} className="font-medium text-brand hover:underline">
                  Sinov rejimi: tasdiqlash havolasini ochish
                </a>
              ) : (
                resend
              )}
            </p>
          )}
        </>
      )}
      <a href={done ? '/dashboard' : '/login'} className={`mt-5 ${primaryBtn}`}>
        <ArrowRight className="h-4 w-4" /> {done ? 'Boshqaruv paneliga o‘tish' : 'Kirish sahifasi'}
      </a>
    </AuthCard>
  );
}
