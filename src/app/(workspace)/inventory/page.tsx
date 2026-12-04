/**
 * Ombor — warehouses, goods receipt, dispatch, transfers and stock counts.
 *
 * Tab "Omborlar" is the overview: one card per warehouse with its value, number
 * of SKUs, low-stock count, occupancy of the storage locations and activity.
 * The other tabs are the documents that move stock. All data comes from the
 * services, so a document is posted to the ledger in the same transaction as
 * the stock movement.
 */
import { Suspense } from 'react';
import { ArrowLeftRight, ArrowRight, ClipboardCheck, FileSpreadsheet, PackageMinus, PackagePlus, Pencil, Plus, Warehouse as WarehouseIcon } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listStockBalances, listStockCounts } from '@/server/queries';
import { listBranches, listCustomers, listEmployees, listProducts, listSuppliers, listWarehouses } from '@/lib/services/catalog';
import { listWarehouseLocations } from '@/lib/services/inventory';
import { listStockHistory, stockDocumentsFor, stockDocumentsForCount, warehouseCards } from '@/server/warehouse';
import { warehouseOptions } from '@/server/lookups';
import { MOVEMENT_LABELS, PRODUCT_TYPES, WAREHOUSE_TYPES } from '@/lib/labels';
import { dateUz, money, moneyShort, num } from '@/lib/format';
import { todayISO } from '@/lib/core/dates';
import { param } from '@/lib/period';
import { exportUrl } from '@/lib/api-client';
import { Badge, Card, EmptyState, PageHeader, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';
import { StockCountForm } from '@/components/app/stock-count-form';
import {
  BalanceLocationSelect, CountDocuments, LocationsModal, StockOperationForm, TransferForm, WarehouseModal,
  type BalanceChoice, type LocationChoice,
} from '@/components/app/warehouse-forms';

export const dynamic = 'force-dynamic';
type Balance = ReturnType<typeof listStockBalances>[number];
type Count = ReturnType<typeof listStockCounts>[number];
type History = ReturnType<typeof listStockHistory>['rows'][number];

const TABS = ['warehouses', 'receipt', 'dispatch', 'transfer', 'counts'] as const;
type Tab = (typeof TABS)[number];

const TYPE_TONE: Record<string, 'brand' | 'info' | 'success' | 'warning' | 'neutral'> = {
  main: 'brand', raw: 'info', finished: 'success', goods: 'warning', transit: 'neutral',
};
const PAGE_SIZE = 25;
type SearchParams = Record<string, string | string[] | undefined>;
const chip = 'inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-medium text-fg transition hover:bg-surface-2';

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['inventory.view'])) return <AccessDenied permission="inventory.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab: Tab = (TABS as readonly string[]).includes(param(sp, 'tab')) ? (param(sp, 'tab') as Tab) : 'warehouses';
  const q = param(sp, 'q');
  const warehouseId = param(sp, 'warehouseId');
  const low = param(sp, 'low') === '1';
  const canManage = info.permissions.includes('inventory.manage');
  const today = todayISO();

  const warehouses = listWarehouses(db, companyId).filter((w) => w.is_active === 1);
  const whOptions = warehouseOptions(db, companyId);
  const products = listProducts(db, companyId, { activeOnly: true }).filter((p) => p.type !== 'service');
  const locationRows = listWarehouseLocations(db, companyId);
  const locations: LocationChoice[] = locationRows
    .filter((l) => l.is_active === 1)
    .map((l) => ({ id: l.id, warehouseId: l.warehouse_id, code: l.code, name: l.name }));
  // every product × warehouse row; a real stock position is a row that has a balance.
  // The warehouse filter is applied here so that "low stock" keeps its company-wide
  // meaning (a product below its minimum in total) in every view.
  const everyRow = listStockBalances(db, companyId, { search: q || undefined });
  const allBalances = warehouseId ? everyRow.filter((b) => b.warehouse_id === warehouseId) : everyRow;
  const isLow = (b: Balance) => b.min_stock > 0 && b.total_qty <= b.min_stock;
  const positions = allBalances.filter((b) => b.has_balance);
  const balances = low ? allBalances.filter(isLow) : positions;
  const balanceRows: BalanceChoice[] = db
    .prepare('SELECT warehouse_id AS warehouseId, product_id AS productId, qty, location_id AS locationId FROM stock_balances WHERE company_id = ?')
    .all(companyId) as BalanceChoice[];
  const totalValue = positions.reduce((a, b) => a + b.value, 0);
  const lowCount = new Set(everyRow.filter(isLow).map((b) => b.product_id)).size;
  const locationById = new Map(locationRows.map((l) => [l.id, l]));

  /* ── reference data for the forms ── */
  const accountChoices = db
    .prepare('SELECT code, name, type FROM accounts WHERE company_id = ? AND is_active = 1 ORDER BY code')
    .all(companyId) as Array<{ code: string; name: string; type: string }>;
  const suppliers = listSuppliers(db, companyId, { activeOnly: true }).map((s) => ({ value: s.id, label: s.name }));
  const customers = listCustomers(db, companyId, { activeOnly: true }).map((c) => ({ value: c.id, label: c.name }));
  const branches = listBranches(db, companyId).filter((b) => b.is_active === 1).map((b) => ({ value: b.id, label: `${b.code} — ${b.name}` }));
  const managers = listEmployees(db, companyId, { status: 'active' }).map((e) => ({ value: e.id, label: e.full_name }));
  const typeChoices = Object.entries(WAREHOUSE_TYPES).map(([value, label]) => ({ value, label }));
  const productChoices = products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, unit: p.unit, cost: p.cost_price }));
  const countProducts = products.map((p) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    unit: p.unit,
    qty: balanceRows.filter((b) => b.productId === p.id && (!warehouseId || b.warehouseId === warehouseId)).reduce((a, b) => a + b.qty, 0),
  }));

  /* ── tab data ── */
  const cards = tab === 'warehouses' ? warehouseCards(db, companyId) : [];
  const defaultKind = tab === 'receipt' ? 'in' : tab === 'dispatch' ? 'out' : 'transfer';
  const kindParam = param(sp, 'kind');
  const kind = (['all', 'in', 'out', 'transfer'].includes(kindParam) ? kindParam : defaultKind) as 'all' | 'in' | 'out' | 'transfer';
  const page = Math.max(1, Number(param(sp, 'page', '1')) || 1);
  const history =
    tab === 'warehouses'
      ? null
      : listStockHistory(db, companyId, {
          warehouseId: warehouseId || undefined,
          kind,
          type: param(sp, 'type') || undefined,
          search: q || undefined,
          from: param(sp, 'from') || undefined,
          to: param(sp, 'to') || undefined,
          page,
          pageSize: PAGE_SIZE,
        });
  const historyDocs = history ? stockDocumentsFor(db, companyId, history.rows.map((r) => r.operation_id ?? '')) : [];
  const docsByOperation = new Map<string, typeof historyDocs>();
  for (const d of historyDocs) {
    if (!d.operation_id) continue;
    docsByOperation.set(d.operation_id, [...(docsByOperation.get(d.operation_id) ?? []), d]);
  }
  const counts = tab === 'counts' ? listStockCounts(db, companyId) : [];
  const countDocs = tab === 'counts' ? counts.map((c) => ({ id: c.id, docs: stockDocumentsForCount(db, companyId, c.id) })) : [];
  const countDocById = new Map(countDocs.map((c) => [c.id, c.docs]));

  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Ombor"
        subtitle="Omborlar, qabul qilish, jo‘natish, o‘tkazmalar va inventarizatsiya"
        actions={
          <>
            <a href={exportUrl('stock', 'xlsx', { warehouseId: warehouseId || undefined })} className={chip}>
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </a>
            {canManage && (
              <WarehouseModal types={typeChoices} branches={branches} managers={managers} trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Yangi ombor</span>} />
            )}
          </>
        }
      />

      <Suspense fallback={null}>
        <Tabs
          items={[
            { id: 'warehouses', label: 'Omborlar', badge: warehouses.length },
            { id: 'receipt', label: 'Qabul qilish' },
            { id: 'dispatch', label: 'Jo‘natish' },
            { id: 'transfer', label: 'O‘tkazmalar' },
            { id: 'counts', label: 'Inventarizatsiya', badge: tab === 'counts' ? counts.length : undefined },
          ]}
          active={tab}
        />
      </Suspense>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Pozitsiyalar" value={positions.length} hint="mahsulot × ombor" /></Card>
        <Card className="p-3"><Stat label="Qiymat" value={moneyShort(totalValue)} /></Card>
        <Card className="p-3"><Stat label="Kam qoldiq" value={lowCount} hint="mahsulot" tone={lowCount ? 'warning' : 'neutral'} /></Card>
        <Card className="p-3"><Stat label="Omborlar" value={warehouses.length} /></Card>
      </div>

      {/* ───────────── Omborlar ───────────── */}
      {tab === 'warehouses' && (
        <>
          <Suspense fallback={null}>
            <ListToolbar
              search={{ value: q, placeholder: 'Mahsulot yoki SKU…' }}
              filters={[{ name: 'warehouseId', label: 'Ombor', value: warehouseId, options: whOptions }]}
              toggles={[{ name: 'low', label: 'Faqat kam qoldiq', checked: low }]}
            />
          </Suspense>

          {cards.length === 0 ? (
            <EmptyState title="Omborlar yo‘q" description="Birinchi omborni yarating — keyin qabul qilish va jo‘natish hujjatlari shu yerda ko‘rinadi." />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {cards.map((c) => {
                const own = locationRows.filter((l) => l.warehouse_id === c.id && l.is_active === 1);
                return (
                  <Card key={c.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-fg">{c.code}</span>
                          <Badge tone={TYPE_TONE[c.type] ?? 'neutral'}>{WAREHOUSE_TYPES[c.type] ?? c.type}</Badge>
                          {!c.isActive && <Badge tone="neutral">Faol emas</Badge>}
                        </div>
                        <h2 className="mt-1 truncate text-base font-semibold text-fg">{c.name}</h2>
                        <p className="mt-0.5 text-xs text-fg-muted">
                          {[c.address, c.branchName, c.managerName ? `mudir ${c.managerName}` : null].filter(Boolean).join(' · ') || 'Manzil kiritilmagan'}
                        </p>
                      </div>
                      {canManage && (
                        <div className="flex shrink-0 items-center gap-1">
                          <LocationsModal
                            warehouseId={c.id}
                            warehouseName={c.name}
                            initial={own}
                            canManage={canManage}
                            trigger={<button type="button" className={chip} title="Joylar (stellajlar)">Joylar</button>}
                          />
                          <WarehouseModal
                            initial={{ id: c.id, name: c.name, code: c.code, type: c.type, branchId: c.branchId ?? '', address: c.address ?? '', managerEmployeeId: c.managerId ?? '' }}
                            types={typeChoices}
                            branches={branches}
                            managers={managers}
                            trigger={<button type="button" className="rounded-lg p-2 text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label={`${c.name} omborini tahrirlash`}><Pencil className="h-3.5 w-3.5" /></button>}
                          />
                        </div>
                      )}
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-3">
                      <div>
                        <div className="text-[11px] text-fg-subtle">Qiymat</div>
                        <div className="tabular mt-0.5 text-sm font-semibold text-fg">{moneyShort(c.value)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-fg-subtle">SKU</div>
                        <div className="tabular mt-0.5 text-sm font-semibold text-fg">{c.skuCount}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-fg-subtle">Kam</div>
                        <div className={`tabular mt-0.5 text-sm font-semibold ${c.lowCount ? 'text-warning' : 'text-fg'}`}>{c.lowCount}</div>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="flex items-center justify-between text-[11px] text-fg-subtle">
                        <span>Bandlik</span>
                        <span className="tabular text-fg-muted">
                          {c.occupancyPct === null ? 'joylar belgilanmagan' : `${c.occupancyPct}% · ${c.occupiedLocations}/${c.locations.length} joy`}
                        </span>
                      </div>
                      <Progress value={c.occupancyPct ?? 0} tone={c.occupancyPct !== null && c.occupancyPct >= 90 ? 'warning' : 'brand'} className="mt-1.5" />
                      {c.locations.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {c.locations.map((l) => (
                            <span
                              key={l.id}
                              title={`${l.name ?? l.code}: ${l.productCount ? `${l.productCount} ta mahsulot` : 'bo‘sh'}`}
                              className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] ${l.productCount > 0 ? 'border-border bg-surface-2 text-fg-muted' : 'border-dashed border-border text-fg-subtle'}`}
                            >
                              {l.code}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-fg-subtle">
                      <span>Oxirgi 7 kunda {c.movements7d} ta harakat</span>
                      <a href={`/inventory?tab=receipt&warehouseId=${c.id}`} className="inline-flex items-center gap-1 text-brand hover:underline">
                        Qabul qilish
                        <ArrowRight className="h-3 w-3" aria-hidden />
                      </a>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-fg">
                Qoldiqlar{selectedWarehouse ? ` — ${selectedWarehouse.name}` : ' — barcha omborlar'}
              </h3>
              <a href={`/inventory?tab=counts${warehouseId ? `&warehouseId=${warehouseId}` : ''}`} className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
                Inventarizatsiya
                <ArrowRight className="h-3 w-3" aria-hidden />
              </a>
            </div>
            <DataTable
              columns={[
                { key: 'name', header: 'Mahsulot', render: (b: Balance) => <div><div className="font-medium text-fg">{b.name}</div><div className="text-[11px] text-fg-subtle">{b.sku} · {(PRODUCT_TYPES as Record<string, string>)[b.type] ?? b.type}</div></div> },
                { key: 'wh', header: 'Ombor', render: (b: Balance) => <div><div>{b.warehouse_name}</div><div className="text-[11px] text-fg-subtle">{WAREHOUSE_TYPES[b.warehouse_type] ?? b.warehouse_type}</div></div> },
                { key: 'loc', header: 'Joy', render: (b: Balance) => (canManage && b.has_balance ? (
                  <BalanceLocationSelect
                    warehouseId={b.warehouse_id}
                    productId={b.product_id}
                    value={b.location_id ?? ''}
                    locations={locations.filter((l) => l.warehouseId === b.warehouse_id)}
                  />
                ) : (
                  <span className="font-mono text-xs text-fg-muted">{b.location_id ? locationById.get(b.location_id)?.code ?? '—' : '—'}</span>
                )) },
                { key: 'qty', header: 'Qoldiq', align: 'right', render: (b: Balance) => <span className={`tabular font-medium ${isLow(b) ? 'text-warning' : ''}`}>{num(b.qty, 2)} {b.unit}</span> },
                ...(warehouseId ? [] : [{ key: 'total', header: 'Jami', align: 'right' as const, hideOnMobile: true, render: (b: Balance) => <span className={`tabular ${isLow(b) ? 'text-warning' : 'text-fg-muted'}`}>{num(b.total_qty, 2)} {b.unit}</span> }]),
                { key: 'min', header: 'Min', align: 'right', hideOnMobile: true, render: (b: Balance) => <span className="tabular text-fg-muted">{num(b.min_stock, 2)}</span> },
                { key: 'cost', header: 'Tannarx', align: 'right', hideOnMobile: true, render: (b: Balance) => <span className="tabular text-fg-muted">{money(b.cost_price)}</span> },
                { key: 'value', header: 'Qiymat', align: 'right', render: (b: Balance) => <span className="tabular font-medium">{money(b.value)}</span> },
              ]}
              rows={balances}
              rowKey={(b) => `${b.product_id}-${b.warehouse_id}`}
              empty="Qoldiqlar topilmadi"
            />
          </Card>
        </>
      )}

      {/* ───────────── Qabul qilish / Jo‘natish ───────────── */}
      {(tab === 'receipt' || tab === 'dispatch') && (
        <>
          <Card className="p-4">
            <div className="mb-4 flex items-start gap-3">
              <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tab === 'receipt' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}>
                {tab === 'receipt' ? <PackagePlus className="h-4 w-4" /> : <PackageMinus className="h-4 w-4" />}
              </span>
              <div>
                <h2 className="text-sm font-semibold text-fg">{tab === 'receipt' ? 'Tovarni qabul qilish' : 'Tovarni jo‘natish'}</h2>
                <p className="mt-0.5 text-xs text-fg-muted">
                  {tab === 'receipt'
                    ? 'Har bir qator ombordagi qoldiqni oshiradi va zaxira hisobini debetlaydi. Hujjat raqami QK-YYYY-NNNNN shaklida beriladi.'
                    : 'Har bir qator ombordagi qoldiqni kamaytiradi va tannarxni tanlangan hisobga yozadi. Omborda yetarli qoldiq bo‘lmasa hujjat rad etiladi. Sotuv hisob-fakturasi ombordan chiqimni o‘zi yozadi — uni bu yerda qayta kiritmang.'}
                </p>
              </div>
            </div>
            {canManage ? (
              <StockOperationForm
                key={`${tab}-${warehouseId}`}
                kind={tab}
                warehouses={whOptions}
                products={productChoices}
                locations={locations}
                balances={balanceRows}
                counterparties={tab === 'receipt' ? suppliers : customers}
                accounts={accountChoices}
                today={today}
                defaultWarehouseId={warehouseId || undefined}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-fg-muted">
                Hujjat yaratish uchun “inventory.manage” ruxsati kerak.
              </p>
            )}
          </Card>
          {history && <HistoryCard history={history} docsByOperation={docsByOperation} whOptions={whOptions} tab={tab} query={sp} />}
        </>
      )}

      {/* ───────────── O‘tkazmalar ───────────── */}
      {tab === 'transfer' && (
        <>
          <Card className="p-4">
            <div className="mb-4 flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-info-soft text-info">
                <ArrowLeftRight className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-fg">Omborlar o‘rtasida o‘tkazma</h2>
                <p className="mt-0.5 text-xs text-fg-muted">
                  Tovar bitta ombordan chiqadi va ikkinchisiga kiradi — qiymat va buxgalteriya provodkasi o‘zgarmaydi.
                </p>
              </div>
            </div>
            {canManage ? (
              <TransferForm
                key={warehouseId}
                warehouses={whOptions}
                products={productChoices}
                locations={locations}
                balances={balanceRows}
                today={today}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-fg-muted">
                Hujjat yaratish uchun “inventory.manage” ruxsati kerak.
              </p>
            )}
          </Card>
          {history && <HistoryCard history={history} docsByOperation={docsByOperation} whOptions={whOptions} tab={tab} query={sp} />}
        </>
      )}

      {/* ───────────── Inventarizatsiya ───────────── */}
      {tab === 'counts' && (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-fg-subtle" />
              <h2 className="text-sm font-semibold text-fg">Inventarizatsiya aktlari</h2>
            </div>
            {canManage && (
              <StockCountForm
                warehouses={whOptions}
                products={countProducts}
                trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><ClipboardCheck className="h-3.5 w-3.5" /> Yangi inventarizatsiya</span>}
              />
            )}
          </div>
          <DataTable
            columns={[
              { key: 'number', header: 'Raqam', render: (c: Count) => <span className="font-medium text-fg">{c.number}</span> },
              { key: 'date', header: 'Sana', render: (c: Count) => dateUz(c.date) },
              { key: 'wh', header: 'Ombor', render: (c: Count) => c.warehouse_name },
              { key: 'lines', header: 'Qatorlar', align: 'right', render: (c: Count) => <span className="tabular">{c.line_count}</span> },
              { key: 'net', header: 'Farq summasi', align: 'right', render: (c: Count) => <span className="tabular font-medium">{money(c.net_amount)}</span> },
              { key: 'status', header: 'Holat', render: (c: Count) => <Badge tone="success">{c.status === 'posted' ? 'Qayd etilgan' : c.status}</Badge> },
              { key: 'notes', header: 'Izoh', hideOnMobile: true, render: (c: Count) => c.notes ?? '—' },
              {
                key: 'docs',
                header: 'Hujjatlar',
                render: (c: Count) => <CountDocuments countId={c.id} documents={countDocById.get(c.id) ?? []} canManage={canManage} />,
              },
            ]}
            rows={counts}
            rowKey={(c) => c.id}
            empty="Inventarizatsiya o‘tkazilmagan"
          />
        </Card>
      )}

      <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
        <WarehouseIcon className="h-3.5 w-3.5" />
        Ombor turlari: {Object.values(WAREHOUSE_TYPES).join(', ')}. Xizmatlar uchun qoldiq hisoblanmaydi.
      </p>
    </div>
  );
}

/** Movement history of the selected document tab, with filters and pages. */
function HistoryCard({
  history, docsByOperation, whOptions, tab, query,
}: {
  history: NonNullable<ReturnType<typeof listStockHistory>>;
  docsByOperation: Map<string, Array<{ id: string; filename: string; size: number }>>;
  whOptions: Array<{ value: string; label: string }>;
  tab: Tab;
  query: SearchParams;
}) {
  const pages = Math.max(1, Math.ceil(history.total / history.pageSize));
  const title = tab === 'receipt' ? 'Qabul qilish tarixi' : tab === 'dispatch' ? 'Jo‘natish tarixi' : 'O‘tkazmalar tarixi';
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        <span className="tabular text-xs text-fg-subtle">{history.total} ta yozuv</span>
      </div>
      <Suspense fallback={null}>
        <ListToolbar
          search={{ value: param(query, 'q'), placeholder: 'Mahsulot, izoh yoki hujjat raqami…' }}
          filters={[
            { name: 'warehouseId', label: 'Ombor', value: param(query, 'warehouseId'), options: whOptions },
            { name: 'kind', label: 'Tur', value: param(query, 'kind') || defaultKindFor(tab), options: KIND_OPTIONS },
          ]}
        />
      </Suspense>
      <DataTable
        columns={[
          { key: 'date', header: 'Sana', render: (m: History) => dateUz(m.date) },
          { key: 'type', header: 'Tur', render: (m: History) => <Badge tone={m.direction > 0 ? 'success' : 'danger'}>{MOVEMENT_LABELS[m.type] ?? m.type}</Badge> },
          { key: 'product', header: 'Mahsulot', render: (m: History) => <div><div className="font-medium text-fg">{m.product_name}</div><div className="text-[11px] text-fg-subtle">{m.sku}{m.location_code ? ` · ${m.location_code}` : ''}</div></div> },
          {
            key: 'wh',
            header: 'Ombor',
            render: (m: History) =>
              m.to_warehouse_name ? (
                <span className="inline-flex flex-wrap items-center gap-1">
                  {m.warehouse_name}
                  <ArrowRight className="h-3 w-3 shrink-0 text-fg-subtle" aria-label="dan" />
                  {m.to_warehouse_name}
                </span>
              ) : (
                m.warehouse_name
              ),
          },
          { key: 'qty', header: 'Miqdor', align: 'right', render: (m: History) => <span className={`tabular font-medium ${m.direction > 0 ? 'text-success' : 'text-danger'}`}>{m.direction > 0 ? '+' : '−'}{num(m.qty, 2)} {m.unit}</span> },
          { key: 'amount', header: 'Summa', align: 'right', render: (m: History) => <span className="tabular">{money(m.amount)}</span> },
          {
            key: 'doc',
            header: 'Hujjat',
            render: (m: History) => {
              const docs = m.operation_id ? docsByOperation.get(m.operation_id) ?? [] : [];
              return (
                <div className="space-y-0.5 text-[11px]">
                  <div className="font-mono text-fg">{m.operation_number ?? '—'}</div>
                  {m.counterparty_name && <div className="text-fg-muted">{m.counterparty_name}</div>}
                  {m.journal_number && <div className="text-fg-subtle">Provodka {m.journal_number}</div>}
                  {docs.map((d) => (
                    <a key={d.id} href={`/api/stock/documents/${d.id}`} target="_blank" rel="noreferrer" className="block truncate text-brand hover:underline">
                      {d.filename}
                    </a>
                  ))}
                </div>
              );
            },
          },
          { key: 'by', header: 'Kim', hideOnMobile: true, render: (m: History) => <span className="text-fg-muted">{m.created_by_name ?? '—'}</span> },
          { key: 'desc', header: 'Izoh', hideOnMobile: true, render: (m: History) => <span className="text-fg-muted">{m.description ?? '—'}</span> },
        ]}
        rows={history.rows}
        rowKey={(m) => m.id}
        empty="Hujjatlar hali yo‘q"
      />
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between text-xs text-fg-muted">
          <span className="tabular">{history.page}-sahifa / {pages}</span>
          <div className="flex gap-1.5">
            {history.page > 1 && <a href={pageHref(tab, history.page - 1, query)} className={chip}>Oldingi</a>}
            {history.page < pages && <a href={pageHref(tab, history.page + 1, query)} className={chip}>Keyingi</a>}
          </div>
        </div>
      )}
    </Card>
  );
}

const KIND_OPTIONS = [
  { value: 'all', label: 'Barchasi' },
  { value: 'in', label: 'Kirim' },
  { value: 'out', label: 'Chiqim' },
  { value: 'transfer', label: 'O‘tkazma' },
];
const defaultKindFor = (tab: Tab) => (tab === 'receipt' ? 'in' : tab === 'dispatch' ? 'out' : 'transfer');

/** Page link that keeps the active warehouse filter and search text. */
function pageHref(tab: Tab, page: number, query: SearchParams) {
  const keep = new URLSearchParams();
  for (const name of ['warehouseId', 'q', 'kind', 'type', 'from', 'to']) {
    const value = param(query, name);
    if (value) keep.set(name, value);
  }
  keep.set('tab', tab);
  keep.set('page', String(page));
  return `/inventory?${keep.toString()}`;
}
