/**
 * Subscriptions, promo codes, payments and plan limits.
 *
 * Billing is provider-agnostic: when Click / Payme merchant credentials are
 * configured the checkout returns a redirect URL for the provider, otherwise
 * the application runs in sandbox mode (a payment can be confirmed from the
 * UI so the whole flow can be tested without a merchant account).
 *
 * Enforcement is deliberately soft: an expired subscription never locks the
 * company out of its data — it only stops the paid extras (AI requests, new
 * users and new orders) and shows a banner.
 */
import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import { newId } from '@/lib/core/ids';
import { addDays, addMonths, diffDays, nowISO, todayISO } from '@/lib/core/dates';
import { round2 } from '@/lib/core/money';
import { badRequest, conflict, forbidden, notFound } from '@/lib/core/errors';
import { nextNumber } from '@/lib/accounting/engine';
import { DEMO_PLAN, LAUNCH_PROMO, PLAN_DEFS, TRIAL_DAYS, TRIAL_PLAN, planByCode, type PlanDef } from '@/lib/subscription-plans';
import type { Ctx } from '@/lib/types';

export type BillingPeriod = 'monthly' | 'yearly';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';
export type PaymentProvider = 'click' | 'payme' | 'sandbox';

export interface PlanView extends PlanDef {
  id: string;
  currency: string;
  isActive: boolean;
}

export interface SubscriptionView {
  id: string;
  companyId: string;
  plan: PlanView;
  status: SubscriptionStatus;
  rawStatus: string;
  billingPeriod: BillingPeriod;
  price: number;
  discountPct: number;
  promoCode: string | null;
  autoRenew: boolean;
  startedAt: string;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
  daysLeft: number | null;
  isActive: boolean;
  usage: {
    month: string;
    users: number;
    maxUsers: number;
    aiRequests: number;
    maxAiRequests: number;
    aiTokensIn: number;
    aiTokensOut: number;
  };
}

export interface Quote {
  plan: PlanView;
  billingPeriod: BillingPeriod;
  listPrice: number;
  discountPct: number;
  discountAmount: number;
  amount: number;
  currency: string;
  promo: { code: string; discountPct: number; description: string | null } | null;
}

/* ───────────────────────── Catalogue ───────────────────────── */

/** Idempotently writes the plan catalogue and the launch promo code. */
export function ensureSubscriptionPlans(db: DB): void {
  const now = nowISO();
  const upsert = db.prepare(
    `INSERT INTO subscription_plans
       (id, code, name, description, monthly_price, yearly_price, currency, max_users, max_ai_requests, max_orders, features, is_active, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'UZS', ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(code) DO UPDATE SET
       name = excluded.name, description = excluded.description,
       monthly_price = excluded.monthly_price, yearly_price = excluded.yearly_price,
       max_users = excluded.max_users, max_ai_requests = excluded.max_ai_requests,
       max_orders = excluded.max_orders, features = excluded.features, sort_order = excluded.sort_order`,
  );
  for (const p of PLAN_DEFS) {
    upsert.run(`plan_${p.code}`, p.code, p.name, p.description, p.monthlyPrice, p.yearlyPrice, p.maxUsers, p.maxAiRequests, p.maxOrders, JSON.stringify(p.features), p.sortOrder, now);
  }
  db.prepare(
    `INSERT INTO promo_codes (id, code, description, discount_pct, max_uses, used_count, valid_from, valid_until, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, 0, '2026-01-01', ?, 1, ?)
     ON CONFLICT(code) DO UPDATE SET description = excluded.description, discount_pct = excluded.discount_pct, valid_until = excluded.valid_until`,
  ).run('promo_launch70', LAUNCH_PROMO.code, LAUNCH_PROMO.description, LAUNCH_PROMO.discountPct, LAUNCH_PROMO.maxUses, LAUNCH_PROMO.validUntil, now);
}

function toPlanView(row: Row<'subscription_plans'>): PlanView {
  const def = planByCode(row.code);
  let features: string[] = [];
  try {
    const parsed = row.features ? JSON.parse(row.features) : [];
    if (Array.isArray(parsed)) features = parsed.filter((f): f is string => typeof f === 'string');
  } catch {
    features = [];
  }
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description ?? '',
    monthlyPrice: row.monthly_price,
    yearlyPrice: row.yearly_price,
    maxUsers: row.max_users,
    maxAiRequests: row.max_ai_requests,
    maxOrders: row.max_orders,
    features,
    sortOrder: row.sort_order,
    popular: def?.popular ?? false,
    currency: row.currency,
    isActive: row.is_active === 1,
  };
}

export function listPlans(db: DB): PlanView[] {
  let rows = db.prepare('SELECT * FROM subscription_plans WHERE is_active=1 ORDER BY sort_order').all() as Array<Row<'subscription_plans'>>;
  if (!rows.length) {
    ensureSubscriptionPlans(db);
    rows = db.prepare('SELECT * FROM subscription_plans WHERE is_active=1 ORDER BY sort_order').all() as Array<Row<'subscription_plans'>>;
  }
  return rows.map(toPlanView);
}

export function getPlanByCode(db: DB, code: string): PlanView {
  let row = db.prepare('SELECT * FROM subscription_plans WHERE code=?').get(code) as Row<'subscription_plans'> | undefined;
  if (!row) {
    // a fresh database may not have the catalogue yet
    ensureSubscriptionPlans(db);
    row = db.prepare('SELECT * FROM subscription_plans WHERE code=?').get(code) as Row<'subscription_plans'> | undefined;
  }
  if (!row) throw notFound(`Tarif topilmadi: ${code}`, 'PLAN_NOT_FOUND');
  return toPlanView(row);
}

/* ───────────────────────── Subscription state ───────────────────────── */

function effectiveStatus(row: Row<'subscriptions'>, today: string): SubscriptionStatus {
  const status = row.status as SubscriptionStatus;
  if (status === 'trialing' && row.trial_ends_at && row.trial_ends_at < today) return 'expired';
  if (status === 'active' && row.current_period_end && row.current_period_end < today) return 'expired';
  // a cancelled subscription keeps working until the paid period ends
  if (status === 'canceled' && row.current_period_end && row.current_period_end >= today) return 'active';
  if (status === 'canceled') return 'expired';
  return status;
}

/** Creates the default subscription for a company when it has none yet. */
export function ensureSubscription(db: DB, companyId: string, opts: { isDemo?: boolean } = {}): Row<'subscriptions'> {
  const existing = db.prepare('SELECT * FROM subscriptions WHERE company_id=?').get(companyId) as Row<'subscriptions'> | undefined;
  if (existing) return existing;
  const today = todayISO();
  const now = nowISO();
  const isDemo = opts.isDemo ?? ((db.prepare('SELECT is_demo FROM companies WHERE id=?').get(companyId) as { is_demo: number } | undefined)?.is_demo === 1);
  const code = isDemo ? DEMO_PLAN : TRIAL_PLAN;
  const plan = getPlanByCode(db, code);
  const id = newId('sub');
  if (isDemo) {
    db.prepare(
      `INSERT INTO subscriptions (id, company_id, plan_id, status, billing_period, price, discount_pct, auto_renew, started_at, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, ?, 'active', 'yearly', ?, 0, 1, ?, ?, '2099-12-31', ?, ?)`,
    ).run(id, companyId, plan.id, plan.yearlyPrice, today, today, now, now);
  } else {
    db.prepare(
      `INSERT INTO subscriptions (id, company_id, plan_id, status, billing_period, price, discount_pct, auto_renew, started_at, trial_ends_at, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, ?, 'trialing', 'monthly', ?, 0, 1, ?, ?, ?, ?, ?, ?)`,
    ).run(id, companyId, plan.id, plan.monthlyPrice, today, addDays(today, TRIAL_DAYS), today, addDays(today, TRIAL_DAYS), now, now);
  }
  return db.prepare('SELECT * FROM subscriptions WHERE id=?').get(id) as Row<'subscriptions'>;
}

export function aiUsageRow(db: DB, companyId: string, month = todayISO().slice(0, 7)) {
  return db.prepare('SELECT * FROM ai_usage_monthly WHERE company_id=? AND month=?').get(companyId, month) as Row<'ai_usage_monthly'> | undefined;
}

export function userCount(db: DB, companyId: string): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM memberships WHERE company_id=? AND is_active=1').get(companyId) as { c: number }).c;
}

export function orderCountThisMonth(db: DB, companyId: string, month = todayISO().slice(0, 7)): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM orders WHERE company_id=? AND substr(date,1,7)=?').get(companyId, month) as { c: number }).c;
}

export function getSubscription(db: DB, companyId: string): SubscriptionView {
  const row = ensureSubscription(db, companyId);
  const planRow = db.prepare('SELECT * FROM subscription_plans WHERE id=?').get(row.plan_id) as Row<'subscription_plans'> | undefined;
  const plan = planRow ? toPlanView(planRow) : getPlanByCode(db, TRIAL_PLAN);
  const today = todayISO();
  const status = effectiveStatus(row, today);
  const end = status === 'trialing' ? row.trial_ends_at : row.current_period_end;
  const usage = aiUsageRow(db, companyId);
  return {
    id: row.id,
    companyId: row.company_id,
    plan,
    status,
    rawStatus: row.status,
    billingPeriod: row.billing_period === 'yearly' ? 'yearly' : 'monthly',
    price: row.price,
    discountPct: row.discount_pct,
    promoCode: row.promo_code,
    autoRenew: row.auto_renew === 1,
    startedAt: row.started_at,
    trialEndsAt: row.trial_ends_at,
    currentPeriodStart: row.current_period_start,
    currentPeriodEnd: row.current_period_end,
    canceledAt: row.canceled_at,
    daysLeft: end && end >= today ? diffDays(today, end) : status === 'expired' ? 0 : null,
    isActive: status === 'trialing' || status === 'active',
    usage: {
      month: today.slice(0, 7),
      users: userCount(db, companyId),
      maxUsers: plan.maxUsers,
      aiRequests: usage?.requests ?? 0,
      maxAiRequests: status === 'active' || status === 'trialing' ? plan.maxAiRequests : 0,
      aiTokensIn: usage?.tokens_in ?? 0,
      aiTokensOut: usage?.tokens_out ?? 0,
    },
  };
}

/* ───────────────────────── Limits ───────────────────────── */

export function aiAllowance(db: DB, companyId: string): { allowed: boolean; used: number; limit: number; remaining: number; status: SubscriptionStatus; planCode: string } {
  const sub = getSubscription(db, companyId);
  const limit = sub.usage.maxAiRequests;
  const used = sub.usage.aiRequests;
  return { allowed: sub.isActive && used < limit, used, limit, remaining: Math.max(0, limit - used), status: sub.status, planCode: sub.plan.code };
}

export function recordAiUsage(db: DB, companyId: string, tokensIn = 0, tokensOut = 0): void {
  const month = todayISO().slice(0, 7);
  db.prepare(
    `INSERT INTO ai_usage_monthly (company_id, month, requests, tokens_in, tokens_out, updated_at)
     VALUES (?, ?, 1, ?, ?, ?)
     ON CONFLICT(company_id, month) DO UPDATE SET
       requests = requests + 1, tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out, updated_at = excluded.updated_at`,
  ).run(companyId, month, Math.max(0, Math.round(tokensIn)), Math.max(0, Math.round(tokensOut)), nowISO());
}

export function canAddUser(db: DB, companyId: string): { allowed: boolean; current: number; limit: number; message?: string } {
  const sub = getSubscription(db, companyId);
  const current = sub.usage.users;
  if (!sub.isActive) return { allowed: false, current, limit: sub.usage.maxUsers, message: 'Obuna muddati tugagan — yangi foydalanuvchi qo‘shish uchun tarifni yangilang' };
  if (current >= sub.usage.maxUsers) {
    return { allowed: false, current, limit: sub.usage.maxUsers, message: `“${sub.plan.name}” tarifida ${sub.usage.maxUsers} ta foydalanuvchi ruxsat etilgan. Kattaroq tarifga o‘ting.` };
  }
  return { allowed: true, current, limit: sub.usage.maxUsers };
}

export function canCreateOrder(db: DB, companyId: string): { allowed: boolean; current: number; limit: number; message?: string } {
  const sub = getSubscription(db, companyId);
  const current = orderCountThisMonth(db, companyId);
  if (!sub.isActive) return { allowed: false, current, limit: sub.plan.maxOrders, message: 'Obuna muddati tugagan — yangi buyurtma yaratish uchun tarifni yangilang' };
  if (current >= sub.plan.maxOrders) {
    return { allowed: false, current, limit: sub.plan.maxOrders, message: `“${sub.plan.name}” tarifida oyiga ${sub.plan.maxOrders} ta buyurtma ruxsat etilgan. Kattaroq tarifga o‘ting.` };
  }
  return { allowed: true, current, limit: sub.plan.maxOrders };
}

/* ───────────────────────── Promo codes ───────────────────────── */

export function validatePromo(db: DB, rawCode: string): { code: string; discountPct: number; description: string | null } {
  const code = rawCode.trim().toUpperCase();
  if (!code) throw badRequest('Promo kodni kiriting', 'PROMO_REQUIRED');
  const row = db.prepare('SELECT * FROM promo_codes WHERE upper(code)=?').get(code) as Row<'promo_codes'> | undefined;
  const today = todayISO();
  if (!row || row.is_active !== 1) throw notFound('Promo kod topilmadi yoki faol emas', 'PROMO_INVALID');
  if (row.valid_from && row.valid_from > today) throw badRequest('Promo kod hali ishlamaydi', 'PROMO_NOT_STARTED');
  if (row.valid_until && row.valid_until < today) throw badRequest('Promo kod muddati tugagan', 'PROMO_EXPIRED');
  if (row.max_uses > 0 && row.used_count >= row.max_uses) throw badRequest('Promo kod ishlatib bo‘lingan', 'PROMO_USED_UP');
  return { code: row.code, discountPct: row.discount_pct, description: row.description };
}

export function quote(db: DB, input: { planCode: string; billingPeriod: BillingPeriod; promoCode?: string | null }): Quote {
  const plan = getPlanByCode(db, input.planCode);
  const listPrice = input.billingPeriod === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  const promo = input.promoCode ? validatePromo(db, input.promoCode) : null;
  const discountPct = promo?.discountPct ?? 0;
  const discountAmount = round2((listPrice * discountPct) / 100);
  return { plan, billingPeriod: input.billingPeriod, listPrice, discountPct, discountAmount, amount: round2(listPrice - discountAmount), currency: plan.currency, promo };
}

/* ───────────────────────── Payments ───────────────────────── */

export interface PaymentConfig {
  click: boolean;
  payme: boolean;
  /** No merchant credentials: payments are confirmed from the UI for testing. */
  sandbox: boolean;
  currency: string;
}

export function paymentConfig(): PaymentConfig {
  const click = Boolean(process.env.CLICK_MERCHANT_ID && process.env.CLICK_SERVICE_ID);
  const payme = Boolean(process.env.PAYME_MERCHANT_ID);
  const sandbox = process.env.PAYMENT_SANDBOX === '1' || (!click && !payme && process.env.PAYMENT_SANDBOX !== '0');
  return { click, payme, sandbox, currency: 'UZS' };
}

function nextInvoiceNumber(db: DB, companyId: string): string {
  db.prepare(
    "INSERT INTO numbering (company_id, doc_type, prefix, next_number, padding) VALUES (?, 'sub_invoice', 'SUB', 1, 5) ON CONFLICT(company_id, doc_type) DO NOTHING",
  ).run(companyId);
  return nextNumber(db, companyId, 'sub_invoice', todayISO().slice(0, 4));
}

function checkoutUrl(provider: PaymentProvider, paymentId: string, amount: number, returnUrl: string): string | null {
  if (provider === 'click') {
    const params = new URLSearchParams({
      service_id: process.env.CLICK_SERVICE_ID ?? '',
      merchant_id: process.env.CLICK_MERCHANT_ID ?? '',
      amount: String(Math.round(amount)),
      transaction_param: paymentId,
      return_url: returnUrl,
    });
    return `https://my.click.uz/services/pay?${params.toString()}`;
  }
  if (provider === 'payme') {
    const params = `m=${process.env.PAYME_MERCHANT_ID ?? ''};ac.order_id=${paymentId};a=${Math.round(amount * 100)};l=uz;c=${returnUrl}`;
    return `https://checkout.paycom.uz/${Buffer.from(params, 'utf8').toString('base64url')}`;
  }
  return null;
}

export function createCheckout(
  db: DB,
  ctx: Ctx,
  input: { planCode: string; billingPeriod: BillingPeriod; promoCode?: string | null; provider?: PaymentProvider; returnUrl?: string },
) {
  return tx(db, () => {
    const q = quote(db, input);
    const cfg = paymentConfig();
    let provider: PaymentProvider = input.provider ?? (cfg.click ? 'click' : cfg.payme ? 'payme' : 'sandbox');
    if (provider === 'click' && !cfg.click) provider = cfg.payme ? 'payme' : 'sandbox';
    if (provider === 'payme' && !cfg.payme) provider = cfg.click ? 'click' : 'sandbox';
    if (provider === 'sandbox' && !cfg.sandbox) throw forbidden('Sinov to‘lovi o‘chirilgan — to‘lov tizimi sozlanmagan', 'SANDBOX_DISABLED');

    const sub = ensureSubscription(db, ctx.companyId);
    const now = nowISO();
    const paymentId = newId('spay');
    db.prepare(
      `INSERT INTO subscription_payments
         (id, company_id, subscription_id, plan_id, provider, amount, discount_amount, currency, status, billing_period, promo_code, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    ).run(paymentId, ctx.companyId, sub.id, q.plan.id, provider, q.amount, q.discountAmount, q.currency, q.billingPeriod, q.promo?.code ?? null, JSON.stringify({ listPrice: q.listPrice, discountPct: q.discountPct }), now);

    const invoiceId = newId('sinv');
    db.prepare(
      `INSERT INTO subscription_invoices (id, company_id, payment_id, number, amount, currency, status, issued_at, due_at)
       VALUES (?, ?, ?, ?, ?, ?, 'issued', ?, ?)`,
    ).run(invoiceId, ctx.companyId, paymentId, nextInvoiceNumber(db, ctx.companyId), q.amount, q.currency, now, `${addDays(todayISO(), 3)}T23:59:59.000Z`);

    const returnUrl = input.returnUrl ?? '/subscription';
    return {
      payment: db.prepare('SELECT * FROM subscription_payments WHERE id=?').get(paymentId),
      invoice: db.prepare('SELECT * FROM subscription_invoices WHERE id=?').get(invoiceId),
      quote: q,
      provider,
      sandbox: provider === 'sandbox',
      checkoutUrl: checkoutUrl(provider, paymentId, q.amount, returnUrl),
    };
  });
}

/** Marks a payment as paid and activates the plan for the paid period. */
export function applyPaymentStatus(
  db: DB,
  paymentId: string,
  status: 'paid' | 'failed' | 'canceled',
  providerTxnId?: string | null,
): { payment: Row<'subscription_payments'>; subscription: SubscriptionView; alreadyPaid: boolean } {
  return tx(db, () => {
    const paymentRow = () => db.prepare('SELECT * FROM subscription_payments WHERE id=?').get(paymentId) as Row<'subscription_payments'>;
    const payment = db.prepare('SELECT * FROM subscription_payments WHERE id=?').get(paymentId) as Row<'subscription_payments'> | undefined;
    if (!payment) throw notFound('To‘lov topilmadi', 'PAYMENT_NOT_FOUND');
    if (payment.status === 'paid') return { payment, subscription: getSubscription(db, payment.company_id), alreadyPaid: true };
    if (payment.status === 'canceled' || payment.status === 'failed') throw conflict('To‘lov yopilgan', 'PAYMENT_CLOSED');

    const now = nowISO();
    if (status !== 'paid') {
      db.prepare('UPDATE subscription_payments SET status=?, provider_txn_id=COALESCE(?, provider_txn_id) WHERE id=?').run(status, providerTxnId ?? null, paymentId);
      db.prepare("UPDATE subscription_invoices SET status='void' WHERE payment_id=?").run(paymentId);
      return { payment: paymentRow(), subscription: getSubscription(db, payment.company_id), alreadyPaid: false };
    }

    const today = todayISO();
    const months = payment.billing_period === 'yearly' ? 12 : 1;
    const periodEnd = addDays(addMonths(today, months), -1);
    const gross = payment.amount + payment.discount_amount;
    db.prepare('UPDATE subscription_payments SET status=?, paid_at=?, provider_txn_id=COALESCE(?, provider_txn_id) WHERE id=?').run('paid', now, providerTxnId ?? null, paymentId);
    db.prepare("UPDATE subscription_invoices SET status='paid', paid_at=? WHERE payment_id=?").run(now, paymentId);
    db.prepare('UPDATE subscriptions SET plan_id=?, status=?, billing_period=?, price=?, discount_pct=?, promo_code=?, auto_renew=1, trial_ends_at=NULL, current_period_start=?, current_period_end=?, canceled_at=NULL, updated_at=? WHERE company_id=?').run(
      payment.plan_id, 'active', payment.billing_period, payment.amount,
      gross > 0 ? round2((payment.discount_amount / gross) * 100) : 0,
      payment.promo_code, today, periodEnd, now, payment.company_id,
    );
    if (payment.promo_code) db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE upper(code)=?').run(payment.promo_code);
    return { payment: paymentRow(), subscription: getSubscription(db, payment.company_id), alreadyPaid: false };
  });
}

/** Sandbox confirmation from the UI (only while no merchant is configured). */
export function confirmSandboxPayment(db: DB, ctx: Ctx, paymentId: string) {
  const payment = db.prepare('SELECT * FROM subscription_payments WHERE id=? AND company_id=?').get(paymentId, ctx.companyId) as Row<'subscription_payments'> | undefined;
  if (!payment) throw notFound('To‘lov topilmadi', 'PAYMENT_NOT_FOUND');
  if (payment.provider !== 'sandbox' || !paymentConfig().sandbox) {
    throw forbidden('Sinov to‘lovi o‘chirilgan — to‘lov provayderi orqali tasdiqlanadi', 'SANDBOX_DISABLED');
  }
  return applyPaymentStatus(db, paymentId, 'paid', `sandbox-${Date.now()}`);
}

export function cancelSubscription(db: DB, ctx: Ctx): SubscriptionView {
  const row = ensureSubscription(db, ctx.companyId);
  if (row.status === 'canceled') return getSubscription(db, ctx.companyId);
  db.prepare("UPDATE subscriptions SET status='canceled', auto_renew=0, canceled_at=?, updated_at=? WHERE company_id=?").run(nowISO(), nowISO(), ctx.companyId);
  return getSubscription(db, ctx.companyId);
}

export function listPayments(db: DB, companyId: string, limit = 50) {
  return db
    .prepare(
      `SELECT p.*, pl.name AS plan_name, pl.code AS plan_code, i.number AS invoice_number, i.status AS invoice_status
       FROM subscription_payments p
       JOIN subscription_plans pl ON pl.id = p.plan_id
       LEFT JOIN subscription_invoices i ON i.payment_id = p.id
       WHERE p.company_id=? ORDER BY p.created_at DESC LIMIT ?`,
    )
    .all(companyId, limit) as Array<Row<'subscription_payments'> & { plan_name: string; plan_code: string; invoice_number: string | null; invoice_status: string | null }>;
}

export function listInvoices(db: DB, companyId: string, limit = 50) {
  return db.prepare('SELECT * FROM subscription_invoices WHERE company_id=? ORDER BY issued_at DESC LIMIT ?').all(companyId, limit) as Array<Row<'subscription_invoices'>>;
}

/** Webhook contract: `{ provider, paymentId, status, amount?, transactionId?, signature? }`. */
export function handlePaymentWebhook(db: DB, payload: { paymentId: string; status: string; transactionId?: string | null }) {
  const status = payload.status === 'paid' ? 'paid' : payload.status === 'failed' ? 'failed' : 'canceled';
  return applyPaymentStatus(db, payload.paymentId, status, payload.transactionId ?? null);
}
