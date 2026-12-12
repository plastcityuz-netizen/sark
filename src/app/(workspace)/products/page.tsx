/** Products, services and product categories. */
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listCategories, listProducts } from '@/lib/services/catalog';
import { PRODUCT_TYPES } from '@/lib/labels';

const TYPE_LABELS: Record<string, string> = Object.fromEntries(Object.entries(PRODUCT_TYPES).map(([k, v]) => [k, String(v)]));
import { money, moneyShort, num } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';

export const dynamic = 'force-dynamic';
type Product = ReturnType<typeof listProducts>[number];

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['inventory.view'])) return <AccessDenied permission="inventory.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'products') === 'categories' ? 'categories' : 'products';
  const q = param(sp, 'q');
  const type = param(sp, 'type');
  const categoryId = param(sp, 'categoryId');
  const categories = listCategories(db, companyId) as Array<{ id: string; name: string; description: string | null; product_count: number }>;
  const products = listProducts(db, companyId, { search: q || undefined, type: type || undefined, categoryId: categoryId || undefined });
  const canManage = info.permissions.includes('inventory.manage');

  const columns = [
    { key: 'name', header: 'Mahsulot', render: (p: Product) => <div><div className="font-medium text-fg">{p.name}</div><div className="text-[11px] text-fg-subtle">{p.sku} · {p.category_name ?? '—'}</div></div> },
    { key: 'type', header: 'Tur', render: (p: Product) => <Badge tone={p.type === 'service' ? 'info' : 'neutral'}>{TYPE_LABELS[p.type] ?? p.type}</Badge> },
    { key: 'unit', header: 'Birlik', hideOnMobile: true, render: (p: Product) => p.unit },
    { key: 'cost', header: 'Tannarx', align: 'right' as const, render: (p: Product) => <span className="tabular text-fg-muted">{money(p.cost_price)}</span> },
    { key: 'price', header: 'Sotuv narxi', align: 'right' as const, render: (p: Product) => <span className="tabular font-medium">{money(p.sale_price)}</span> },
    { key: 'margin', header: 'Marja', align: 'right' as const, hideOnMobile: true, render: (p: Product) => <span className="tabular">{p.sale_price > 0 ? (((p.sale_price - p.cost_price) / p.sale_price) * 100).toFixed(0) + '%' : '—'}</span> },
    { key: 'stock', header: 'Qoldiq', align: 'right' as const, render: (p: Product) => <span className={`tabular ${p.stock <= p.min_stock ? 'font-semibold text-warning' : ''}`}>{num(p.stock, 2)}</span> },
    { key: 'status', header: 'Holat', render: (p: Product) => <Badge tone={p.is_active ? 'success' : 'neutral'}>{p.is_active ? 'Faol' : 'Nofaol'}</Badge> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Mahsulotlar"
        subtitle="Tovarlar, xizmatlar va kategoriyalar"
        actions={canManage ? (
          <>
            <FormModal trigger={<span className="btn-secondary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition"><Plus className="h-3.5 w-3.5" /> Kategoriya</span>} title="Yangi kategoriya" fields={[{ name: 'name', label: 'Nomi', required: true }, { name: 'description', label: 'Izoh', full: true }]} endpoint="/categories" size="sm" />
            <FormModal
              trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Yangi mahsulot</span>}
              defaultOpen={param(sp, 'new') === '1'}
              title="Yangi mahsulot"
              fields={[
                { name: 'name', label: 'Nomi', required: true, full: true },
                { name: 'sku', label: 'SKU (bo‘sh qolsa avtomatik)' },
                { name: 'type', label: 'Turi', type: 'select', defaultValue: 'goods', options: Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })) },
                { name: 'categoryId', label: 'Kategoriya', type: 'select', options: categories.map((c) => ({ value: c.id, label: c.name })) },
                { name: 'unit', label: 'O‘lchov birligi', defaultValue: 'dona' },
                { name: 'costPrice', label: 'Tannarx', type: 'money', defaultValue: 0 },
                { name: 'salePrice', label: 'Sotuv narxi', type: 'money', defaultValue: 0 },
                { name: 'minStock', label: 'Minimal qoldiq', type: 'number', defaultValue: 0 },
                { name: 'description', label: 'Izoh', type: 'textarea', full: true },
              ]}
              endpoint="/products"
            />
          </>
        ) : undefined}
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'products', label: 'Mahsulotlar', badge: products.length }, { id: 'categories', label: 'Kategoriyalar', badge: categories.length }]} active={tab} />
      </Suspense>
      {tab === 'products' ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-3"><Stat label="Pozitsiyalar" value={products.length} /></Card>
            <Card className="p-3"><Stat label="Tannarx qiymati" value={moneyShort(products.reduce((a, p) => a + Number(p.stock) * p.cost_price, 0))} /></Card>
            <Card className="p-3"><Stat label="Sotuv qiymati" value={moneyShort(products.reduce((a, p) => a + Number(p.stock) * p.sale_price, 0))} tone="success" /></Card>
            <Card className="p-3"><Stat label="Kam qoldiq" value={products.filter((p) => p.stock <= p.min_stock).length} tone="warning" /></Card>
          </div>
          <Card className="p-4">
            <Suspense fallback={null}>
              <ListToolbar
                search={{ value: q, placeholder: 'Nomi yoki SKU…' }}
                filters={[
                  { name: 'type', label: 'Tur', value: type, options: Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'categoryId', label: 'Kategoriya', value: categoryId, options: categories.map((c) => ({ value: c.id, label: c.name })) },
                ]}
              />
            </Suspense>
            <DataTable columns={columns} rows={products} rowKey={(p) => p.id} empty="Mahsulotlar topilmadi" />
          </Card>
        </>
      ) : (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'name', header: 'Kategoriya', render: (c) => <span className="font-medium text-fg">{c.name}</span> },
              { key: 'description', header: 'Izoh', render: (c) => c.description ?? '—' },
              { key: 'count', header: 'Mahsulotlar', align: 'right', render: (c) => <span className="tabular">{c.product_count}</span> },
            ]}
            rows={categories}
            rowKey={(c) => c.id}
            empty="Kategoriyalar yo‘q"
          />
        </Card>
      )}
    </div>
  );
}
