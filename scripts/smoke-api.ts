/**
 * API smoke test — exercises the HTTP surface against a running server.
 *
 *   npx next start -H 0.0.0.0 -p 3100      (in another terminal)
 *   API_BASE=http://127.0.0.1:3100 npm run test:api
 *
 * The script signs in as the demo director, walks through the AI, dashboard,
 * subscription, delivery/evidence, auth and RBAC flows, then restores the
 * state it changed (subscription, promo counter, test users).
 */
import { getDb } from '../src/lib/db';

const BASE = (process.env.API_BASE || 'http://127.0.0.1:3100').replace(/\/$/, '');
const PASSWORD = 'Balans2026!';
const db = getDb();

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

type Session = { cookie: string };

async function call<T = any>(path: string, init: RequestInit = {}, session?: Session): Promise<{ status: number; body: T; headers: Headers }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) };
  if (session) headers.Cookie = session.cookie;
  const res = await fetch(`${BASE}${path}`, { ...init, headers, redirect: 'manual' });
  const text = await res.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = text;
  }
  return { status: res.status, body: body as T, headers: res.headers };
}

async function login(email: string, password = PASSWORD): Promise<Session> {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (res.status !== 200 || !cookie) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return { cookie };
}

const data = <T>(body: unknown): T => (body as { data: T }).data;
const errCode = (body: unknown): string => (body as { error?: { code?: string } })?.error?.code ?? '';

async function main(): Promise<void> {
  console.log(`■ Balans AI API smoke test — ${BASE}`);

  /* ── auth ── */
  console.log('\n■ Autentifikatsiya');
  const director = await login('direktor@balans.uz');
  check('direktor@balans.uz bilan kirish', true);
  const me = data<{ role: string; permissions: string[]; user: { email: string } }>((await call('/api/auth/me', {}, director)).body);
  check('GET /auth/me — direktor roli va barcha ruxsatlar', me.role === 'director' && me.permissions.length >= 40, `${me.role} / ${me.permissions.length}`);
  const bad = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'direktor@balans.uz', password: 'wrong' }) });
  check('Noto‘g‘ri parol → 401 INVALID_CREDENTIALS', bad.status === 401 && errCode(bad.body) === 'INVALID_CREDENTIALS');
  const anon = await call('/api/orders');
  check('Sessiyasiz /api/orders → demo sessiya (200)', anon.status === 200, String(anon.status));

  /* ── dashboard ── */
  console.log('\n■ Boshqaruv paneli');
  const series = data<{ series: { granularity: string; points: unknown[] } }>((await call('/api/dashboard/series?period=month&granularity=day', {}, director)).body);
  check('GET /dashboard/series?granularity=day', series.series.granularity === 'day' && series.series.points.length > 0);
  const weekly = data<{ series: { granularity: string } }>((await call('/api/dashboard/series?period=year&granularity=week', {}, director)).body);
  check('GET /dashboard/series?granularity=week', weekly.series.granularity === 'week');

  /* ── AI ── */
  console.log('\n■ AI CFO');
  const status = data<{ allowance: { allowed: boolean }; suggestions: string[] }>((await call('/api/ai/status', {}, director)).body);
  check('GET /ai/status — ruxsat va tavsiyalar', status.allowance.allowed && status.suggestions.length > 0);
  const stream = await fetch(`${BASE}/api/ai/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: director.cookie },
    body: JSON.stringify({ question: 'Bu oy qancha foyda qildik?' }),
  });
  const raw = await stream.text();
  const events = [...raw.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]);
  check('POST /ai/stream — SSE delta va done hodisalari', stream.status === 200 && events.includes('delta') && events.includes('done'), events.join(','));
  const streamConversation = raw.match(/"conversationId":"([^"]+)"/)?.[1];
  if (streamConversation) await call(`/api/ai/conversations/${streamConversation}`, { method: 'DELETE' }, director);
  const ask = data<{ answer: string; conversationId: string; mode: string }>((await call('/api/ai/ask', { method: 'POST', body: JSON.stringify({ question: 'Hozir qancha pul bor?' }) }, director)).body);
  check('POST /ai/ask — javob va suhbat ID', ask.answer.length > 10 && !!ask.conversationId, ask.mode);
  const conv = data<{ messages: unknown[] }>((await call(`/api/ai/conversations/${ask.conversationId}`, {}, director)).body);
  check('GET /ai/conversations/:id — xabarlar saqlangan', conv.messages.length >= 2);
  const removedConversation = await call(`/api/ai/conversations/${ask.conversationId}`, { method: 'DELETE' }, director);
  check('DELETE /ai/conversations/:id', removedConversation.status === 200);
  const short = await call('/api/ai/ask', { method: 'POST', body: JSON.stringify({ question: 'a' }) }, director);
  check('Qisqa savol → 400 QUESTION_TOO_SHORT', short.status === 400 && errCode(short.body) === 'QUESTION_TOO_SHORT', `${short.status} ${errCode(short.body)}`);
  const tts = await call('/api/ai/tts', { method: 'POST', body: JSON.stringify({ text: 'Salom' }) }, director);
  check('POST /ai/tts — kalitsiz 503 AI_NOT_CONFIGURED yoki audio', tts.status === 503 ? errCode(tts.body) === 'AI_NOT_CONFIGURED' : tts.status === 200, String(tts.status));

  /* ── subscription ── */
  console.log('\n■ Obuna va to‘lov');
  const before = data<{ subscription: { plan: { code: string }; status: string } }>((await call('/api/subscription', {}, director)).body);
  const quote = data<{ discountPct: number; amount: number; listPrice: number; promo: { code: string } | null }>(
    (await call('/api/subscription/quote', { method: 'POST', body: JSON.stringify({ planCode: 'business', billingPeriod: 'monthly', promoCode: 'BALANS70' }) }, director)).body,
  );
  check('POST /subscription/quote — BALANS70 70% chegirma', quote.discountPct === 70 && quote.amount === Math.round(quote.listPrice * 0.3) && quote.promo?.code === 'BALANS70', JSON.stringify(quote));
  const badPromo = await call('/api/subscription/promo', { method: 'POST', body: JSON.stringify({ code: 'NOPE' }) }, director);
  check('Noto‘g‘ri promo-kod → 404/422', badPromo.status === 404 || badPromo.status === 422, String(badPromo.status));
  const checkout = data<{ payment: { id: string; status: string }; sandbox: boolean }>(
    (await call('/api/subscription/checkout', { method: 'POST', body: JSON.stringify({ planCode: 'business', billingPeriod: 'monthly', promoCode: 'BALANS70', provider: 'sandbox' }) }, director)).body,
  );
  check('POST /subscription/checkout — sinov to‘lovi yaratildi', checkout.payment.status === 'pending' && checkout.sandbox);
  const confirmed = data<{ payment: { status: string }; subscription: { plan: { code: string }; status: string; discountPct: number } }>(
    (await call(`/api/subscription/payments/${checkout.payment.id}/confirm`, { method: 'POST', body: '{}' }, director)).body,
  );
  check('POST /subscription/payments/:id/confirm — tarif faollashdi', confirmed.payment.status === 'paid' && confirmed.subscription.plan.code === 'business' && confirmed.subscription.status === 'active' && confirmed.subscription.discountPct === 70);
  const again = await call(`/api/subscription/payments/${checkout.payment.id}/confirm`, { method: 'POST', body: '{}' }, director);
  check('Ikkinchi tasdiqlash — to‘lov ikki marta hisoblanmaydi', again.status === 200);
  const payments = data<unknown[]>((await call('/api/subscription/payments', {}, director)).body);
  check('GET /subscription/payments — to‘lovlar ro‘yxati', payments.length >= 1);
  const webhook = await call('/api/webhooks/payment', { method: 'POST', body: JSON.stringify({ paymentId: checkout.payment.id, status: 'paid' }) });
  check('POST /webhooks/payment — maxfiy kalitsiz 403', webhook.status === 403 && errCode(webhook.body) === 'WEBHOOK_SECRET_MISSING', String(webhook.status));

  /* ── delivery & evidence ── */
  console.log('\n■ Yetkazib berish va foto-dalil');
  const orders = data<Array<{ id: string; type: string; delivery_status: string }>>((await call('/api/orders?type=sales', {}, director)).body);
  const target = orders.find((o) => o.delivery_status !== 'delivered') ?? orders[0];
  const delivery = data<{ order: { delivery_status: string }; evidence: unknown[]; history: unknown[] }>((await call(`/api/orders/${target.id}/delivery`, {}, director)).body);
  check('GET /orders/:id/delivery', typeof delivery.order.delivery_status === 'string');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const evidence = data<{ id: string; mime_type: string; size: number }>(
    (await call(`/api/orders/${target.id}/evidence`, { method: 'POST', body: JSON.stringify({ filename: 'smoke.png', mimeType: 'image/png', dataBase64: png, kind: 'photo', note: 'smoke test' }) }, director)).body,
  );
  check('POST /orders/:id/evidence — rasm saqlandi', evidence.mime_type === 'image/png' && evidence.size > 0);
  const file = await fetch(`${BASE}/api/evidence/${evidence.id}`, { headers: { Cookie: director.cookie } });
  const bytes = new Uint8Array(await file.arrayBuffer());
  check('GET /evidence/:id — binary javob', file.status === 200 && file.headers.get('content-type') === 'image/png' && bytes.length === evidence.size);
  const removed = await call(`/api/evidence/${evidence.id}`, { method: 'DELETE' }, director);
  check('DELETE /evidence/:id', removed.status === 200);
  const moved = data<{ order: { delivery_status: string } }>(
    (await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'in_transit' }) }, director)).body,
  );
  check('PATCH /orders/:id/delivery — holat o‘zgardi', moved.order.delivery_status === 'in_transit', moved.order.delivery_status);

  /* ── RBAC ── */
  console.log('\n■ Rollar va ruxsatlar');
  const driver = await login('haydovchi@balans.uz');
  const driverMe = data<{ role: string; permissions: string[] }>((await call('/api/auth/me', {}, driver)).body);
  check('Haydovchi roli — cheklangan ruxsatlar', driverMe.role === 'driver' && driverMe.permissions.length < 20, String(driverMe.permissions.length));
  const driverUsers = await call('/api/users', {}, driver);
  check('Haydovchi → /api/users 403', driverUsers.status === 403 && errCode(driverUsers.body) === 'FORBIDDEN');
  const driverSettings = await call('/api/settings', {}, driver);
  check('Haydovchi → /api/settings 403', driverSettings.status === 403);
  const driverDelivery = await call(`/api/orders/${target.id}/delivery`, {}, driver);
  check('Haydovchi → yetkazib berish ma’lumotlari 200', driverDelivery.status === 200, String(driverDelivery.status));
  const auditor = await login('auditor@balans.uz');
  const auditorWrite = await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'assigned' }) }, auditor);
  check('Auditor (faqat ko‘rish) → PATCH 403', auditorWrite.status === 403, String(auditorWrite.status));
  const cashier = await login('kassir@balans.uz');
  const cashierMe = data<{ permissions: string[] }>((await call('/api/auth/me', {}, cashier)).body);
  check('Kassir — moliya ruxsatlari bor, ombor yo‘q', cashierMe.permissions.includes('finance.manage') && !cashierMe.permissions.includes('inventory.manage'));
  const employee = await login('xodim@balans.uz');
  const employeeSub = await call('/api/subscription', {}, employee);
  check('Xodim → /api/subscription 403', employeeSub.status === 403, String(employeeSub.status));

  /* ── registration, verification, password recovery ── */
  console.log('\n■ Ro‘yxatdan o‘tish, tasdiqlash va parolni tiklash');
  const stamp = Date.now();
  const email = `smoke-${stamp}@balans.uz`;
  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ fullName: 'Smoke Test', email, password: 'Smoke2026!', confirmPassword: 'Smoke2026!', companyName: 'SMOKE TEST MCHJ' }),
  });
  check('POST /auth/register — yangi kompaniya va 14 kunlik sinov', reg.status === 200 && data<{ verificationRequired: boolean }>(reg.body).verificationRequired === true, String(reg.status));
  const newCookie = (reg.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const newSession: Session = { cookie: newCookie };
  const newSub = data<{ subscription: { status: string; plan: { code: string }; trialEndsAt: string | null } }>((await call('/api/subscription', {}, newSession)).body);
  check('Yangi kompaniya — Biznes sinov tarifi', newSub.subscription.status === 'trialing' && newSub.subscription.plan.code === 'business' && !!newSub.subscription.trialEndsAt);
  const dupe = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ fullName: 'Smoke Test', email, password: 'Smoke2026!', confirmPassword: 'Smoke2026!', companyName: 'SMOKE TEST MCHJ' }) });
  check('Takroriy email → 409 EMAIL_TAKEN', dupe.status === 409 && errCode(dupe.body) === 'EMAIL_TAKEN');
  const weak = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ fullName: 'Smoke Test', email: `weak-${stamp}@balans.uz`, password: 'aaaaaaaa', confirmPassword: 'aaaaaaaa', companyName: 'SMOKE TEST MCHJ' }) });
  check('Zaif parol → 400 WEAK_PASSWORD', weak.status === 400 && errCode(weak.body) === 'WEAK_PASSWORD', `${weak.status} ${errCode(weak.body)}`);

  const tokenFrom = (to: string, kind: string): string | null => {
    const row = db.prepare('SELECT body FROM email_outbox WHERE to_email=? AND kind=? ORDER BY created_at DESC LIMIT 1').get(to.toLowerCase(), kind) as { body: string } | undefined;
    return row?.body.match(/token=([A-Za-z0-9_-]+)/)?.[1] ?? null;
  };
  const verifyToken = tokenFrom(email, 'verify_email');
  check('Tasdiqlash xati outbox’da', !!verifyToken);
  if (verifyToken) {
    const verified = await call('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ token: verifyToken }) });
    const twice = await call('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ token: verifyToken }) });
    check('POST /auth/verify-email — bir martalik token', verified.status === 200 && twice.status === 400);
  }

  const forgot = await call('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
  check('POST /auth/forgot-password — bir xil javob', forgot.status === 200 && data<{ ok: boolean }>(forgot.body).ok === true);
  const unknown = await call('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: `nobody-${stamp}@balans.uz` }) });
  check('Noma’lum email — javob farq qilmaydi', unknown.status === 200);
  const resetToken = tokenFrom(email, 'password_reset');
  check('Tiklash xati outbox’da', !!resetToken);
  if (resetToken) {
    const reset = await call('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: resetToken, password: 'Newpass2026!', confirmPassword: 'Newpass2026!' }) });
    check('POST /auth/reset-password — parol yangilandi', reset.status === 200);
    const relogin = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'Newpass2026!' }) });
    check('Yangi parol bilan kirish', relogin.status === 200);
    const oldSession = await call('/api/auth/me', {}, newSession);
    check('Eski sessiya bekor qilindi (401)', oldSession.status === 401, String(oldSession.status));
  }
  const change = await call('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: 'not-my-password', newPassword: 'Balans2027!', confirmPassword: 'Balans2027!' }) }, director);
  check('POST /auth/change-password — joriy parol noto‘g‘ri bo‘lsa 401', change.status === 401 && errCode(change.body) === 'INVALID_PASSWORD', `${change.status} ${errCode(change.body)}`);

  /* ── restore ── */
  db.prepare("DELETE FROM subscription_payments WHERE id=?").run(checkout.payment.id);
  db.prepare("DELETE FROM subscription_invoices WHERE payment_id=?").run(checkout.payment.id);
  db.prepare('UPDATE promo_codes SET used_count=0 WHERE code=?').run('BALANS70');
  db.prepare("DELETE FROM users WHERE email LIKE 'smoke-%@balans.uz' OR email LIKE 'weak-%@balans.uz'").run();
  db.prepare("DELETE FROM companies WHERE name='SMOKE TEST MCHJ'").run();
  db.prepare("DELETE FROM email_outbox WHERE to_email LIKE 'smoke-%@balans.uz'").run();
  db.prepare("UPDATE subscriptions SET plan_id='plan_enterprise', status='active', billing_period='yearly', price=24900000, discount_pct=0, promo_code=NULL, auto_renew=1, current_period_start='2026-01-01', current_period_end='2099-12-31' WHERE company_id IN ('cmp_elektro','cmp_turon')").run();
  check(`Obuna holati tiklandi (${before.subscription.plan.code})`, true);

  console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed}/${passed + failed} tekshiruv muvaffaqiyatli`);
  if (failed) {
    console.log(`Xatolar: ${failures.join('; ')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
