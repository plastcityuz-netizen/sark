/** Approvals — pending requests, decisions and history. */
import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Check, FilePlus2, X } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listApprovals } from '@/server/queries';
import { canDecideApproval } from '@/lib/services/approvals';
import { APPROVAL_STATUS_LABELS, APPROVAL_TYPE_LABELS } from '@/lib/labels';
import { dateTimeUz, money, STATUS_TONE } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton, Tabs } from '@/components/ui/controls';
import { ApprovalRequestForm } from '@/components/app/admin-forms';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tasdiqlar' };

type ApprovalRow = ReturnType<typeof listApprovals>[number];

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['approvals.view'])) return <AccessDenied permission="approvals.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const status = param(sp, 'status', 'pending');
  const all = listApprovals(db, companyId);
  const rows = status === 'all' ? all : all.filter((a) => a.status === status);
  const count = (s: string) => all.filter((a) => a.status === s).length;

  const canDecide = info.permissions.includes('approvals.decide');
  const canRequest = info.permissions.includes('approvals.request');
  const types = Object.entries(APPROVAL_TYPE_LABELS).map(([value, label]) => ({ value, label }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tasdiqlar"
        subtitle="To‘lovlar, xarid buyurtmalari, ta’til va boshqa so‘rovlarni ko‘rib chiqish"
        actions={
          canRequest ? (
            <ApprovalRequestForm
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><FilePlus2 className="h-3.5 w-3.5" /> Yangi so‘rov</span>}
              types={types}
              canRequestPayment
            />
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Kutilmoqda" value={count('pending')} tone={count('pending') > 0 ? 'warning' : 'success'} /></Card>
        <Card className="p-3"><Stat label="Tasdiqlangan" value={count('approved')} tone="success" /></Card>
        <Card className="p-3"><Stat label="Rad etilgan" value={count('rejected')} /></Card>
        <Card className="p-3"><Stat label="Bekor qilingan" value={count('cancelled')} /></Card>
      </div>

      <Suspense fallback={null}>
        <Tabs
          items={[
            { id: 'pending', label: 'Kutilmoqda', badge: count('pending') },
            { id: 'approved', label: 'Tasdiqlangan', badge: count('approved') },
            { id: 'rejected', label: 'Rad etilgan', badge: count('rejected') },
            { id: 'cancelled', label: 'Bekor qilingan', badge: count('cancelled') },
            { id: 'all', label: 'Barchasi', badge: all.length },
          ]}
          active={status}
          param="status"
        />
      </Suspense>

      <Card>
        <DataTable
          columns={[
            { key: 'number', header: 'Raqam', render: (a: ApprovalRow) => <Link href={`/approvals/${a.id}`} className="tabular font-medium text-brand hover:underline">{a.number}</Link> },
            {
              key: 'title',
              header: 'So‘rov',
              render: (a: ApprovalRow) => (
                <div>
                  <div className="font-medium text-fg">{a.title}</div>
                  <div className="text-[11px] text-fg-subtle">{APPROVAL_TYPE_LABELS[a.type] ?? a.type} · {a.requested_by_name ?? '—'} · {dateTimeUz(a.requested_at)}</div>
                  {a.decision_note && <div className="text-[11px] text-fg-muted">Izoh: {a.decision_note}</div>}
                </div>
              ),
            },
            { key: 'priority', header: 'Muhimlik', hideOnMobile: true, render: (a: ApprovalRow) => <Badge tone={STATUS_TONE[a.priority] ?? 'neutral'}>{a.priority === 'high' ? 'Yuqori' : a.priority === 'low' ? 'Past' : 'O‘rta'}</Badge> },
            { key: 'amount', header: 'Summa', align: 'right', render: (a: ApprovalRow) => <span className="tabular font-medium">{a.amount > 0 ? money(a.amount) : '—'}</span> },
            { key: 'status', header: 'Holat', render: (a: ApprovalRow) => <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{APPROVAL_STATUS_LABELS[a.status] ?? a.status}</Badge> },
            {
              key: 'actions',
              header: 'Amal',
              align: 'right',
              render: (a: ApprovalRow) =>
                a.status !== 'pending' ? (
                  <span className="text-[11px] text-fg-subtle">{a.decided_by_name ? `${a.decided_by_name} · ${dateTimeUz(a.decided_at)}` : '—'}</span>
                ) : (
                  <div className="flex justify-end gap-1.5">
                    {canDecide && canDecideApproval(info.role, a.type) && (
                      <>
                        <ActionButton endpoint={`/approvals/${a.id}/decide`} body={{ decision: 'approved' }} label="Tasdiqlash" variant="success" size="sm" icon={<Check className="h-3.5 w-3.5" />} confirm={`"${a.title}" so‘rovi tasdiqlansinmi?`} />
                        <ActionButton endpoint={`/approvals/${a.id}/decide`} body={{ decision: 'rejected' }} label="Rad etish" variant="danger" size="sm" icon={<X className="h-3.5 w-3.5" />} confirm={`"${a.title}" so‘rovi rad etilsinmi?`} />
                      </>
                    )}
                    {(a.requested_by === info.user.id || info.role === 'director') && (
                      <ActionButton endpoint={`/approvals/${a.id}/cancel`} label="Bekor qilish" variant="ghost" size="sm" confirm="So‘rov bekor qilinsinmi?" />
                    )}
                    {!(canDecide && canDecideApproval(info.role, a.type)) && !(a.requested_by === info.user.id || info.role === 'director') && (
                      <span className="text-[11px] text-fg-subtle">Kutilmoqda</span>
                    )}
                  </div>
                ),
            },
          ]}
          rows={rows}
          rowKey={(a) => a.id}
          empty="So‘rovlar topilmadi"
          emptyDescription="Ushbu holatda so‘rov yo‘q."
        />
      </Card>
    </div>
  );
}
