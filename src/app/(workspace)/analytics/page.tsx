/** Analytics — profitability, customers, products, expenses, ratios and inventory. */
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { businessAnalytics } from '@/lib/services/analytics';
import { dateUz, money, moneyShort, monthUz, num, pct } from '@/lib/format';
import { param, readPeriod } from '@/lib/period';
import { Badge, Card, CardHeader, PageHeader, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { Tabs } from '@/components/ui/controls';
import { PeriodPicker } from '@/components/app/period-picker';
import { DonutChart, HorizontalBars, RevenueExpenseChart } from '@/components/charts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tahlil' };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['analytics.view'])) return <AccessDenied permission="analytics.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'overview');
  const { key, from, to } = readPeriod(sp);
  const a = businessAnalytics(db, companyId, key, from, to);
  const s = a.summary;

  const trend = a.trend.map((t) => ({ label: `${monthUz(t.month).slice(0, 3)} ${t.month.slice(2, 4)}`, revenue: t.revenue, expenses: t.expenses, netProfit: t.netProfit }));
  const ratios: Array<{ label: string; value: string; hint: string; good: boolean | null }> = [
    { label: 'Joriy likvidlik', value: a.ratios.currentRatio === null ? '—' : a.ratios.currentRatio.toFixed(2), hint: '≥ 1,5 yaxshi', good: a.ratios.currentRatio === null ? null : a.ratios.currentRatio >= 1.5 },
    { label: 'Tez likvidlik', value: a.ratios.quickRatio === null ? '—' : a.ratios.quickRatio.toFixed(2), hint: '≥ 1,0 yaxshi', good: a.ratios.quickRatio === null ? null : a.ratios.quickRatio >= 1 },
    { label: 'Pul likvidligi', value: a.ratios.cashRatio === null ? '—' : a.ratios.cashRatio.toFixed(2), hint: '≥ 0,2 yetarli', good: a.ratios.cashRatio === null ? null : a.ratios.cashRatio >= 0.2 },
    { label: 'Qarz / kapital', value: a.ratios.debtToEquity === null ? '—' : a.ratios.debtToEquity.toFixed(2), hint: '≤ 2,0 me’yor', good: a.ratios.debtToEquity === null ? null : a.ratios.debtToEquity <= 2 },
    { label: 'ROA (yillik)', value: a.ratios.roa === null ? '—' : `${a.ratios.roa.toFixed(1)}%`, hint: 'Aktivlar rentabelligi', good: a.ratios.roa === null ? null : a.ratios.roa > 0 },
    { label: 'ROE (yillik)', value: a.ratios.roe === null ? '—' : `${a.ratios.roe.toFixed(1)}%`, hint: 'Kapital rentabelligi', good: a.ratios.roe === null ? null : a.ratios.roe > 0 },
    { label: 'Yalpi marja', value: `${a.ratios.grossMargin.toFixed(1)}%`, hint: `Tushumning ${a.ratios.grossMargin.toFixed(1)}%`, good: a.ratios.grossMargin > 0 },
    { label: 'Sof marja', value: `${a.ratios.netMargin.toFixed(1)}%`, hint: `Tushumning ${a.ratios.netMargin.toFixed(1)}%`, good: a.ratios.netMargin > 0 },
    { label: 'Zaxira aylanishi', value: a.ratios.inventoryTurnover === null ? '—' : `${a.ratios.inventoryTurnover.toFixed(1)}×`, hint: 'Yillik', good: null },
    { label: 'DSO', value: a.ratios.dso === null ? '—' : `${a.ratios.dso} kun`, hint: 'Debitorlik yoshi', good: a.ratios.dso === null ? null : a.ratios.dso <= 45 },
    { label: 'DPO', value: a.ratios.dpo === null ? '—' : `${a.ratios.dpo} kun`, hint: 'Kreditorlik yoshi', good: null },
    { label: 'CCC', value: a.ratios.ccc === null ? '—' : `${a.ratios.ccc} kun`, hint: 'Pul sikli', good: a.ratios.ccc === null ? null : a.ratios.ccc <= 60 },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Tahlil" subtitle={`${a.period.label}: ${dateUz(a.period.from)} — ${dateUz(a.period.to)} · oldingi davr bilan taqqoslangan`} />
      <Suspense fallback={null}>
        <PeriodPicker value={a.period.key} from={a.period.from} to={a.period.to} />
      </Suspense>
      <Suspense fallback={null}>
        <Tabs
          items={[
            { id: 'overview', label: 'Umumiy' },
            { id: 'customers', label: 'Mijozlar', badge: a.customers.length },
            { id: 'products', label: 'Mahsulotlar', badge: a.products.length },
            { id: 'expenses', label: 'Xarajatlar', badge: a.expenses.length },
            { id: 'ratios', label: 'Koeffitsiyentlar' },
            { id: 'inventory', label: 'Zaxira' },
          ]}
          active={tab}
        />
      </Suspense>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="p-3"><Stat label="Tushum" value={moneyShort(s.revenue)} hint={pct(s.revenueGrowth)} tone={s.revenueGrowth !== null && s.revenueGrowth < 0 ? 'danger' : 'success'} /></Card>
        <Card className="p-3"><Stat label="Xarajat" value={moneyShort(s.expenses)} hint={pct(s.expensesGrowth)} /></Card>
        <Card className="p-3"><Stat label="Yalpi foyda" value={moneyShort(s.grossProfit)} hint={`${s.grossMargin.toFixed(1)}%`} /></Card>
        <Card className="p-3"><Stat label="Sof foyda" value={moneyShort(s.netProfit)} hint={`${s.netMargin.toFixed(1)}%`} tone={s.netProfit >= 0 ? 'success' : 'danger'} /></Card>
        <Card className="p-3"><Stat label="Pul" value={moneyShort(s.cash)} /></Card>
        <Card className="p-3"><Stat label="Soliq" value={moneyShort(s.tax)} /></Card>
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="12 oylik dinamika" subtitle="Tushum, xarajat va sof foyda" />
            <div className="p-4"><RevenueExpenseChart data={trend} height={280} /></div>
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Balans tuzilmasi" subtitle={`Aktivlar ${moneyShort(s.totalAssets)} · Majburiyatlar ${moneyShort(s.totalLiabilities)} · Kapital ${moneyShort(s.totalEquity)}`} />
              <div className="p-4">
                <HorizontalBars data={[{ name: 'Aktivlar', value: s.totalAssets, color: 'var(--brand)' }, { name: 'Majburiyatlar', value: s.totalLiabilities, color: 'var(--warning)' }, { name: 'Kapital', value: s.totalEquity, color: 'var(--success)' }]} height={170} />
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <Badge tone={a.balanceSheet.isBalanced ? 'success' : 'danger'}>{a.balanceSheet.isBalanced ? 'Balans teng' : 'Farq bor'}</Badge>
                  {!a.balanceSheet.isBalanced && <span className="text-danger">{money(a.balanceSheet.difference)}</span>}
                </div>
              </div>
            </Card>
            <Card>
              <CardHeader title="Debitorlik yoshi" subtitle={`Jami ${moneyShort(a.arAging.total)}`} />
              <div className="space-y-3 p-4">
                {[
                  { label: 'Muddati kelmagan', value: a.arAging.current, tone: 'success' as const },
                  { label: '1–30 kun', value: a.arAging.d30, tone: 'info' as const },
                  { label: '31–60 kun', value: a.arAging.d60, tone: 'warning' as const },
                  { label: '60+ kun', value: a.arAging.d90, tone: 'danger' as const },
                ].map((b) => (
                  <div key={b.label}>
                    <div className="mb-1 flex justify-between text-xs"><span className="text-fg-muted">{b.label}</span><span className="tabular font-medium">{moneyShort(b.value)}</span></div>
                    <Progress value={a.arAging.total ? (b.value / a.arAging.total) * 100 : 0} tone={b.tone} />
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {tab === 'customers' && (
        <Card>
          <CardHeader title="Mijozlar" subtitle="Tushum, foyda, marja va qarzdorlik" />
          <DataTable
            columns={[
              { key: 'name', header: 'Mijoz', render: (c) => <span className="font-medium text-fg">{c.name}</span> },
              { key: 'revenue', header: 'Tushum', align: 'right', render: (c) => <span className="tabular">{money(c.revenue)}</span> },
              { key: 'profit', header: 'Foyda', align: 'right', render: (c) => <span className={`tabular ${c.profit < 0 ? 'text-danger' : 'text-success'}`}>{money(c.profit)}</span> },
              { key: 'margin', header: 'Marja', align: 'right', render: (c) => <span className="tabular">{c.margin.toFixed(1)}%</span> },
              { key: 'invoices', header: 'Hisob-fakturalar', align: 'right', render: (c) => <span className="tabular">{c.invoices}</span> },
              { key: 'avg', header: 'O‘rtacha chek', align: 'right', hideOnMobile: true, render: (c) => <span className="tabular">{money(c.avgCheck)}</span> },
              { key: 'out', header: 'Qarzdorlik', align: 'right', render: (c) => <span className="tabular font-medium">{money(c.outstanding)}</span> },
              { key: 'overdue', header: 'Muddati o‘tgan', align: 'right', render: (c) => <span className={`tabular ${c.overdue > 0 ? 'font-medium text-danger' : 'text-fg-subtle'}`}>{money(c.overdue)}</span> },
            ]}
            rows={a.customers}
            rowKey={(c) => c.id}
            empty="Davrda sotuv yo‘q"
          />
        </Card>
      )}

      {tab === 'products' && (
        <Card>
          <CardHeader title="Mahsulotlar" subtitle="Sotuv, tannarx va marja" />
          <DataTable
            columns={[
              { key: 'name', header: 'Mahsulot', render: (p) => <div><div className="font-medium text-fg">{p.name}</div><div className="text-[11px] text-fg-subtle">{p.sku} · {p.category}</div></div> },
              { key: 'qty', header: 'Miqdor', align: 'right', render: (p) => <span className="tabular">{num(p.qty, 2)} {p.unit}</span> },
              { key: 'revenue', header: 'Tushum', align: 'right', render: (p) => <span className="tabular">{money(p.revenue)}</span> },
              { key: 'cost', header: 'Tannarx', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular text-fg-muted">{money(p.cost)}</span> },
              { key: 'profit', header: 'Foyda', align: 'right', render: (p) => <span className={`tabular ${p.profit < 0 ? 'text-danger' : 'text-success'}`}>{money(p.profit)}</span> },
              { key: 'margin', header: 'Marja', align: 'right', render: (p) => <span className="tabular">{p.margin.toFixed(1)}%</span> },
              { key: 'price', header: 'O‘rtacha narx', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular">{money(p.avgPrice)}</span> },
            ]}
            rows={a.products}
            rowKey={(p) => p.id}
            empty="Davrda sotuv yo‘q"
          />
        </Card>
      )}

      {tab === 'expenses' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader title="Tarkib" subtitle={a.period.label} />
            <div className="p-4"><DonutChart data={a.expenses.slice(0, 7).map((e) => ({ name: `${e.code} ${e.name}`, value: Math.max(0, e.amount) }))} height={220} /></div>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Xarajatlar hisoblar bo‘yicha" subtitle="Oldingi davr bilan taqqoslash" />
            <DataTable
              columns={[
                { key: 'name', header: 'Hisob', render: (e) => <div><div className="font-medium text-fg">{e.code} — {e.name}</div><div className="text-[11px] text-fg-subtle">{e.subtype ?? ''}</div></div> },
                { key: 'amount', header: 'Joriy davr', align: 'right', render: (e) => <span className="tabular font-medium">{money(e.amount)}</span> },
                { key: 'previous', header: 'Oldingi davr', align: 'right', hideOnMobile: true, render: (e) => <span className="tabular text-fg-muted">{money(e.previous)}</span> },
                { key: 'change', header: 'O‘zgarish', align: 'right', render: (e) => <span className={`tabular ${e.change !== null && e.change > 0 ? 'text-warning' : 'text-success'}`}>{pct(e.change)}</span> },
              ]}
              rows={a.expenses}
              rowKey={(e) => e.id}
              empty="Xarajatlar yo‘q"
            />
          </Card>
        </div>
      )}

      {tab === 'ratios' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {ratios.map((r) => (
            <Card key={r.label} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-fg-muted">{r.label}</span>
                {r.good !== null && <Badge tone={r.good ? 'success' : 'warning'}>{r.good ? 'Yaxshi' : 'E’tibor'}</Badge>}
              </div>
              <div className="tabular mt-2 text-xl font-semibold text-fg">{r.value}</div>
              <div className="mt-1 text-[11px] text-fg-subtle">{r.hint}</div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'inventory' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Omborlar bo‘yicha qiymat" subtitle={`Jami ${moneyShort(a.inventory.value)}`} />
            <div className="p-4"><HorizontalBars data={a.inventory.byWarehouse.map((w) => ({ name: w.name, value: w.value }))} height={200} /></div>
          </Card>
          <Card>
            <CardHeader title="Kam qoldiq" subtitle={`${a.inventory.lowStock.length} ta mahsulot`} />
            <DataTable
              columns={[
                { key: 'name', header: 'Mahsulot', render: (p) => <div><div className="font-medium text-fg">{p.name}</div><div className="text-[11px] text-fg-subtle">{p.sku}</div></div> },
                { key: 'qty', header: 'Qoldiq', align: 'right', render: (p) => <span className="tabular text-warning">{num(p.qty, 2)} {p.unit}</span> },
                { key: 'min', header: 'Min', align: 'right', render: (p) => <span className="tabular">{num(p.min_stock, 2)}</span> },
              ]}
              rows={a.inventory.lowStock}
              rowKey={(p) => p.id}
              empty="Kam qoldiq yo‘q"
            />
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Sotilmay turgan mahsulotlar" subtitle="Oxirgi harakat sanasi bo‘yicha" />
            <DataTable
              columns={[
                { key: 'name', header: 'Mahsulot', render: (p) => <div><div className="font-medium text-fg">{p.name}</div><div className="text-[11px] text-fg-subtle">{p.sku}</div></div> },
                { key: 'qty', header: 'Qoldiq', align: 'right', render: (p) => <span className="tabular">{num(p.qty, 2)} {p.unit}</span> },
                { key: 'value', header: 'Qiymat', align: 'right', render: (p) => <span className="tabular">{money(p.value)}</span> },
                { key: 'last', header: 'Oxirgi harakat', align: 'right', render: (p) => dateUz(p.last_move) },
              ]}
              rows={a.inventory.slowMovers}
              rowKey={(p) => p.id}
              empty="Ma’lumot yo‘q"
            />
          </Card>
        </div>
      )}
    </div>
  );
}
