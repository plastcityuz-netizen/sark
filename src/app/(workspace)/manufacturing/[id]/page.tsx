/** Production order detail: stages, materials, cost and shop-floor actions. */
import Link from 'next/link';
import { ArrowLeft, Ban, CheckCircle2, PackageMinus, Play } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getProductionOrder } from '@/lib/services/production';
import { PRIORITY_LABELS, PRODUCTION_STATUS_LABELS, STAGE_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, num, pct } from '@/lib/format';
import { Badge, Card, CardHeader, KeyValue, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton } from '@/components/ui/controls';

export const dynamic = 'force-dynamic';

export default async function ProductionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['production.view'])) return <AccessDenied permission="production.view" />;
  const db = getDb();
  let o;
  try {
    o = getProductionOrder(db, info.company.id, id);
  } catch {
    return <RecordNotFound title="Ish buyurtmasi topilmadi" backHref="/manufacturing" />;
  }
  const canManage = info.permissions.includes('production.manage');
  const stages = o.stages as Array<{ id: string; name: string; sequence: number; status: string; planned_start: string | null; planned_end: string | null }>;
  const materials = o.materials as Array<{ id: string; material_name: string; sku: string; unit: string; qty_required: number; qty_issued: number; unit_cost: number; amount: number }>;
  const allIssued = materials.every((m) => m.qty_issued >= m.qty_required - 0.0001);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/manufacturing" className="btn-secondary rounded-full p-2 text-fg-muted transition" aria-label="Orqaga"><ArrowLeft className="h-4 w-4" /></Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-fg">{o.number}</h1>
              <Badge tone={o.status === 'completed' ? 'success' : o.status === 'in_progress' ? 'info' : o.status === 'cancelled' ? 'danger' : 'neutral'}>{PRODUCTION_STATUS_LABELS[o.status] ?? o.status}</Badge>
              {o.is_delayed && <Badge tone="danger">Kechikkan</Badge>}
            </div>
            <p className="text-xs text-fg-muted">{o.product_name} · {num(o.qty, 2)} {o.unit} · {o.warehouse_name}</p>
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {o.status === 'planned' && <ActionButton endpoint={`/production-orders/${o.id}/start`} label="Boshlash" variant="primary" icon={<Play className="h-3.5 w-3.5" />} successMessage="Ishlab chiqarish boshlandi" />}
            {o.status === 'in_progress' && !allIssued && <ActionButton endpoint={`/production-orders/${o.id}/issue`} body={{}} label="Xom ashyoni sarflash" icon={<PackageMinus className="h-3.5 w-3.5" />} successMessage="Xom ashyo sarflandi" />}
            {o.status === 'in_progress' && (
              <ActionButton endpoint={`/production-orders/${o.id}/complete`} body={{ defectiveQty: 0, wasteQty: 0 }} label="Yakunlash" variant="success" icon={<CheckCircle2 className="h-3.5 w-3.5" />} confirm="Buyurtma yakunlansinmi? Tayyor mahsulot omborga kirim qilinadi." successMessage="Ish buyurtmasi yakunlandi" />
            )}
            {(o.status === 'planned' || o.status === 'in_progress') && <ActionButton endpoint={`/production-orders/${o.id}/cancel`} body={{ reason: 'Bekor qilindi' }} label="Bekor qilish" variant="danger" icon={<Ban className="h-3.5 w-3.5" />} confirm="Ish buyurtmasi bekor qilinsinmi?" successMessage="Bekor qilindi" />}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Reja tannarx" value={money(o.standard_cost)} /></Card>
        <Card className="p-3"><Stat label="Haqiqiy tannarx" value={money(o.actual_total_cost)} /></Card>
        <Card className="p-3"><Stat label="Farq" value={`${money(o.cost_variance)} (${pct(o.cost_variance_pct, 1)})`} tone={o.cost_variance > 0 ? 'warning' : 'success'} /></Card>
        <Card className="p-3"><Stat label="Tayyor / nuqson" value={`${num(o.good_qty, 2)} / ${num(o.defective_qty, 2)}`} /></Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Bosqichlar" subtitle={`${stages.filter((s) => s.status === 'done').length}/${stages.length} bajarilgan`} />
          <div className="space-y-2 p-4">
            <Progress value={o.progress * 100} tone="brand" />
            {stages.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl bg-surface-2/60 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-fg">{s.sequence}. {s.name}</div>
                  <div className="text-[11px] text-fg-muted">{s.planned_start ? `${dateUz(s.planned_start)} — ${dateUz(s.planned_end ?? s.planned_start)}` : 'Reja yo‘q'}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone={s.status === 'done' ? 'success' : s.status === 'in_progress' ? 'info' : 'neutral'}>{STAGE_STATUS_LABELS[s.status] ?? s.status}</Badge>
                  {canManage && o.status === 'in_progress' && s.status !== 'done' && <ActionButton endpoint={`/production-orders/${o.id}/stages`} body={{ stageId: s.id, status: 'done' }} label="Bajarildi" size="sm" successMessage="Bosqich yakunlandi" />}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-fg">Ma’lumotlar</h2>
          <KeyValue items={[{ label: 'Retsept', value: o.bom_name ?? '—' }, { label: 'Muhimlik', value: PRIORITY_LABELS[o.priority] ?? o.priority }, { label: 'Reja', value: `${dateUz(o.planned_start)} — ${dateUz(o.planned_end)}` }, { label: 'Boshlandi', value: dateUz(o.actual_start) }, { label: 'Yakunlandi', value: dateUz(o.actual_end) }, { label: 'Smena', value: o.shift_name ?? '—' }, { label: 'Xom ashyo ombori', value: o.material_warehouse_name ?? o.warehouse_name }, { label: 'Mehnat soati', value: num(o.labor_hours, 1) }, { label: 'Izoh', value: o.notes ?? '—' }]} />
        </Card>
      </div>

      <Card>
        <CardHeader title="Xom ashyo sarfi" subtitle={allIssued ? 'Barcha materiallar sarflangan' : 'Sarflanmagan materiallar bor'} />
        <DataTable
          columns={[
            { key: 'name', header: 'Material', render: (m) => <div><div className="font-medium text-fg">{m.material_name}</div><div className="text-[11px] text-fg-subtle">{m.sku}</div></div> },
            { key: 'req', header: 'Kerak', align: 'right', render: (m) => <span className="tabular">{num(m.qty_required, 3)} {m.unit}</span> },
            { key: 'issued', header: 'Sarflangan', align: 'right', render: (m) => <span className={`tabular font-medium ${m.qty_issued < m.qty_required - 0.0001 ? 'text-warning' : 'text-success'}`}>{num(m.qty_issued, 3)}</span> },
            { key: 'cost', header: 'Birlik tannarx', align: 'right', hideOnMobile: true, render: (m) => <span className="tabular text-fg-muted">{money(m.unit_cost)}</span> },
            { key: 'amount', header: 'Summa', align: 'right', render: (m) => <span className="tabular font-medium">{money(m.amount)}</span> },
          ]}
          rows={materials}
          rowKey={(m) => m.id}
          empty="Materiallar ko‘rsatilmagan"
        />
      </Card>
    </div>
  );
}
