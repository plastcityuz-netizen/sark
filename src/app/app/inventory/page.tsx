/** Inventory — stock balances, movements, stock counts and warehouse transfers. */
import { Suspense } from 'react';
import { ArrowLeftRight, ClipboardCheck, FileSpreadsheet, PackagePlus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { listStockBalances, listStockCounts, listStockMovements } from '@/server/queries';
import { listProducts, listWarehouses } from '@/lib/services/catalog';
import { productOptions, warehouseOptions } from '@/server/lookups';
import { MOVEMENT_LABELS, PRODUCT_TYPES, WAREHOUSE_TYPES } from '@/lib/labels';
import { dateUz, money, moneyShort, num } from '@/lib/format';
import { param } from '@/lib/period';
import { exportUrl } from '@/lib/api-client';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';
import { StockCountForm } from '@/components/app/stock-count-form';

export const dynamic = 'force-dynamic';
type Balance = ReturnType<typeof listStockBalances>[number];
type Movement = ReturnType<typeof listStockMovements>[number];
type Count = ReturnType<typeof listStockCounts>[number];

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'stock');
  const q = param(sp, 'q');
  const warehouseId = param(sp, 'warehouseId');
  const low = param(sp, 'low') === '1';
  const canManage = info.permissions.includes('inventory.manage');
  const warehouses = listWarehouses(db, companyId);
  const whOptions = warehouseOptions(db, companyId);

  const balances = listStockBalances(db, companyId, { warehouseId: warehouseId || undefined, search: q || undefined, lowOnly: low });
  const movements = listStockMovements(db, companyId, { warehouseId: warehouseId || undefined, type: param(sp, 'type') || undefined, limit: 300 });
  const counts = listStockCounts(db, companyId);
  const totalValue = balances.reduce((a, b) => a + b.value, 0);
  const lowCount = balances.filter((b) => b.min_stock > 0 && b.qty < b.min_stock).length;

  const countProducts = listProducts(db, companyId, { activeOnly: true })
    .filter((p) => p.type !== 'service')
    .map((p) => ({ id: p.id, name: p.name, sku: p.sku, unit: p.unit, qty: balances.filter((b) => b.product_id === p.id && (!warehouseId || b.warehouse_id === warehouseId)).reduce((a, b) => a + b.qty, 0) }));

  
  return (
    <div className="space-y-4">
      <PageHeader
        title="Ombor"
        subtitle="Qoldiqlar, harakatlar, inventarizatsiya va omborlar o‘rtasida ko‘chirish"
        actions={
          <>
            <a href={exportUrl('stock', 'xlsx', { warehouseId: warehouseId || undefined })} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><FileSpreadsheet className="h-3.5 w-3.5" /> Excel</a>
            {canManage && (
              <>
                <FormModal
                  trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><ArrowLeftRight className="h-3.5 w-3.5" /> Ko‘chirish</span>}
                  title="Omborlar o‘rtasida ko‘chirish"
                  fields={[
                    { name: 'productId', label: 'Mahsulot', type: 'select', required: true, options: productOptions(db, companyId), full: true },
                    { name: 'fromWarehouseId', label: 'Qayerdan', type: 'select', required: true, options: whOptions },
                    { name: 'toWarehouseId', label: 'Qayerga', type: 'select', required: true, options: whOptions },
                    { name: 'qty', label: 'Miqdor', type: 'number', required: true, min: 0.0001 },
                    { name: 'date', label: 'Sana', type: 'date', defaultValue: new Date().toISOString().slice(0, 10) },
                    { name: 'description', label: 'Izoh', full: true },
                  ]}
                  endpoint="/stock/transfer"
                />
                <FormModal
                  trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><PackagePlus className="h-3.5 w-3.5" /> Kirim / chiqim</span>}
                  title="Qo‘lda kirim yoki chiqim"
                  fields={[
                    { name: 'productId', label: 'Mahsulot', type: 'select', required: true, options: productOptions(db, companyId), full: true },
                    { name: 'warehouseId', label: 'Ombor', type: 'select', required: true, options: whOptions },
                    { name: 'type', label: 'Tur', type: 'select', defaultValue: 'receipt', options: [{ value: 'receipt', label: 'Kirim' }, { value: 'issue', label: 'Chiqim' }] },
                    { name: 'qty', label: 'Miqdor', type: 'number', required: true, min: 0.0001 },
                    { name: 'unitCost', label: 'Birlik tannarxi (ixtiyoriy)', type: 'money' },
                    { name: 'description', label: 'Izoh', full: true },
                  ]}
                  endpoint="/stock/movements"
                />
                <StockCountForm warehouses={whOptions} products={countProducts} trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-white shadow-sm hover:bg-brand-hover"><ClipboardCheck className="h-3.5 w-3.5" /> Inventarizatsiya</span>} />
              </>
            )}
          </>
        }
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'stock', label: 'Qoldiqlar', badge: balances.length }, { id: 'movements', label: 'Harakatlar', badge: movements.length }, { id: 'counts', label: 'Inventarizatsiya', badge: counts.length }]} active={tab} />
      </Suspense>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Pozitsiyalar" value={balances.length} /></Card>
        <Card className="p-3"><Stat label="Qiymat" value={moneyShort(totalValue)} /></Card>
        <Card className="p-3"><Stat label="Kam qoldiq" value={lowCount} tone={lowCount ? 'warning' : 'neutral'} /></Card>
        <Card className="p-3"><Stat label="Omborlar" value={warehouses.length} /></Card>
      </div>

      {tab === 'stock' && (
        <Card className="p-4">
          <Suspense fallback={null}>
            <ListToolbar
              search={{ value: q, placeholder: 'Mahsulot yoki SKU…' }}
              filters={[{ name: 'warehouseId', label: 'Ombor', value: warehouseId, options: whOptions }]}
              extra={
                <label className="flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-xs text-fg-muted">
                  <input type="checkbox" checked={low} onChange={(e) => { const next = new URLSearchParams(sp as Record<string, string>); if (e.target.checked) next.set('low', '1'); else next.delete('low'); window.location.search = next.toString(); }} className="h-3.5 w-3.5 accent-[var(--brand)]" />
                  Faqat kam qoldiq
                </label>
              }
            />
          </Suspense>
          <DataTable
            columns={[
              { key: 'name', header: 'Mahsulot', render: (b: Balance) => <div><div className="font-medium text-fg">{b.name}</div><div className="text-[11px] text-fg-subtle">{b.sku} · {(PRODUCT_TYPES as Record<string, string>)[b.type] ?? b.type}</div></div> },
              { key: 'wh', header: 'Ombor', render: (b: Balance) => <div><div>{b.warehouse_name}</div><div className="text-[11px] text-fg-subtle">{WAREHOUSE_TYPES[b.warehouse_type] ?? b.warehouse_type}</div></div> },
              { key: 'qty', header: 'Qoldiq', align: 'right', render: (b: Balance) => <span className={`tabular font-medium ${b.min_stock > 0 && b.qty < b.min_stock ? 'text-warning' : ''}`}>{num(b.qty, 2)} {b.unit}</span> },
              { key: 'min', header: 'Min', align: 'right', hideOnMobile: true, render: (b: Balance) => <span className="tabular text-fg-muted">{num(b.min_stock, 2)}</span> },
              { key: 'cost', header: 'Tannarx', align: 'right', hideOnMobile: true, render: (b: Balance) => <span className="tabular text-fg-muted">{money(b.cost_price)}</span> },
              { key: 'value', header: 'Qiymat', align: 'right', render: (b: Balance) => <span className="tabular font-medium">{money(b.value)}</span> },
            ]}
            rows={balances}
            rowKey={(b) => `${b.product_id}-${b.warehouse_id}`}
            empty="Qoldiqlar topilmadi"
          />
        </Card>
      )}

      {tab === 'movements' && (
        <Card className="p-4">
          <Suspense fallback={null}>
            <ListToolbar filters={[{ name: 'warehouseId', label: 'Ombor', value: warehouseId, options: whOptions }, { name: 'type', label: 'Tur', value: param(sp, 'type'), options: Object.entries(MOVEMENT_LABELS).map(([value, label]) => ({ value, label })) }]} />
          </Suspense>
          <DataTable
            columns={[
              { key: 'date', header: 'Sana', render: (m: Movement) => dateUz(m.date) },
              { key: 'type', header: 'Tur', render: (m: Movement) => <Badge tone={m.direction > 0 ? 'success' : 'danger'}>{MOVEMENT_LABELS[m.type] ?? m.type}</Badge> },
              { key: 'product', header: 'Mahsulot', render: (m: Movement) => <div><div className="font-medium text-fg">{m.product_name}</div><div className="text-[11px] text-fg-subtle">{m.sku}</div></div> },
              { key: 'wh', header: 'Ombor', render: (m: Movement) => (m.to_warehouse_name ? `${m.warehouse_name} → ${m.to_warehouse_name}` : m.warehouse_name) },
              { key: 'qty', header: 'Miqdor', align: 'right', render: (m: Movement) => <span className={`tabular font-medium ${m.direction > 0 ? 'text-success' : 'text-danger'}`}>{m.direction > 0 ? '+' : '−'}{num(m.qty, 2)} {m.unit}</span> },
              { key: 'amount', header: 'Summa', align: 'right', render: (m: Movement) => <span className="tabular">{money(m.amount)}</span> },
              { key: 'desc', header: 'Izoh', hideOnMobile: true, render: (m: Movement) => <span className="text-fg-muted">{m.description ?? '—'}</span> },
            ]}
            rows={movements}
            rowKey={(m) => m.id}
            empty="Harakatlar topilmadi"
          />
        </Card>
      )}

      {tab === 'counts' && (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'number', header: 'Raqam', render: (c: Count) => <span className="font-medium text-fg">{c.number}</span> },
              { key: 'date', header: 'Sana', render: (c: Count) => dateUz(c.date) },
              { key: 'wh', header: 'Ombor', render: (c: Count) => c.warehouse_name },
              { key: 'lines', header: 'Qatorlar', align: 'right', render: (c: Count) => <span className="tabular">{c.line_count}</span> },
              { key: 'net', header: 'Farq summasi', align: 'right', render: (c: Count) => <span className="tabular font-medium">{money(c.net_amount)}</span> },
              { key: 'status', header: 'Holat', render: (c: Count) => <Badge tone="success">{c.status === 'posted' ? 'Qayd etilgan' : c.status}</Badge> },
              { key: 'notes', header: 'Izoh', hideOnMobile: true, render: (c: Count) => c.notes ?? '—' },
            ]}
            rows={counts}
            rowKey={(c) => c.id}
            empty="Inventarizatsiya o‘tkazilmagan"
          />
        </Card>
      )}
      <p className="text-[11px] text-fg-subtle">Ombor turlari: {Object.values(WAREHOUSE_TYPES).join(', ')}. Xizmatlar uchun qoldiq hisoblanmaydi.</p>
    </div>
  );
}
