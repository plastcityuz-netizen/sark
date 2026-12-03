/**
 * Edge middleware: protects the application and the API.
 *
 * • /app/** and /api/** need a valid session cookie. When there is none and the
 *   visitor has not explicitly logged out, a demo session (director of the demo
 *   company) is issued so the product can be explored without registration.
 * • /login and /signup redirect to /app when a session already exists.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { SignJWT, jwtVerify } from 'jose';

const SESSION_COOKIE = 'balans_session';
const LOGGED_OUT_COOKIE = 'balans_logged_out';
const DEMO_USER = 'usr_director';
const DEMO_COMPANY = 'cmp_elektro';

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

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const valid = await isValid(token);

  if (pathname.startsWith('/login') || pathname.startsWith('/signup')) {
    if (valid) return NextResponse.redirect(new URL('/app', req.url));
    return NextResponse.next();
  }

  if (pathname.startsWith('/app') || pathname.startsWith('/api')) {
    if (valid) return NextResponse.next();
    if (pathname.startsWith('/api/auth/')) return NextResponse.next();

    const loggedOut = req.cookies.get(LOGGED_OUT_COOKIE)?.value === '1';
    if (loggedOut) {
      if (pathname.startsWith('/api')) {
        return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Avtorizatsiya talab qilinadi' } }, { status: 401 });
      }
      return NextResponse.redirect(new URL('/login', req.url));
    }

    // issue a demo session (the database session row is created lazily by the API layer)
    const demo = await new SignJWT({ sid: 'demo', uid: DEMO_USER, cid: DEMO_COMPANY, role: 'director', demo: true })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(secret());
    const res = NextResponse.next();
    res.cookies.set(SESSION_COOKIE, demo, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/app/:path*', '/api/:path*', '/login', '/signup'],
};
