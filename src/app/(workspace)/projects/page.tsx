/** Projects and tasks. */
import Link from 'next/link';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listProjects, listTasks } from '@/server/queries';
import { listEmployees } from '@/lib/services/catalog';
import { customerOptions } from '@/server/lookups';
import { PRIORITY_LABELS, PROJECT_STATUS_LABELS, TASK_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO } from '@/lib/core/dates';
import { Badge, Card, PageHeader, Progress, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { FormModal, Tabs } from '@/components/ui/controls';

export const dynamic = 'force-dynamic';
type Project = ReturnType<typeof listProjects>[number];
type Task = ReturnType<typeof listTasks>[number];

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['projects.view'])) return <AccessDenied permission="projects.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'projects');
  const projects = listProjects(db, companyId);
  const tasks = listTasks(db, companyId);
  const canManage = info.permissions.includes('projects.manage');
  const employees = listEmployees(db, companyId, { status: 'active' }).map((e) => ({ value: e.id, label: e.full_name }));
  const today = todayISO();
  const totalBudget = projects.reduce((a, p) => a + p.budget, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Loyihalar"
        subtitle="Loyihalar byudjeti, vazifalar va ularning bajarilishi"
        actions={canManage ? (
          <>
            {tab === 'projects' && (
              <FormModal
                trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Yangi loyiha</span>}
                defaultOpen={param(sp, 'new') === '1'}
                title="Yangi loyiha"
                fields={[
                  { name: 'name', label: 'Nomi', required: true, full: true },
                  { name: 'customerId', label: 'Mijoz', type: 'select', options: customerOptions(db, companyId) },
                  { name: 'managerId', label: 'Rahbar', type: 'select', options: employees },
                  { name: 'startDate', label: 'Boshlanish', type: 'date', defaultValue: today },
                  { name: 'endDate', label: 'Tugash', type: 'date' },
                  { name: 'budget', label: 'Byudjet', type: 'money', defaultValue: 0 },
                  { name: 'status', label: 'Holat', type: 'select', defaultValue: 'active', options: Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'description', label: 'Tavsif', type: 'textarea', full: true },
                ]}
                endpoint="/projects"
              />
            )}
            {tab === 'tasks' && projects.length > 0 && (
              <FormModal
                trigger={<span className="btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition"><Plus className="h-3.5 w-3.5" /> Vazifa</span>}
                title="Yangi vazifa"
                fields={[
                  { name: 'title', label: 'Vazifa', required: true, full: true },
                  { name: 'assigneeId', label: 'Mas’ul', type: 'select', options: employees },
                  { name: 'dueDate', label: 'Muddat', type: 'date' },
                  { name: 'priority', label: 'Muhimlik', type: 'select', defaultValue: 'medium', options: Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'description', label: 'Tavsif', type: 'textarea', full: true },
                ]}
                endpoint={`/projects/${projects[0].id}/tasks`}
              />
            )}
          </>
        ) : undefined}
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'projects', label: 'Loyihalar', badge: projects.length }, { id: 'tasks', label: 'Vazifalar', badge: tasks.length }]} active={tab} />
      </Suspense>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Loyihalar" value={projects.length} /></Card>
        <Card className="p-3"><Stat label="Jami byudjet" value={moneyShort(totalBudget)} /></Card>
        <Card className="p-3"><Stat label="Vazifalar" value={tasks.length} /></Card>
        <Card className="p-3"><Stat label="Bajarilgan" value={tasks.filter((t) => t.status === 'done').length} tone="success" /></Card>
      </div>
      {tab === 'projects' ? (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'name', header: 'Loyiha', render: (p: Project) => <Link href={`/projects/${p.id}`} className="font-medium text-brand transition hover:text-brand-hover">{p.name}</Link> },
              { key: 'customer', header: 'Mijoz', render: (p: Project) => p.customer_name ?? '—' },
              { key: 'manager', header: 'Rahbar', hideOnMobile: true, render: (p: Project) => p.manager_name ?? '—' },
              { key: 'dates', header: 'Muddat', hideOnMobile: true, render: (p: Project) => `${dateUz(p.start_date)} — ${dateUz(p.end_date)}` },
              { key: 'budget', header: 'Byudjet', align: 'right', render: (p: Project) => <span className="tabular font-medium">{money(p.budget)}</span> },
              { key: 'tasks', header: 'Vazifalar', render: (p: Project) => <div className="w-28"><div className="mb-1 text-[11px] text-fg-muted">{p.tasks_done}/{p.task_count}</div><Progress value={p.task_count ? (p.tasks_done / p.task_count) * 100 : 0} tone="success" /></div> },
              { key: 'status', header: 'Holat', render: (p: Project) => <Badge tone={p.status === 'active' ? 'success' : p.status === 'completed' ? 'info' : 'neutral'}>{PROJECT_STATUS_LABELS[p.status] ?? p.status}</Badge> },
            ]}
            rows={projects}
            rowKey={(p) => p.id}
            empty="Loyihalar yo‘q"
          />
        </Card>
      ) : (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'title', header: 'Vazifa', render: (t: Task) => <div><div className="font-medium text-fg">{t.title}</div><div className="text-[11px] text-fg-subtle">{t.project_name ?? '—'}</div></div> },
              { key: 'assignee', header: 'Mas’ul', render: (t: Task) => t.assignee_name ?? '—' },
              { key: 'due', header: 'Muddat', render: (t: Task) => <span className={t.status !== 'done' && t.due_date && t.due_date < today ? 'font-medium text-danger' : ''}>{dateUz(t.due_date)}</span> },
              { key: 'priority', header: 'Muhimlik', render: (t: Task) => <Badge tone={t.priority === 'high' || t.priority === 'urgent' ? 'danger' : t.priority === 'medium' ? 'warning' : 'neutral'}>{PRIORITY_LABELS[t.priority] ?? t.priority}</Badge> },
              { key: 'status', header: 'Holat', render: (t: Task) => <Badge tone={t.status === 'done' ? 'success' : t.status === 'in_progress' ? 'info' : 'neutral'}>{TASK_STATUS_LABELS[t.status] ?? t.status}</Badge> },
            ]}
            rows={tasks}
            rowKey={(t) => t.id}
            empty="Vazifalar yo‘q"
          />
        </Card>
      )}
    </div>
  );
}
