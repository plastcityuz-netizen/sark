/**
 * Session layer: a signed JWT (jose) in an http-only cookie that points at a
 * row in the `sessions` table. Every request resolves the session to a
 * `SessionInfo` (user + active company + role + effective permissions), so
 * the service layer always receives a fully formed, tenant-scoped `Ctx`.
 */
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { getDb, type DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { addDays, nowISO } from '@/lib/core/dates';
import { forbidden, unauthorized } from '@/lib/core/errors';
import { effectivePermissions, isRole } from '@/lib/auth/permissions';
import { applySandbox, sandboxLogFromCookies } from '@/lib/demo/sandbox';
import type { CompanyRow, Ctx, Role, SessionInfo } from '@/lib/types';

export const SESSION_COOKIE = 'balans_session';
export const LOGGED_OUT_COOKIE = 'balans_logged_out';
export const SESSION_DAYS = 7;

export function getSecret(): Uint8Array {
  return new TextEncoder().encode(process.env.AUTH_SECRET || 'balans-ai-development-secret-key-2026');
}

export interface SessionToken {
  sid: string;
  uid: string;
  cid: string;
  role: Role;
}

export async function signSessionToken(payload: SessionToken, days = SESSION_DAYS): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${days}d`)
    .sign(getSecret());
}

export async function verifySessionToken(token: string): Promise<SessionToken | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    if (typeof payload.sid !== 'string' || typeof payload.uid !== 'string' || typeof payload.cid !== 'string') return null;
    return { sid: payload.sid, uid: payload.uid, cid: payload.cid, role: isRole(payload.role) ? payload.role : 'employee' };
  } catch {
    return null;
  }
}

/** Creates a session row and returns the token to store in the cookie. */
export function createSession(userId: string, companyId: string, role: Role, meta: { userAgent?: string | null; ip?: string | null } = {}): { token: Promise<string>; sessionId: string; expiresAt: string } {
  const db = getDb();
  const sessionId = newId('ses');
  const expiresAt = `${addDays(nowISO().slice(0, 10), SESSION_DAYS)}T23:59:59.000Z`;
  db.prepare('INSERT INTO sessions (id, user_id, company_id, expires_at, created_at, last_seen_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    sessionId, userId, companyId, expiresAt, nowISO(), nowISO(), meta.userAgent ?? null, meta.ip ?? null,
  );
  db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(nowISO(), userId);
  return { token: signSessionToken({ sid: sessionId, uid: userId, cid: companyId, role }), sessionId, expiresAt };
}

export function destroySession(sessionId: string): void {
  getDb().prepare('DELETE FROM sessions WHERE id=?').run(sessionId);
}

interface SessionRow {
  sid: string; expires_at: string; uid: string; email: string; full_name: string; phone: string | null; is_demo: number; is_active: number;
  email_verified_at: string | null; role: string; company_id: string; branch_id: string | null; department_id: string | null; job_title: string | null;
}

/** Demo sessions are issued without a row in `sessions` (see `src/app/demo/route.ts`). */
const DEMO_SELECT = `
  SELECT 'demo' AS sid, '2999-12-31T23:59:59.000Z' AS expires_at, u.id AS uid, u.email, u.full_name, u.phone, u.is_demo, u.is_active,
         u.email_verified_at, m.role, m.company_id, m.branch_id, m.department_id, m.job_title
  FROM users u JOIN memberships m ON m.user_id = u.id
  WHERE u.id = ? AND m.company_id = ? AND m.is_active = 1 AND u.is_demo = 1`;

function buildSessionInfo(db: DB, row: SessionRow): SessionInfo | null {
  if (!row.is_active || row.expires_at < nowISO()) return null;
  const company = db.prepare('SELECT * FROM companies WHERE id=?').get(row.company_id) as CompanyRow | undefined;
  if (!company) return null;

  const companies = db
    .prepare(
      `SELECT c.id, c.name, m.role, c.is_demo FROM memberships m
       JOIN companies c ON c.id = m.company_id
       WHERE m.user_id = ? AND m.is_active = 1 ORDER BY c.name`,
    )
    .all(row.uid) as Array<{ id: string; name: string; role: Role; is_demo: number }>;
  if (!companies.some((c) => c.id === company.id)) return null;

  const overrides = db
    .prepare('SELECT permission, allowed FROM role_permissions WHERE company_id=? AND role=?')
    .all(company.id, row.role) as Array<{ permission: string; allowed: number }>;
  const role = isRole(row.role) ? row.role : 'employee';
  const permissions = effectivePermissions(role, overrides);
  const employee = db
    .prepare('SELECT id FROM employees WHERE company_id=? AND user_id=? LIMIT 1')
    .get(company.id, row.uid) as { id: string } | undefined;

  // keep the session alive / record activity (cheap, best-effort)
  if (row.sid !== 'demo') db.prepare('UPDATE sessions SET last_seen_at=? WHERE id=?').run(nowISO(), row.sid);

  return {
    sessionId: row.sid,
    user: { id: row.uid, email: row.email, fullName: row.full_name, phone: row.phone, isDemo: row.is_demo === 1 },
    company,
    companies: companies.map((c) => ({ id: c.id, name: c.name, role: c.role, isDemo: c.is_demo === 1 })),
    role,
    permissions,
    employeeId: employee?.id ?? null,
    branchId: row.branch_id,
    departmentId: row.department_id,
    jobTitle: row.job_title,
    emailVerified: row.email_verified_at !== null || row.is_demo === 1,
  };
}

/**
 * Resolves a demo user in one of the demo companies. Used to replay the
 * visitor's sandbox entries in the company each of them was made in.
 */
export function resolveDemoSession(db: DB, userId: string, companyId: string): SessionInfo | null {
  const row = db.prepare(DEMO_SELECT).get(userId, companyId) as SessionRow | undefined;
  return row ? buildSessionInfo(db, row) : null;
}

/** Reads the session cookie and resolves it against the database. */
export async function getSessionInfo(): Promise<SessionInfo | null> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const token = await verifySessionToken(raw);
  if (!token) return null;
  const db = getDb();

  const row = (
    token.sid === 'demo'
      ? db.prepare(DEMO_SELECT).get(token.uid, token.cid)
      : db
          .prepare(
            `SELECT s.id AS sid, s.expires_at, u.id AS uid, u.email, u.full_name, u.phone, u.is_demo, u.is_active,
                    u.email_verified_at, m.role, m.company_id, m.branch_id, m.department_id, m.job_title
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             JOIN memberships m ON m.user_id = u.id AND m.company_id = s.company_id
             WHERE s.id = ? AND m.is_active = 1`,
          )
          .get(token.sid)
  ) as SessionRow | undefined;
  if (!row) return null;
  const info = buildSessionInfo(db, row);
  if (!info) return null;

  // A demo visitor's own changes are replayed before any page or API handler
  // reads the database, so every instance shows the same sandbox.
  if (info.sessionId === 'demo') {
    await applySandbox(db, info.user.id, sandboxLogFromCookies(jar.getAll()));
  }
  return info;
}

export async function requireSessionInfo(): Promise<SessionInfo> {
  const info = await getSessionInfo();
  if (!info) throw unauthorized('Sessiya topilmadi — qayta kiring');
  return info;
}

/** Builds the service-layer context; `isDemo` marks the built-in demo dataset. */
export function ctxFrom(info: SessionInfo): Ctx {
  return {
    companyId: info.company.id,
    userId: info.user.id,
    role: info.role,
    permissions: info.permissions,
    isDemo: info.company.is_demo === 1,
  };
}

/** Same as ctxFrom, but throws 403 when the permission is missing. */
export function ctxWith(info: SessionInfo, permission?: string): Ctx {
  if (permission && !info.permissions.includes(permission)) {
    throw forbidden(`Ruxsat etilmagan: ${permission}`, 'FORBIDDEN');
  }
  return ctxFrom(info);
}
