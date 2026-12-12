/** Approval detail — request, payload and decision history. */
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowLeft, Check, X } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getApproval, canDecideApproval } from '@/lib/services/approvals';
import { APPROVAL_STATUS_LABELS, APPROVAL_TYPE_LABELS } from '@/lib/labels';
import { dateTimeUz, money, STATUS_TONE } from '@/lib/format';
import { Badge, Card, CardHeader, PageHeader } from '@/components/ui/primitives';
import { DetailGrid } from '@/components/ui/data-table';
import { ActionButton } from '@/components/ui/controls';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tasdiqlash so‘rovi' };

type HistoryRow = { id: string; action: string; note: string | null; created_at: string; actor_name: string | null };

const ACTION_LABELS: Record<string, string> = { approved: 'Tasdiqlandi', rejected: 'Rad etildi', cancelled: 'Bekor qilindi', created: 'Yaratildi' };

export default async function ApprovalDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['approvals.view'])) return <AccessDenied permission="approvals.view" />;
  const db = getDb();
  const companyId = info.company.id;
  if (!db.prepare('SELECT id FROM approvals WHERE company_id=? AND id=?').get(companyId, id)) return <RecordNotFound title="Tasdiqlash so‘rovi topilmadi" backHref="/approvals" />;

  const a = getApproval(db, companyId, id);
  const history = a.history as HistoryRow[];
  const canDecide = a.status === 'pending' && info.permissions.includes('approvals.decide') && canDecideApproval(info.role, a.type);
  const canCancel = a.status === 'pending' && (a.requested_by === info.user.id || info.role === 'director');

  return (
    <div className="space-y-4">
      <PageHeader
        title={a.title}
        subtitle={`${a.number} · ${a.type_label}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/approvals" className="btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition"><ArrowLeft className="h-3.5 w-3.5" /> Orqaga</Link>
            {canDecide && (
              <>
                <ActionButton endpoint={`/approvals/${a.id}/decide`} body={{ decision: 'approved' }} label="Tasdiqlash" variant="success" icon={<Check className="h-4 w-4" />} confirm="So‘rov tasdiqlansinmi?" />
                <ActionButton endpoint={`/approvals/${a.id}/decide`} body={{ decision: 'rejected' }} label="Rad etish" variant="danger" icon={<X className="h-4 w-4" />} confirm="So‘rov rad etilsinmi?" />
              </>
            )}
            {canCancel && <ActionButton endpoint={`/approvals/${a.id}/cancel`} label="Bekor qilish" variant="ghost" confirm="So‘rov bekor qilinsinmi?" />}
          </div>
        }
      />

      <Card className="p-4">
        <DetailGrid
          items={[
            { label: 'Holat', value: <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{APPROVAL_STATUS_LABELS[a.status] ?? a.status}</Badge> },
            { label: 'Tur', value: APPROVAL_TYPE_LABELS[a.type] ?? a.type },
            { label: 'Summa', value: a.amount > 0 ? money(a.amount) : '—' },
            { label: 'Muhimlik', value: a.priority === 'high' ? 'Yuqori' : a.priority === 'low' ? 'Past' : 'O‘rta' },
            { label: 'So‘rovchi', value: a.requested_by_name ?? '—' },
            { label: 'So‘ralgan', value: dateTimeUz(a.requested_at) },
            { label: 'Qaror qabul qilgan', value: a.decided_by_name ?? '—' },
            { label: 'Qaror sanasi', value: a.decided_at ? dateTimeUz(a.decided_at) : '—' },
          ]}
        />
        {a.description && <p className="mt-3 rounded-xl bg-surface-2/60 px-3 py-2 text-xs text-fg">{a.description}</p>}
        {a.decision_note && <p className="mt-2 text-xs text-fg-muted">Qaror izohi: {a.decision_note}</p>}
      </Card>

      <Card>
        <CardHeader title="Tarix" subtitle={`${history.length} ta yozuv`} />
        <div className="divide-y divide-border">
          {history.length === 0 && <p className="px-4 py-6 text-center text-xs text-fg-subtle">Tarix bo‘sh</p>}
          {history.map((h) => (
            <div key={h.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs">
              <div>
                <span className="font-medium text-fg">{ACTION_LABELS[h.action] ?? h.action}</span>
                {h.note && <span className="text-fg-muted"> — {h.note}</span>}
                <div className="text-[11px] text-fg-subtle">{h.actor_name ?? '—'}</div>
              </div>
              <span className="shrink-0 text-[11px] text-fg-subtle">{dateTimeUz(h.created_at)}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
