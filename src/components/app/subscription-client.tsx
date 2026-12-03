'use client';

/**
 * Subscription page: current plan and usage, plan catalogue with the launch
 * promo (`BALANS70`), checkout (Click / Payme / sandbox) and payment history.
 */
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, CreditCard, Loader2, ShieldCheck, Sparkles, Tag, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { dateUz, dateTimeUz, money } from '@/lib/format';
import { Badge, Card, Progress } from '@/components/ui/primitives';
import { Button, useToast } from '@/components/ui/controls';

export interface PlanView {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyPrice: number;
  yearlyPrice: number;
  maxUsers: number;
  maxAiRequests: number;
  maxOrders: number;
  features: string[];
  popular?: boolean;
  currency: string;
}

export interface SubscriptionView {
  plan: PlanView;
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';
  billingPeriod: 'monthly' | 'yearly';
  price: number;
  discountPct: number;
  promoCode: string | null;
  autoRenew: boolean;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  daysLeft: number | null;
  isActive: boolean;
  usage: { month: string; users: number; maxUsers: number; aiRequests: number; maxAiRequests: number; aiTokensIn: number; aiTokensOut: number };
}

interface PaymentRow {
  id: string;
  plan_name: string;
  provider: string;
  amount: number;
  discount_amount: number;
  currency: string;
  status: string;
  billing_period: string;
  promo_code: string | null;
  created_at: string;
  paid_at: string | null;
  invoice_number: string | null;
}

interface Quote {
  listPrice: number;
  discountPct: number;
  discountAmount: number;
  amount: number;
  promo: { code: string; discountPct: number; description: string | null } | null;
}

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  active: { label: 'Faol', tone: 'success' },
  trialing: { label: 'Sinov davri', tone: 'info' },
  past_due: { label: 'To‘lov kechikdi', tone: 'warning' },
  canceled: { label: 'Bekor qilingan', tone: 'neutral' },
  expired: { label: 'Muddati tugagan', tone: 'danger' },
};

const PAYMENT_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  paid: { label: 'To‘langan', tone: 'success' },
  pending: { label: 'Kutilmoqda', tone: 'warning' },
  failed: { label: 'Muvaffaqiyatsiz', tone: 'danger' },
  canceled: { label: 'Bekor qilingan', tone: 'neutral' },
};

const PROVIDER_LABEL: Record<string, string> = { click: 'Click', payme: 'Payme', sandbox: 'Sinov to‘lovi' };

const pct = (value: number, max: number) => (max > 0 ? (value / max) * 100 : 0);

export function SubscriptionClient({
  subscription,
  plans,
  providers,
  launchPromo,
  payments,
  canManage,
}: {
  subscription: SubscriptionView;
  plans: PlanView[];
  providers: { click: boolean; payme: boolean; sandbox: boolean; currency: string };
  launchPromo: { code: string; discountPct: number; description: string; validUntil: string };
  payments: PaymentRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [billing, setBilling] = useState<'monthly' | 'yearly'>(subscription.billingPeriod);
  const [promoInput, setPromoInput] = useState(subscription.promoCode ?? launchPromo.code);
  // the launch promo is pre-applied; the server validates it again at checkout
  const [promo, setPromo] = useState<{ code: string; discountPct: number; description: string | null } | null>(
    subscription.promoCode
      ? { code: subscription.promoCode, discountPct: subscription.discountPct, description: null }
      : { code: launchPromo.code, discountPct: launchPromo.discountPct, description: launchPromo.description },
  );
  const [promoError, setPromoError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PlanView | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [provider, setProvider] = useState<string>(providers.click ? 'click' : providers.payme ? 'payme' : 'sandbox');
  const [busy, setBusy] = useState(false);

  const status = STATUS[subscription.status] ?? { label: subscription.status, tone: 'neutral' as const };
  const discountPct = promo?.discountPct ?? 0;
  const priceOf = (plan: PlanView) => {
    const list = billing === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
    return discountPct ? Math.round(list * (1 - discountPct / 100)) : list;
  };

  const savings = useMemo(() => {
    const p = plans.find((x) => x.code === subscription.plan.code);
    return p ? p.monthlyPrice * 12 - p.yearlyPrice : 0;
  }, [plans, subscription.plan.code]);

  const applyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromo(null);
      setPromoError(null);
      return;
    }
    setPromoError(null);
    try {
      const res = await api.post<{ code: string; discountPct: number; description: string | null }>('/subscription/promo', { code });
      setPromo(res);
      toast(`Promo-kod qo‘llandi: ${res.discountPct}% chegirma`);
    } catch (err) {
      setPromo(null);
      setPromoError(err instanceof ApiError ? err.message : 'Promo-kod yaroqsiz');
    }
  };

  const openCheckout = async (plan: PlanView) => {
    setSelected(plan);
    setQuote(null);
    try {
      const res = await api.post<Quote>('/subscription/quote', { planCode: plan.code, billingPeriod: billing, promoCode: promo?.code ?? null });
      setQuote(res);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Hisob-kitobda xatolik', 'danger');
      setSelected(null);
    }
  };

  const pay = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api.post<{ payment: { id: string }; sandbox: boolean; checkoutUrl: string | null }>('/subscription/checkout', {
        planCode: selected.code,
        billingPeriod: billing,
        promoCode: promo?.code ?? null,
        provider,
      });
      if (res.checkoutUrl) {
        window.location.assign(res.checkoutUrl);
        return;
      }
      await api.post(`/subscription/payments/${res.payment.id}/confirm`, {});
      toast('To‘lov tasdiqlandi, tarif yangilandi');
      setSelected(null);
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'To‘lovda xatolik', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!window.confirm('Obunani bekor qilasizmi? Joriy davr oxirigacha tizim ishlaydi.')) return;
    setBusy(true);
    try {
      await api.post('/subscription/cancel', {});
      toast('Obuna bekor qilindi');
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Bekor qilib bo‘lmadi', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* ── current plan ── */}
      <Card className="p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-fg">{subscription.plan.name}</h2>
              <Badge tone={status.tone}>{status.label}</Badge>
              {subscription.promoCode && <Badge tone="brand">{subscription.promoCode} −{subscription.discountPct}%</Badge>}
            </div>
            <p className="mt-1 text-xs text-fg-muted">{subscription.plan.description}</p>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-fg-muted">
              <span>
                Narx: <b className="tabular text-fg">{money(subscription.price)}</b> / {subscription.billingPeriod === 'yearly' ? 'yil' : 'oy'}
              </span>
              {subscription.trialEndsAt && subscription.status === 'trialing' && (
                <span>
                  Sinov tugaydi: <b className="text-fg">{dateUz(subscription.trialEndsAt)}</b>
                </span>
              )}
              {subscription.currentPeriodEnd && subscription.status !== 'trialing' && (
                <span>
                  Davr oxiri: <b className="text-fg">{dateUz(subscription.currentPeriodEnd)}</b>
                  {subscription.daysLeft !== null && subscription.daysLeft <= 7 && <span className="ml-1 text-warning">({subscription.daysLeft} kun qoldi)</span>}
                </span>
              )}
              <span>
                Avto-to‘lov: <b className="text-fg">{subscription.autoRenew ? 'Yoqilgan' : 'O‘chiq'}</b>
              </span>
            </div>
          </div>
          {canManage && subscription.status !== 'canceled' && (
            <Button variant="secondary" size="sm" onClick={() => void cancel()} disabled={busy} icon={<XCircle className="h-3.5 w-3.5" />}>
              Obunani bekor qilish
            </Button>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-fg-muted">Foydalanuvchilar</span>
              <span className="tabular text-fg">
                {subscription.usage.users} / {subscription.usage.maxUsers >= 9999 ? '∞' : subscription.usage.maxUsers}
              </span>
            </div>
            <Progress value={pct(subscription.usage.users, subscription.usage.maxUsers)} tone={subscription.usage.users >= subscription.usage.maxUsers ? 'danger' : 'brand'} />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-fg-muted">AI so‘rovlar ({subscription.usage.month})</span>
              <span className="tabular text-fg">
                {subscription.usage.aiRequests} / {subscription.usage.maxAiRequests}
              </span>
            </div>
            <Progress value={pct(subscription.usage.aiRequests, subscription.usage.maxAiRequests)} tone={subscription.usage.aiRequests >= subscription.usage.maxAiRequests ? 'danger' : 'info'} />
          </div>
          <div className="flex flex-col justify-center rounded-xl border border-border bg-surface-2/50 px-3 py-2 text-xs text-fg-muted">
            <span>AI tokenlar ({subscription.usage.month})</span>
            <span className="tabular mt-0.5 font-medium text-fg">
              {subscription.usage.aiTokensIn.toLocaleString('ru-RU')} kirish · {subscription.usage.aiTokensOut.toLocaleString('ru-RU')} chiqish
            </span>
          </div>
        </div>
      </Card>

      {/* ── promo ── */}
      <div className="flex flex-col gap-3 rounded-2xl border border-brand/40 bg-gradient-to-r from-brand-soft to-surface p-4 sm:flex-row sm:items-center">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand">
          <Tag className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-fg">
            {launchPromo.description}
            <Badge tone="brand">{launchPromo.code}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-fg-muted">
            Birinchi to‘lovga {launchPromo.discountPct}% chegirma. Amalda: {dateUz(launchPromo.validUntil)} gacha.
          </p>
          {promoError && <p className="mt-1 text-xs text-danger">{promoError}</p>}
        </div>
        <div className="flex items-center gap-2">
          <input
            value={promoInput}
            onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
            placeholder="Promo-kod"
            aria-label="Promo-kod"
            className="h-9 w-36 rounded-lg border border-border bg-surface px-3 text-xs uppercase text-fg placeholder:text-fg-subtle focus:border-brand focus:outline-none"
          />
          <Button size="sm" variant="secondary" onClick={() => void applyPromo()}>
            Qo‘llash
          </Button>
        </div>
      </div>

      {/* ── plans ── */}
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-sm font-semibold text-fg">Tariflar</h2>
          <p className="text-xs text-fg-muted">
            Yillik to‘lovda 2 oy bepul{savings > 0 ? ` — ${subscription.plan.name} uchun ${money(savings)} tejash` : ''}.
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-border bg-surface p-1">
          {(['monthly', 'yearly'] as const).map((b) => (
            <button
              key={b}
              onClick={() => setBilling(b)}
              className={cn('rounded-lg px-3 py-1.5 text-xs font-medium transition', billing === b ? 'bg-brand text-on-brand' : 'text-fg-muted hover:text-fg')}
            >
              {b === 'monthly' ? 'Oylik' : 'Yillik'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => {
          const current = plan.code === subscription.plan.code && subscription.isActive;
          const list = billing === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
          return (
            <div
              key={plan.id}
              className={cn(
                'relative flex flex-col rounded-2xl border bg-surface p-5 transition',
                plan.popular ? 'border-brand shadow-[0_0_0_1px_var(--brand)]' : 'border-border',
              )}
            >
              {plan.popular && (
                <span className="absolute -top-2.5 right-4 inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-[10px] font-semibold text-on-brand">
                  <Sparkles className="h-3 w-3" /> Eng ommabop
                </span>
              )}
              <div className="text-sm font-semibold text-fg">{plan.name}</div>
              <p className="mt-1 min-h-[32px] text-[11px] leading-4 text-fg-muted">{plan.description}</p>
              <div className="mt-3">
                {discountPct > 0 && <div className="tabular text-xs text-fg-subtle line-through">{money(list)}</div>}
                <div className="flex items-baseline gap-1">
                  <span className="tabular text-xl font-bold text-fg">{money(priceOf(plan))}</span>
                  <span className="text-[11px] text-fg-muted">/ {billing === 'yearly' ? 'yil' : 'oy'}</span>
                </div>
                {discountPct > 0 && <div className="mt-1 text-[11px] font-medium text-brand">Birinchi to‘lovga −{discountPct}%</div>}
              </div>
              <ul className="mt-4 flex-1 space-y-1.5 text-[11px] leading-4 text-fg-muted">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-1.5">
                    <Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <Button
                className="mt-4 w-full"
                variant={plan.popular ? 'primary' : 'secondary'}
                size="sm"
                disabled={!canManage || current}
                onClick={() => void openCheckout(plan)}
              >
                {current ? 'Joriy tarif' : 'Tanlash'}
              </Button>
            </div>
          );
        })}
      </div>
      {!canManage && <p className="text-xs text-fg-subtle">Tarifni o‘zgartirish uchun “Obunani boshqarish” ruxsati kerak.</p>}

      {/* ── payments ── */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 text-sm font-semibold text-fg">To‘lovlar tarixi</div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-2 text-fg-subtle">
              <tr>
                <th className="px-4 py-2 font-semibold">Sana</th>
                <th className="px-4 py-2 font-semibold">Tarif</th>
                <th className="px-4 py-2 font-semibold">Hisob</th>
                <th className="px-4 py-2 font-semibold">Provayder</th>
                <th className="px-4 py-2 font-semibold">Chegirma</th>
                <th className="px-4 py-2 text-right font-semibold">Summa</th>
                <th className="px-4 py-2 font-semibold">Holat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {payments.map((p) => {
                const st = PAYMENT_STATUS[p.status] ?? { label: p.status, tone: 'neutral' as const };
                return (
                  <tr key={p.id} className="hover:bg-surface-2/40">
                    <td className="whitespace-nowrap px-4 py-2 text-fg-muted">{dateTimeUz(p.paid_at ?? p.created_at)}</td>
                    <td className="px-4 py-2 text-fg">
                      {p.plan_name} <span className="text-fg-subtle">({p.billing_period === 'yearly' ? 'yillik' : 'oylik'})</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-fg-muted">{p.invoice_number ?? '—'}</td>
                    <td className="px-4 py-2 text-fg-muted">{PROVIDER_LABEL[p.provider] ?? p.provider}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-fg-muted">{p.discount_amount > 0 ? `${money(p.discount_amount)}${p.promo_code ? ` · ${p.promo_code}` : ''}` : '—'}</td>
                    <td className="tabular whitespace-nowrap px-4 py-2 text-right font-medium text-fg">{money(p.amount)}</td>
                    <td className="px-4 py-2">
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </td>
                  </tr>
                );
              })}
              {!payments.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-fg-muted">
                    Hozircha to‘lovlar yo‘q.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ── checkout ── */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="To‘lovni tasdiqlash">
          <div className="animate-fade w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <CreditCard className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-fg">{selected.name} — {billing === 'yearly' ? 'yillik' : 'oylik'} obuna</h3>
                <p className="text-xs text-fg-muted">{selected.description}</p>
              </div>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-border bg-surface-2/50 p-3 text-xs">
              {quote ? (
                <>
                  <div className="flex justify-between text-fg-muted">
                    <span>Tarif narxi</span>
                    <span className="tabular">{money(quote.listPrice)}</span>
                  </div>
                  {quote.discountAmount > 0 && (
                    <div className="flex justify-between text-brand">
                      <span>Chegirma ({quote.promo?.code ?? '—'}, {quote.discountPct}%)</span>
                      <span className="tabular">−{money(quote.discountAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold text-fg">
                    <span>To‘lov summasi</span>
                    <span className="tabular">{money(quote.amount)}</span>
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-2 text-fg-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Hisoblanmoqda…
                </div>
              )}
            </div>

            <div className="mt-4">
              <div className="mb-1.5 text-xs font-medium text-fg-muted">To‘lov usuli</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'click', label: 'Click', enabled: providers.click },
                  { id: 'payme', label: 'Payme', enabled: providers.payme },
                  { id: 'sandbox', label: 'Sinov', enabled: providers.sandbox },
                ]
                  .filter((x) => x.enabled)
                  .map((x) => (
                    <button
                      key={x.id}
                      onClick={() => setProvider(x.id)}
                      className={cn(
                        'h-9 rounded-lg border text-xs font-medium transition',
                        provider === x.id ? 'border-brand bg-brand-soft text-brand' : 'border-border bg-surface text-fg-muted hover:text-fg',
                      )}
                    >
                      {x.label}
                    </button>
                  ))}
              </div>
              {provider === 'sandbox' && (
                <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-4 text-fg-subtle">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" />
                  Sinov rejimi: haqiqiy pul yechilmaydi, to‘lov shu oynada tasdiqlanadi.
                </p>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setSelected(null)} disabled={busy}>
                Bekor qilish
              </Button>
              <Button size="sm" onClick={() => void pay()} loading={busy} disabled={!quote}>
                To‘lash
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
