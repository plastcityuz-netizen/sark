/** Orders — sales and purchase orders. */
import Link from 'next/link';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listOrders } from '@/server/queries';
import { branchOptions, customerOptions, productOptions, supplierOptions } from '@/server/lookups';
import { ORDER_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, STATUS_TONE } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/app/list-toolbar';
import { DocumentForm } from '@/components/app/line-form';

export const dynamic = 'force-dynamic';
type OrderRow = ReturnType<typeof listOrders>[number];

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['sales.view', 'purchases.view'])) return <AccessDenied permission="sales.view / purchases.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const type = param(sp, 'type', 'sales') === 'purchase' ? 'purchase' : 'sales';
  const status = param(sp, 'status');
  const q = param(sp, 'q');
  const canManage = info.permissions.includes(type === 'purchase' ? 'purchases.manage' : 'sales.manage');
  const rows = listOrders(db, companyId, { type, status: status || undefined, search: q || undefined });
  const total = rows.reduce((a, r) => a + r.total, 0);

  const columns: Array<Column<OrderRow>> = [
    { key: 'number', header: 'Raqam', render: (r) => <Link href={`/orders/${r.id}`} className="font-medium text-brand transition hover:text-brand-hover">{r.number}</Link> },
    { key: 'date', header: 'Sana', render: (r) => dateUz(r.date) },
    { key: 'cp', header: type === 'sales' ? 'Mijoz' : 'Ta’minotchi', render: (r) => <span className="line-clamp-1">{r.counterparty_name ?? '—'}</span> },
    { key: 'delivery', header: 'Yetkazish', hideOnMobile: true, render: (r) => dateUz(r.delivery_date) },
    { key: 'status', header: 'Holat', render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{ORDER_STATUS_LABELS[r.status] ?? r.status}</Badge> },
    { key: 'qty', header: 'Miqdor', align: 'right', hideOnMobile: true, render: (r) => <span className="tabular text-fg-muted">{r.invoiced_qty} / {r.total_qty}</span> },
    { key: 'total', header: 'Jami', align: 'right', render: (r) => <span className="tabular font-medium">{money(r.total)}</span> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Buyurtmalar"
        subtitle={type === 'sales' ? 'Mijoz buyurtmalari va ularni hisob-fakturalash' : 'Ta’minotchilarga xarid buyurtmalari'}
        actions={canManage ? (
          <DocumentForm
            mode="order"
            type={type}
            counterparties={type === 'sales' ? customerOptions(db, companyId) : supplierOptions(db, companyId)}
            products={productOptions(db, companyId, type === 'sales' ? 'sale_price' : 'cost_price')}
            branches={branchOptions(db, companyId)}
            defaultBranchId={info.branchId ?? ''}
            companyName={info.company.name}
            employeeName={info.user.fullName}
            defaultOpen={param(sp, 'new') === '1'}
            trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Yangi buyurtma</span>}
          />
        ) : undefined}
      />
      <div className="flex gap-1 border-b border-border">
        {(['sales', 'purchase'] as const).map((t) => (
          <Link key={t} href={`/orders?type=${t}`} className={`border-b-2 px-3 py-2 text-[13px] font-medium ${t === type ? 'border-brand text-brand' : 'border-transparent text-fg-muted hover:text-fg'}`}>
            {t === 'sales' ? 'Sotuv' : 'Xarid'}
          </Link>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Buyurtmalar" value={rows.length} /></Card>
        <Card className="p-3"><Stat label="Jami summa" value={moneyShort(total)} /></Card>
        <Card className="p-3"><Stat label="Tasdiqlangan" value={rows.filter((r) => r.status === 'confirmed').length} tone="info" /></Card>
        <Card className="p-3"><Stat label="Hisob-fakturalangan" value={rows.filter((r) => r.status === 'invoiced').length} tone="success" /></Card>
      </div>
      <Card className="p-4">
        <Suspense fallback={null}>
          <ListToolbar search={{ value: q, placeholder: 'Raqam yoki kontragent…' }} filters={[{ name: 'status', label: 'Holat', value: status, options: Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => ({ value, label })) }]} />
        </Suspense>
        <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty="Buyurtmalar topilmadi" />
      </Card>
    </div>
  );
}
