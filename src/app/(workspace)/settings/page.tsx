/** Settings — company profile, financial rules, users, roles and audit log. */
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { UserPlus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listAuditLogs, listUsers } from '@/server/queries';
import { listBranches } from '@/lib/services/catalog';
import { allSettings } from '@/lib/services/settings';
import { PERMISSION_LABELS, ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_PERMISSIONS } from '@/lib/auth/permissions';
import { dateTimeUz } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, CardHeader, PageHeader } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { Tabs } from '@/components/ui/controls';
import { BranchesManager, CompanySettingsForm, NewUserForm, UsersManager } from '@/components/app/admin-forms';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sozlamalar' };

type AuditRow = ReturnType<typeof listAuditLogs>[number];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['settings.view'])) return <AccessDenied permission="settings.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'company');
  const canManage = info.permissions.includes('settings.manage');
  const canManageUsers = info.permissions.includes('users.manage');

  const company = info.company;
  const settings = allSettings(db, companyId);
  const cashAccounts = db
    .prepare('SELECT id, name, type FROM cash_accounts WHERE company_id=? AND is_active=1 ORDER BY name')
    .all(companyId) as Array<{ id: string; name: string; type: string }>;
  const users = listUsers(db, companyId);
  const branches = db.prepare('SELECT id, name FROM branches WHERE company_id=? ORDER BY name').all(companyId) as Array<{ id: string; name: string }>;
  const branchRows = tab === 'branches' ? listBranches(db, companyId) : [];
  const departments = db.prepare('SELECT id, name FROM departments WHERE company_id=? ORDER BY name').all(companyId) as Array<{ id: string; name: string }>;
  const isSuperAdmin = info.role === 'super_admin';
  const audit = tab === 'audit' ? listAuditLogs(db, companyId, 150) : [];

  return (
    <div className="space-y-4">
      <PageHeader title="Sozlamalar" subtitle="Kompaniya ma’lumotlari, moliyaviy qoidalar, foydalanuvchilar va xavfsizlik jurnali" />

      <Suspense fallback={null}>
        <Tabs
          items={[
            { id: 'company', label: 'Kompaniya' },
            { id: 'branches', label: 'Filiallar' },
            { id: 'users', label: 'Foydalanuvchilar', badge: users.length },
            { id: 'roles', label: 'Rollar va ruxsatlar', badge: ROLES.length },
            { id: 'audit', label: 'Audit jurnali' },
          ]}
          active={tab}
        />
      </Suspense>

      {tab === 'company' && (
        <Card className="p-4">
          <CompanySettingsForm
            company={{
              name: company.name ?? '',
              legalForm: company.legal_form ?? '',
              stir: company.stir ?? '',
              address: company.address ?? '',
              phone: company.phone ?? '',
              email: company.email ?? '',
              director: company.director ?? '',
              chiefAccountant: company.chief_accountant ?? '',
              businessType: company.business_type ?? '',
            }}
            settings={{
              approval_threshold_payment: settings.approval_threshold_payment ?? '',
              approval_threshold_purchase: settings.approval_threshold_purchase ?? '',
              labor_hour_rate: settings.labor_hour_rate ?? '',
              invoice_due_days: settings.invoice_due_days ?? '',
              company_prefix: settings.company_prefix ?? '',
              default_cash_account: settings.default_cash_account ?? '',
            }}
            cashAccounts={cashAccounts.map((a) => ({ value: a.id, label: `${a.name} (${a.type})` }))}
            canManage={canManage}
          />
        </Card>
      )}

      {tab === 'branches' && (
        <BranchesManager
          branches={branchRows.map((b) => ({ id: b.id, name: b.name, code: b.code, address: b.address ?? '', phone: b.phone ?? '', isActive: b.is_active === 1, warehouseCount: Number(b.warehouse_count ?? 0) }))}
          canManage={canManage}
        />
      )}

      {tab === 'users' && (
        <Card>
          <CardHeader
            title="Foydalanuvchilar"
            subtitle={canManageUsers ? 'Rol va faollikni o‘zgartirish darhol qo‘llanadi' : 'Ro‘yxat faqat ko‘rish uchun'}
            action={
              canManageUsers ? (
                <NewUserForm
                  trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><UserPlus className="h-3.5 w-3.5" /> Foydalanuvchi qo‘shish</span>}
                  roles={ROLES}
                  branches={branches}
                  departments={departments}
                  canAssignSuperAdmin={isSuperAdmin}
                />
              ) : undefined
            }
          />
          <div className="p-2">
            <UsersManager
              users={users}
              roles={ROLES}
              branches={branches}
              departments={departments}
              canManage={canManageUsers}
              currentUserId={info.user.id}
              canAssignSuperAdmin={isSuperAdmin}
            />
          </div>
        </Card>
      )}

      {tab === 'roles' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {ROLES.map((role) => (
            <Card key={role} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-fg">{ROLE_LABELS[role]}</span>
                <Badge tone={role === info.role ? 'brand' : 'neutral'}>{ROLE_PERMISSIONS[role].length} ruxsat</Badge>
              </div>
              <p className="mt-1 text-xs text-fg-muted">{ROLE_DESCRIPTIONS[role]}</p>
              <details className="group mt-3">
                <summary className="cursor-pointer list-none text-[11px] font-medium text-brand hover:underline">
                  Ruxsatlar ro‘yxatini ochish
                </summary>
                <ul className="mt-2 space-y-1">
                  {ROLE_PERMISSIONS[role].map((p) => (
                    <li key={p} className="flex items-start gap-1.5 text-[11px] text-fg-muted">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                      <span>
                        {PERMISSION_LABELS[p]} <span className="text-fg-subtle">({p})</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </Card>
          ))}
        </div>
      )}

      {tab === 'audit' && (
        <Card>
          <CardHeader title="Audit jurnali" subtitle="So‘nggi 150 ta amal" />
          <DataTable
            columns={[
              { key: 'created_at', header: 'Vaqt', render: (l: AuditRow) => <span className="tabular text-fg-muted">{dateTimeUz(l.created_at)}</span> },
              { key: 'user', header: 'Foydalanuvchi', render: (l: AuditRow) => <div><div className="font-medium text-fg">{l.user_name ?? 'Tizim'}</div><div className="text-[11px] text-fg-subtle">{l.user_email ?? ''}</div></div> },
              { key: 'action', header: 'Amal', render: (l: AuditRow) => <span className="font-mono text-[11px] text-fg">{l.action}</span> },
              { key: 'entity', header: 'Ob’ekt', hideOnMobile: true, render: (l: AuditRow) => <span className="text-fg-muted">{l.entity_type ? `${l.entity_type}${l.entity_id ? ` · ${l.entity_id}` : ''}` : '—'}</span> },
              { key: 'ip', header: 'IP', hideOnMobile: true, render: (l: AuditRow) => <span className="tabular text-fg-subtle">{l.ip ?? '—'}</span> },
            ]}
            rows={audit}
            rowKey={(l) => l.id}
            empty="Jurnal bo‘sh"
            maxHeight="65vh"
          />
        </Card>
      )}
    </div>
  );
}
