/** Production — work orders, bills of materials and cost analytics. */
import Link from 'next/link';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listBoms, listProductionOrders, listShifts } from '@/server/queries';
import { productionAnalytics } from '@/lib/services/production';
import { productOptions, warehouseOptions } from '@/server/lookups';
import { listProducts } from '@/lib/services/catalog';
import { PRIORITY_LABELS, PRODUCTION_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, num, pct } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, PageHeader, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';
import { HorizontalBars } from '@/components/charts';
import { BomForm } from '@/components/app/forms';

export const dynamic = 'force-dynamic';
type Order = ReturnType<typeof listProductionOrders>[number];
type Bom = ReturnType<typeof listBoms>[number];

export default async function ProductionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['production.view'])) return <AccessDenied permission="production.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'orders');
  const q = param(sp, 'q');
  const status = param(sp, 'status');
  const canManage = info.permissions.includes('production.manage');
  const orders = listProductionOrders(db, companyId, { status: status || undefined, search: q || undefined });
  const boms = listBoms(db, companyId);
  const analytics = productionAnalytics(db, companyId, `${new Date().toISOString().slice(0, 7)}-01`, new Date().toISOString().slice(0, 10));
  const products = listProducts(db, companyId, { activeOnly: true });
  const finished = products.filter((p) => p.type === 'finished' || p.type === 'goods').map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` }));
  const materials = products.filter((p) => p.type === 'raw' || p.type === 'semi').map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` }));
  const whOptions = warehouseOptions(db, companyId);
  const shifts = listShifts(db, companyId);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Ishlab chiqarish"
        subtitle="Ish buyurtmalari, retseptlar (BOM) va tannarx tahlili"
        actions={canManage ? (
          <>
            <BomForm
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><Plus className="h-3.5 w-3.5" /> Retsept (BOM)</span>}
              products={finished}
              materials={materials}
            />
            <FormModal
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Ish buyurtmasi</span>}
              title="Yangi ish buyurtmasi"
              fields={[
                { name: 'productId', label: 'Mahsulot', type: 'select', required: true, options: finished },
                { name: 'bomId', label: 'Retsept', type: 'select', options: boms.map((b) => ({ value: b.id, label: `${b.name} — ${b.product_name}` })) },
                { name: 'qty', label: 'Miqdor', type: 'number', required: true, min: 0.0001 },
                { name: 'priority', label: 'Muhimlik', type: 'select', defaultValue: 'normal', options: Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label })) },
                { name: 'warehouseId', label: 'Tayyor mahsulot ombori', type: 'select', required: true, options: whOptions },
                { name: 'materialWarehouseId', label: 'Xom ashyo ombori', type: 'select', options: whOptions },
                { name: 'plannedStart', label: 'Reja boshlanishi', type: 'date', defaultValue: new Date().toISOString().slice(0, 10) },
                { name: 'plannedEnd', label: 'Reja tugashi', type: 'date' },
                { name: 'shiftId', label: 'Smena', type: 'select', options: shifts.map((s) => ({ value: s.id, label: s.name })) },
                { name: 'notes', label: 'Izoh', full: true },
              ]}
              endpoint="/production-orders"
            />
          </>
        ) : undefined}
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'orders', label: 'Ish buyurtmalari', badge: orders.length }, { id: 'boms', label: 'Retseptlar', badge: boms.length }, { id: 'analytics', label: 'Tahlil' }]} active={tab} />
      </Suspense>

      {tab === 'orders' && (
        <Card className="p-4">
          <Suspense fallback={null}>
            <ListToolbar search={{ value: q, placeholder: 'Raqam yoki mahsulot…' }} filters={[{ name: 'status', label: 'Holat', value: status, options: Object.entries(PRODUCTION_STATUS_LABELS).map(([value, label]) => ({ value, label })) }]} />
          </Suspense>
          <DataTable
            columns={[
              { key: 'number', header: 'Raqam', render: (o: Order) => <Link href={`/manufacturing/${o.id}`} className="font-medium text-brand hover:underline">{o.number}</Link> },
              { key: 'product', header: 'Mahsulot', render: (o: Order) => <div><div className="font-medium text-fg">{o.product_name}</div><div className="text-[11px] text-fg-subtle">{o.sku} · {o.warehouse_name}</div></div> },
              { key: 'qty', header: 'Miqdor', align: 'right', render: (o: Order) => <span className="tabular">{num(o.qty, 2)} {o.unit}</span> },
              { key: 'plan', header: 'Reja', hideOnMobile: true, render: (o: Order) => `${dateUz(o.planned_start)} — ${dateUz(o.planned_end)}` },
              { key: 'stages', header: 'Bosqichlar', render: (o: Order) => <div className="w-28"><div className="mb-1 text-[11px] text-fg-muted">{o.stages_done}/{o.stage_count}</div><Progress value={o.stage_count ? (o.stages_done / o.stage_count) * 100 : 0} tone="brand" /></div> },
              { key: 'status', header: 'Holat', render: (o: Order) => <Badge tone={o.status === 'completed' ? 'success' : o.status === 'in_progress' ? 'info' : o.status === 'cancelled' ? 'danger' : 'neutral'}>{PRODUCTION_STATUS_LABELS[o.status] ?? o.status}</Badge> },
              { key: 'cost', header: 'Tannarx', align: 'right', render: (o: Order) => <span className="tabular">{money(o.actual_total_cost || o.standard_cost)}</span> },
            ]}
            rows={orders}
            rowKey={(o) => o.id}
            empty="Ish buyurtmalari topilmadi"
          />
        </Card>
      )}

      {tab === 'boms' && (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'name', header: 'Retsept', render: (b: Bom) => <div><div className="font-medium text-fg">{b.name}</div><div className="text-[11px] text-fg-subtle">{b.product_name} · v{b.version}</div></div> },
              { key: 'output', header: 'Chiqish', align: 'right', render: (b: Bom) => <span className="tabular">{num(b.output_qty, 2)} {b.unit}</span> },
              { key: 'lines', header: 'Xom ashyolar', align: 'right', render: (b: Bom) => <span className="tabular">{b.line_count}</span> },
              { key: 'labor', header: 'Mehnat soati', align: 'right', hideOnMobile: true, render: (b: Bom) => <span className="tabular">{num(b.standard_labor_hours, 2)}</span> },
              { key: 'overhead', header: 'Ustama xarajat', align: 'right', hideOnMobile: true, render: (b: Bom) => <span className="tabular">{money(b.standard_overhead_per_unit)}</span> },
              { key: 'status', header: 'Holat', render: (b: Bom) => <Badge tone={b.is_active ? 'success' : 'neutral'}>{b.is_active ? 'Faol' : 'Nofaol'}</Badge> },
            ]}
            rows={boms}
            rowKey={(b) => b.id}
            empty="Retseptlar yo‘q"
          />
        </Card>
      )}

      {tab === 'analytics' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-3"><Stat label="Buyurtmalar" value={analytics.orders} hint={`${analytics.completed} yakunlangan`} /></Card>
            <Card className="p-3"><Stat label="Kechikkan" value={analytics.delayed} tone={analytics.delayed ? 'danger' : 'success'} /></Card>
            <Card className="p-3"><Stat label="Nuqson ulushi" value={`${analytics.defectRate.toFixed(1)}%`} tone={analytics.defectRate > 3 ? 'warning' : 'success'} /></Card>
            <Card className="p-3"><Stat label="O‘z vaqtida" value={`${analytics.onTimeRate.toFixed(0)}%`} tone={analytics.onTimeRate >= 80 ? 'success' : 'warning'} /></Card>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h2 className="mb-2 text-sm font-semibold text-fg">Tannarx: reja va haqiqat</h2>
              <div className="grid grid-cols-3 gap-2">
                <Stat label="Reja" value={moneyShort(analytics.standardCost)} />
                <Stat label="Haqiqat" value={moneyShort(analytics.actualCost)} />
                <Stat label="Farq" value={`${moneyShort(analytics.costVariance)} (${pct(analytics.costVariancePct, 1)})`} tone={analytics.costVariance > 0 ? 'warning' : 'success'} />
              </div>
              <div className="mt-3"><HorizontalBars data={analytics.byProduct.slice(0, 6).map((p) => ({ name: String(p.name), value: p.cost }))} /></div>
            </Card>
            <Card className="p-4">
              <h2 className="mb-2 text-sm font-semibold text-fg">Mahsulot bo‘yicha tannarx</h2>
              <DataTable
                columns={[
                  { key: 'name', header: 'Mahsulot', render: (p) => <span className="font-medium text-fg">{String(p.name)}</span> },
                  { key: 'qty', header: 'Miqdor', align: 'right', render: (p) => <span className="tabular">{num(Number(p.qty), 2)}</span> },
                  { key: 'unit', header: 'Birlik tannarx', align: 'right', render: (p) => <span className="tabular">{money(Number(p.unitCost))}</span> },
                  { key: 'var', header: 'Farq', align: 'right', render: (p) => <span className={`tabular ${Number(p.variance) > 0 ? 'text-warning' : 'text-success'}`}>{money(Number(p.variance))}</span> },
                ]}
                rows={analytics.byProduct}
                rowKey={(p) => String(p.name)}
                empty="Ma’lumot yo‘q"
              />
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
