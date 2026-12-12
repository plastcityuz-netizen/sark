/** Customers and suppliers (master data). */
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listCustomers, listSuppliers } from '@/lib/services/catalog';
import { param } from '@/lib/period';
import { money, moneyShort } from '@/lib/format';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';

export const dynamic = 'force-dynamic';
type Customer = ReturnType<typeof listCustomers>[number];
type Supplier = ReturnType<typeof listSuppliers>[number];

const contactFields = [
  { name: 'name', label: 'Nomi', required: true, full: true },
  { name: 'stir', label: 'STIR' },
  { name: 'phone', label: 'Telefon', type: 'tel' as const },
  { name: 'email', label: 'Email', type: 'email' as const },
  { name: 'contactPerson', label: 'Mas’ul shaxs' },
  { name: 'paymentTermsDays', label: 'To‘lov muddati (kun)', type: 'number' as const, defaultValue: 15 },
  { name: 'address', label: 'Manzil', full: true },
  { name: 'notes', label: 'Izoh', type: 'textarea' as const, full: true },
];

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['sales.view', 'purchases.view'])) return <AccessDenied permission="sales.view / purchases.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'customers') === 'suppliers' ? 'suppliers' : 'customers';
  const q = param(sp, 'q');
  const customers = listCustomers(db, companyId, { search: q || undefined });
  const suppliers = listSuppliers(db, companyId, { search: q || undefined });
  const canSales = info.permissions.includes('sales.manage');
  const canPurch = info.permissions.includes('purchases.manage');

  const customerColumns = [
    { key: 'name', header: 'Mijoz', render: (c: Customer) => <div><div className="font-medium text-fg">{c.name}</div><div className="text-[11px] text-fg-subtle">{c.code} · {c.region ?? '—'}</div></div> },
    { key: 'stir', header: 'STIR', hideOnMobile: true, render: (c: Customer) => c.stir ?? '—' },
    { key: 'phone', header: 'Telefon', render: (c: Customer) => c.phone ?? '—' },
    { key: 'invoices', header: 'Hisob-fakturalar', align: 'right' as const, hideOnMobile: true, render: (c: Customer) => <span className="tabular">{c.invoice_count}</span> },
    { key: 'overdue', header: 'Muddati o‘tgan', align: 'right' as const, render: (c: Customer) => <span className={`tabular ${c.overdue > 0 ? 'font-medium text-danger' : 'text-fg-subtle'}`}>{money(c.overdue)}</span> },
    { key: 'balance', header: 'Qarzdorlik', align: 'right' as const, render: (c: Customer) => <span className="tabular font-medium">{money(c.balance)}</span> },
    { key: 'status', header: 'Holat', render: (c: Customer) => <Badge tone={c.is_active ? 'success' : 'neutral'}>{c.is_active ? 'Faol' : 'Nofaol'}</Badge> },
  ];
  const supplierColumns = [
    { key: 'name', header: 'Ta’minotchi', render: (s: Supplier) => <div><div className="font-medium text-fg">{s.name}</div><div className="text-[11px] text-fg-subtle">{s.code} · {s.country ?? '—'}</div></div> },
    { key: 'stir', header: 'STIR', hideOnMobile: true, render: (s: Supplier) => s.stir ?? '—' },
    { key: 'phone', header: 'Telefon', render: (s: Supplier) => s.phone ?? '—' },
    { key: 'invoices', header: 'Hisob-fakturalar', align: 'right' as const, hideOnMobile: true, render: (s: Supplier) => <span className="tabular">{s.invoice_count}</span> },
    { key: 'overdue', header: 'Muddati o‘tgan', align: 'right' as const, render: (s: Supplier) => <span className={`tabular ${s.overdue > 0 ? 'font-medium text-danger' : 'text-fg-subtle'}`}>{money(s.overdue)}</span> },
    { key: 'balance', header: 'Qarzdorlik', align: 'right' as const, render: (s: Supplier) => <span className="tabular font-medium">{money(s.balance)}</span> },
    { key: 'status', header: 'Holat', render: (s: Supplier) => <Badge tone={s.is_active ? 'success' : 'neutral'}>{s.is_active ? 'Faol' : 'Nofaol'}</Badge> },
  ];

  const totalReceivable = customers.reduce((a, c) => a + Number(c.balance), 0);
  const totalPayable = suppliers.reduce((a, s) => a + Number(s.balance), 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Mijozlar va ta’minotchilar"
        subtitle="Kontragentlar kartochkalari, qarzdorlik va to‘lov muddatlari"
        actions={
          <>
            {tab === 'customers' && canSales && (
              <FormModal trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Yangi mijoz</span>} title="Yangi mijoz" defaultOpen={param(sp, 'new') === '1'} fields={[...contactFields, { name: 'region', label: 'Viloyat' }, { name: 'creditLimit', label: 'Kredit limiti', type: 'money' }]} endpoint="/customers" />
            )}
            {tab === 'suppliers' && canPurch && (
              <FormModal trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Yangi ta’minotchi</span>} title="Yangi ta’minotchi" defaultOpen={param(sp, 'new') === '1'} fields={[...contactFields, { name: 'country', label: 'Davlat', defaultValue: 'O‘zbekiston' }]} endpoint="/suppliers" />
            )}
          </>
        }
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'customers', label: 'Mijozlar', badge: customers.length }, { id: 'suppliers', label: 'Ta’minotchilar', badge: suppliers.length }]} active={tab} />
      </Suspense>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Mijozlar" value={customers.length} /></Card>
        <Card className="p-3"><Stat label="Debitorlik" value={moneyShort(totalReceivable)} tone="warning" /></Card>
        <Card className="p-3"><Stat label="Ta’minotchilar" value={suppliers.length} /></Card>
        <Card className="p-3"><Stat label="Kreditorlik" value={moneyShort(totalPayable)} tone="info" /></Card>
      </div>
      <Card className="p-4">
        <Suspense fallback={null}>
          <ListToolbar search={{ value: q, placeholder: 'Nomi, STIR, telefon…' }} />
        </Suspense>
        {tab === 'customers' ? <DataTable columns={customerColumns} rows={customers} rowKey={(c) => c.id} empty="Mijozlar topilmadi" /> : <DataTable columns={supplierColumns} rows={suppliers} rowKey={(s) => s.id} empty="Ta’minotchilar topilmadi" />}
      </Card>
    </div>
  );
}
