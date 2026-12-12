/**
 * Authentication routes: login, logout, registration, email verification,
 * password recovery and company switching.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from '@/lib/core/errors';
import { hashPassword, validatePasswordStrength, verifyPassword } from '@/lib/auth/password';
import { isRole } from '@/lib/auth/permissions';
import {
  createSession, destroySession, getSessionInfo, LOGGED_OUT_COOKIE, SESSION_COOKIE, SESSION_DAYS, signSessionToken,
} from '@/lib/auth/session';
import {
  consumeEmailVerification, consumePasswordReset, createEmailVerification, createPasswordReset, emailPreviewEnabled,
  passwordResetMail, sendMail, verificationMail,
} from '@/lib/auth/mailer';
import { checkRateLimit, pruneRateLimits, resetRateLimit } from '@/lib/auth/rate-limit';
import { createCompany } from '@/lib/services/settings';
import { clearSandbox } from '@/lib/demo/sandbox';
import type { PublicApiHandler, PublicRouteTable, RouteTable } from '@/lib/api/http';

const loginSchema = z.object({ email: z.string().email('Email noto‘g‘ri'), password: z.string().min(1, 'Parolni kiriting') });
const registerSchema = z
  .object({
    fullName: z.string().min(2, 'Ism-sharifni kiriting'),
    email: z.string().email('Email noto‘g‘ri'),
    password: z.string().min(8, 'Parol kamida 8 ta belgi'),
    confirmPassword: z.string().min(1, 'Parolni tasdiqlang'),
    companyName: z.string().min(2, 'Kompaniya nomini kiriting'),
    stir: z.string().optional(),
    phone: z.string().optional(),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'Parollar mos kelmadi' });
const forgotSchema = z.object({ email: z.string().email('Email noto‘g‘ri') });
const resetSchema = z
  .object({ token: z.string().min(10, 'Havola yaroqsiz'), password: z.string().min(8, 'Parol kamida 8 ta belgi'), confirmPassword: z.string().min(1, 'Parolni tasdiqlang') })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'Parollar mos kelmadi' });
const changeSchema = z
  .object({ currentPassword: z.string().min(1, 'Joriy parolni kiriting'), newPassword: z.string().min(8, 'Yangi parol kamida 8 ta belgi'), confirmPassword: z.string().min(1, 'Parolni tasdiqlang') })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Parollar mos kelmadi' });

const WINDOW_MS = 15 * 60 * 1000;

function withSession(res: NextResponse, token: string, req: NextRequest): NextResponse {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https',
    path: '/',
    maxAge: 60 * 60 * 24 * SESSION_DAYS,
  });
  res.cookies.delete(LOGGED_OUT_COOKIE);
  return res;
}

function appOrigin(req: NextRequest): string {
  return (process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, '');
}

function clientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

function guard(key: string, limit: number): void {
  pruneRateLimits();
  const { allowed, retryAfter } = checkRateLimit(key, limit, WINDOW_MS);
  if (!allowed) throw new AppError('RATE_LIMITED', `Juda ko‘p urinish. ${retryAfter} soniyadan so‘ng qayta urinib ko‘ring`, 429);
}

async function sendVerification(req: NextRequest, user: { id: string; email: string; full_name: string }): Promise<string | null> {
  const db = getDb();
  const { token } = createEmailVerification(db, user.id);
  const link = `${appOrigin(req)}/verify-email?token=${token}`;
  const mail = verificationMail(user.full_name, link);
  await sendMail({ to: user.email, subject: mail.subject, body: mail.body, kind: 'verify_email' });
  return emailPreviewEnabled() ? link : null;
}

export const authRoutes: RouteTable = {
  'POST /auth/company': {
    handler: async ({ info, body, req }) => {
      const companyId = String(body.companyId ?? '');
      const membership = info.companies.find((c) => c.id === companyId);
      if (!membership) throw notFound('Kompaniya topilmadi yoki ruxsat yo‘q', 'NO_MEMBERSHIP');
      const db = getDb();
      let token: string;
      if (info.sessionId === 'demo') {
        token = await signSessionToken({ sid: 'demo', uid: info.user.id, cid: companyId, role: membership.role });
      } else {
        db.prepare('UPDATE sessions SET company_id = ? WHERE id = ?').run(companyId, info.sessionId);
        token = await signSessionToken({ sid: info.sessionId, uid: info.user.id, cid: companyId, role: membership.role });
      }
      return withSession(NextResponse.json({ data: { ok: true, companyId } }), token, req);
    },
  },

  'GET /auth/me': {
    handler: ({ info }) => info,
  },

  'POST /auth/resend-verification': {
    noAudit: true,
    handler: async ({ info, req }) => {
      if (info.emailVerified) return { ok: true, alreadyVerified: true };
      const db = getDb();
      const user = db.prepare('SELECT id, email, full_name FROM users WHERE id=?').get(info.user.id) as { id: string; email: string; full_name: string } | undefined;
      if (!user) throw notFound('Foydalanuvchi topilmadi');
      const previewUrl = await sendVerification(req, user);
      return { ok: true, alreadyVerified: false, previewUrl };
    },
  },

  'POST /auth/change-password': {
    handler: ({ db, info, body }) => {
      const input = changeSchema.parse(body);
      const user = db.prepare('SELECT id, password_hash FROM users WHERE id=?').get(info.user.id) as { id: string; password_hash: string } | undefined;
      if (!user || !verifyPassword(input.currentPassword, user.password_hash)) throw unauthorized('Joriy parol noto‘g‘ri', 'INVALID_PASSWORD');
      const weak = validatePasswordStrength(input.newPassword);
      if (weak) throw badRequest(weak, 'WEAK_PASSWORD');
      db.prepare('UPDATE users SET password_hash=?, updated_at=? WHERE id=?').run(hashPassword(input.newPassword), nowISO(), user.id);
      // every other session of this user is invalidated
      db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(user.id, info.sessionId);
      return { ok: true };
    },
  },
};

const login: PublicApiHandler = async ({ req, body }) => {
  const input = loginSchema.parse(body);
  const ip = clientIp(req);
  const key = `login:${ip}:${input.email.toLowerCase()}`;
  guard(key, 10);
  const db = getDb();
  const user = db
    .prepare('SELECT id, email, password_hash, full_name, is_active, email_verified_at FROM users WHERE lower(email) = lower(?)')
    .get(input.email) as { id: string; email: string; password_hash: string; full_name: string; is_active: number; email_verified_at: string | null } | undefined;
  if (!user || !verifyPassword(input.password, user.password_hash)) {
    throw unauthorized('Email yoki parol noto‘g‘ri', 'INVALID_CREDENTIALS');
  }
  if (!user.is_active) throw forbidden('Foydalanuvchi bloklangan', 'USER_INACTIVE');
  const membership = db
    .prepare(
      `SELECT m.company_id, m.role FROM memberships m JOIN companies c ON c.id = m.company_id
       WHERE m.user_id = ? AND m.is_active = 1 ORDER BY c.is_demo DESC, c.name LIMIT 1`,
    )
    .get(user.id) as { company_id: string; role: string } | undefined;
  if (!membership) throw forbidden('Foydalanuvchiga hech qanday kompaniya biriktirilmagan', 'NO_COMPANY');

  resetRateLimit(key);
  const role = isRole(membership.role) ? membership.role : 'employee';
  const isDemo = (db.prepare('SELECT is_demo FROM users WHERE id=?').get(user.id) as { is_demo: number }).is_demo === 1;
  // A demo account gets the same row-less session as the "Demo'ni ko‘rish"
  // button, so it is valid on every serverless instance and gets its own sandbox.
  const token = isDemo
    ? await signSessionToken({ sid: 'demo', uid: user.id, cid: membership.company_id, role })
    : await createSession(user.id, membership.company_id, role, {
        userAgent: req.headers.get('user-agent'),
        ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      }).token;
  return withSession(
    NextResponse.json({ data: { ok: true, companyId: membership.company_id, emailVerified: user.email_verified_at !== null } }),
    token,
    req,
  );
};

const logout: PublicApiHandler = async () => {
  const info = await getSessionInfo();
  if (info && info.sessionId !== 'demo') destroySession(info.sessionId);
  const res = NextResponse.json({ data: { ok: true } });
  res.cookies.delete(SESSION_COOKIE);
  clearSandbox(res);
  res.cookies.set(LOGGED_OUT_COOKIE, '1', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
  return res;
};

const register: PublicApiHandler = async ({ req, body }) => {
  const input = registerSchema.parse(body);
  guard(`register:${clientIp(req)}`, 8);
  const weak = validatePasswordStrength(input.password);
  if (weak) throw badRequest(weak, 'WEAK_PASSWORD');
  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(input.email);
  if (exists) throw conflict('Bu email allaqachon ro‘yxatdan o‘tgan', 'EMAIL_TAKEN');

  const userId = newId('usr');
  const now = nowISO();
  const company = db.transaction(() => {
    db.prepare(
      'INSERT INTO users (id, email, password_hash, full_name, phone, is_active, is_demo, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, ?, ?)',
    ).run(userId, input.email.toLowerCase(), hashPassword(input.password), input.fullName.trim(), input.phone ?? null, now, now);
    const created = createCompany(db, {
      name: input.companyName.trim(),
      stir: input.stir?.trim() || null,
      director: input.fullName.trim(),
      isDemo: false,
    });
    db.prepare('INSERT INTO memberships (id, user_id, company_id, role, branch_id, job_title, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(
      newId('mem'), userId, created.id, 'director', created.branchId, 'Direktor', now,
    );
    return created;
  })();

  const session = createSession(userId, company.id, 'director', { userAgent: req.headers.get('user-agent'), ip: clientIp(req) });
  const previewUrl = await sendVerification(req, { id: userId, email: input.email.toLowerCase(), full_name: input.fullName.trim() });
  return withSession(
    NextResponse.json({ data: { ok: true, companyId: company.id, verificationRequired: true, previewUrl } }),
    await session.token,
    req,
  );
};

const verifyEmail: PublicApiHandler = async ({ body }) => {
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!token) throw badRequest('Tasdiqlash havolasi yaroqsiz', 'INVALID_TOKEN');
  const userId = consumeEmailVerification(getDb(), token);
  if (!userId) throw badRequest('Havola yaroqsiz yoki muddati tugagan', 'INVALID_TOKEN');
  return { ok: true };
};

const forgotPassword: PublicApiHandler = async ({ req, body }) => {
  const input = forgotSchema.parse(body);
  guard(`forgot:${clientIp(req)}`, 6);
  const db = getDb();
  const user = db
    .prepare('SELECT id, email, full_name, is_active FROM users WHERE lower(email) = lower(?)')
    .get(input.email) as { id: string; email: string; full_name: string; is_active: number } | undefined;
  let previewUrl: string | null = null;
  if (user && user.is_active) {
    const { token } = createPasswordReset(db, user.id);
    const link = `${appOrigin(req)}/reset-password?token=${token}`;
    const mail = passwordResetMail(user.full_name, link);
    await sendMail({ to: user.email, subject: mail.subject, body: mail.body, kind: 'password_reset' });
    previewUrl = emailPreviewEnabled() ? link : null;
  }
  // the same answer for unknown addresses: the endpoint never reveals who has an account
  return { ok: true, previewUrl };
};

const resetPassword: PublicApiHandler = async ({ req, body }) => {
  const input = resetSchema.parse(body);
  guard(`reset:${clientIp(req)}`, 10);
  const weak = validatePasswordStrength(input.password);
  if (weak) throw badRequest(weak, 'WEAK_PASSWORD');
  const db = getDb();
  const userId = consumePasswordReset(db, input.token.trim());
  if (!userId) throw badRequest('Havola yaroqsiz yoki muddati tugagan', 'INVALID_TOKEN');
  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash=?, email_verified_at=COALESCE(email_verified_at, ?), updated_at=? WHERE id=?').run(
      hashPassword(input.password), nowISO(), nowISO(), userId,
    );
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  })();
  return { ok: true };
};

/** Routes that must work without a session (the dispatcher skips RBAC for these). */
export const publicAuthRoutes: PublicRouteTable = {
  'POST /auth/login': login,
  'POST /auth/logout': logout,
  'POST /auth/register': register,
  'POST /auth/verify-email': verifyEmail,
  'POST /auth/forgot-password': forgotPassword,
  'POST /auth/reset-password': resetPassword,
};
