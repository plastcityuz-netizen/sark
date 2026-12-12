/** Project detail: budget, financials, tasks, invoices and expenses. */
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { projectDetail } from '@/lib/services/projects';
import { listEmployees } from '@/lib/services/catalog';
import { INVOICE_STATUS_LABELS, PRIORITY_LABELS, PROJECT_STATUS_LABELS, TASK_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, pct } from '@/lib/format';
import { todayISO } from '@/lib/core/dates';
import { Badge, Card, CardHeader, KeyValue, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton, FormModal } from '@/components/ui/controls';

export const dynamic = 'force-dynamic';

interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  assignee_name: string | null;
  due_date: string | null;
  status: string;
  priority: string;
}
interface InvoiceRow {
  id: string;
  number: string;
  date: string;
  total: number;
  status: string;
}
interface ExpenseRow {
  entry_id: string;
  date: string;
  number: string;
  description: string | null;
  account_code: string;
  account_name: string;
  amount: number;
}

export default async function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['projects.view'])) return <AccessDenied permission="projects.view" />;
  const db = getDb();
  let p: ReturnType<typeof projectDetail>;
  try {
    p = projectDetail(db, info.company.id, id);
  } catch {
    return <RecordNotFound title="Loyiha topilmadi" backHref="/projects" />;
  }
  const canManage = info.permissions.includes('projects.manage');
  const employees = listEmployees(db, info.company.id, { status: 'active' }).map((e) => ({ value: e.id, label: e.full_name }));
  const tasks = p.tasks as unknown as TaskRow[];
  const invoices = p.invoices as unknown as InvoiceRow[];
  const expenses = p.expenses as unknown as ExpenseRow[];
  const fin = p.financials;
  const today = todayISO();
  const overBudget = p.budget_used_pct > 100;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/projects" className="btn-secondary rounded-full p-2 text-fg-muted transition" aria-label="Orqaga">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold text-fg">{p.name}</h1>
              <Badge tone={p.status === 'active' ? 'success' : p.status === 'completed' ? 'info' : p.status === 'cancelled' ? 'danger' : 'neutral'}>
                {PROJECT_STATUS_LABELS[p.status] ?? p.status}
              </Badge>
            </div>
            <p className="text-xs text-fg-muted">
              {p.customer_name ?? 'Mijoz yo‘q'} · {p.manager_name ?? 'Rahbar yo‘q'} · {dateUz(p.start_date)} — {dateUz(p.end_date)}
            </p>
          </div>
        </div>
        {canManage && (
          <FormModal
            trigger={
              <span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition">
                <Plus className="h-3.5 w-3.5" /> Vazifa
              </span>
            }
            title="Yangi vazifa"
            fields={[
              { name: 'title', label: 'Vazifa', required: true, full: true },
              { name: 'assigneeId', label: 'Mas’ul', type: 'select', options: employees },
              { name: 'dueDate', label: 'Muddat', type: 'date' },
              { name: 'priority', label: 'Muhimlik', type: 'select', defaultValue: 'medium', options: Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label })) },
              { name: 'description', label: 'Tavsif', type: 'textarea', full: true },
            ]}
            endpoint={`/projects/${p.id}/tasks`}
          />
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3">
          <Stat label="Byudjet" value={moneyShort(p.budget)} hint={p.budget_remaining >= 0 ? `${moneyShort(p.budget_remaining)} qoldi` : `${moneyShort(-p.budget_remaining)} oshib ketdi`} tone={overBudget ? 'danger' : undefined} />
        </Card>
        <Card className="p-3">
          <Stat label="Tushum" value={moneyShort(fin.revenue)} hint={`${fin.invoices} ta hisob-faktura`} />
        </Card>
        <Card className="p-3">
          <Stat label="Xarajat" value={moneyShort(fin.cogs + fin.expenses)} hint={`Tannarx ${moneyShort(fin.cogs, false)} · boshqa ${moneyShort(fin.expenses, false)}`} />
        </Card>
        <Card className="p-3">
          <Stat label="Foyda" value={moneyShort(fin.profit)} hint={`Marja ${pct(fin.margin, 1)}`} tone={fin.profit >= 0 ? 'success' : 'danger'} />
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Vazifalar" subtitle={`${p.taskStats.done}/${p.taskStats.total} bajarilgan${p.taskStats.overdue ? ` · ${p.taskStats.overdue} ta muddati o‘tgan` : ''}`} />
          <DataTable
            columns={[
              { key: 'title', header: 'Vazifa', render: (t: TaskRow) => <div><div className="font-medium text-fg">{t.title}</div>{t.description && <div className="text-[11px] text-fg-subtle">{t.description}</div>}</div> },
              { key: 'assignee', header: 'Mas’ul', render: (t: TaskRow) => t.assignee_name ?? '—' },
              { key: 'due', header: 'Muddat', render: (t: TaskRow) => <span className={t.status !== 'done' && t.due_date && t.due_date < today ? 'font-medium text-danger' : ''}>{dateUz(t.due_date)}</span> },
              { key: 'priority', header: 'Muhimlik', hideOnMobile: true, render: (t: TaskRow) => <Badge tone={t.priority === 'high' || t.priority === 'urgent' ? 'danger' : t.priority === 'medium' ? 'warning' : 'neutral'}>{PRIORITY_LABELS[t.priority] ?? t.priority}</Badge> },
              { key: 'status', header: 'Holat', render: (t: TaskRow) => <Badge tone={t.status === 'done' ? 'success' : t.status === 'in_progress' ? 'info' : 'neutral'}>{TASK_STATUS_LABELS[t.status] ?? t.status}</Badge> },
              ...(canManage
                ? [{ key: 'action', header: '', align: 'right' as const, render: (t: TaskRow) => (t.status !== 'done' ? <ActionButton endpoint={`/tasks/${t.id}`} method="PATCH" body={{ status: 'done' }} label="Bajarildi" variant="success" icon={<CheckCircle2 className="h-3.5 w-3.5" />} successMessage="Vazifa bajarildi" /> : null) }]
                : []),
            ]}
            rows={tasks}
            rowKey={(t: TaskRow) => t.id}
            empty="Vazifalar yo‘q"
          />
        </Card>

        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-fg">Byudjet nazorati</h2>
            <Progress value={Math.min(p.budget_used_pct, 100)} tone={overBudget ? 'danger' : p.budget_used_pct > 80 ? 'warning' : 'success'} />
            <div className="mt-2 flex items-center justify-between text-xs text-fg-muted">
              <span>Ishlatilgan</span>
              <span className={`tabular font-medium ${overBudget ? 'text-danger' : 'text-fg'}`}>{pct(p.budget_used_pct, 1)}</span>
            </div>
          </Card>
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-fg">Ma’lumotlar</h2>
            <KeyValue
              items={[
                { label: 'Mijoz', value: p.customer_name ?? '—' },
                { label: 'Rahbar', value: p.manager_name ?? '—' },
                { label: 'Boshlanish', value: dateUz(p.start_date) },
                { label: 'Tugash', value: dateUz(p.end_date) },
                { label: 'Byudjet', value: money(p.budget) },
                { label: 'Byudjet qoldig‘i', value: p.budget_remaining < 0 ? `${moneyShort(-p.budget_remaining)} (oshib ketgan)` : moneyShort(p.budget_remaining) },
                { label: 'Tavsif', value: p.description ?? '—' },
              ]}
            />
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Hisob-fakturalar" subtitle={`${invoices.length} ta`} />
          <DataTable
            columns={[
              { key: 'number', header: 'Raqam', render: (i: InvoiceRow) => <Link href={`/invoices/${i.id}`} className="font-medium text-brand transition hover:text-brand-hover">{i.number}</Link> },
              { key: 'date', header: 'Sana', render: (i: InvoiceRow) => dateUz(i.date) },
              { key: 'status', header: 'Holat', render: (i: InvoiceRow) => <Badge tone={i.status === 'paid' ? 'success' : i.status === 'void' ? 'danger' : i.status === 'draft' ? 'neutral' : 'info'}>{INVOICE_STATUS_LABELS[i.status] ?? i.status}</Badge> },
              { key: 'total', header: 'Summa', align: 'right', render: (i: InvoiceRow) => <span className="tabular font-medium">{money(i.total)}</span> },
            ]}
            rows={invoices}
            rowKey={(i: InvoiceRow) => i.id}
            empty="Hisob-fakturalar yo‘q"
          />
        </Card>
        <Card>
          <CardHeader title="Xarajatlar" subtitle="Buxgalteriya yozuvlaridan" />
          <DataTable
            columns={[
              { key: 'date', header: 'Sana', render: (e: ExpenseRow) => dateUz(e.date) },
              { key: 'account', header: 'Hisob', render: (e: ExpenseRow) => <div><div className="font-medium text-fg">{e.account_name}</div><div className="text-[11px] text-fg-subtle">{e.account_code} · {e.number}</div></div> },
              { key: 'description', header: 'Izoh', hideOnMobile: true, render: (e: ExpenseRow) => e.description ?? '—' },
              { key: 'amount', header: 'Summa', align: 'right', render: (e: ExpenseRow) => <span className="tabular font-medium">{money(e.amount)}</span> },
            ]}
            rows={expenses}
            rowKey={(e: ExpenseRow, i: number) => `${e.entry_id}-${e.account_code}-${i}`}
            empty="Xarajatlar yo‘q"
          />
        </Card>
      </div>
    </div>
  );
}
