/**
 * `/demo` — the "Demo'ni ko‘rish" button. Issues the demo session (director of
 * the demo company) and opens the dashboard. This is the only way into the
 * demo; every change the visitor makes is kept in their own sandbox.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { LOGGED_OUT_COOKIE, SESSION_COOKIE, SESSION_DAYS, signSessionToken } from '@/lib/auth/session';
import { DEMO_COMPANY_ID, DEMO_USER_ID } from '@/lib/demo/identity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/demo') ? value : '/dashboard';
}

/**
 * Origin as the browser sees it. `req.url` may carry the address the server was
 * started on (`0.0.0.0` locally, the internal host behind a proxy), which would
 * send the visitor there instead of to the address they opened.
 */
function originOf(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host');
  if (host && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) {
    const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https' ? 'https' : req.nextUrl.protocol.replace(':', '');
    return `${proto}://${host}`;
  }
  return req.nextUrl.origin;
}

export async function GET(req: NextRequest) {
  const origin = originOf(req);
  if (process.env.DEMO_MODE === '0') return NextResponse.redirect(new URL('/register', origin));
  const token = await signSessionToken({ sid: 'demo', uid: DEMO_USER_ID, cid: DEMO_COMPANY_ID, role: 'director' });
  const res = NextResponse.redirect(new URL(safeNext(req.nextUrl.searchParams.get('next')), origin));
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
