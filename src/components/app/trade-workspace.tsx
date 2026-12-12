/**
 * Sales / purchases workspace: KPIs, invoices, orders and counterparties for one
 * side of the trade. Shared by the `/sales` and `/purchases` routes.
 */
import Link from 'next/link';
import { Suspense } from 'react';
import { FilePlus2, FileSpreadsheet } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listInvoices, listOrders } from '@/server/queries';
import { listCustomers, listSuppliers } from '@/lib/services/catalog';
import { customerOptions, productOptions, supplierOptions, warehouseOptions } from '@/server/lookups';
import { INVOICE_STATUS_LABELS, ORDER_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, STATUS_TONE } from '@/lib/format';
import { param, readPeriod } from '@/lib/period';
import { todayISO } from '@/lib/core/dates';
import { exportUrl } from '@/lib/api-client';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { Tabs } from '@/components/ui/controls';
import { DocumentForm } from '@/components/app/line-form';

type InvoiceRow = ReturnType<typeof listInvoices>[number];
type OrderRow = ReturnType<typeof listOrders>[number];
type CustomerRow = ReturnType<typeof listCustomers>[number];
type SupplierRow = ReturnType<typeof listSuppliers>[number];

export async function TradeWorkspace({ type, searchParams }: { type: 'sales' | 'purchase'; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  const db = getDb();
  const companyId = info.company.id;
  const isSales = type === 'sales';
  if (!canView(info, isSales ? 'sales.view' : 'purchases.view')) return <AccessDenied permission={isSales ? 'sales.view' : 'purchases.view'} />;
  const tab = param(sp, 'tab', 'invoices');
  const { from, to } = readPeriod(sp);
  const today = todayISO();
  const canManage = info.permissions.includes(isSales ? 'sales.manage' : 'purchases.manage');

  const invoices = listInvoices(db, companyId, { type, from, to, limit: 300 }).filter((i) => i.status !== 'void');
  const orders = listOrders(db, companyId, { type });
  const parties = isSales ? listCustomers(db, companyId) : listSuppliers(db, companyId);

  const total = invoices.reduce((a, i) => a + i.total, 0);
  const paid = invoices.reduce((a, i) => a + i.paid_amount, 0);
  const outstanding = total - paid;
  const overdue = invoices.filter((i) => i.status !== 'paid' && i.due_date < today).reduce((a, i) => a + (i.total - i.paid_amount), 0);
  const avg = invoices.length ? total / invoices.length : 0;

  const invoiceColumns = [
    { key: 'number', header: 'Raqam', render: (r: InvoiceRow) => <Link href={`/invoices/${r.id}`} className="font-medium whitespace-nowrap text-brand transition hover:text-brand-hover">{r.number}</Link> },
    { key: 'date', header: 'Sana', render: (r: InvoiceRow) => dateUz(r.date) },
    { key: 'cp', header: isSales ? 'Mijoz' : 'Ta’minotchi', render: (r: InvoiceRow) => <span className="line-clamp-1">{r.counterparty_name ?? '—'}</span> },
    { key: 'due', header: 'Muddat', hideOnMobile: true, render: (r: InvoiceRow) => <span className={r.status !== 'paid' && r.due_date < today ? 'font-medium text-danger' : ''}>{dateUz(r.due_date)}</span> },
    { key: 'status', header: 'Holat', render: (r: InvoiceRow) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{INVOICE_STATUS_LABELS[r.status] ?? r.status}</Badge> },
    { key: 'total', header: 'Jami', align: 'right' as const, render: (r: InvoiceRow) => <span className="tabular font-medium">{money(r.total)}</span> },
    { key: 'out', header: 'Qarz', align: 'right' as const, render: (r: InvoiceRow) => <span className={`tabular ${r.total - r.paid_amount > 0.01 ? 'text-warning' : 'text-fg-subtle'}`}>{money(r.total - r.paid_amount)}</span> },
  ];

  const orderColumns = [
    { key: 'number', header: 'Raqam', render: (r: OrderRow) => <Link href={`/orders/${r.id}`} className="font-medium whitespace-nowrap text-brand transition hover:text-brand-hover">{r.number}</Link> },
    { key: 'date', header: 'Sana', render: (r: OrderRow) => dateUz(r.date) },
    { key: 'cp', header: isSales ? 'Mijoz' : 'Ta’minotchi', render: (r: OrderRow) => <span className="line-clamp-1">{r.counterparty_name ?? '—'}</span> },
    { key: 'delivery', header: 'Yetkazish', hideOnMobile: true, render: (r: OrderRow) => dateUz(r.delivery_date) },
    { key: 'status', header: 'Holat', render: (r: OrderRow) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{ORDER_STATUS_LABELS[r.status] ?? r.status}</Badge> },
    { key: 'qty', header: 'Hisob-fakturalangan', align: 'right' as const, hideOnMobile: true, render: (r: OrderRow) => <span className="tabular text-fg-muted">{r.invoiced_qty} / {r.total_qty}</span> },
    { key: 'total', header: 'Jami', align: 'right' as const, render: (r: OrderRow) => <span className="tabular font-medium">{money(r.total)}</span> },
  ];

  const partyColumns = [
    { key: 'name', header: isSales ? 'Mijoz' : 'Ta’minotchi', render: (c: CustomerRow | SupplierRow) => <div><div className="font-medium text-fg">{c.name}</div><div className="text-[11px] text-fg-subtle">{c.code} · {c.phone ?? '—'}</div></div> },
    { key: 'stir', header: 'STIR', hideOnMobile: true, render: (c: CustomerRow | SupplierRow) => c.stir ?? '—' },
    { key: 'invoices', header: 'Hisob-fakturalar', align: 'right' as const, hideOnMobile: true, render: (c: CustomerRow | SupplierRow) => <span className="tabular">{c.invoice_count}</span> },
    { key: 'overdue', header: 'Muddati o‘tgan', align: 'right' as const, render: (c: CustomerRow | SupplierRow) => <span className={`tabular ${c.overdue > 0 ? 'font-medium text-danger' : 'text-fg-subtle'}`}>{money(c.overdue)}</span> },
    { key: 'balance', header: isSales ? 'Debitorlik' : 'Kreditorlik', align: 'right' as const, render: (c: CustomerRow | SupplierRow) => <span className="tabular font-medium">{money(c.balance)}</span> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={isSales ? 'Sotuv' : 'Xarid'}
        subtitle={isSales ? 'Sotuv hisob-fakturalari, buyurtmalar, mijozlar va debitorlik' : 'Xarid hisob-fakturalari, buyurtmalar, ta’minotchilar va kreditorlik'}
        actions={
          <>
            <a href={exportUrl('invoices', 'xlsx', { type, from, to })} className="btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </a>
            {canManage && (
              <DocumentForm
                mode="invoice"
                type={type}
                counterparties={isSales ? customerOptions(db, companyId) : supplierOptions(db, companyId)}
                products={productOptions(db, companyId, isSales ? 'sale_price' : 'cost_price')}
                warehouses={warehouseOptions(db, companyId)}
                defaultOpen={param(sp, 'new') === '1'}
                trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><FilePlus2 className="h-3.5 w-3.5" /> Yangi hisob-faktura</span>}
              />
            )}
          </>
        }
      />
      <Suspense fallback={null}>
        <Tabs
          items={[
            { id: 'invoices', label: 'Hisob-fakturalar', badge: invoices.length },
            { id: 'orders', label: 'Buyurtmalar', badge: orders.length },
            { id: 'parties', label: isSales ? 'Mijozlar' : 'Ta’minotchilar', badge: parties.length },
          ]}
          active={tab}
        />
      </Suspense>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Card className="p-3"><Stat label={isSales ? 'Tushum' : 'Xarid'} value={moneyShort(total)} /></Card>
        <Card className="p-3"><Stat label="Hisob-fakturalar" value={invoices.length} /></Card>
        <Card className="p-3"><Stat label="O‘rtacha chek" value={moneyShort(avg)} /></Card>
        <Card className="p-3"><Stat label={isSales ? 'Debitorlik' : 'Kreditorlik'} value={moneyShort(outstanding)} tone="warning" /></Card>
        <Card className="p-3"><Stat label="Muddati o‘tgan" value={moneyShort(overdue)} tone={overdue > 0 ? 'danger' : 'success'} /></Card>
      </div>
      <Card className="p-4">
        {tab === 'orders' ? (
          <DataTable columns={orderColumns} rows={orders} rowKey={(r) => r.id} empty="Buyurtmalar topilmadi" />
        ) : tab === 'parties' ? (
          <DataTable columns={partyColumns} rows={parties} rowKey={(c) => c.id} empty={isSales ? 'Mijozlar topilmadi' : 'Ta’minotchilar topilmadi'} />
        ) : (
          <DataTable columns={invoiceColumns} rows={invoices} rowKey={(r) => r.id} empty="Hisob-fakturalar topilmadi" emptyDescription="Yangi hisob-faktura yarating yoki boshqa davrni tanlang." />
        )}
      </Card>
      <p className="text-[11px] text-fg-subtle">
        To‘langan: {moneyShort(paid)} · Barcha hisob-fakturalar: <Link href={`/invoices?type=${type}`} className="text-brand transition hover:text-brand-hover">/invoices?type={type}</Link>
      </p>
    </div>
  );
}
