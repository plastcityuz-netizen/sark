/** Accounting — chart of accounts, journal and periods. */
import { Suspense } from 'react';
import { Lock, Plus, Unlock } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { chartOfAccounts, ledgerTotals, listJournal, listPeriods } from '@/server/queries';
import { ACCOUNT_TYPE_LABELS, JOURNAL_STATUS_LABELS, PERIOD_STATUS_LABELS, SOURCE_TYPE_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO } from '@/lib/core/dates';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton, FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';
import { JournalEntryForm, JournalList } from '@/components/app/forms';

export const dynamic = 'force-dynamic';
type Account = ReturnType<typeof chartOfAccounts>[number];
type Period = ReturnType<typeof listPeriods>[number];

export default async function AccountingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['accounting.view'])) return <AccessDenied permission="accounting.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'chart');
  const today = todayISO();
  const q = param(sp, 'q');
  const sourceType = param(sp, 'sourceType');
  const accountType = param(sp, 'accountType');
  const canManage = info.permissions.includes('accounting.manage');
  const canClose = info.permissions.includes('accounting.close');

  const accounts = chartOfAccounts(db, companyId, today);
  const journal = listJournal(db, companyId, { search: q || undefined, sourceType: sourceType || undefined, from: param(sp, 'from') || undefined, to: param(sp, 'to') || undefined, limit: 200 });
  const periods = listPeriods(db, companyId);
  const totals = ledgerTotals(db, companyId, today);
  const filteredAccounts = accountType ? accounts.filter((a) => a.type === accountType) : accounts;
  const accountOptions = accounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Buxgalteriya"
        subtitle="Hisoblar rejasi, provodkalar jurnali va hisobot davrlari"
        actions={canManage ? <JournalEntryForm accounts={accountOptions} trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Provodka kiritish</span>} /> : undefined}
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'chart', label: 'Hisoblar rejasi', badge: accounts.length }, { id: 'journal', label: 'Provodkalar', badge: journal.length }, { id: 'periods', label: 'Davrlar', badge: periods.length }]} active={tab} />
      </Suspense>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Provodkalar" value={totals.entries} /></Card>
        <Card className="p-3"><Stat label="Debet aylanmasi" value={moneyShort(totals.debit)} /></Card>
        <Card className="p-3"><Stat label="Kredit aylanmasi" value={moneyShort(totals.credit)} /></Card>
        <Card className="p-3"><Stat label="Farq" value={moneyShort(Math.abs(totals.debit - totals.credit))} tone={Math.abs(totals.debit - totals.credit) < 1 ? 'success' : 'danger'} /></Card>
      </div>

      {tab === 'chart' && (
        <Card className="p-4">
          <Suspense fallback={null}>
            <ListToolbar filters={[{ name: 'accountType', label: 'Tur', value: accountType, options: Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => ({ value, label })) }]}>
              {canManage && <FormModal trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg hover:bg-surface-2"><Plus className="h-3.5 w-3.5" /> Hisob qo‘shish</span>} title="Yangi hisob" fields={[{ name: 'code', label: 'Kod', required: true, placeholder: '2610' }, { name: 'name', label: 'Nomi', required: true }, { name: 'type', label: 'Tur', type: 'select', defaultValue: 'expense', options: Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => ({ value, label })) }, { name: 'subtype', label: 'Kichik tur', placeholder: 'admin' }]} endpoint="/accounts" size="sm" />}
            </ListToolbar>
          </Suspense>
          <DataTable
            columns={[
              { key: 'code', header: 'Kod', render: (a: Account) => <span className="font-medium text-fg">{a.code}</span> },
              { key: 'name', header: 'Nomi', render: (a: Account) => <div><div>{a.name}</div><div className="text-[11px] text-fg-subtle">{a.subtype ?? ''}</div></div> },
              { key: 'type', header: 'Tur', render: (a: Account) => <Badge tone={a.type === 'asset' ? 'info' : a.type === 'liability' ? 'warning' : a.type === 'equity' ? 'brand' : a.type === 'revenue' ? 'success' : 'neutral'}>{ACCOUNT_TYPE_LABELS[a.type] ?? a.type}</Badge> },
              { key: 'debit', header: 'Debet', align: 'right', hideOnMobile: true, render: (a: Account) => <span className="tabular text-fg-muted">{money(a.debit)}</span> },
              { key: 'credit', header: 'Kredit', align: 'right', hideOnMobile: true, render: (a: Account) => <span className="tabular text-fg-muted">{money(a.credit)}</span> },
              { key: 'balance', header: 'Qoldiq', align: 'right', render: (a: Account) => <span className="tabular font-medium">{money(a.normal_side === 'credit' ? -a.raw_balance : a.raw_balance)}</span> },
            ]}
            rows={filteredAccounts}
            rowKey={(a) => a.id}
            maxHeight="70vh"
          />
        </Card>
      )}

      {tab === 'journal' && (
        <Card className="p-4">
          <Suspense fallback={null}>
            <ListToolbar search={{ value: q, placeholder: 'Raqam yoki izoh…' }} filters={[{ name: 'sourceType', label: 'Manba', value: sourceType, options: Object.entries(SOURCE_TYPE_LABELS).map(([value, label]) => ({ value, label })) }]} />
          </Suspense>
          <JournalList rows={journal} canManage={canManage} />
          <p className="mt-2 text-[11px] text-fg-subtle">Qatorlarni ko‘rish uchun provodkaga bosing. Holatlar: {Object.values(JOURNAL_STATUS_LABELS).join(', ')}.</p>
        </Card>
      )}

      {tab === 'periods' && (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'name', header: 'Davr', render: (p: Period) => <span className="font-medium text-fg">{p.name}</span> },
              { key: 'range', header: 'Oraliq', render: (p: Period) => `${dateUz(p.start_date)} — ${dateUz(p.end_date)}` },
              { key: 'entries', header: 'Provodkalar', align: 'right', render: (p: Period) => <span className="tabular">{p.entry_count}</span> },
              { key: 'status', header: 'Holat', render: (p: Period) => <Badge tone={p.status === 'open' ? 'success' : 'neutral'}>{PERIOD_STATUS_LABELS[p.status] ?? p.status}</Badge> },
              { key: 'closed', header: 'Yopilgan', hideOnMobile: true, render: (p: Period) => dateUz(p.closed_at) },
              { key: 'act', header: '', align: 'right', render: (p: Period) => canClose ? (p.status === 'open' ? <ActionButton endpoint={`/periods/${p.id}/close`} label="Yopish" icon={<Lock className="h-3.5 w-3.5" />} confirm="Davr yopilsinmi? Daromad va xarajatlar 8090 hisobiga o‘tkaziladi." successMessage="Davr yopildi" /> : <ActionButton endpoint={`/periods/${p.id}/reopen`} label="Qayta ochish" variant="ghost" icon={<Unlock className="h-3.5 w-3.5" />} confirm="Davr qayta ochilsinmi?" successMessage="Davr ochildi" />) : null },
            ]}
            rows={periods}
            rowKey={(p) => p.id}
            empty="Davrlar topilmadi"
          />
        </Card>
      )}
    </div>
  );
}
