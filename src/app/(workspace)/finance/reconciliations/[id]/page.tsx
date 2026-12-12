/** Bank reconciliation detail: clear lines and complete the reconciliation. */
import Link from 'next/link';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getReconciliation } from '@/lib/services/finance';
import { RECONCILIATION_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money } from '@/lib/format';
import { Badge, Card, CardHeader, Stat } from '@/components/ui/primitives';
import { ActionButton } from '@/components/ui/controls';
import { ReconLines } from '@/components/app/recon-lines';

export const dynamic = 'force-dynamic';

export default async function ReconciliationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['finance.view'])) return <AccessDenied permission="finance.view" />;
  const db = getDb();
  let r;
  try {
    r = getReconciliation(db, info.company.id, id);
  } catch {
    return <RecordNotFound title="Akt topilmadi" backHref="/finance" />;
  }
  const canManage = info.permissions.includes('finance.manage');
  const rec = r as unknown as { cash_account_name: string; period_start: string; period_end: string; statement_balance: number; book_balance: number; cleared_total: number; difference: number; status: string; lines: Array<{ id: string; date: string; number: string; description: string; amount: number; is_cleared: number }> };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/finance?tab=reconciliations" className="btn-secondary rounded-full p-2 text-fg-muted transition"><ArrowLeft className="h-4 w-4" /></Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-fg">{rec.cash_account_name}</h1>
              <Badge tone={rec.status === 'completed' ? 'success' : 'info'}>{RECONCILIATION_STATUS_LABELS[rec.status] ?? rec.status}</Badge>
            </div>
            <p className="text-xs text-fg-muted">{dateUz(rec.period_start)} — {dateUz(rec.period_end)}</p>
          </div>
        </div>
        {canManage && rec.status !== 'completed' && <ActionButton endpoint={`/reconciliations/${id}/complete`} label="Sverkani yakunlash" variant="primary" icon={<CheckCircle2 className="h-3.5 w-3.5" />} successMessage="Sverka yakunlandi" />}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Bank qoldig‘i" value={money(rec.statement_balance)} /></Card>
        <Card className="p-3"><Stat label="Kitob qoldig‘i" value={money(rec.book_balance)} /></Card>
        <Card className="p-3"><Stat label="Moslashtirilgan" value={money(rec.cleared_total)} tone="success" /></Card>
        <Card className="p-3"><Stat label="Farq" value={money(rec.difference)} tone={Math.abs(rec.difference) > 0.01 ? 'warning' : 'success'} /></Card>
      </div>
      <Card>
        <CardHeader title="Operatsiyalar" subtitle="Bank ko‘chirmasidagi yozuvlarni belgilang" />
        <ReconLines reconciliationId={id} lines={rec.lines} editable={canManage && rec.status !== 'completed'} />
      </Card>
    </div>
  );
}
