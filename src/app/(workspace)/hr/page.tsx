/** HR — employees, payroll runs, attendance and leave requests. */
import Link from 'next/link';
import { Suspense } from 'react';
import { Check, Plus, Wallet, X } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { attendanceSummary, listAttendance, listLeaves, listPayrollRuns } from '@/server/queries';
import { listDepartments, listEmployees, listPositions } from '@/lib/services/catalog';
import { cashAccountOptions } from '@/server/lookups';
import { ATTENDANCE_STATUS_LABELS, EMPLOYEE_STATUS_LABELS, LEAVE_STATUS_LABELS, LEAVE_TYPE_LABELS } from '@/lib/labels';
import { dateUz, money, moneyShort, monthUz, num } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO, lastDayOfMonth } from '@/lib/core/dates';
import { Badge, Card, PageHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton, FormModal, Tabs } from '@/components/ui/controls';
import { ListToolbar } from '@/components/app/list-toolbar';

export const dynamic = 'force-dynamic';
type Employee = ReturnType<typeof listEmployees>[number];
type Run = ReturnType<typeof listPayrollRuns>[number];
type Att = ReturnType<typeof listAttendance>[number];
type AttSum = ReturnType<typeof attendanceSummary>[number];
type Leave = ReturnType<typeof listLeaves>[number];

export default async function HrPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['hr.view'])) return <AccessDenied permission="hr.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const tab = param(sp, 'tab', 'employees');
  const q = param(sp, 'q');
  const today = todayISO();
  const month = param(sp, 'month', today.slice(0, 7));
  const canHr = info.permissions.includes('hr.manage');
  const canPayroll = info.permissions.includes('payroll.manage');
  const canPayrollView = info.permissions.includes('payroll.view');

  const employees = listEmployees(db, companyId, { search: q || undefined, departmentId: param(sp, 'departmentId') || undefined, status: param(sp, 'status') || undefined });
  const departments = listDepartments(db, companyId);
  const positions = listPositions(db, companyId);
  const runs = canPayrollView ? listPayrollRuns(db, companyId) : [];
  const attendance = listAttendance(db, companyId, `${month}-01`, lastDayOfMonth(month));
  const summary = attendanceSummary(db, companyId, `${month}-01`, lastDayOfMonth(month));
  const leaves = listLeaves(db, companyId, { status: param(sp, 'leaveStatus') || undefined });
  const cash = cashAccountOptions(db, companyId);
  const salaryFund = employees.filter((e) => e.status === 'active').reduce((a, e) => a + e.salary, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Xodimlar va ish haqi"
        subtitle="Xodimlar ro‘yxati, ish haqi hisoblari, davomat va ta’tillar"
        actions={
          <>
            {tab === 'employees' && canHr && (
              <FormModal
                trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Yangi xodim</span>}
                title="Yangi xodim"
                fields={[
                  { name: 'fullName', label: 'F.I.Sh.', required: true, full: true },
                  { name: 'departmentId', label: 'Bo‘lim', type: 'select', options: departments.map((d) => ({ value: d.id, label: d.name })) },
                  { name: 'positionId', label: 'Lavozim', type: 'select', options: positions.map((p) => ({ value: p.id, label: p.title })) },
                  { name: 'hireDate', label: 'Ishga qabul', type: 'date', defaultValue: today },
                  { name: 'salary', label: 'Oylik maosh', type: 'money', required: true },
                  { name: 'phone', label: 'Telefon', type: 'tel' },
                  { name: 'email', label: 'Email', type: 'email' },
                  { name: 'pinfl', label: 'JShShIR' },
                  { name: 'bankAccount', label: 'Bank hisobi' },
                  { name: 'address', label: 'Manzil', full: true },
                ]}
                endpoint="/employees"
              />
            )}
            {tab === 'payroll' && canPayroll && (
              <FormModal trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Ish haqi hisoblash</span>} title="Ish haqi hisoboti" fields={[{ name: 'month', label: 'Oy', type: 'month', required: true, defaultValue: month, full: true }]} endpoint="/payroll-runs" size="sm" submitLabel="Hisoblash" />
            )}
            {tab === 'attendance' && canHr && (
              <FormModal
                trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Davomat belgilash</span>}
                title="Davomat"
                fields={[
                  { name: 'employeeId', label: 'Xodim', type: 'select', required: true, options: employees.map((e) => ({ value: e.id, label: e.full_name })) },
                  { name: 'date', label: 'Sana', type: 'date', defaultValue: today },
                  { name: 'status', label: 'Holat', type: 'select', defaultValue: 'present', options: Object.entries(ATTENDANCE_STATUS_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'hours', label: 'Soat', type: 'number', defaultValue: 8 },
                  { name: 'checkIn', label: 'Keldi', placeholder: '09:00' },
                  { name: 'checkOut', label: 'Ketdi', placeholder: '18:00' },
                  { name: 'overtimeHours', label: 'Qo‘shimcha soat', type: 'number', defaultValue: 0 },
                ]}
                endpoint="/attendance"
              />
            )}
            {tab === 'leaves' && (
              <FormModal
                trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><Plus className="h-3.5 w-3.5" /> Ta’til so‘rovi</span>}
                title="Ta’til so‘rovi"
                fields={[
                  { name: 'employeeId', label: 'Xodim', type: 'select', required: true, options: employees.map((e) => ({ value: e.id, label: e.full_name })) },
                  { name: 'type', label: 'Turi', type: 'select', defaultValue: 'annual', options: Object.entries(LEAVE_TYPE_LABELS).map(([value, label]) => ({ value, label })) },
                  { name: 'startDate', label: 'Boshlanish', type: 'date', defaultValue: today, required: true },
                  { name: 'endDate', label: 'Tugash', type: 'date', defaultValue: today, required: true },
                  { name: 'reason', label: 'Sabab', type: 'textarea', full: true },
                ]}
                endpoint="/leaves"
              />
            )}
          </>
        }
      />
      <Suspense fallback={null}>
        <Tabs items={[{ id: 'employees', label: 'Xodimlar', badge: employees.length }, { id: 'payroll', label: 'Ish haqi', badge: runs.length }, { id: 'attendance', label: 'Davomat', badge: attendance.length }, { id: 'leaves', label: 'Ta’tillar', badge: leaves.length }]} active={tab} />
      </Suspense>

      {tab === 'employees' && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-3"><Stat label="Xodimlar" value={employees.length} /></Card>
            <Card className="p-3"><Stat label="Faol" value={employees.filter((e) => e.status === 'active').length} tone="success" /></Card>
            <Card className="p-3"><Stat label="Oylik fond" value={moneyShort(salaryFund)} /></Card>
            <Card className="p-3"><Stat label="Bo‘limlar" value={departments.length} /></Card>
          </div>
          <Card className="p-4">
            <Suspense fallback={null}>
              <ListToolbar
                search={{ value: q, placeholder: 'F.I.Sh. yoki kod…' }}
                filters={[
                  { name: 'departmentId', label: 'Bo‘lim', value: param(sp, 'departmentId'), options: departments.map((d) => ({ value: d.id, label: d.name })) },
                  { name: 'status', label: 'Holat', value: param(sp, 'status'), options: Object.entries(EMPLOYEE_STATUS_LABELS).map(([value, label]) => ({ value, label })) },
                ]}
              />
            </Suspense>
            <DataTable
              columns={[
                { key: 'name', header: 'Xodim', render: (e: Employee) => <div><div className="font-medium text-fg">{e.full_name}</div><div className="text-[11px] text-fg-subtle">{e.code}</div></div> },
                { key: 'dept', header: 'Bo‘lim / lavozim', render: (e: Employee) => <div><div>{e.department_name ?? '—'}</div><div className="text-[11px] text-fg-subtle">{e.position_title ?? '—'}</div></div> },
                { key: 'hire', header: 'Ishga qabul', hideOnMobile: true, render: (e: Employee) => dateUz(e.hire_date) },
                { key: 'phone', header: 'Telefon', hideOnMobile: true, render: (e: Employee) => e.phone ?? '—' },
                { key: 'salary', header: 'Maosh', align: 'right', render: (e: Employee) => <span className="tabular font-medium">{money(e.salary)}</span> },
                { key: 'status', header: 'Holat', render: (e: Employee) => <Badge tone={e.status === 'active' ? 'success' : 'neutral'}>{EMPLOYEE_STATUS_LABELS[e.status] ?? e.status}</Badge> },
              ]}
              rows={employees}
              rowKey={(e) => e.id}
              empty="Xodimlar topilmadi"
            />
          </Card>
        </>
      )}

      {tab === 'payroll' && (
        <Card className="p-4">
          <DataTable
            columns={[
              { key: 'number', header: 'Raqam', render: (r: Run) => <Link href={`/hr/payroll/${r.id}`} className="font-medium text-brand hover:underline">{r.number}</Link> },
              { key: 'month', header: 'Oy', render: (r: Run) => monthUz(r.month) },
              { key: 'count', header: 'Xodimlar', align: 'right', render: (r: Run) => <span className="tabular">{r.employee_count}</span> },
              { key: 'gross', header: 'Yalpi', align: 'right', render: (r: Run) => <span className="tabular">{money(r.total_gross)}</span> },
              { key: 'tax', header: 'JShDS + ijtimoiy', align: 'right', hideOnMobile: true, render: (r: Run) => <span className="tabular text-fg-muted">{money(r.total_income_tax + r.total_social_tax)}</span> },
              { key: 'net', header: 'Qo‘lga tegadigan', align: 'right', render: (r: Run) => <span className="tabular font-semibold">{money(r.total_net)}</span> },
              { key: 'status', header: 'Holat', render: (r: Run) => <Badge tone={r.status === 'paid' ? 'success' : 'info'}>{r.status === 'paid' ? 'To‘langan' : 'Hisoblangan'}</Badge> },
              { key: 'act', header: '', align: 'right', render: (r: Run) => canPayroll && r.status === 'posted' ? <FormModal trigger={<span className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-brand hover:underline"><Wallet className="h-3.5 w-3.5" /> To‘lash</span>} title="Ish haqini to‘lash" size="sm" fields={[{ name: 'cashAccountId', label: 'Hisob', type: 'select', required: true, options: cash, full: true }, { name: 'date', label: 'Sana', type: 'date', defaultValue: today }]} endpoint={`/payroll-runs/${r.id}/pay`} submitLabel="To‘lash" /> : null },
            ]}
            rows={runs}
            rowKey={(r) => r.id}
            empty="Ish haqi hisobotlari yo‘q"
          />
        </Card>
      )}

      {tab === 'attendance' && (
        <div className="space-y-4">
          <form className="flex items-center gap-2" method="get">
            <input type="hidden" name="tab" value="attendance" />
            <label className="text-xs text-fg-muted">Oy:</label>
            <input type="month" name="month" defaultValue={month} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs" />
            <button type="submit" className="h-9 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-2">Ko‘rsatish</button>
          </form>
          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold text-fg">Xodimlar bo‘yicha jami</h2>
            <DataTable
              columns={[
                { key: 'name', header: 'Xodim', render: (s: AttSum) => <span className="font-medium text-fg">{s.full_name}</span> },
                { key: 'dept', header: 'Bo‘lim', hideOnMobile: true, render: (s: AttSum) => s.department_name ?? '—' },
                { key: 'worked', header: 'Ishlagan kun', align: 'right', render: (s: AttSum) => <span className="tabular">{s.days_worked}</span> },
                { key: 'absent', header: 'Kelmagan', align: 'right', render: (s: AttSum) => <span className={`tabular ${s.days_absent ? 'font-medium text-danger' : ''}`}>{s.days_absent}</span> },
                { key: 'late', header: 'Kechikdi', align: 'right', render: (s: AttSum) => <span className="tabular">{s.days_late}</span> },
                { key: 'hours', header: 'Soat', align: 'right', render: (s: AttSum) => <span className="tabular">{num(s.hours, 1)}</span> },
                { key: 'ot', header: 'Qo‘shimcha', align: 'right', hideOnMobile: true, render: (s: AttSum) => <span className="tabular">{num(s.overtime_hours, 1)}</span> },
              ]}
              rows={summary}
              rowKey={(s) => s.employee_id}
              empty="Davomat ma’lumotlari yo‘q"
            />
          </Card>
          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold text-fg">Kundalik yozuvlar</h2>
            <DataTable
              columns={[
                { key: 'date', header: 'Sana', render: (a: Att) => dateUz(a.date) },
                { key: 'name', header: 'Xodim', render: (a: Att) => <span className="font-medium text-fg">{a.full_name}</span> },
                { key: 'status', header: 'Holat', render: (a: Att) => <Badge tone={a.status === 'present' ? 'success' : a.status === 'absent' ? 'danger' : a.status === 'late' ? 'warning' : 'info'}>{ATTENDANCE_STATUS_LABELS[a.status] ?? a.status}</Badge> },
                { key: 'in', header: 'Keldi', render: (a: Att) => a.check_in ?? '—' },
                { key: 'out', header: 'Ketdi', render: (a: Att) => a.check_out ?? '—' },
                { key: 'hours', header: 'Soat', align: 'right', render: (a: Att) => <span className="tabular">{num(a.hours, 1)}</span> },
              ]}
              rows={attendance}
              rowKey={(a) => a.id}
              maxHeight="50vh"
              empty="Yozuvlar yo‘q"
            />
          </Card>
        </div>
      )}

      {tab === 'leaves' && (
        <Card className="p-4">
          <Suspense fallback={null}>
            <ListToolbar filters={[{ name: 'leaveStatus', label: 'Holat', value: param(sp, 'leaveStatus'), options: Object.entries(LEAVE_STATUS_LABELS).map(([value, label]) => ({ value, label })) }]} />
          </Suspense>
          <DataTable
            columns={[
              { key: 'name', header: 'Xodim', render: (l: Leave) => <div><div className="font-medium text-fg">{l.full_name}</div><div className="text-[11px] text-fg-subtle">{l.department_name ?? '—'}</div></div> },
              { key: 'type', header: 'Turi', render: (l: Leave) => LEAVE_TYPE_LABELS[l.type] ?? l.type },
              { key: 'period', header: 'Davr', render: (l: Leave) => `${dateUz(l.start_date)} — ${dateUz(l.end_date)}` },
              { key: 'days', header: 'Kun', align: 'right', render: (l: Leave) => <span className="tabular">{l.days}</span> },
              { key: 'reason', header: 'Sabab', hideOnMobile: true, render: (l: Leave) => <span className="text-fg-muted">{l.reason ?? '—'}</span> },
              { key: 'status', header: 'Holat', render: (l: Leave) => <Badge tone={l.status === 'approved' ? 'success' : l.status === 'rejected' ? 'danger' : 'warning'}>{LEAVE_STATUS_LABELS[l.status] ?? l.status}</Badge> },
              { key: 'act', header: '', align: 'right', render: (l: Leave) => canHr && l.status === 'pending' ? <div className="flex justify-end gap-1"><ActionButton endpoint={`/leaves/${l.id}/decide`} body={{ decision: 'approved' }} label="Tasdiqlash" variant="success" size="sm" icon={<Check className="h-3.5 w-3.5" />} successMessage="Ta’til tasdiqlandi" /><ActionButton endpoint={`/leaves/${l.id}/decide`} body={{ decision: 'rejected' }} label="Rad etish" variant="ghost" size="sm" icon={<X className="h-3.5 w-3.5" />} successMessage="So‘rov rad etildi" /></div> : null },
            ]}
            rows={leaves}
            rowKey={(l) => l.id}
            empty="Ta’til so‘rovlari yo‘q"
          />
        </Card>
      )}
    </div>
  );
}
