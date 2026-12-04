/**
 * Dashboard — "Biznesingizning bugungi holati".
 * Everything is computed from the ledger by `dashboard()`; the page only lays
 * the numbers out and links to the module that owns each figure.
 */
import Link from 'next/link';
import { Suspense } from 'react';
import {
  AlertTriangle, ArrowRight, Bot, CalendarClock, CheckCircle2, FilePlus2, Info, Lightbulb, Plus, Receipt,
  ShieldAlert, TrendingUp, Wallet,
} from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { dashboard } from '@/lib/services/analytics';
import { dashboardInsights } from '@/lib/ai/engine';
import { cashForecast, budgetVsActual } from '@/lib/services/finance';
import { listTaxPeriods } from '@/server/queries';
import { TAX_TYPE_LABELS, SOURCE_TYPE_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, num, pct, todayISO } from '@/lib/format';
import { Badge, Card, CardHeader, EmptyState, KpiCard, Progress, SectionTitle } from '@/components/ui/primitives';
import { ForecastChart, DonutChart } from '@/components/charts';
import { FinancialLineChart } from '@/components/app/dashboard-charts';
import { PeriodPicker } from '@/components/app/period-picker';
import { readPeriod } from '@/lib/period';
import { VoiceAssistant } from '@/components/app/voice-assistant';

export const dynamic = 'force-dynamic';

const INSIGHT_TONE: Record<string, { tone: 'info' | 'danger' | 'warning' | 'success'; label: string }> = {
  fact: { tone: 'info', label: 'FAKT' },
  risk: { tone: 'danger', label: 'RISK' },
  opportunity: { tone: 'warning', label: 'TAXMINIY' },
  insight: { tone: 'success', label: 'Insight' },
};

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['dashboard.view'])) return <AccessDenied permission="dashboard.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const today = todayISO();
  const { key, from, to } = readPeriod(sp);

  const d = dashboard(db, companyId, key, from, to);
  const insights = dashboardInsights(db, companyId, d.period);
  const forecast = cashForecast(db, companyId, 90);
  const budget = budgetVsActual(db, companyId, d.period.from, d.period.to);
  const taxes = listTaxPeriods(db, companyId, { from: today.slice(0, 7) + '-01', to: `${today.slice(0, 7)}-31` });

  const k = d.kpis;
  const cashTotal = k.cash + k.bank;
  const margin = k.profitMargin;
  const tone = (good: boolean, bad: boolean): 'good' | 'stable' | 'attention' => (bad ? 'attention' : good ? 'good' : 'stable');
  const kpis = [
    { label: 'Tushum', value: moneyShort(k.revenue), delta: k.revenueGrowth, tone: tone((k.revenueGrowth ?? 0) >= 0, (k.revenueGrowth ?? 0) < -5), href: '/analytics' },
    { label: 'Xarajatlar', value: moneyShort(k.expenses), delta: k.expensesGrowth, tone: tone((k.expensesGrowth ?? 0) <= 0, (k.expensesGrowth ?? 0) > 10), invertDelta: true, href: '/analytics' },
    { label: 'Yalpi foyda', value: moneyShort(k.grossProfit), delta: k.grossProfitGrowth, tone: tone(k.grossProfit > 0, k.grossProfit <= 0), href: '/reports?report=pnl' },
    { label: 'Sof foyda', value: moneyShort(k.netProfit), delta: k.netProfitGrowth, tone: tone(k.netProfit > 0, k.netProfit <= 0), href: '/reports?report=pnl' },
    { label: 'Pul qoldig‘i', value: moneyShort(cashTotal), tone: tone(cashTotal > 0, cashTotal <= 0), hint: `Kassa ${moneyShort(k.cash)} · Bank ${moneyShort(k.bank)}`, href: '/payments?tab=accounts' },
    { label: 'Debitorlik', value: moneyShort(k.receivable), tone: tone(d.overdueInvoices.total === 0, d.overdueInvoices.total > 0), hint: d.overdueInvoices.count ? `${d.overdueInvoices.count} ta muddati o‘tgan` : 'Muddati o‘tmagan', href: '/invoices?type=sales' },
    { label: 'Kreditorlik', value: moneyShort(k.payable), tone: tone(k.payable < cashTotal, k.payable > cashTotal * 1.5), hint: `${d.upcomingPayments.length} ta yaqin to‘lov`, href: '/invoices?type=purchase' },
    { label: 'Zaxira qiymati', value: moneyShort(k.inventory), tone: tone(d.lowStock.length === 0, d.lowStock.length > 0), hint: d.lowStock.length ? `${d.lowStock.length} ta kam qoldiq` : 'Yetarli', href: '/inventory' },
    { label: 'Soliq majburiyati', value: moneyShort(k.tax), tone: tone(k.tax < k.netProfit * 0.5, k.tax > k.netProfit), hint: 'Joriy qarz', href: '/taxes' },
    { label: 'Sof marja', value: `${margin.toFixed(1).replace('.', ',')}%`, delta: k.marginChange, tone: tone(margin >= 10, margin < 0), hint: 'sof foyda / tushum', href: '/analytics' },
  ] as const;

  const forecast30 = forecast.series[Math.min(29, forecast.series.length - 1)]?.balance ?? forecast.endBalance;
  const forecast60 = forecast.series[Math.min(59, forecast.series.length - 1)]?.balance ?? forecast.endBalance;

  const aging = [
    { name: 'Muddati kelmagan', value: d.arAging.current, color: 'var(--success)' },
    { name: '1–30 kun', value: d.arAging.d30, color: 'var(--info)' },
    { name: '31–60 kun', value: d.arAging.d60, color: 'var(--warning)' },
    { name: '60+ kun', value: d.arAging.d90, color: 'var(--danger)' },
  ];
  const agingTotal = aging.reduce((a, b) => a + b.value, 0) || 1;

  const signals: Array<{ tone: 'danger' | 'warning' | 'info' | 'success'; text: string; href: string }> = [];
  if (d.overdueInvoices.count) signals.push({ tone: 'danger', text: `${d.overdueInvoices.count} ta hisob-faktura muddati o‘tgan — ${moneyShort(d.overdueInvoices.total)}`, href: '/invoices?type=sales&status=overdue' });
  if (d.approvals.count) signals.push({ tone: 'warning', text: `${d.approvals.count} ta so‘rov tasdiqlashni kutmoqda`, href: '/approvals' });
  if (d.lowStock.length) signals.push({ tone: 'warning', text: `${d.lowStock.length} ta mahsulot minimal qoldiqdan kam`, href: '/inventory?tab=stock&low=1' });
  if (forecast.min.balance < 0) signals.push({ tone: 'danger', text: `Prognoz bo‘yicha ${dateUz(forecast.min.date)} da pul qoldig‘i manfiy bo‘lishi mumkin`, href: '/finance?tab=forecast' });
  taxes.filter((t) => t.status !== 'paid').slice(0, 2).forEach((t) => signals.push({ tone: 'info', text: `${TAX_TYPE_LABELS[t.tax_type] ?? t.tax_type} — ${moneyShort(t.tax_amount - t.paid_amount)} (${dateUz(t.due_date)} gacha)`, href: '/taxes' }));
  if (!signals.length) signals.push({ tone: 'success', text: 'Kritik holatlar yo‘q — barcha ko‘rsatkichlar me’yorda', href: '/analytics' });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">Biznesingizning bugungi holati</h1>
            {info.company.is_demo === 1 && <Badge tone="warning">DEMO</Badge>}
          </div>
          <p className="mt-1 text-sm text-fg-muted">
            {d.period.label}: {dateUz(d.period.from)} — {dateUz(d.period.to)} · oldingi davr bilan taqqoslangan
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 xl:justify-end">
          <Suspense fallback={null}>
            <PeriodPicker value={d.period.key} from={d.period.from} to={d.period.to} />
          </Suspense>
          <Link href="/invoices?type=sales&new=1" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover">
            <FilePlus2 className="h-3.5 w-3.5" /> Hisob-faktura
          </Link>
          <Link href="/payments?new=1" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2">
            <Wallet className="h-3.5 w-3.5" /> To‘lov
          </Link>
        </div>
      </div>

      {/* KPI grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((item) => (
          <KpiCard
            key={item.label}
            label={item.label}
            value={item.value}
            delta={'delta' in item ? item.delta : null}
            tone={item.tone}
            toneLabel={item.tone === 'good' ? 'Yaxshi' : item.tone === 'stable' ? 'Barqaror' : 'E’tibor'}
            hint={'hint' in item ? item.hint : 'oldingi davrga nisbatan'}
            invertDelta={'invertDelta' in item ? item.invertDelta : false}
            href={item.href}
          />
        ))}
      </div>

      {/* Three narrative columns */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Nima bo‘lyapti?" subtitle="Joriy davrdagi asosiy harakatlar" icon={<TrendingUp className="h-4 w-4" />} />
          <div className="space-y-3 p-4 text-sm">
            <p className="text-fg">
              Tushum <b className="tabular">{moneyShort(k.revenue)}</b> ({pct(k.revenueGrowth ?? 0)}), xarajatlar <b className="tabular">{moneyShort(k.expenses)}</b>. Sof foyda{' '}
              <b className={k.netProfit >= 0 ? 'text-success' : 'text-danger'}>{moneyShort(k.netProfit)}</b> — marja {margin.toFixed(1).replace('.', ',')}%.
            </p>
            <ul className="space-y-1.5 text-xs text-fg-muted">
              <li>• {num(d.sales.invoices)} ta sotuv hisob-fakturasi, o‘rtacha chek {moneyShort(d.sales.averageCheck)}</li>
              <li>• {d.recent.length} ta so‘nggi provodka, jami {moneyShort(d.recent.reduce((a, r) => a + r.amount, 0))}</li>
              <li>• Pul qoldig‘i {moneyShort(cashTotal)} (kassa {moneyShort(k.cash)}, bank {moneyShort(k.bank)})</li>
            </ul>
            <Link href="/analytics" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
              Batafsil tahlil <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </Card>

        <Card>
          <CardHeader title="Nimaga e’tibor kerak?" subtitle="Risklar va kechikishlar" icon={<AlertTriangle className="h-4 w-4" />} />
          <div className="space-y-2.5 p-4">
            {d.overdueInvoices.items.slice(0, 3).map((inv) => (
              <Link key={inv.id} href={`/invoices/${inv.id}`} className="flex items-center justify-between gap-3 rounded-lg bg-surface-2/60 px-3 py-2 transition hover:bg-surface-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-fg">{inv.counterparty}</div>
                  <div className="text-[11px] text-fg-muted">
                    {inv.number} · {inv.days} kun kechikkan
                  </div>
                </div>
                <span className="tabular shrink-0 text-xs font-semibold text-danger">{moneyShort(inv.outstanding)}</span>
              </Link>
            ))}
            {d.lowStock.slice(0, 2).map((p) => (
              <Link key={p.id} href="/inventory?tab=stock&low=1" className="flex items-center justify-between gap-3 rounded-lg bg-surface-2/60 px-3 py-2 transition hover:bg-surface-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-fg">{p.name}</div>
                  <div className="text-[11px] text-fg-muted">Kam qoldiq: {p.qty} / {p.minStock} {p.unit}</div>
                </div>
                <Badge tone="warning">Kam</Badge>
              </Link>
            ))}
            {!d.overdueInvoices.items.length && !d.lowStock.length && <EmptyState title="Kritik holat yo‘q" description="Muddati o‘tgan qarz va kam qoldiq aniqlanmadi." />}
          </div>
        </Card>

        <Card className="border-brand/30 bg-gradient-to-br from-brand-soft/60 to-surface">
          <CardHeader title="Keyin nima qilish kerak?" subtitle="AI CFO tavsiyasi" icon={<Bot className="h-4 w-4 text-brand" />} />
          <div className="space-y-3 p-4">
            {insights.filter((i) => i.kind === 'insight' || i.kind === 'opportunity').slice(0, 2).map((ins, i) => (
              <div key={i} className="rounded-lg bg-surface/80 p-3">
                <div className="text-xs font-semibold text-fg">{ins.title}</div>
                <p className="mt-1 text-xs leading-5 text-fg-muted">{ins.text}</p>
              </div>
            ))}
            <Link href="/ai-cfo" className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-on-brand hover:bg-brand-hover">
              <Bot className="h-3.5 w-3.5" /> AI CFO dan so‘rash
            </Link>
          </div>
        </Card>
      </div>

      {/* Financial dynamics + cash forecast */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Moliyaviy dinamika" subtitle="Tushum, xarajat, sof foyda va pul oqimi — chiziqli grafik" action={<Link href="/reports?report=pnl" className="text-xs font-medium text-brand hover:underline">P&L hisobot</Link>} />
          {/* remounted when the period changes so the chart always shows the series of the selected period */}
          <FinancialLineChart key={`${key}|${from ?? ''}|${to ?? ''}|${d.series.granularity}`} initial={d.series} periodKey={key} from={from} to={to} />
        </Card>

        <Card>
          <CardHeader title="Pul oqimi va prognoz" subtitle="Keyingi 90 kun (taxminiy)" action={<Link href="/finance?tab=forecast" className="text-xs font-medium text-brand hover:underline">Batafsil</Link>} />
          <div className="space-y-3 p-4">
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: '30 kun', value: forecast30 },
                { label: '60 kun', value: forecast60 },
                { label: '90 kun', value: forecast.endBalance },
              ].map((f) => (
                <div key={f.label} className="rounded-lg bg-surface-2/60 px-2.5 py-2">
                  <div className="text-[11px] text-fg-subtle">{f.label}</div>
                  <div className={`tabular mt-0.5 text-sm font-semibold ${f.value < 0 ? 'text-danger' : 'text-fg'}`}>{moneyShort(f.value)}</div>
                </div>
              ))}
            </div>
            <ForecastChart data={forecast.series.filter((_, i) => i % 3 === 0).map((p) => ({ date: p.date, balance: p.balance }))} />
            <p className="text-[11px] text-fg-subtle">
              Eng past nuqta: {moneyShort(forecast.min.balance)} ({dateUz(forecast.min.date)}). Kirim {moneyShort(forecast.totalIn)} · Chiqim {moneyShort(forecast.totalOut)}.
            </p>
          </div>
        </Card>
      </div>

      {/* Receivables aging + payables calendar */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Debitorlik yoshi" subtitle={`DSO: ${d.arAging.dso} kun · jami ${moneyShort(d.arAging.total)}`} action={<Link href="/invoices?type=sales" className="text-xs font-medium text-brand hover:underline">Hisob-fakturalar</Link>} />
          <div className="space-y-3 p-4">
            {aging.map((b) => (
              <div key={b.name}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-fg-muted">{b.name}</span>
                  <span className="tabular font-medium text-fg">
                    {moneyShort(b.value)} <span className="text-fg-subtle">({((b.value / agingTotal) * 100).toFixed(0)}%)</span>
                  </span>
                </div>
                <Progress value={(b.value / agingTotal) * 100} tone={b.name.startsWith('60') ? 'danger' : b.name.startsWith('31') ? 'warning' : b.name.startsWith('1') ? 'info' : 'success'} />
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Kreditorlik va to‘lovlar" subtitle="Yaqinlashayotgan to‘lovlar (30 kun)" icon={<CalendarClock className="h-4 w-4" />} action={<Link href="/finance?tab=calendar" className="text-xs font-medium text-brand hover:underline">Kalendar</Link>} />
          <div className="divide-y divide-border">
            {d.upcomingPayments.slice(0, 5).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-fg">{p.title}</div>
                  <div className="text-[11px] text-fg-muted">
                    {dateUz(p.date)} · {p.days === 0 ? 'bugun' : `${p.days} kundan so‘ng`}
                  </div>
                </div>
                <span className="tabular shrink-0 text-xs font-semibold text-fg">{moneyShort(p.amount)}</span>
              </div>
            ))}
            {!d.upcomingPayments.length && <EmptyState title="Yaqin to‘lovlar yo‘q" />}
          </div>
        </Card>
      </div>

      {/* Budget control + AI insights */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Byudjet nazorati" subtitle={`${d.period.label} bo‘yicha reja va haqiqat`} action={<Link href="/finance?tab=budget" className="text-xs font-medium text-brand hover:underline">Byudjet</Link>} />
          <div className="space-y-3 p-4">
            {budget.slice(0, 6).map((b) => (
              <div key={b.id}>
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-fg-muted">{b.name}</span>
                  <span className="tabular shrink-0 text-fg">
                    {moneyShort(b.actual)} / {moneyShort(b.planned)}
                  </span>
                </div>
                <Progress value={b.used_pct} tone={b.status === 'over' ? 'danger' : b.status === 'warning' ? 'warning' : 'success'} />
              </div>
            ))}
            {!budget.length && <EmptyState title="Byudjet tuzilmagan" description="Moliya bo‘limida byudjet qo‘shing." />}
          </div>
        </Card>

        <Card>
          <CardHeader title="AI CFO insightlari" subtitle="Faktlar, risklar va taxminlar" icon={<Lightbulb className="h-4 w-4 text-brand" />} action={<Link href="/ai-cfo" className="text-xs font-medium text-brand hover:underline">AI CFO</Link>} />
          <div className="space-y-2.5 p-4">
            {insights.map((ins, i) => {
              const t = INSIGHT_TONE[ins.kind] ?? INSIGHT_TONE.fact;
              return (
                <div key={i} className="rounded-lg border border-border bg-surface-2/40 p-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={t.tone}>{t.label}</Badge>
                    <span className="text-xs font-semibold text-fg">{ins.title}</span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-fg-muted">{ins.text}</p>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Today signals + tax calendar + recent entries + expense structure */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Bugun nima muhim?" subtitle="Signallar" icon={<ShieldAlert className="h-4 w-4" />} />
          <div className="space-y-2 p-4">
            {signals.map((s, i) => (
              <Link key={i} href={s.href} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-surface-2">
                {s.tone === 'danger' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" /> : s.tone === 'warning' ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> : s.tone === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" />}
                <span className="text-xs leading-5 text-fg">{s.text}</span>
              </Link>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Soliq kalendari" subtitle="Joriy oy" icon={<Receipt className="h-4 w-4" />} action={<Link href="/taxes" className="text-xs font-medium text-brand hover:underline">Soliqlar</Link>} />
          <div className="divide-y divide-border">
            {taxes.slice(0, 5).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-fg">{TAX_TYPE_LABELS[t.tax_type] ?? t.tax_type}</div>
                  <div className="text-[11px] text-fg-muted">Muddat: {dateUz(t.due_date)}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="tabular text-xs font-semibold text-fg">{moneyShort(t.tax_amount - t.paid_amount)}</div>
                  <Badge tone={t.status === 'paid' ? 'success' : 'warning'}>{t.status === 'paid' ? 'To‘langan' : 'To‘lanmagan'}</Badge>
                </div>
              </div>
            ))}
            {!taxes.length && <EmptyState title="Joriy oyda soliq davri yo‘q" />}
          </div>
        </Card>

        <Card>
          <CardHeader title="Xarajatlar tarkibi" subtitle={d.period.label} />
          <div className="p-4">
            <DonutChart data={d.expenseBreakdown.slice(0, 6).map((e) => ({ name: e.label, value: e.amount }))} height={170} />
            <ul className="mt-2 space-y-1">
              {d.expenseBreakdown.slice(0, 5).map((e) => (
                <li key={e.key} className="flex items-center justify-between text-xs">
                  <span className="truncate text-fg-muted">{e.label}</span>
                  <span className="tabular font-medium text-fg">
                    {moneyShort(e.amount)} <span className="text-fg-subtle">{e.pct.toFixed(0)}%</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </div>

      {/* Recent ledger entries */}
      <Card>
        <CardHeader title="So‘nggi operatsiyalar" subtitle="Buxgalteriya yozuvlari" action={<Link href="/accounting?tab=journal" className="text-xs font-medium text-brand hover:underline">Barchasi</Link>} />
        <div className="divide-y divide-border">
          {d.recent.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-fg">{r.description}</div>
                <div className="text-[11px] text-fg-muted">
                  {r.number} · {dateUz(r.date)} · {SOURCE_TYPE_LABELS[r.sourceType ?? ''] ?? r.sourceType ?? '—'}
                </div>
              </div>
              <span className="tabular shrink-0 text-xs font-semibold text-fg">{money(r.amount)}</span>
            </div>
          ))}
        </div>
      </Card>

      <VoiceAssistant />
    </div>
  );
}
