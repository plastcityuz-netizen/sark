/** Payroll run detail with payslips. */
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getPayrollRun } from '@/lib/services/hr';
import { money, monthUz, num } from '@/lib/format';
import { Badge, Card, CardHeader, Stat } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';

export const dynamic = 'force-dynamic';

export default async function PayrollDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['hr.view'])) return <AccessDenied permission="hr.view" />;
  const db = getDb();
  let run;
  try {
    run = getPayrollRun(db, info.company.id, id);
  } catch {
    return <RecordNotFound title="Ish haqi hisoboti topilmadi" backHref="/hr" />;
  }
  const payslips = run.payslips as Array<{ id: string; full_name?: string; employee_name?: string; base_salary: number; worked_days: number; standard_days: number; overtime_pay: number; bonus: number; gross: number; income_tax: number; social_tax: number; deductions: number; advance: number; net_pay: number }>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/hr?tab=payroll" className="btn-secondary rounded-full p-2 text-fg-muted transition"><ArrowLeft className="h-4 w-4" /></Link>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold text-fg">{run.number}</h1>
            <Badge tone={run.status === 'paid' ? 'success' : 'info'}>{run.status === 'paid' ? 'To‘langan' : 'Hisoblangan'}</Badge>
          </div>
          <p className="text-xs text-fg-muted">{monthUz(run.month)} · {run.employee_count} ta xodim</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Card className="p-3"><Stat label="Yalpi" value={money(run.total_gross)} /></Card>
        <Card className="p-3"><Stat label="JShDS" value={money(run.total_income_tax)} tone="warning" /></Card>
        <Card className="p-3"><Stat label="Ijtimoiy soliq" value={money(run.total_social_tax)} tone="warning" /></Card>
        <Card className="p-3"><Stat label="Avans" value={money(run.total_advance)} /></Card>
        <Card className="p-3"><Stat label="Qo‘lga tegadigan" value={money(run.total_net)} tone="success" /></Card>
      </div>
      <Card>
        <CardHeader title="Hisob varaqalari" subtitle={`${payslips.length} ta`} />
        <DataTable
          columns={[
            { key: 'name', header: 'Xodim', render: (p) => <span className="font-medium text-fg">{p.full_name ?? p.employee_name ?? '—'}</span> },
            { key: 'base', header: 'Oylik', align: 'right', render: (p) => <span className="tabular">{money(p.base_salary)}</span> },
            { key: 'days', header: 'Kunlar', align: 'right', render: (p) => <span className="tabular">{num(p.worked_days, 1)} / {num(p.standard_days, 0)}</span> },
            { key: 'ot', header: 'Qo‘shimcha', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular">{money(p.overtime_pay)}</span> },
            { key: 'bonus', header: 'Bonus', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular">{money(p.bonus)}</span> },
            { key: 'gross', header: 'Yalpi', align: 'right', render: (p) => <span className="tabular font-medium">{money(p.gross)}</span> },
            { key: 'tax', header: 'JShDS', align: 'right', render: (p) => <span className="tabular text-danger">{money(p.income_tax)}</span> },
            { key: 'social', header: 'Ijtimoiy', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular text-danger">{money(p.social_tax)}</span> },
            { key: 'net', header: 'Net', align: 'right', render: (p) => <span className="tabular font-semibold text-success">{money(p.net_pay)}</span> },
          ]}
          rows={payslips}
          rowKey={(p) => p.id}
          empty="Hisob varaqalari yo‘q"
        />
      </Card>
    </div>
  );
}
