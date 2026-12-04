/** Reports — live financial statements with Excel / CSV / PDF export. */
import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { buildReport, defaultLedgerAccountId, defaultRange, REPORT_LIST } from '@/server/report-data';
import { chartOfAccounts } from '@/server/queries';
import { dateUz, money, num } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO } from '@/lib/core/dates';
import { Badge, Card, PageHeader } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { Tabs } from '@/components/ui/controls';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Hisobotlar' };

type Row = Record<string, unknown>;
const fmt = (v: unknown, format?: string): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (format === 'money') return money(Number(v));
  if (format === 'number') return num(Number(v), 2);
  if (format === 'percent') return `${Number(v).toFixed(1).replace('.', ',')}%`;
  if (format === 'date') return dateUz(String(v));
  return String(v);
};

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['reports.view'])) return <AccessDenied permission="reports.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'view');
  const range = defaultRange();
  const name = param(sp, 'report', 'pnl');
  const def = REPORT_LIST.find((r) => r.id === name) ?? REPORT_LIST[0];
  const from = param(sp, 'from', range.from);
  const to = param(sp, 'to', range.to);
  const asOf = param(sp, 'asOf', todayISO());
  const chosenAccount = param(sp, 'accountId');
  // the ledger needs an account: open the busiest one until the user picks another
  const accountId = chosenAccount || (def.needsAccount ? defaultLedgerAccountId(db, companyId) ?? '' : '');
  const type = param(sp, 'type');
  const accounts = chartOfAccounts(db, companyId, asOf);
  const report = buildReport(db, companyId, def.id, { from, to, asOf, accountId: accountId || undefined, type: type || undefined });

  const exportQuery = new URLSearchParams({ from, to, asOf });
  if (accountId) exportQuery.set('accountId', accountId);
  if (type) exportQuery.set('type', type);
  const exportHref = (id: string, format: string) => `/api/export/${id}?${new URLSearchParams({ ...Object.fromEntries(exportQuery), format }).toString()}`;

  const groups = [...new Set(REPORT_LIST.map((r) => r.group))];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hisobotlar"
        subtitle="Jonli ma’lumotlardan hisoblangan moliyaviy hisobotlar va eksport"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a href={exportHref(def.id, 'xlsx')} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><FileSpreadsheet className="h-3.5 w-3.5" /> Excel</a>
            <a href={exportHref(def.id, 'pdf')} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><Printer className="h-3.5 w-3.5" /> PDF</a>
            <a href={exportHref(def.id, 'csv')} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><Download className="h-3.5 w-3.5" /> CSV</a>
          </div>
        }
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'view', label: 'Hisobotni ko‘rish' }, { id: 'export', label: 'Eksport markazi', badge: REPORT_LIST.length }]} active={tab} />
      </Suspense>

      {tab === 'export' ? (
        <div className="space-y-4">
          {groups.map((g) => (
            <Card key={g} className="p-4">
              <h2 className="mb-3 text-sm font-semibold text-fg">{g}</h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {REPORT_LIST.filter((r) => r.group === g).map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-3 rounded-xl border border-border p-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-fg-subtle" />
                        <span className="text-xs font-semibold text-fg">{r.title}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-fg-muted">{r.description}</p>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      {(['xlsx', 'pdf', 'csv'] as const).map((f) => (
                        <a key={f} href={exportHref(r.id, f)} className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-fg-muted hover:bg-surface-2 hover:text-fg">{f.toUpperCase()}</a>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          <Card className="p-3 lg:col-span-1">
            <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Hisobotlar</div>
            <nav className="space-y-1">
              {REPORT_LIST.map((r) => {
                const active = r.id === def.id;
                const qs = new URLSearchParams({ report: r.id, from, to, asOf });
                if (accountId) qs.set('accountId', accountId);
                return (
                  <Link key={r.id} href={`/reports?${qs.toString()}`} className={`block rounded-lg px-2.5 py-2 text-xs transition ${active ? 'bg-brand-soft font-medium text-brand' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'}`}>
                    <div>{r.title}</div>
                    <div className="text-[10px] text-fg-subtle">{r.group}</div>
                  </Link>
                );
              })}
            </nav>
          </Card>

          <div className="space-y-3 lg:col-span-3">
            <Card className="p-4">
              <form method="get" className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="report" value={def.id} />
                <label className="block"><span className="mb-1 block text-[11px] text-fg-muted">Dan</span><input type="date" name="from" defaultValue={from} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs" /></label>
                <label className="block"><span className="mb-1 block text-[11px] text-fg-muted">Gacha</span><input type="date" name="to" defaultValue={to} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs" /></label>
                <label className="block"><span className="mb-1 block text-[11px] text-fg-muted">Holat sanasi</span><input type="date" name="asOf" defaultValue={asOf} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs" /></label>
                {def.needsAccount && (
                  <label className="block min-w-56"><span className="mb-1 block text-[11px] text-fg-muted">Hisob</span>
                    <select name="accountId" defaultValue={accountId} className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs">
                      <option value="">— tanlang —</option>
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                    </select>
                  </label>
                )}
                {def.id === 'invoices' && (
                  <label className="block"><span className="mb-1 block text-[11px] text-fg-muted">Tur</span>
                    <select name="type" defaultValue={type} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs">
                      <option value="">Barchasi</option><option value="sales">Sotuv</option><option value="purchase">Xarid</option>
                    </select>
                  </label>
                )}
                <button type="submit" className="h-9 rounded-lg bg-brand px-3.5 text-xs font-medium text-on-brand hover:bg-brand-hover">Yangilash</button>
              </form>
            </Card>

            <Card>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
                <div>
                  <h2 className="text-sm font-semibold text-fg">{report.title}</h2>
                  <p className="text-xs text-fg-muted">{report.subtitle}</p>
                </div>
                <Badge tone="info">{report.rows.length} qator</Badge>
              </div>
              <DataTable
                columns={report.columns.map((c) => ({
                  key: c.key,
                  header: c.label,
                  align: c.align,
                  className: c.format === 'money' ? 'tabular' : undefined,
                  render: (r: Row) => <span className={c.format === 'money' || c.align === 'right' ? 'tabular' : ''}>{fmt(r[c.key], c.format)}</span>,
                }))}
                rows={report.rows}
                rowKey={(r, i) => String(r.id ?? r.code ?? r.number ?? i)}
                maxHeight="65vh"
                empty="Hisobot bo‘sh"
                emptyDescription="Davr yoki filtrlarni o‘zgartiring."
                footer={
                  report.totals ? (
                    <tr>
                      {report.columns.map((c, i) => {
                        const totals = report.totals as Record<string, unknown>;
                        return (
                          <td key={c.key} className={`px-3 py-2 text-xs ${c.align === 'right' ? 'text-right' : ''}`}>
                            {i === 0 && !totals[c.key] ? 'Jami' : fmt(totals[c.key], c.format)}
                          </td>
                        );
                      })}
                    </tr>
                  ) : undefined
                }
              />
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
