/**
 * Authentication routes: login, logout, registration, company switching.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '@/lib/core/errors';
import { hashPassword, validatePasswordStrength, verifyPassword } from '@/lib/auth/password';
import { isRole } from '@/lib/auth/permissions';
import { createSession, destroySession, getSessionInfo, LOGGED_OUT_COOKIE, SESSION_COOKIE, SESSION_DAYS, signSessionToken } from '@/lib/auth/session';
import { createCompany } from '@/lib/services/settings';
import type { PublicApiHandler, PublicRouteTable, RouteTable } from '@/lib/api/http';

const loginSchema = z.object({ email: z.string().email('Email noto‘g‘ri'), password: z.string().min(1, 'Parolni kiriting') });
const registerSchema = z.object({
  fullName: z.string().min(2, 'Ism-sharifni kiriting'),
  email: z.string().email('Email noto‘g‘ri'),
  password: z.string().min(8, 'Parol kamida 8 ta belgi'),
  companyName: z.string().min(2, 'Kompaniya nomini kiriting'),
  stir: z.string().optional(),
  phone: z.string().optional(),
});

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
};

const login: PublicApiHandler = async ({ req, body }) => {
      const input = loginSchema.parse(body);
      const db = getDb();
      const user = db
        .prepare('SELECT id, email, password_hash, full_name, is_active FROM users WHERE lower(email) = lower(?)')
        .get(input.email) as { id: string; email: string; password_hash: string; full_name: string; is_active: number } | undefined;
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

      const session = createSession(user.id, membership.company_id, isRole(membership.role) ? membership.role : 'employee', {
        userAgent: req.headers.get('user-agent'),
        ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      });
      return withSession(NextResponse.json({ data: { ok: true, companyId: membership.company_id } }), await session.token, req);
    };

const logout: PublicApiHandler = async () => {
      const info = await getSessionInfo();
      if (info && info.sessionId !== 'demo') destroySession(info.sessionId);
      const res = NextResponse.json({ data: { ok: true } });
      res.cookies.delete(SESSION_COOKIE);
      res.cookies.set(LOGGED_OUT_COOKIE, '1', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
      return res;
    };

const register: PublicApiHandler = async ({ req, body }) => {
      const input = registerSchema.parse(body);
      const weak = validatePasswordStrength(input.password);
      if (weak) throw badRequest(weak, 'WEAK_PASSWORD');
      const db = getDb();
      const exists = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(input.email);
      if (exists) throw conflict('Bu email allaqachon ro‘yxatdan o‘tgan', 'EMAIL_TAKEN');

      const userId = newId('usr');
      const now = nowISO();
      db.transaction(() => {
        db.prepare(
          'INSERT INTO users (id, email, password_hash, full_name, phone, is_active, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)',
        ).run(userId, input.email.toLowerCase(), hashPassword(input.password), input.fullName.trim(), input.phone ?? null, now, now);
        const company = createCompany(db, {
          name: input.companyName.trim(),
          stir: input.stir?.trim() || null,
          director: input.fullName.trim(),
          isDemo: false,
        });
        db.prepare('INSERT INTO memberships (id, user_id, company_id, role, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
          newId('mem'), userId, company.id, 'director', now,
        );
      })();

      const session = createSession(userId, (db.prepare('SELECT company_id FROM memberships WHERE user_id = ? LIMIT 1').get(userId) as { company_id: string }).company_id, 'director', {
        userAgent: req.headers.get('user-agent'),
      });
      return withSession(NextResponse.json({ data: { ok: true } }), await session.token, req);
    };

/** Routes that must work without a session (the dispatcher skips RBAC for these). */
export const publicAuthRoutes: PublicRouteTable = {
  'POST /auth/login': login,
  'POST /auth/logout': logout,
  'POST /auth/register': register,
};
