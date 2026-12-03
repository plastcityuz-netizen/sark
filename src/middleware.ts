/**
 * Edge middleware: session gate for the whole application.
 *
 * • Public: `/` (entry point), the auth pages and `/api/auth/*`, `/api/webhooks/*`.
 * • Every other page and API route needs a valid session cookie. When there is
 *   none and the visitor has not explicitly logged out, a demo session
 *   (director of the demo company) is issued so the product can be explored
 *   without registration. After an explicit logout, pages redirect to `/login`
 *   and API calls get 401.
 * • Set `DEMO_MODE=0` to turn the automatic demo session off (every visitor
 *   must then log in or register).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { SignJWT, jwtVerify } from 'jose';

const SESSION_COOKIE = 'balans_session';
const LOGGED_OUT_COOKIE = 'balans_logged_out';
const DEMO_USER = 'usr_director';
const DEMO_COMPANY = 'cmp_elektro';
/** Pages that only make sense while signed out. */
const AUTH_PAGES = ['/login', '/register', '/signup', '/forgot-password', '/reset-password'];
/** Pages that must stay reachable with or without a session. */
const OPEN_PAGES = ['/verify-email'];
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
  if (OPEN_PAGES.includes(pathname)) return NextResponse.next();

  // entry point decides itself (dashboard when signed in, login otherwise)
  if (pathname === '/') return NextResponse.next();

  // login / logout / register / password recovery / payment webhooks must work without a session
  if (PUBLIC_API.some((p) => pathname.startsWith(p))) return NextResponse.next();

  if (valid) return NextResponse.next();

  const loggedOut = req.cookies.get(LOGGED_OUT_COOKIE)?.value === '1';
  if (loggedOut || process.env.DEMO_MODE === '0') return deny(req, pathname, search, isApi);

  // issue a demo session and make it visible to this very request (pages and API)
  const demo = await new SignJWT({ sid: 'demo', uid: DEMO_USER, cid: DEMO_COMPANY, role: 'director', demo: true })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secret());
  const headers = new Headers(req.headers);
  const others = (headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c && !c.startsWith(`${SESSION_COOKIE}=`));
  headers.set('cookie', [...others, `${SESSION_COOKIE}=${demo}`].join('; '));
  const res = NextResponse.next({ request: { headers } });
  res.cookies.set(SESSION_COOKIE, demo, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

export const config = {
  // everything except Next's static assets and public files
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml|woff2?)$).*)'],
};
