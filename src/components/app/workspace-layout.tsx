/**
 * Server layout shared by every workspace route (the `(workspace)` group and
 * the legacy `/app` entry): resolves the session, loads the sidebar badges and
 * wraps the page in the application shell.
 */
import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { ROLE_LABELS } from '@/lib/auth/permissions';
import { scanNotifications, unreadCount } from '@/lib/services/notifications';
import { AppShell } from '@/components/app/shell';

export async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const info = await getSessionInfo();
  if (!info) redirect('/login');

  const db = getDb();
  const companyId = info.company.id;
  try {
    scanNotifications(db, companyId);
  } catch {
    // notifications are best-effort; never block the page
  }
  const notifications = unreadCount(db, companyId, info.user.id);
  const approvals = (db.prepare("SELECT COUNT(*) AS c FROM approvals WHERE company_id=? AND status='pending'").get(companyId) as { c: number }).c;

  return (
    <AppShell
      user={{
        id: info.user.id,
        fullName: info.user.fullName,
        email: info.user.email,
        isDemo: info.user.isDemo,
        role: info.role,
        roleLabel: ROLE_LABELS[info.role],
      }}
      company={{ id: info.company.id, name: info.company.name, role: info.role, isDemo: info.company.is_demo === 1 }}
      companies={info.companies.map((c) => ({ id: c.id, name: c.name, role: c.role, isDemo: c.isDemo }))}
      permissions={info.permissions}
      badges={{ approvals: info.permissions.includes('approvals.view') ? approvals : 0, notifications }}
    >
      {children}
    </AppShell>
  );
}
