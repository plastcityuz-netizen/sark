/** Taxes — liabilities by tax type, periods, payments and configurable rates. */
import { Calculator, CheckCircle2, FileCheck2, Wallet } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listTaxPeriods, listTaxSettings } from '@/server/queries';
import { taxOverview } from '@/lib/services/taxes';
import { DEMO_TAX_NOTE } from '@/lib/services/tax-settings';
import { cashAccountOptions } from '@/server/lookups';
import { TAX_STATUS_LABELS, TAX_TYPE_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, monthUz } from '@/lib/format';
import { todayISO } from '@/lib/core/dates';
import { Alert, Badge, Card, CardHeader, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton, FormModal } from '@/components/ui/controls';
import { TaxSettingEditor } from '@/components/app/forms';

export const dynamic = 'force-dynamic';
type Period = ReturnType<typeof listTaxPeriods>[number];
type Setting = ReturnType<typeof listTaxSettings>[number];

export default async function TaxesPage() {
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['taxes.view'])) return <AccessDenied permission="taxes.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const today = todayISO();
  const overview = taxOverview(db, companyId, today);
  const periods = listTaxPeriods(db, companyId);
  const settings = listTaxSettings(db, companyId);
  const canManage = info.permissions.includes('taxes.manage');
  const cash = cashAccountOptions(db, companyId);
  // tax_settings stores the ledger account id; the table shows its code and name
  const accountLabels = new Map(
    (db.prepare('SELECT id, code, name FROM accounts WHERE company_id = ?').all(companyId) as Array<{ id: string; code: string; name: string }>).map(
      (a) => [a.id, `${a.code} — ${a.name}`],
    ),
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Soliqlar"
        subtitle="Soliq majburiyatlari, davrlar, to‘lovlar va stavkalar"
        actions={canManage ? (
          <>
            <FormModal
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><Calculator className="h-3.5 w-3.5" /> Hisoblash</span>}
              title="Soliq davrini hisoblash"
              fields={[{ name: 'month', label: 'Oy', type: 'month', required: true, defaultValue: today.slice(0, 7), full: true }]}
              endpoint="/taxes/calculate"
              size="sm"
              submitLabel="Hisoblash"
            />
            <FormModal
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Wallet className="h-3.5 w-3.5" /> Soliq to‘lash</span>}
              title="Soliq to‘lovi"
              fields={[
                { name: 'taxPeriodId', label: 'Davr', type: 'select', required: true, options: periods.filter((p) => p.status !== 'paid').map((p) => ({ value: p.id, label: `${TAX_TYPE_LABELS[p.tax_type] ?? p.tax_type} — ${monthUz(p.period_start.slice(0, 7))} (${moneyShort(p.tax_amount - p.paid_amount)})` })) },
                { name: 'cashAccountId', label: 'Hisob', type: 'select', required: true, options: cash },
                { name: 'amount', label: 'Summa (bo‘sh qolsa — to‘liq)', type: 'money' },
                { name: 'date', label: 'Sana', type: 'date', defaultValue: today },
              ]}
              endpoint="/taxes/pay"
            />
          </>
        ) : undefined}
      />
      <Alert tone="warning" title="Diqqat">{DEMO_TAX_NOTE}</Alert>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Jami majburiyat" value={moneyShort(overview.totalLiability)} tone="warning" /></Card>
        <Card className="p-3"><Stat label="To‘lanmagan davrlar" value={periods.filter((p) => p.status !== 'paid').length} /></Card>
        <Card className="p-3"><Stat label="Muddati o‘tgan" value={overview.types.reduce((a, t) => a + t.overdueCount, 0)} tone="danger" /></Card>
        <Card className="p-3"><Stat label="To‘langan" value={periods.filter((p) => p.status === 'paid').length} tone="success" /></Card>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {overview.types.map((t) => (
          <Card key={t.tax_type} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-fg">{t.label}</div>
                <div className="text-[11px] text-fg-muted">Stavka {t.setting.rate}% · muddat {t.setting.deadline_day}-kun</div>
              </div>
              <Badge tone={t.setting.is_verified ? 'success' : 'warning'}>{t.setting.is_verified ? 'Tasdiqlangan' : 'Tekshirilmagan'}</Badge>
            </div>
            <div className="tabular mt-3 text-lg font-semibold text-fg">{money(t.liability)}</div>
            <div className="mt-1 text-[11px] text-fg-muted">To‘lanmagan: {moneyShort(t.unpaidAmount)} · keyingi muddat: {t.nextDue ? dateUz(t.nextDue.due_date) : '—'}</div>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader title="Soliq davrlari" subtitle={`${periods.length} ta`} />
        <DataTable
          columns={[
            { key: 'type', header: 'Soliq', render: (p: Period) => <span className="font-medium text-fg">{TAX_TYPE_LABELS[p.tax_type] ?? p.tax_type}</span> },
            { key: 'period', header: 'Davr', render: (p: Period) => monthUz(p.period_start.slice(0, 7)) },
            { key: 'base', header: 'Baza', align: 'right', hideOnMobile: true, render: (p: Period) => <span className="tabular text-fg-muted">{money(p.base_amount)}</span> },
            { key: 'tax', header: 'Soliq', align: 'right', render: (p: Period) => <span className="tabular font-medium">{money(p.tax_amount)}</span> },
            { key: 'paid', header: 'To‘langan', align: 'right', render: (p: Period) => <span className="tabular text-success">{money(p.paid_amount)}</span> },
            { key: 'due', header: 'Muddat', render: (p: Period) => <span className={p.status !== 'paid' && p.due_date < today ? 'font-medium text-danger' : ''}>{dateUz(p.due_date)}</span> },
            { key: 'status', header: 'Holat', render: (p: Period) => <Badge tone={p.status === 'paid' ? 'success' : p.status === 'filed' ? 'info' : 'warning'}>{TAX_STATUS_LABELS[p.status] ?? p.status}</Badge> },
            { key: 'act', header: '', align: 'right', render: (p: Period) => canManage && p.status === 'calculated' ? <ActionButton endpoint={`/taxes/${p.id}/file`} label="Topshirildi" size="sm" icon={<FileCheck2 className="h-3.5 w-3.5" />} successMessage="Hisobot topshirildi" /> : p.status === 'paid' ? <CheckCircle2 className="ml-auto h-4 w-4 text-success" /> : null },
          ]}
          rows={periods}
          rowKey={(p) => p.id}
          maxHeight="60vh"
          empty="Soliq davrlari yo‘q"
        />
      </Card>

      <Card>
        <CardHeader title="Stavkalar va muddatlar" subtitle="Har bir soliq turi bo‘yicha sozlanadi" />
        <DataTable
          columns={[
            { key: 'type', header: 'Soliq', render: (s: Setting) => <span className="font-medium text-fg">{TAX_TYPE_LABELS[s.tax_type] ?? s.name}</span> },
            { key: 'rate', header: 'Stavka %', align: 'right', render: (s: Setting) => <span className="tabular">{s.rate}%</span> },
            { key: 'day', header: 'Muddat kuni', align: 'right', render: (s: Setting) => <span className="tabular">{s.deadline_day}</span> },
            { key: 'account', header: 'Hisob', render: (s: Setting) => (s.account_id ? accountLabels.get(s.account_id) ?? '—' : '—') },
            { key: 'from', header: 'Amal qiladi', render: (s: Setting) => dateUz(s.effective_from) },
            { key: 'source', header: 'Manba', hideOnMobile: true, render: (s: Setting) => <span className="text-fg-muted">{s.source_note ?? '—'}</span> },
            { key: 'act', header: '', align: 'right', render: (s: Setting) => (canManage ? <TaxSettingEditor id={s.id} rate={s.rate} deadlineDay={s.deadline_day} isVerified={s.is_verified === 1} sourceNote={s.source_note ?? ''} /> : null) },
          ]}
          rows={settings}
          rowKey={(s) => s.id}
          empty="Sozlamalar yo‘q"
        />
      </Card>
    </div>
  );
}
