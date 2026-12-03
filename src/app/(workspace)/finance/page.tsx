/** Finance — budget control, payment calendar, cash forecast and bank reconciliation. */
import Link from 'next/link';
import { Suspense } from 'react';
import { CheckCircle2, Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listReconciliations } from '@/server/queries';
import { budgetVsActual, cashForecast, paymentCalendar } from '@/lib/services/finance';
import { cashAccountOptions } from '@/server/lookups';
import { RECONCILIATION_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO, addDays, lastDayOfMonth } from '@/lib/core/dates';
import { Badge, Card, PageHeader, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton, FormModal, Tabs } from '@/components/ui/controls';
import { ForecastChart } from '@/components/charts';

export const dynamic = 'force-dynamic';
type Budget = ReturnType<typeof budgetVsActual>[number];
type Recon = ReturnType<typeof listReconciliations>[number];

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['finance.view'])) return <AccessDenied permission="finance.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'budget');
  const today = todayISO();
  const month = param(sp, 'month', today.slice(0, 7));
  const from = `${month}-01`;
  const to = lastDayOfMonth(month);
  const canManage = info.permissions.includes('finance.manage');

  const budget = budgetVsActual(db, companyId, from, to);
  const calendar = paymentCalendar(db, companyId, today, addDays(today, 60));
  const forecast = cashForecast(db, companyId, 90);
  const recons = listReconciliations(db, companyId);
  const accounts = db.prepare("SELECT id, code, name FROM accounts WHERE company_id=? AND type IN ('expense','revenue') AND is_active=1 ORDER BY code").all(companyId) as Array<{ id: string; code: string; name: string }>;

  const calOverdue = calendar.filter((c) => c.status === 'overdue');
  const calSoon = calendar.filter((c) => c.status === 'due_soon');
  const calLater = calendar.filter((c) => c.status === 'upcoming');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Byudjet va prognoz"
        subtitle="Byudjet nazorati, to‘lov kalendari, pul oqimi prognozi va bank sverkalari"
        actions={canManage ? (
          <>
            {tab === 'budget' && (
              <FormModal
                trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Byudjet qo‘shish</span>}
                title="Yangi byudjet qatori"
                fields={[
                  { name: 'name', label: 'Nomi', required: true, placeholder: 'Ma’muriy xarajatlar' },
                  { name: 'accountId', label: 'Hisob', type: 'select', required: true, options: accounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })) },
                  { name: 'plannedAmount', label: 'Reja summasi', type: 'money', required: true },
                  { name: 'category', label: 'Kategoriya', defaultValue: 'expense' },
                  { name: 'periodStart', label: 'Boshlanish', type: 'date', defaultValue: from },
                  { name: 'periodEnd', label: 'Tugash', type: 'date', defaultValue: to },
                  { name: 'costCenter', label: 'Xarajat markazi' },
                  { name: 'notes', label: 'Izoh' },
                ]}
                endpoint="/finance/budget"
              />
            )}
            {tab === 'reconciliations' && (
              <FormModal
                trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Sverka boshlash</span>}
                title="Bank sverkasi"
                fields={[
                  { name: 'cashAccountId', label: 'Hisob', type: 'select', required: true, options: cashAccountOptions(db, companyId) },
                  { name: 'statementBalance', label: 'Bank qoldig‘i', type: 'money', required: true },
                  { name: 'periodStart', label: 'Boshlanish', type: 'date', defaultValue: from },
                  { name: 'periodEnd', label: 'Tugash', type: 'date', defaultValue: to },
                  { name: 'notes', label: 'Izoh', full: true },
                ]}
                endpoint="/reconciliations"
              />
            )}
          </>
        ) : undefined}
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'budget', label: 'Byudjet', badge: budget.length }, { id: 'calendar', label: 'To‘lov kalendari', badge: calendar.length }, { id: 'forecast', label: 'Prognoz' }, { id: 'reconciliations', label: 'Sverkalar', badge: recons.length }]} active={tab} />
      </Suspense>

      {tab === 'budget' && (
        <>
          <form className="flex items-center gap-2" method="get">
            <input type="hidden" name="tab" value="budget" />
            <label className="text-xs text-fg-muted">Oy:</label>
            <input type="month" name="month" defaultValue={month} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs" />
            <button type="submit" className="h-9 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-2">Ko‘rsatish</button>
          </form>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-3"><Stat label="Reja" value={moneyShort(budget.reduce((a, b) => a + b.planned, 0))} /></Card>
            <Card className="p-3"><Stat label="Haqiqat" value={moneyShort(budget.reduce((a, b) => a + b.actual, 0))} /></Card>
            <Card className="p-3"><Stat label="Farq" value={moneyShort(budget.reduce((a, b) => a + b.variance, 0))} tone={budget.reduce((a, b) => a + b.variance, 0) >= 0 ? 'success' : 'danger'} /></Card>
            <Card className="p-3"><Stat label="Oshib ketgan" value={budget.filter((b) => b.status === 'over').length} tone="danger" /></Card>
          </div>
          <Card className="p-4">
            <DataTable
              columns={[
                { key: 'name', header: 'Byudjet', render: (b: Budget) => <div><div className="font-medium text-fg">{b.name}</div><div className="text-[11px] text-fg-subtle">{b.account_code} — {b.account_name}</div></div> },
                { key: 'planned', header: 'Reja', align: 'right', render: (b: Budget) => <span className="tabular">{money(b.planned)}</span> },
                { key: 'actual', header: 'Haqiqat', align: 'right', render: (b: Budget) => <span className="tabular font-medium">{money(b.actual)}</span> },
                { key: 'variance', header: 'Farq', align: 'right', render: (b: Budget) => <span className={`tabular ${b.variance < 0 ? 'text-danger' : 'text-success'}`}>{money(b.variance)}</span> },
                { key: 'used', header: 'Ishlatilgan', render: (b: Budget) => <div className="w-36"><div className="mb-1 text-[11px] text-fg-muted">{b.used_pct.toFixed(0)}%</div><Progress value={b.used_pct} tone={b.status === 'over' ? 'danger' : b.status === 'warning' ? 'warning' : 'success'} /></div> },
                { key: 'status', header: 'Holat', render: (b: Budget) => <Badge tone={b.status === 'over' ? 'danger' : b.status === 'warning' ? 'warning' : 'success'}>{b.status === 'over' ? 'Oshib ketdi' : b.status === 'warning' ? 'Chegaraga yaqin' : 'Me’yorda'}</Badge> },
              ]}
              rows={budget}
              rowKey={(b) => b.id}
              empty="Byudjet tuzilmagan"
            />
          </Card>
        </>
      )}

      {tab === 'calendar' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {[
            { title: 'Muddati o‘tgan', items: calOverdue, tone: 'danger' as const },
            { title: '7 kun ichida', items: calSoon, tone: 'warning' as const },
            { title: 'Keyingi 60 kun', items: calLater, tone: 'info' as const },
          ].map((col) => (
            <Card key={col.title}>
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold text-fg">{col.title}</h2>
                <Badge tone={col.tone}>{moneyShort(col.items.reduce((a, i) => a + i.amount, 0))}</Badge>
              </div>
              <div className="divide-y divide-border">
                {col.items.slice(0, 12).map((i) => (
                  <Link key={`${i.type}-${i.id}`} href={i.link ?? '/invoices'} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-fg">{i.title}</div>
                      <div className="text-[11px] text-fg-muted">{dateUz(i.date)} · {i.type === 'customer' ? 'kirim' : i.type === 'tax' ? 'soliq' : 'chiqim'}</div>
                    </div>
                    <span className="tabular shrink-0 text-xs font-semibold text-fg">{moneyShort(i.amount)}</span>
                  </Link>
                ))}
                {!col.items.length && <p className="px-4 py-8 text-center text-xs text-fg-muted">To‘lovlar yo‘q</p>}
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'forecast' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-3"><Stat label="Boshlang‘ich qoldiq" value={moneyShort(forecast.opening)} /></Card>
            <Card className="p-3"><Stat label="Kutilayotgan kirim" value={moneyShort(forecast.totalIn)} tone="success" /></Card>
            <Card className="p-3"><Stat label="Kutilayotgan chiqim" value={moneyShort(forecast.totalOut)} tone="danger" /></Card>
            <Card className="p-3"><Stat label="90 kun oxirida" value={moneyShort(forecast.endBalance)} tone={forecast.endBalance < 0 ? 'danger' : 'success'} /></Card>
          </div>
          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold text-fg">Kundalik qoldiq prognozi</h2>
            <ForecastChart data={forecast.series.filter((_, i) => i % 2 === 0).map((p) => ({ date: p.date, balance: p.balance }))} height={260} />
            <p className="mt-2 text-xs text-fg-muted">Eng past nuqta: {money(forecast.min.balance)} — {dateUz(forecast.min.date)}.</p>
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <div className="border-b border-border px-4 py-3 text-sm font-semibold text-fg">Kirimlar ({forecast.inflows.length})</div>
              <div className="max-h-80 divide-y divide-border overflow-y-auto">
                {forecast.inflows.slice(0, 40).map((f, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-2 text-xs"><span className="truncate text-fg-muted">{dateUz(f.date)} · {f.label}</span><span className="tabular font-medium text-success">{money(f.amount)}</span></div>
                ))}
              </div>
            </Card>
            <Card>
              <div className="border-b border-border px-4 py-3 text-sm font-semibold text-fg">Chiqimlar ({forecast.outflows.length})</div>
              <div className="max-h-80 divide-y divide-border overflow-y-auto">
                {forecast.outflows.slice(0, 40).map((f, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-2 text-xs"><span className="truncate text-fg-muted">{dateUz(f.date)} · {f.label}</span><span className="tabular font-medium text-danger">{money(f.amount)}</span></div>
                ))}
              </div>
            </Card>
          </div>
          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold text-fg">Prognoz shartlari</h2>
            <ul className="space-y-1 text-xs text-fg-muted">{forecast.assumptions.map((a, i) => <li key={i}>• {a}</li>)}</ul>
          </Card>
        </div>
      )}

      {tab === 'reconciliations' && (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'account', header: 'Hisob', render: (r: Recon) => <Link href={`/finance/reconciliations/${r.id}`} className="font-medium text-brand hover:underline">{r.cash_account_name}</Link> },
              { key: 'period', header: 'Davr', render: (r: Recon) => `${dateUz(r.period_start)} — ${dateUz(r.period_end)}` },
              { key: 'statement', header: 'Bank qoldig‘i', align: 'right', render: (r: Recon) => <span className="tabular">{money(r.statement_balance)}</span> },
              { key: 'book', header: 'Kitob qoldig‘i', align: 'right', render: (r: Recon) => <span className="tabular">{money(r.book_balance)}</span> },
              { key: 'diff', header: 'Farq', align: 'right', render: (r: Recon) => <span className={`tabular font-medium ${Math.abs(r.statement_balance - r.book_balance) > 0.01 ? 'text-warning' : 'text-success'}`}>{money(r.statement_balance - r.book_balance)}</span> },
              { key: 'lines', header: 'Moslashtirilgan', align: 'right', render: (r: Recon) => <span className="tabular">{r.cleared_count}/{r.line_count}</span> },
              { key: 'status', header: 'Holat', render: (r: Recon) => <Badge tone={r.status === 'completed' ? 'success' : 'info'}>{RECONCILIATION_STATUS_LABELS[r.status] ?? r.status}</Badge> },
              { key: 'act', header: '', align: 'right', render: (r: Recon) => canManage && r.status !== 'completed' ? <ActionButton endpoint={`/reconciliations/${r.id}/complete`} label="Yakunlash" size="sm" icon={<CheckCircle2 className="h-3.5 w-3.5" />} successMessage="Sverka yakunlandi" /> : null },
            ]}
            rows={recons}
            rowKey={(r) => r.id}
            empty="Sverkalar yo‘q"
          />
        </Card>
      )}
    </div>
  );
}
