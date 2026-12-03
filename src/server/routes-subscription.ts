/**
 * Subscription routes: plans, promo codes, checkout, payments and the
 * payment-provider webhook.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getDb } from '@/lib/db';
import { badRequest, forbidden, unauthorized } from '@/lib/core/errors';
import { b, type PublicRouteTable, type RouteTable } from '@/lib/api/http';
import {
  cancelSubscription, confirmSandboxPayment, createCheckout, getSubscription, handlePaymentWebhook, listInvoices, listPayments,
  listPlans, paymentConfig, quote, validatePromo, type BillingPeriod,
} from '@/lib/services/subscription';
import { LAUNCH_PROMO } from '@/lib/subscription-plans';

const period = (v: unknown): BillingPeriod => (b.str(v) === 'yearly' ? 'yearly' : 'monthly');

export const subscriptionRoutes: RouteTable = {
  'GET /subscription': {
    permission: 'subscription.view',
    handler: ({ db, ctx }) => ({
      subscription: getSubscription(db, ctx.companyId),
      plans: listPlans(db),
      providers: paymentConfig(),
      promo: LAUNCH_PROMO,
    }),
  },
  'GET /subscription/plans': {
    permission: 'subscription.view',
    handler: ({ db }) => listPlans(db),
  },
  'POST /subscription/quote': {
    permission: 'subscription.view',
    handler: ({ db, body }) => quote(db, { planCode: b.str(body.planCode), billingPeriod: period(body.billingPeriod), promoCode: b.str(body.promoCode) || null }),
  },
  'POST /subscription/promo': {
    permission: 'subscription.view',
    handler: ({ db, body }) => validatePromo(db, b.str(body.code)),
  },
  'POST /subscription/checkout': {
    permission: 'subscription.manage',
    handler: ({ db, ctx, body, req }) =>
      createCheckout(db, ctx, {
        planCode: b.str(body.planCode),
        billingPeriod: period(body.billingPeriod),
        promoCode: b.str(body.promoCode) || null,
        provider: body.provider === 'click' || body.provider === 'payme' || body.provider === 'sandbox' ? body.provider : undefined,
        returnUrl: `${req.nextUrl.origin}/subscription`,
      }),
  },
  'POST /subscription/payments/:id/confirm': {
    permission: 'subscription.manage',
    handler: ({ db, ctx, params }) => confirmSandboxPayment(db, ctx, params.id),
  },
  'POST /subscription/cancel': {
    permission: 'subscription.manage',
    handler: ({ db, ctx }) => cancelSubscription(db, ctx),
  },
  'GET /subscription/payments': {
    permission: 'subscription.view',
    handler: ({ db, ctx }) => listPayments(db, ctx.companyId),
  },
  'GET /subscription/invoices': {
    permission: 'subscription.view',
    handler: ({ db, ctx }) => listInvoices(db, ctx.companyId),
  },
};

/**
 * Provider callback: `POST /api/webhooks/payment` with
 * `{ provider, paymentId, status: 'paid' | 'failed' | 'canceled', amount, transactionId }`.
 * When `PAYMENT_WEBHOOK_SECRET` is set the request must carry an
 * `x-signature` header: HMAC-SHA256 of `paymentId:status:amount`.
 */
export const webhookRoutes: PublicRouteTable = {
  'POST /webhooks/payment': async ({ req, body }) => {
    const paymentId = b.str(body.paymentId);
    const status = b.str(body.status);
    if (!paymentId || !status) throw badRequest('paymentId va status kerak', 'BAD_REQUEST');
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (secret) {
      const signature = req.headers.get('x-signature') ?? '';
      const expected = createHmac('sha256', secret).update(`${paymentId}:${status}:${b.str(body.amount)}`).digest('hex');
      const a = Buffer.from(signature);
      const e = Buffer.from(expected);
      if (a.length !== e.length || !timingSafeEqual(a, e)) throw unauthorized('Imzo noto‘g‘ri', 'INVALID_SIGNATURE');
    } else if (process.env.NODE_ENV === 'production') {
      throw forbidden('Webhook maxfiy kaliti sozlanmagan (PAYMENT_WEBHOOK_SECRET)', 'WEBHOOK_SECRET_MISSING');
    }
    const result = handlePaymentWebhook(getDb(), { paymentId, status, transactionId: b.str(body.transactionId) || null });
    return { ok: true, status: result.payment.status };
  },
};
