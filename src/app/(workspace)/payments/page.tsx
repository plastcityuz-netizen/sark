/** Payments — cash/bank transactions and the cash accounts themselves. */
import { Suspense } from 'react';
import { Ban, FileSpreadsheet, Plus, Wallet } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listPayments } from '@/server/queries';
import { cashAccountsWithBalance } from '@/lib/services/finance';
import { cashAccountOptions, customerOptions, expenseAccountOptions, openInvoices, supplierOptions } from '@/server/lookups';
import { listTaxPeriods } from '@/server/queries';
import { CASH_ACCOUNT_TYPE_LABELS, PAYMENT_DIRECTION_LABELS, PAYMENT_KIND_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, TAX_TYPE_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, monthUz, STATUS_TONE } from '@/lib/format';
import { param } from '@/lib/period';
import { exportUrl } from '@/lib/api-client';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/data-table';
import { ActionButton, FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';
import { PaymentForm } from '@/components/app/payment-form';

export const dynamic = 'force-dynamic';
type PaymentRow = ReturnType<typeof listPayments>[number];

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['finance.view'])) return <AccessDenied permission="finance.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'payments');
  const q = param(sp, 'q');
  const direction = param(sp, 'direction');
  const kind = param(sp, 'kind');
  const cashAccountId = param(sp, 'cashAccountId');
  const canManage = info.permissions.includes('finance.manage');

  const accounts = cashAccountsWithBalance(db, companyId);
  const rows = listPayments(db, companyId, { direction: direction || undefined, kind: kind || undefined, cashAccountId: cashAccountId || undefined, search: q || undefined, from: param(sp, 'from') || undefined, to: param(sp, 'to') || undefined, limit: 300 });
  const totalIn = rows.filter((r) => r.direction === 'in' && r.status !== 'void').reduce((a, r) => a + r.amount, 0);
  const totalOut = rows.filter((r) => r.direction === 'out' && r.status !== 'void').reduce((a, r) => a + r.amount, 0);
  const taxPeriods = listTaxPeriods(db, companyId, { status: 'calculated' }).map((t) => ({ id: t.id, label: `${TAX_TYPE_LABELS[t.tax_type] ?? t.tax_type} — ${monthUz(t.period_start.slice(0, 7))}`, outstanding: t.tax_amount - t.paid_amount }));

  const columns: Array<Column<PaymentRow>> = [
    { key: 'number', header: 'Raqam', render: (r) => <span className="font-medium text-fg">{r.number}</span> },
    { key: 'date', header: 'Sana', render: (r) => dateUz(r.date) },
    { key: 'dir', header: 'Yo‘nalish', render: (r) => <Badge tone={r.direction === 'in' ? 'success' : 'danger'}>{PAYMENT_DIRECTION_LABELS[r.direction]}</Badge> },
    { key: 'kind', header: 'Tur', hideOnMobile: true, render: (r) => PAYMENT_KIND_LABELS[r.kind] ?? r.kind },
    { key: 'cp', header: 'Kontragent', render: (r) => <span className="line-clamp-1">{r.counterparty_name ?? (r.kind === 'transfer' ? `${r.cash_account_name} → ${r.to_cash_account_name ?? '—'}` : '—')}</span> },
    { key: 'acc', header: 'Hisob', hideOnMobile: true, render: (r) => r.cash_account_name },
    { key: 'method', header: 'Usul', hideOnMobile: true, render: (r) => PAYMENT_METHOD_LABELS[r.method ?? ''] ?? r.method ?? '—' },
    { key: 'status', header: 'Holat', render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{PAYMENT_STATUS_LABELS[r.status] ?? r.status}</Badge> },
    { key: 'amount', header: 'Summa', align: 'right', render: (r) => <span className={`tabular font-semibold ${r.direction === 'in' ? 'text-success' : 'text-danger'}`}>{r.direction === 'in' ? '+' : '−'}{money(r.amount)}</span> },
    ...(canManage
      ? [{ key: 'act', header: '', align: 'right' as const, render: (r: PaymentRow) => (r.status === 'posted' ? <ActionButton endpoint={`/payments/${r.id}/void`} body={{ reason: 'Bekor qilindi' }} label="Bekor" variant="ghost" size="sm" icon={<Ban className="h-3.5 w-3.5" />} confirm="To‘lov bekor qilinsinmi? Provodka teskari qaytariladi." successMessage="To‘lov bekor qilindi" /> : null) }]
      : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="To‘lovlar"
        subtitle="Kassa va bank operatsiyalari, hisoblar qoldig‘i"
        actions={
          <>
            <a href={exportUrl('payments', 'xlsx', { from: param(sp, 'from'), to: param(sp, 'to') })} className="btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </a>
            {canManage && (
              <PaymentForm
                cashAccounts={cashAccountOptions(db, companyId)}
                customers={customerOptions(db, companyId)}
                suppliers={supplierOptions(db, companyId)}
                openInvoices={openInvoices(db, companyId)}
                taxPeriods={taxPeriods}
                expenseAccounts={expenseAccountOptions(db, companyId)}
                defaultOpen={param(sp, 'new') === '1'}
                trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Yangi to‘lov</span>}
              />
            )}
          </>
        }
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'payments', label: 'Operatsiyalar', badge: rows.length }, { id: 'accounts', label: 'Hisoblar', badge: accounts.length }]} active={tab} />
      </Suspense>

      {tab === 'accounts' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.map((a) => (
            <Card key={a.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-fg">{a.name}</div>
                  <div className="text-[11px] text-fg-muted">{CASH_ACCOUNT_TYPE_LABELS[a.type] ?? a.type} · {a.account_code}</div>
                </div>
                <Wallet className="h-4 w-4 shrink-0 text-fg-subtle" />
              </div>
              <div className={`tabular mt-3 text-lg font-semibold ${a.balance < 0 ? 'text-danger' : 'text-fg'}`}>{money(a.balance)}</div>
              <div className="mt-1 text-[11px] text-fg-subtle">{a.bank_name ?? a.account_number ?? '—'}</div>
            </Card>
          ))}
          {canManage && (
            <FormModal
              trigger={<span className="flex min-h-32 cursor-pointer items-center justify-center gap-2 rounded-[var(--radius)] border border-dashed border-border-strong text-xs font-medium text-fg-muted hover:border-brand hover:text-brand"><Plus className="h-4 w-4" /> Hisob qo‘shish</span>}
              title="Yangi kassa yoki bank hisobi"
              fields={[
                { name: 'name', label: 'Nomi', required: true, placeholder: 'Asosiy bank hisobi' },
                { name: 'type', label: 'Turi', type: 'select', defaultValue: 'bank', options: Object.entries(CASH_ACCOUNT_TYPE_LABELS).map(([value, label]) => ({ value, label })) },
                { name: 'bankName', label: 'Bank nomi' },
                { name: 'accountNumber', label: 'Hisob raqami' },
                { name: 'cardNumber', label: 'Karta raqami' },
              ]}
              endpoint="/cash-accounts"
            />
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-3"><Stat label="Operatsiyalar" value={rows.length} /></Card>
            <Card className="p-3"><Stat label="Kirim" value={moneyShort(totalIn)} tone="success" /></Card>
            <Card className="p-3"><Stat label="Chiqim" value={moneyShort(totalOut)} tone="danger" /></Card>
            <Card className="p-3"><Stat label="Sof oqim" value={moneyShort(totalIn - totalOut)} tone={totalIn - totalOut >= 0 ? 'success' : 'danger'} /></Card>
          </div>
          <Card className="p-4">
            <Suspense fallback={null}>
              <ListToolbar
                search={{ value: q, placeholder: 'Raqam, izoh, kontragent…' }}
                filters={[
                  { name: 'direction', label: 'Yo‘nalish', value: direction, options: Object.entries(PAYMENT_DIRECTION_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'kind', label: 'Tur', value: kind, options: Object.entries(PAYMENT_KIND_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'cashAccountId', label: 'Hisob', value: cashAccountId, options: accounts.map((a) => ({ value: a.id, label: a.name })) },
                ]}
              />
            </Suspense>
            <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty="To‘lovlar topilmadi" />
          </Card>
        </>
      )}
    </div>
  );
}
