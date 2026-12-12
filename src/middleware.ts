/**
 * Edge middleware: session gate for the whole application.
 *
 * • Public: the landing page `/`, `/pricing`, the auth pages, `/demo` (the
 *   "Demo'ni ko‘rish" button) and `/api/auth/*`, `/api/webhooks/*`.
 * • Every other page and API route needs a valid session cookie. Without one
 *   pages go to `/login` and API calls get 401 — nothing is ever served to an
 *   anonymous visitor, exports included.
 * • The demo is entered only on purpose: `/demo` issues a demo session for the
 *   demo company. Set `DEMO_MODE=0` to switch the demo off completely.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { jwtVerify } from 'jose';

const SESSION_COOKIE = 'balans_session';
/** Pages that only make sense while signed out. */
const AUTH_PAGES = ['/login', '/register', '/signup', '/forgot-password', '/reset-password'];
/** Pages that must stay reachable with or without a session. */
const OPEN_PAGES = ['/', '/pricing', '/demo', '/verify-email'];
/** API routes that must work without a session. */
const PUBLIC_API = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/register',
  '/api/auth/verify-email',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/webhooks/',
];

const secret = () => new TextEncoder().encode(process.env.AUTH_SECRET || 'balans-ai-development-secret-key-2026');

async function isValid(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    await jwtVerify(token, secret());
    return true;
  } catch {
    return false;
  }
}

function deny(req: NextRequest, pathname: string, search: string, isApi: boolean): NextResponse {
  if (isApi) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Avtorizatsiya talab qilinadi' } }, { status: 401 });
  }
  const login = new URL('/login', req.url);
  login.searchParams.set('next', `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const valid = await isValid(token);
  const isApi = pathname.startsWith('/api');

  // legacy alias
  if (pathname === '/signup') return NextResponse.redirect(new URL('/register', req.url));

  // auth pages: signed-in users go straight to the dashboard
  if (AUTH_PAGES.includes(pathname)) {
    if (valid) return NextResponse.redirect(new URL('/dashboard', req.url));
    return NextResponse.next();
  }
  if (OPEN_PAGES.includes(pathname)) {
    if (pathname === '/demo' && process.env.DEMO_MODE === '0') return NextResponse.redirect(new URL('/register', req.url));
    return NextResponse.next();
  }

  // login / logout / register / password recovery / payment webhooks must work without a session
  if (PUBLIC_API.some((p) => pathname.startsWith(p))) return NextResponse.next();

  if (valid) return NextResponse.next();
  return deny(req, pathname, search, isApi);
}

export const config = {
  // everything except Next's static assets and public files
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml|woff2?)$).*)'],
};
