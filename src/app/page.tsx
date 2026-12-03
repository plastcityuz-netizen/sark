/**
 * Root entry point.
 * Signed-in visitors go to the dashboard, everyone else to the login page
 * (which also offers the demo workspace without registration).
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function RootPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;
  redirect(session ? '/dashboard' : '/login');
}
