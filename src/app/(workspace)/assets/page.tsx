/** Fixed assets — register, depreciation and disposals. */
import Link from 'next/link';
import { Suspense } from 'react';
import { Calculator, Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listAssets } from '@/server/queries';
import { assetReport } from '@/lib/services/assets';
import { listEmployees } from '@/lib/services/catalog';
import { ASSET_CATEGORY_LABELS, ASSET_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO } from '@/lib/core/dates';
import { Alert, Badge, Card, PageHeader, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { FormModal } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';

export const dynamic = 'force-dynamic';
type Asset = ReturnType<typeof listAssets>[number];

export default async function AssetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['assets.view'])) return <AccessDenied permission="assets.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const q = param(sp, 'q');
  const status = param(sp, 'status');
  const category = param(sp, 'category');
  const canManage = info.permissions.includes('assets.manage');
  const assets = listAssets(db, companyId, { status: status || undefined, category: category || undefined, search: q || undefined });
  const report = assetReport(db, companyId);
  const employees = listEmployees(db, companyId, { status: 'active' }).map((e) => ({ value: e.id, label: e.full_name }));
  const today = todayISO();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Asosiy vositalar"
        subtitle="Bino, uskuna va transport: qiymat, amortizatsiya va hisobdan chiqarish"
        actions={canManage ? (
          <>
            <FormModal trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><Calculator className="h-3.5 w-3.5" /> Amortizatsiya hisoblash</span>} title="Amortizatsiya" fields={[{ name: 'month', label: 'Oy', type: 'month', required: true, defaultValue: today.slice(0, 7), full: true }]} endpoint="/assets/depreciate" size="sm" submitLabel="Hisoblash" />
            <FormModal
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Yangi vosita</span>}
              title="Asosiy vosita qo‘shish"
              fields={[
                { name: 'name', label: 'Nomi', required: true, full: true },
                { name: 'category', label: 'Kategoriya', type: 'select', defaultValue: 'equipment', options: Object.entries(ASSET_CATEGORY_LABELS).map(([value, label]) => ({ value, label })) },
                { name: 'acquisitionDate', label: 'Qabul sanasi', type: 'date', defaultValue: today },
                { name: 'purchaseValue', label: 'Boshlang‘ich qiymat', type: 'money', required: true },
                { name: 'salvageValue', label: 'Qoldiq qiymat', type: 'money', defaultValue: 0 },
                { name: 'usefulLifeMonths', label: 'Xizmat muddati (oy)', type: 'number', defaultValue: 60, required: true },
                { name: 'offsetAccountCode', label: 'Kredit hisobi', type: 'select', defaultValue: '5010', options: [{ value: '5010', label: '5010 — Ta’minotchilar' }, { value: '3100', label: '3100 — Bank' }, { value: '6010', label: '6010 — Kreditlar' }, { value: '8090', label: '8090 — Kapital' }] },
                { name: 'location', label: 'Joylashuv' },
                { name: 'responsibleEmployeeId', label: 'Mas’ul xodim', type: 'select', options: employees },
                { name: 'notes', label: 'Izoh', full: true },
              ]}
              endpoint="/assets"
            />
          </>
        ) : undefined}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Boshlang‘ich qiymat" value={moneyShort(report.totalPurchase)} /></Card>
        <Card className="p-3"><Stat label="Amortizatsiya" value={moneyShort(report.totalAccumulated)} tone="warning" /></Card>
        <Card className="p-3"><Stat label="Qoldiq qiymat" value={moneyShort(report.bookValue)} tone="success" /></Card>
        <Card className="p-3"><Stat label="Hisobdan chiqarilgan" value={report.disposed} /></Card>
      </div>
      {!report.reconciles && <Alert tone="warning" title="Hisoblar mos emas">0100/0110 hisoblaridagi qoldiq kartochkalar yig‘indisidan farq qiladi.</Alert>}
      <Card className="p-4">
        <Suspense fallback={null}>
          <ListToolbar
            search={{ value: q, placeholder: 'Nomi yoki kod…' }}
            filters={[
              { name: 'status', label: 'Holat', value: status, options: Object.entries(ASSET_STATUS_LABELS).map(([value, label]) => ({ value, label })) },
              { name: 'category', label: 'Kategoriya', value: category, options: Object.entries(ASSET_CATEGORY_LABELS).map(([value, label]) => ({ value, label })) },
            ]}
          />
        </Suspense>
        <DataTable
          columns={[
            { key: 'code', header: 'Kod', render: (a: Asset) => <span className="font-medium text-fg">{a.code}</span> },
            { key: 'name', header: 'Nomi', render: (a: Asset) => <div><div className="font-medium text-fg">{a.name}</div><div className="text-[11px] text-fg-subtle">{ASSET_CATEGORY_LABELS[a.category] ?? a.category} · {a.location ?? '—'}</div></div> },
            { key: 'date', header: 'Qabul', hideOnMobile: true, render: (a: Asset) => dateUz(a.acquisition_date) },
            { key: 'value', header: 'Qiymat', align: 'right', render: (a: Asset) => <span className="tabular">{money(a.purchase_value)}</span> },
            { key: 'dep', header: 'Amortizatsiya', render: (a: Asset) => <div className="w-32"><div className="mb-1 text-[11px] text-fg-muted">{moneyShort(a.accumulated_depreciation)} ({a.purchase_value > 0 ? ((a.accumulated_depreciation / a.purchase_value) * 100).toFixed(0) : 0}%)</div><Progress value={a.purchase_value > 0 ? (a.accumulated_depreciation / a.purchase_value) * 100 : 0} tone="warning" /></div> },
            { key: 'book', header: 'Qoldiq qiymat', align: 'right', render: (a: Asset) => <span className="tabular font-medium">{money(a.purchase_value - a.accumulated_depreciation)}</span> },
            { key: 'status', header: 'Holat', render: (a: Asset) => <Badge tone={a.status === 'in_use' ? 'success' : 'danger'}>{ASSET_STATUS_LABELS[a.status] ?? a.status}</Badge> },
            { key: 'act', header: '', align: 'right', render: (a: Asset) => canManage && a.status === 'in_use' ? <FormModal trigger={<span className="cursor-pointer text-xs font-medium text-danger hover:underline">Chiqarish</span>} title="Hisobdan chiqarish" size="sm" fields={[{ name: 'amount', label: 'Sotish summasi', type: 'money', defaultValue: 0, required: true }, { name: 'date', label: 'Sana', type: 'date', defaultValue: today }, { name: 'reason', label: 'Sabab', full: true }]} endpoint={`/assets/${a.id}/dispose`} submitLabel="Chiqarish" /> : null },
          ]}
          rows={assets}
          rowKey={(a) => a.id}
          empty="Asosiy vositalar yo‘q"
        />
        <p className="mt-2 text-[11px] text-fg-subtle">Amortizatsiya to‘g‘ri chiziqli usulda, har oy bir marta hisoblanadi. <Link href="/accounting?tab=journal" className="text-brand hover:underline">Provodkalar</Link>.</p>
      </Card>
    </div>
  );
}
