/**
 * Demo sandbox — a private working copy of the demo data for every visitor.
 *
 * On a serverless deployment each instance keeps its own SQLite file in the
 * temp directory: a record created on one instance is unknown to the next one,
 * so saving an invoice fails with "Mijoz topilmadi" and the detail pages 404.
 * Seeded records are identical everywhere (deterministic identifiers, see
 * `withSeedIds`), and the visitor's own changes travel with the request as a
 * short ordered log of the mutations that were accepted (cookies `fx_sbx_0…2`
 * and the chunk count `fx_sbx_n`). An instance replays the entries it has not
 * seen yet, once, and remembers them in `demo_sandbox_applied`. An entry also
 * carries the identifiers its request generated, so the replay creates the
 * same records under the same ids and a link to a new record resolves on every
 * instance. Reads and writes then behave as if the visitor had a private
 * database, and every flow — invoice, payment, product, customer, employee,
 * stock receipt/dispatch, approval — works end to end.
 *
 * The log only ever applies to the visitor's own demo session: entries carry
 * the company they were made in and are replayed with that demo user's
 * permissions for that company, never with anything taken from the cookie.
 */
import { deflateSync, inflateSync } from 'node:zlib';
import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import { tx, type DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { AppError } from '@/lib/core/errors';
import { matchRoute } from '@/lib/api/http';
import { ctxFrom, resolveDemoSession } from '@/lib/auth/session';
import { withForcedIds } from '@/lib/core/ids';
import { aiProviderStatus } from '@/lib/ai/engine';
import { geminiConfig } from '@/lib/ai/gemini';
import type { SessionInfo } from '@/lib/types';

export const SANDBOX_COOKIE_PREFIX = 'fx_sbx_';
/** Tiny cookie with the number of chunks in use, so a missing tail is never read as the whole log. */
export const SANDBOX_COUNT_COOKIE = `${SANDBOX_COOKIE_PREFIX}n`;
/** Number of cookies the log is split over and the maximum size of each value. */
export const SANDBOX_CHUNKS = 3;
export const SANDBOX_CHUNK_SIZE = 3600;
/** Hard limit on accepted changes; the cookie must stay far below the 16 KB header limit. */
export const SANDBOX_MAX_ENTRIES = 80;
/** Questions to the AI CFO are kept in the same log but have their own allowance. */
export const SANDBOX_MAX_QUESTIONS = 80;
const SANDBOX_MAX_TOTAL = SANDBOX_MAX_ENTRIES + SANDBOX_MAX_QUESTIONS;
const QUESTION_PATHS = new Set(['/ai/ask', '/ai/stream']);
/** A cookie is untrusted input: never decompress more than this. */
const MAX_LOG_BYTES = 400_000;

export interface SandboxEntry {
  /** Idempotency key: an entry is applied at most once per instance. */
  i: string;
  /** Company the change was made in. */
  c: string;
  m: string;
  p: string;
  b: Record<string, unknown>;
  /** Identifiers the request generated, packed (see `encodeIds`). */
  d?: string;
}

export interface SandboxLog {
  /** Demo user the sandbox belongs to. */
  u: string;
  e: SandboxEntry[];
}

const METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** Mutations that are never recorded: model calls, file uploads, payments, session changes. */
const NOT_RECORDED = [
  /^\/auth(\/|$)/,
  /^\/ai\/(transcribe|tts)$/,
  /^\/subscription(\/|$)/,
  /^\/evidence(\/|$)/,
  /^\/orders\/[^/]+\/evidence$/,
  /^\/documents\/[^/]+\/attachments$/,
  /^\/stock\/(operations|counts)\/[^/]+\/documents$/,
];

function isEntry(v: unknown): v is SandboxEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.i === 'string' && e.i.length > 0 && e.i.length <= 40 &&
    typeof e.c === 'string' && e.c.length <= 64 &&
    typeof e.m === 'string' && METHODS.has(e.m) &&
    typeof e.p === 'string' && e.p.startsWith('/') && e.p.length <= 200 &&
    typeof e.b === 'object' && e.b !== null && !Array.isArray(e.b) &&
    (e.d === undefined || (typeof e.d === 'string' && e.d.length <= 8000))
  );
}

/**
 * Identifiers of one request, packed: per prefix the 20-hex suffixes as
 * base64url (`inv:q83vASNFZ4mKq83v.jl:…`). `undefined` when an identifier has
 * an unexpected shape — the replay then uses fresh identifiers.
 */
export function encodeIds(ids: Record<string, string[]>): string | undefined {
  const parts: string[] = [];
  for (const [prefix, list] of Object.entries(ids)) {
    if (!list.length || !/^[a-z]{1,12}$/.test(prefix)) return undefined;
    const suffixes = list.map((id) => (id.startsWith(`${prefix}_`) ? id.slice(prefix.length + 1) : ''));
    if (suffixes.some((suffix) => !/^[0-9a-f]{20}$/.test(suffix))) return undefined;
    parts.push(`${prefix}:${Buffer.from(suffixes.join(''), 'hex').toString('base64url')}`);
  }
  return parts.length ? parts.join('.') : undefined;
}

/** Unpacks what `encodeIds` wrote. Anything malformed yields no forced identifiers. */
export function decodeIds(text: string | undefined): Record<string, string[]> {
  if (!text || text.length > 8000) return {};
  const out: Record<string, string[]> = {};
  try {
    for (const part of text.split('.')) {
      const [prefix, packed] = part.split(':');
      if (!/^[a-z]{1,12}$/.test(prefix ?? '') || !packed) return {};
      const hex = Buffer.from(packed, 'base64url').toString('hex');
      if (!hex || hex.length % 20 !== 0) return {};
      out[prefix] = (hex.match(/.{20}/g) ?? []).map((suffix) => `${prefix}_${suffix}`);
    }
  } catch {
    return {};
  }
  return out;
}

function encode(log: SandboxLog): string {
  return deflateSync(Buffer.from(JSON.stringify(log), 'utf8')).toString('base64url');
}

function split(text: string): string[] {
  return Array.from({ length: SANDBOX_CHUNKS }, (_, i) => text.slice(i * SANDBOX_CHUNK_SIZE, (i + 1) * SANDBOX_CHUNK_SIZE));
}

/** Decodes the first `count` cookie values (in chunk order). Anything malformed is ignored. */
export function readSandboxLog(count: number, values: Array<string | undefined>): SandboxLog | null {
  if (!Number.isInteger(count) || count < 1 || count > SANDBOX_CHUNKS) return null;
  const text = values.slice(0, count).join('');
  if (!text || text.length > SANDBOX_CHUNKS * SANDBOX_CHUNK_SIZE) return null;
  try {
    const raw = inflateSync(Buffer.from(text, 'base64url'), { maxOutputLength: MAX_LOG_BYTES });
    const parsed = JSON.parse(raw.toString('utf8')) as SandboxLog;
    if (!parsed || typeof parsed.u !== 'string' || !Array.isArray(parsed.e)) return null;
    return { u: parsed.u, e: parsed.e.filter(isEntry).slice(0, SANDBOX_MAX_TOTAL) };
  } catch {
    return null;
  }
}

/**
 * Reads the log from the cookies of a request. The chunks are taken by name,
 * not by the order the browser sends them in (a chunk that is written again
 * moves to the end of that order), and only as many as the count cookie says.
 */
export function sandboxLogFromCookies(entries: Array<{ name: string; value: string }>): SandboxLog | null {
  const own = entries.filter((c) => c.name.startsWith(SANDBOX_COOKIE_PREFIX));
  const count = Number(own.find((c) => c.name === SANDBOX_COUNT_COOKIE)?.value ?? 0);
  const values = own
    .filter((c) => c.name !== SANDBOX_COUNT_COOKIE)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => c.value);
  return readSandboxLog(count, values);
}

export async function readSandboxCookie(): Promise<SandboxLog | null> {
  const jar = await cookies();
  return sandboxLogFromCookies(jar.getAll());
}

/** The log of this user (empty when the cookie belongs to somebody else). */
function ownLog(log: SandboxLog | null, userId: string): SandboxEntry[] {
  return log && log.u === userId ? log.e : [];
}

/** Builds the entry for a mutation, or `null` when the route is not recorded. */
export function sandboxEntry(method: string, segments: string[], body: Record<string, unknown>, companyId: string): SandboxEntry | null {
  if (!METHODS.has(method)) return null;
  const path = `/${segments.join('/')}`;
  if (NOT_RECORDED.some((re) => re.test(path))) return null;
  return { i: newId('sbx').slice(4, 16), c: companyId, m: method, p: path, b: body };
}

/** Fails before the change is applied when the sandbox cannot hold one more entry. */
export function sandboxFullError(log: SandboxLog | null, userId: string, entry: SandboxEntry): AppError | null {
  const entries = ownLog(log, userId);
  if (entries.some((e) => e.i === entry.i)) return null;
  const question = QUESTION_PATHS.has(entry.p);
  const same = entries.filter((e) => QUESTION_PATHS.has(e.p) === question).length;
  const fits =
    entries.length < SANDBOX_MAX_TOTAL &&
    same < (question ? SANDBOX_MAX_QUESTIONS : SANDBOX_MAX_ENTRIES) &&
    encode({ u: userId, e: [...entries, entry] }).length <= SANDBOX_CHUNKS * SANDBOX_CHUNK_SIZE;
  if (fits) return null;
  return new AppError(
    'DEMO_SANDBOX_FULL',
    question
      ? `Demo sinovida ${SANDBOX_MAX_QUESTIONS} ta AI savoldan keyin yordamchi vaqtincha to‘xtaydi. To‘liq imkoniyatlar uchun ro‘yxatdan o‘ting.`
      : `Demo sinov maydoni to‘ldi (${SANDBOX_MAX_ENTRIES} ta o‘zgarish). To‘liq imkoniyatlar uchun ro‘yxatdan o‘ting.`,
    403,
  );
}

export function markSandboxApplied(db: DB, id: string): void {
  db.prepare('INSERT OR IGNORE INTO demo_sandbox_applied (id, applied_at) VALUES (?, ?)').run(id, nowISO());
}

/** Writes the log (with the new entry appended) onto the response. */
export function attachSandbox(res: NextResponse, log: SandboxLog | null, userId: string, entry: SandboxEntry, secure: boolean): void {
  const entries = ownLog(log, userId);
  const next = entries.some((e) => e.i === entry.i) ? entries : [...entries, entry];
  // only the chunks that hold text are written; the count cookie says how many there are
  const chunks = split(encode({ u: userId, e: next })).filter(Boolean);
  const options = { httpOnly: true, sameSite: 'lax' as const, secure, path: '/', maxAge: 60 * 60 * 24 * 7 };
  res.cookies.set(SANDBOX_COUNT_COOKIE, String(chunks.length), options);
  chunks.forEach((value, i) => res.cookies.set(`${SANDBOX_COOKIE_PREFIX}${i}`, value, options));
}

/** Removes the sandbox from the browser (logout). */
export function clearSandbox(res: NextResponse): void {
  for (let i = 0; i < SANDBOX_CHUNKS; i++) res.cookies.delete(`${SANDBOX_COOKIE_PREFIX}${i}`);
  res.cookies.delete(SANDBOX_COUNT_COOKIE);
}

/* ───────────────────────── Replay ───────────────────────── */

let queue: Promise<void> = Promise.resolve();

/**
 * Applies the entries of `log` that this instance has not seen yet. Safe to
 * call on every request: the common case is a single indexed lookup per entry.
 */
export function applySandbox(db: DB, userId: string, log: SandboxLog | null): Promise<void> {
  if (!log || log.u !== userId || log.e.length === 0) return Promise.resolve();
  const run = queue.then(() => replay(db, userId, log.e));
  queue = run.catch(() => undefined);
  return run;
}

function syntheticRequest(entry: SandboxEntry): NextRequest {
  return {
    method: entry.m,
    nextUrl: new URL(`http://demo.sandbox/api${entry.p}`),
    headers: new Headers(),
    signal: new AbortController().signal,
  } as unknown as NextRequest;
}

async function replay(db: DB, userId: string, entries: SandboxEntry[]): Promise<void> {
  const seen = db.prepare('SELECT 1 FROM demo_sandbox_applied WHERE id=?');
  const pending = entries.filter((e) => !seen.get(e.i));
  if (!pending.length) return;

  const { routes } = await import('@/server/routes');
  const sessions = new Map<string, SessionInfo | null>();
  for (const entry of pending) {
    let info = sessions.get(entry.c);
    if (info === undefined) {
      info = resolveDemoSession(db, userId, entry.c);
      sessions.set(entry.c, info);
    }
    // A question to the AI CFO is recorded so the usage counter and the
    // conversation are the same on every instance. It is replayed only while
    // the answer is computed locally: with a model configured, a replay would
    // call the model again.
    if (entry.p === '/ai/stream' || entry.p === '/ai/ask') {
      if (geminiConfig() || aiProviderStatus().connected) {
        markSandboxApplied(db, entry.i);
        continue;
      }
    }
    const path = entry.p === '/ai/stream' ? '/ai/ask' : entry.p;
    const match = info ? matchRoute(routes, entry.m, path.split('/').filter(Boolean)) : null;
    if (!info || !match || (match.def.permission && !info.permissions.includes(match.def.permission))) {
      markSandboxApplied(db, entry.i);
      continue;
    }
    const context = {
      req: syntheticRequest(entry),
      db,
      info,
      ctx: ctxFrom(info),
      params: match.params,
      query: new URLSearchParams(),
      body: entry.b,
    };
    // the records are created under the identifiers the original request received
    const forced = decodeIds(entry.d);
    try {
      if (match.def.handler.constructor.name === 'AsyncFunction') {
        await withForcedIds(forced, () => match.def.handler(context));
        markSandboxApplied(db, entry.i);
      } else {
        tx(db, () => {
          if (seen.get(entry.i)) return;
          withForcedIds(forced, () => match.def.handler(context));
          markSandboxApplied(db, entry.i);
        });
      }
    } catch (err) {
      // An entry that cannot be applied here is remembered as handled, so a
      // replay never fails the request that triggered it.
      console.warn(`[sandbox] ${entry.m} ${entry.p} qayta tiklanmadi: ${err instanceof Error ? err.message : String(err)}`);
      markSandboxApplied(db, entry.i);
    }
  }
}
