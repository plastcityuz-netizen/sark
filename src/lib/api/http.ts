/**
 * Tiny API layer: a table of `METHOD /path/:param` patterns mapped to
 * handlers. The dispatcher resolves the session, enforces the route's
 * permission (RBAC), parses the JSON body, converts `AppError`s into precise
 * HTTP responses and writes an audit record for every mutation.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { getDb, type DB } from '@/lib/db';
import { AppError, forbidden, notFound } from '@/lib/core/errors';
import { ctxFrom, getSessionInfo } from '@/lib/auth/session';
import { logAudit } from '@/lib/services/settings';
import { attachSandbox, encodeIds, markSandboxApplied, readSandboxCookie, sandboxEntry, sandboxFullError } from '@/lib/demo/sandbox';
import { captureIds } from '@/lib/core/ids';
import type { Ctx, SessionInfo } from '@/lib/types';

export interface ApiContext {
  req: NextRequest;
  db: DB;
  info: SessionInfo;
  ctx: Ctx;
  /** Path parameters captured from `:name` segments. */
  params: Record<string, string>;
  query: URLSearchParams;
  /** Parsed JSON body (empty object when there is none). */
  body: Record<string, unknown>;
}

export type ApiHandler = (c: ApiContext) => unknown | Promise<unknown>;

export interface RouteDef {
  /** Permission required to call the route (omit for routes open to any signed-in user). */
  permission?: string;
  /** Skip the audit log for this mutation (auth routes, reads that mutate caches…). */
  noAudit?: boolean;
  handler: ApiHandler;
}

export type RouteTable = Record<string, RouteDef>;

/** Context of a route that must be reachable without a session (login, register, logout). */
export interface PublicApiContext {
  req: NextRequest;
  body: Record<string, unknown>;
}
export type PublicApiHandler = (c: PublicApiContext) => unknown | Promise<unknown>;
export type PublicRouteTable = Record<string, PublicApiHandler>;

export async function readJsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') return {};
  const type = req.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return {};
  const text = await req.text();
  return text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/**
 * Runs a public route when the request targets one; returns `null` otherwise so
 * the caller can continue with the session-protected table.
 */
export async function dispatchPublic(table: PublicRouteTable, req: NextRequest, segments: string[]): Promise<NextResponse | null> {
  const handler = table[`${req.method.toUpperCase()} /${segments.join('/')}`];
  if (!handler) return null;
  try {
    const body = await readJsonBody(req);
    const result = await handler({ req, body });
    return result instanceof NextResponse ? result : NextResponse.json({ data: result ?? null });
  } catch (err) {
    return errorResponse(err);
  }
}

interface Match {
  key: string;
  def: RouteDef;
  params: Record<string, string>;
  score: number;
}

/** Finds the best matching route: literal segments win over `:params`. */
export function matchRoute(table: RouteTable, method: string, segments: string[]): Match | null {
  let best: Match | null = null;
  for (const [key, def] of Object.entries(table)) {
    const space = key.indexOf(' ');
    const m = key.slice(0, space);
    if (m !== method) continue;
    const pattern = key.slice(space + 1).split('/').filter(Boolean);
    if (pattern.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let score = 0;
    let ok = true;
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i].startsWith(':')) {
        if (!segments[i]) {
          ok = false;
          break;
        }
        params[pattern[i].slice(1)] = decodeURIComponent(segments[i]);
      } else if (pattern[i] === segments[i]) {
        score += 2;
      } else {
        ok = false;
        break;
      }
    }
    if (ok && (!best || score > best.score)) best = { key, def, params, score };
  }
  return best;
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json({ error: { code: err.code, message: err.message, details: err.details } }, { status: err.status });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const path = first ? first.path.join('.') : '';
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: `${path ? `${path}: ` : ''}${first?.message ?? 'Ma’lumotlar noto‘g‘ri'}`, details: err.issues } },
      { status: 422 },
    );
  }
  const message = err instanceof Error ? err.message : 'Server xatosi';
  console.error('[api]', err);
  return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message } }, { status: 500 });
}

export async function dispatch(table: RouteTable, req: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = req.method.toUpperCase();
  const match = matchRoute(table, method, segments);
  if (!match) {
    const path = `/api/${segments.join('/')}`;
    return errorResponse(notFound(`${method} ${path} topilmadi`, 'ROUTE_NOT_FOUND'));
  }

  try {
    const info = await getSessionInfo();
    if (!info) return errorResponse(new AppError('UNAUTHORIZED', 'Avtorizatsiya talab qilinadi', 401));
    if (match.def.permission && !info.permissions.includes(match.def.permission)) {
      return errorResponse(forbidden(`Ruxsat etilmagan: ${match.def.permission}`, 'FORBIDDEN'));
    }

    const body = await readJsonBody(req);

    const db = getDb();
    const ctx = ctxFrom(info);
    // demo sandbox: accepted changes are recorded so every instance can replay them
    const entry = info.sessionId === 'demo' ? sandboxEntry(method, segments, body, info.company.id) : null;
    const log = entry ? await readSandboxCookie() : null;
    if (entry) {
      const full = sandboxFullError(log, info.user.id, entry);
      if (full) return errorResponse(full);
    }
    const context = { req, db, info, ctx, params: match.params, query: req.nextUrl.searchParams, body };
    // A recorded demo change also stores the identifiers it generated, so every
    // instance creates the same records under the same ids. The AI stream is
    // left out: it finishes after the response has started.
    const captured = entry && match.key !== 'POST /ai/stream' ? await captureIds(() => match.def.handler(context)) : null;
    const result = captured ? captured.result : await match.def.handler(context);
    if (entry) {
      markSandboxApplied(db, entry.i);
      if (captured) entry.d = encodeIds(captured.ids);
    }

    if (method !== 'GET' && !match.def.noAudit) {
      const pattern = match.key.slice(match.key.indexOf(' ') + 1);
      const resource = pattern.split('/').filter((s) => !s.startsWith(':'))[0] ?? 'api';
      logAudit(db, {
        companyId: info.company.id,
        userId: info.user.id,
        action: `${method} ${pattern}`,
        entityType: resource,
        entityId: match.params.id ?? null,
        details: { path: `/api/${segments.join('/')}`, params: match.params },
        ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      });
    }

    const res = result instanceof NextResponse ? result : NextResponse.json({ data: result ?? null });
    if (entry) {
      attachSandbox(res, log, info.user.id, entry, req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https');
    }
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

/* ── small parsing helpers shared by the route table ── */

export const q = {
  str: (query: URLSearchParams, key: string, fallback = ''): string => query.get(key)?.trim() || fallback,
  num: (query: URLSearchParams, key: string, fallback = 0): number => {
    const v = Number(query.get(key));
    return Number.isFinite(v) ? v : fallback;
  },
  bool: (query: URLSearchParams, key: string): boolean => {
    const v = query.get(key);
    return v === '1' || v === 'true';
  },
};

export const b = {
  str: (v: unknown, fallback = ''): string => (typeof v === 'string' ? v.trim() : v == null ? fallback : String(v).trim()),
  num: (v: unknown, fallback = 0): number => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : fallback;
  },
  bool: (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : v === undefined ? fallback : v === 'true' || v === 1),
};
