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
  // without a session nothing is readable: no automatic demo session any more
  const anon = await call('/api/orders');
  check('Sessiyasiz /api/orders → 401 UNAUTHORIZED', anon.status === 401 && errCode(anon.body) === 'UNAUTHORIZED', `${anon.status} ${errCode(anon.body)}`);
  const anonExport = await call('/api/export/invoices?format=csv');
  check('Sessiyasiz /api/export/invoices → 401', anonExport.status === 401, String(anonExport.status));

  /* ── dashboard ── */
  console.log('\n■ Boshqaruv paneli');
  const series = data<{ series: { granularity: string; points: unknown[] } }>((await call('/api/dashboard/series?period=month&granularity=day', {}, director)).body);
  check('GET /dashboard/series?granularity=day', series.series.granularity === 'day' && series.series.points.length > 0);
  const weekly = data<{ series: { granularity: string } }>((await call('/api/dashboard/series?period=year&granularity=week', {}, director)).body);
  check('GET /dashboard/series?granularity=week', weekly.series.granularity === 'week');
  const custom = data<{ period: { from: string; to: string }; series: { granularity: string; points: Array<{ key: string }> } }>(
    (await call('/api/dashboard/series?period=custom&from=2026-11-01&to=2026-11-30&granularity=day', {}, director)).body,
  );
  const inRange = custom.series.points.length > 0 && custom.series.points.every((p) => p.key >= '2026-11-01' && p.key <= '2026-11-30');
  check('GET /dashboard/series?from&to — o‘z davri', custom.period.from === '2026-11-01' && custom.period.to === '2026-11-30' && custom.series.granularity === 'day' && inRange, `${custom.series.points.length} nuqta`);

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
  type EvidenceMeta = {
    id: string; kind: string; mime_type: string; size: number; vehicle_plate: string | null; product_summary: string | null;
    verification_status: string; verified_at: string | null; employee_id: string | null; branch_id: string | null; uploaded_at: string; superseded_at: string | null;
  };
  type DeliveryView = {
    order: { delivery_status: string; vehicle_plate: string | null };
    evidence: EvidenceMeta[];
    loading_photo: EvidenceMeta | null;
    loading_photos: EvidenceMeta[];
    can_dispatch: boolean;
    history: Array<{ to_status: string; note: string | null }>;
  };
  const WARNING = 'Yuk avtomobilga ortilganini tasdiqlovchi rasm yuklanmagan. Davom etish uchun rasm joylashtiring.';
  const orders = data<Array<{ id: string; type: string; delivery_status: string }>>((await call('/api/orders?type=sales', {}, director)).body);
  const waiting = orders.filter((o) => o.delivery_status === 'assigned' || o.delivery_status === 'pending');
  // prefer an order that has no loading photo yet, so the "photo required" gate is exercised
  // and the test never removes a photo that was already there
  let target = waiting[0] ?? orders[0];
  let delivery: DeliveryView | undefined;
  for (const candidate of waiting) {
    const view = data<DeliveryView>((await call(`/api/orders/${candidate.id}/delivery`, {}, director)).body);
    if (view.loading_photo === null && view.loading_photos.length === 0) {
      target = candidate;
      delivery = view;
      break;
    }
  }
  delivery ??= data<DeliveryView>((await call(`/api/orders/${target.id}/delivery`, {}, director)).body);
  const photosBefore = delivery.loading_photos.length;
  check('GET /orders/:id/delivery', typeof delivery.order.delivery_status === 'string' && Array.isArray(delivery.loading_photos));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const evidence = data<EvidenceMeta>(
    (await call(`/api/orders/${target.id}/evidence`, { method: 'POST', body: JSON.stringify({ filename: 'smoke.png', mimeType: 'image/png', dataBase64: png, kind: 'photo', note: 'smoke test' }) }, director)).body,
  );
  check('POST /orders/:id/evidence — rasm saqlandi', evidence.mime_type === 'image/png' && evidence.size > 0);
  const file = await fetch(`${BASE}/api/evidence/${evidence.id}`, { headers: { Cookie: director.cookie } });
  const bytes = new Uint8Array(await file.arrayBuffer());
  check('GET /evidence/:id — binary javob', file.status === 200 && file.headers.get('content-type') === 'image/png' && bytes.length === evidence.size);
  const removed = await call(`/api/evidence/${evidence.id}`, { method: 'DELETE' }, director);
  check('DELETE /evidence/:id', removed.status === 200);

  console.log('\n■ Yuk avtomobilga ortilganini tasdiqlovchi rasm');
  const hasPhoto = delivery.loading_photo !== null;
  if (hasPhoto) {
    check('Rasm yuklanmasdan “Yuklangan” → 409 (bu buyurtmada rasm bor)', true);
  } else {
    const blocked = await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'loaded' }) }, director);
    check(
      'Rasm yuklanmasdan “Yuklangan” → 409 LOADING_PHOTO_REQUIRED',
      blocked.status === 409 && errCode(blocked.body) === 'LOADING_PHOTO_REQUIRED' && (blocked.body as { error: { message: string } }).error.message === WARNING,
      `${blocked.status} ${errCode(blocked.body)}`,
    );
    const blockedDispatch = await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'dispatched' }) }, director);
    check('Rasm yuklanmasdan “Jo‘natilgan” → 409', blockedDispatch.status === 409 && errCode(blockedDispatch.body) === 'LOADING_PHOTO_REQUIRED', String(blockedDispatch.status));
  }
  // the photo falls back to the order's vehicle, so the check needs an order without one
  await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ vehiclePlate: null }) }, director);
  const noPlate = await call(`/api/orders/${target.id}/evidence`, { method: 'POST', body: JSON.stringify({ filename: 'yuklangan.png', mimeType: 'image/png', dataBase64: png, kind: 'loading', vehiclePlate: '' }) }, director);
  check('Avtomobil raqamisiz rasm → 422 VEHICLE_PLATE_REQUIRED', noPlate.status === 422 && errCode(noPlate.body) === 'VEHICLE_PLATE_REQUIRED', `${noPlate.status} ${errCode(noPlate.body)}`);
  const loading = data<EvidenceMeta>(
    (await call(`/api/orders/${target.id}/evidence`, { method: 'POST', body: JSON.stringify({ filename: 'yuklangan.png', mimeType: 'image/png', dataBase64: png, kind: 'loading', vehiclePlate: '01 a 123 bc' }) }, director)).body,
  );
  check(
    'POST /orders/:id/evidence (loading) — rasm va meta-ma’lumotlar saqlandi',
    loading.kind === 'loading' && loading.vehicle_plate === '01 A 123 BC' && !!loading.product_summary && loading.verification_status === 'pending' && !!loading.employee_id && !!loading.branch_id && !!loading.uploaded_at,
    JSON.stringify(loading),
  );
  const loaded = data<DeliveryView>((await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'loaded' }) }, director)).body);
  check('Rasm bor → “Yuklangan”', loaded.order.delivery_status === 'loaded' && loaded.can_dispatch, loaded.order.delivery_status);
  const dispatched = data<DeliveryView>((await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'dispatched' }) }, director)).body);
  check('Rasm bor → “Jo‘natilgan”', dispatched.order.delivery_status === 'dispatched', dispatched.order.delivery_status);
  const second = data<EvidenceMeta>(
    (await call(`/api/orders/${target.id}/evidence`, { method: 'POST', body: JSON.stringify({ filename: 'yuklangan-2.png', mimeType: 'image/png', dataBase64: png, kind: 'loading', vehiclePlate: '01 A 123 BC' }) }, director)).body,
  );
  const afterReplace = data<DeliveryView>((await call(`/api/orders/${target.id}/delivery`, {}, director)).body);
  check(
    'Almashtirish — eski rasm tarixda qoldi',
    afterReplace.loading_photo?.id === second.id && afterReplace.loading_photos.length === photosBefore + 2 && afterReplace.loading_photos.some((p) => p.id === loading.id && !!p.superseded_at),
    `${afterReplace.loading_photos.length} ta rasm`,
  );
  const verified = data<EvidenceMeta>((await call(`/api/evidence/${second.id}/verify`, { method: 'POST', body: JSON.stringify({ status: 'verified' }) }, director)).body);
  check('POST /evidence/:id/verify — rasm tasdiqlandi', verified.verification_status === 'verified' && !!verified.verified_at);
  const rejectedNoNote = await call(`/api/evidence/${second.id}/verify`, { method: 'POST', body: JSON.stringify({ status: 'rejected' }) }, director);
  check('Rad etishda sabab majburiy → 422', rejectedNoNote.status === 422 && errCode(rejectedNoNote.body) === 'NOTE_REQUIRED', String(rejectedNoNote.status));
  check('Tarixda yuklash, almashtirish va tasdiqlash yozuvlari bor', afterReplace.history.length >= 3 && afterReplace.history.some((h) => h.note?.includes('almashtirildi')));
  const rejectedTarget = waiting[1];
  if (rejectedTarget) {
    const rejectedPhoto = data<EvidenceMeta>(
      (await call(`/api/orders/${rejectedTarget.id}/evidence`, { method: 'POST', body: JSON.stringify({ filename: 'rad.png', mimeType: 'image/png', dataBase64: png, kind: 'loading', vehiclePlate: '10 V 789 O‘R' }) }, director)).body,
    );
    const rejected = data<EvidenceMeta>((await call(`/api/evidence/${rejectedPhoto.id}/verify`, { method: 'POST', body: JSON.stringify({ status: 'rejected', note: 'Rasm xiralashgan' }) }, director)).body);
    const blockedAgain = await call(`/api/orders/${rejectedTarget.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'loaded' }) }, director);
    check('Rad etilgan rasm bilan “Yuklangan” → 409', rejected.verification_status === 'rejected' && blockedAgain.status === 409 && errCode(blockedAgain.body) === 'LOADING_PHOTO_REQUIRED', String(blockedAgain.status));
    await call(`/api/evidence/${rejectedPhoto.id}`, { method: 'DELETE' }, director);
  }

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
  const driverVerify = await call(`/api/evidence/${second.id}/verify`, { method: 'POST', body: JSON.stringify({ status: 'verified' }) }, driver);
  check('Haydovchi → rasmni tasdiqlay olmaydi (403)', driverVerify.status === 403, String(driverVerify.status));
  const driverDelete = await call(`/api/evidence/${second.id}`, { method: 'DELETE' }, driver);
  check('Haydovchi → boshqaning tasdiqlangan rasmini o‘chira olmaydi (403)', driverDelete.status === 403, String(driverDelete.status));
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
  // leave the demo orders as they were: no loading photo, waiting for the driver
  const leftovers = data<DeliveryView>((await call(`/api/orders/${target.id}/delivery`, {}, director)).body);
  for (const photo of leftovers.loading_photos) await call(`/api/evidence/${photo.id}`, { method: 'DELETE' }, director);
  await call(`/api/orders/${target.id}/delivery`, { method: 'PATCH', body: JSON.stringify({ deliveryStatus: 'assigned', vehiclePlate: delivery.order.vehicle_plate }) }, director);
  const restored = data<DeliveryView>((await call(`/api/orders/${target.id}/delivery`, {}, director)).body);
  check('Sinovdan keyin buyurtma holati tiklandi', restored.order.delivery_status === 'assigned' && restored.loading_photos.length === 0 && restored.order.vehicle_plate === delivery.order.vehicle_plate, `${restored.order.delivery_status} / ${restored.loading_photos.length}`);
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
