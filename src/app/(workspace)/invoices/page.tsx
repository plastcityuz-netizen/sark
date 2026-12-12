/**
 * Invoices — sales and purchase lists with filters, totals and creation.
 */
import Link from 'next/link';
import { Suspense } from 'react';
import { FilePlus2, FileSpreadsheet, FileText } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView as hasPermission } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listInvoices } from '@/server/queries';
import { customerOptions, productOptions, supplierOptions, warehouseOptions } from '@/server/lookups';
import { INVOICE_STATUS_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, STATUS_TONE } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/app/list-toolbar';
import { DocumentForm } from '@/components/app/line-form';
import { exportUrl } from '@/lib/api-client';

export const dynamic = 'force-dynamic';

type InvoiceRow = ReturnType<typeof listInvoices>[number];

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!hasPermission(info, ['sales.view', 'purchases.view'])) return <AccessDenied permission="sales.view / purchases.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const type = param(sp, 'type', 'sales') === 'purchase' ? 'purchase' : 'sales';
  const status = param(sp, 'status');
  const q = param(sp, 'q');
  const canManage = info.permissions.includes(type === 'purchase' ? 'purchases.manage' : 'sales.manage');
  const canView = info.permissions.includes(type === 'purchase' ? 'purchases.view' : 'sales.view');

  const rows = canView
    ? listInvoices(db, companyId, { type, status: status && status !== 'overdue' ? status : undefined, search: q || undefined, from: param(sp, 'from') || undefined, to: param(sp, 'to') || undefined, limit: 300 })
    : [];
  const filtered = status === 'overdue' ? rows.filter((r) => r.status !== 'paid' && r.status !== 'void' && r.due_date < new Date().toISOString().slice(0, 10)) : rows;

  const total = filtered.reduce((a, r) => a + r.total, 0);
  const paid = filtered.reduce((a, r) => a + r.paid_amount, 0);
  const outstanding = total - paid;

  const columns: Array<Column<InvoiceRow>> = [
    { key: 'number', header: 'Raqam', render: (r) => <Link href={`/invoices/${r.id}`} className="font-medium text-brand transition hover:text-brand-hover">{r.number}</Link> },
    { key: 'date', header: 'Sana', render: (r) => dateUz(r.date) },
    { key: 'cp', header: type === 'sales' ? 'Mijoz' : 'Ta’minotchi', render: (r) => <span className="line-clamp-1">{r.counterparty_name ?? '—'}</span> },
    { key: 'due', header: 'Muddat', hideOnMobile: true, render: (r) => <span className={r.status !== 'paid' && r.due_date < new Date().toISOString().slice(0, 10) ? 'font-medium text-danger' : ''}>{dateUz(r.due_date)}</span> },
    { key: 'status', header: 'Holat', render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{INVOICE_STATUS_LABELS[r.status] ?? r.status}</Badge> },
    { key: 'total', header: 'Jami', align: 'right', render: (r) => <span className="tabular font-medium">{money(r.total)}</span> },
    { key: 'paid', header: 'To‘langan', align: 'right', hideOnMobile: true, render: (r) => <span className="tabular text-fg-muted">{money(r.paid_amount)}</span> },
    { key: 'out', header: 'Qarz', align: 'right', render: (r) => <span className={`tabular font-medium ${r.total - r.paid_amount > 0.01 ? 'text-warning' : 'text-fg-subtle'}`}>{money(r.total - r.paid_amount)}</span> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hisob-fakturalar"
        subtitle={type === 'sales' ? 'Sotuv hisob-fakturalari, to‘lovlar va qarzdorlik' : 'Xarid hisob-fakturalari va ta’minotchilar qarzi'}
        actions={
          <>
            <a href={exportUrl('invoices', 'xlsx', { type, from: param(sp, 'from'), to: param(sp, 'to') })} className="btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </a>
            {canManage && (
              <DocumentForm
                mode="invoice"
                type={type}
                counterparties={type === 'sales' ? customerOptions(db, companyId) : supplierOptions(db, companyId)}
                products={productOptions(db, companyId, type === 'sales' ? 'sale_price' : 'cost_price')}
                warehouses={warehouseOptions(db, companyId)}
                defaultOpen={param(sp, 'new') === '1'}
                trigger={
                  <span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition">
                    <FilePlus2 className="h-3.5 w-3.5" /> Yangi hisob-faktura
                  </span>
                }
              />
            )}
          </>
        }
      />

      <div className="flex gap-1 border-b border-border">
        {(['sales', 'purchase'] as const).map((t) => (
          <Link
            key={t}
            href={`/invoices?type=${t}`}
            className={`border-b-2 px-3 py-2 text-[13px] font-medium ${t === type ? 'border-brand text-brand' : 'border-transparent text-fg-muted hover:text-fg'}`}
          >
            {t === 'sales' ? 'Sotuv' : 'Xarid'}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Hujjatlar" value={filtered.length} /></Card>
        <Card className="p-3"><Stat label="Jami summa" value={moneyShort(total)} /></Card>
        <Card className="p-3"><Stat label="To‘langan" value={moneyShort(paid)} tone="success" /></Card>
        <Card className="p-3"><Stat label="Qarzdorlik" value={moneyShort(outstanding)} tone={outstanding > 0 ? 'warning' : 'neutral'} /></Card>
      </div>

      <Card className="p-4">
        <Suspense fallback={null}>
          <ListToolbar
            search={{ value: q, placeholder: 'Raqam yoki mijoz…' }}
            filters={[
              { name: 'status', label: 'Holat', value: status, options: [...Object.entries(INVOICE_STATUS_LABELS).map(([value, label]) => ({ value, label })), { value: 'overdue', label: 'Muddati o‘tgan' }] },
            ]}
          />
        </Suspense>
        <DataTable columns={columns} rows={filtered} rowKey={(r) => r.id} empty="Hisob-fakturalar topilmadi" emptyDescription="Filtrlarni o‘zgartiring yoki yangi hujjat yarating." />
      </Card>
      <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
        <FileText className="h-3 w-3" /> To‘lov usuli: {Object.values(PAYMENT_METHOD_LABELS).slice(0, 3).join(', ')} va boshqalar.
      </p>
    </div>
  );
}
