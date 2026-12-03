import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Ctx } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { round2 } from '@/lib/core/money';
import { notFound, unprocessable } from '@/lib/core/errors';
import { nextNumber } from '@/lib/accounting/engine';

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  planning: 'Rejalashtirilmoqda',
  active: 'Faol',
  on_hold: 'To‘xtatilgan',
  completed: 'Yakunlangan',
  cancelled: 'Bekor qilingan',
};

export interface ProjectInput {
  name: string;
  customerId?: string | null;
  managerId?: string | null;
  startDate: string;
  endDate?: string | null;
  budget?: number;
  status?: string;
  description?: string;
}

export function createProject(db: DB, ctx: Ctx, input: ProjectInput) {
  return tx(db, () => {
    if (!input.name?.trim()) throw unprocessable('Loyiha nomi kerak', 'NAME_REQUIRED');
    if (!isValidDate(input.startDate)) throw unprocessable('Boshlanish sanasi noto‘g‘ri', 'INVALID_DATE');
    if (input.endDate && (!isValidDate(input.endDate) || input.endDate < input.startDate)) {
      throw unprocessable('Tugash sanasi boshlanish sanasidan oldin bo‘lmasligi kerak', 'INVALID_DATES');
    }
    const budget = round2(Number(input.budget ?? 0));
    if (budget < 0) throw unprocessable('Byudjet manfiy bo‘lmasligi kerak', 'INVALID_BUDGET');
    const id = newId('prj');
    const code = nextNumber(db, ctx.companyId, 'project', input.startDate.slice(0, 4));
    db.prepare(
      `INSERT INTO projects (id, company_id, code, name, customer_id, manager_id, start_date, end_date, budget, status, description, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, code, input.name.trim(), input.customerId ?? null, input.managerId ?? null, input.startDate,
      input.endDate ?? null, budget, input.status ?? 'active', input.description ?? null, ctx.userId, nowISO(),
    );
    return projectDetail(db, ctx.companyId, id);
  });
}

export function updateProject(db: DB, ctx: Ctx, id: string, input: Partial<ProjectInput>) {
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM projects WHERE company_id=? AND id=?').get(ctx.companyId, id) as Record<string, unknown> | undefined;
    if (!p) throw notFound('Loyiha topilmadi');
    const startDate = input.startDate ?? String(p.start_date);
    const endDate = input.endDate !== undefined ? input.endDate : (p.end_date as string | null);
    if (!isValidDate(startDate)) throw unprocessable('Boshlanish sanasi noto‘g‘ri', 'INVALID_DATE');
    if (endDate && (!isValidDate(endDate) || endDate < startDate)) throw unprocessable('Sanalar noto‘g‘ri', 'INVALID_DATES');
    const budget = input.budget !== undefined ? round2(Number(input.budget)) : Number(p.budget);
    if (budget < 0) throw unprocessable('Byudjet manfiy bo‘lmasligi kerak', 'INVALID_BUDGET');
    db.prepare(
      `UPDATE projects SET name=?, customer_id=?, manager_id=?, start_date=?, end_date=?, budget=?, status=?, description=?, updated_at=?
       WHERE id=?`,
    ).run(
      input.name?.trim() || p.name, input.customerId !== undefined ? input.customerId : p.customer_id,
      input.managerId !== undefined ? input.managerId : p.manager_id, startDate, endDate, budget,
      input.status ?? p.status, input.description !== undefined ? input.description : p.description, nowISO(), id,
    );
    return projectDetail(db, ctx.companyId, id);
  });
}

export function projectFinancials(db: DB, companyId: string, projectId: string) {
  const rev = db
    .prepare(
      `SELECT COALESCE(SUM(il.line_total), 0) AS revenue, COALESCE(SUM(il.cost_amount), 0) AS cogs, COUNT(DISTINCT i.id) AS invoices
       FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
       WHERE i.company_id=? AND i.project_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid')`,
    )
    .get(companyId, projectId) as { revenue: number; cogs: number; invoices: number };
  const exp = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS expenses
       FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND jl.project_id=? AND j.status='posted' AND a.type='expense' AND a.subtype != 'cogs'`,
    )
    .get(companyId, projectId) as { expenses: number };
  const revenue = round2(rev.revenue);
  const cogs = round2(rev.cogs);
  const expenses = round2(exp.expenses);
  return {
    revenue,
    cogs,
    expenses,
    profit: round2(revenue - cogs - expenses),
    invoices: rev.invoices,
    margin: revenue > 0 ? round2(((revenue - cogs - expenses) / revenue) * 100) : 0,
  };
}

export function projectDetail(db: DB, companyId: string, id: string) {
  const project = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, e.full_name AS manager_name
       FROM projects p
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN employees e ON e.id = p.manager_id
       WHERE p.company_id=? AND p.id=?`,
    )
    .get(companyId, id) as Record<string, unknown> | undefined;
  if (!project) throw notFound('Loyiha topilmadi');
  const fin = projectFinancials(db, companyId, id);
  const budget = Number(project.budget);
  const tasks = db
    .prepare(
      `SELECT t.*, e.full_name AS assignee_name FROM tasks t
       LEFT JOIN employees e ON e.id = t.assignee_id WHERE t.project_id=? ORDER BY t.due_date, t.created_at`,
    )
    .all(id) as Array<Record<string, unknown>>;
  const expenses = db
    .prepare(
      `SELECT j.date, j.number, j.description, a.code AS account_code, a.name AS account_name, jl.debit - jl.credit AS amount, j.id AS entry_id
       FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND jl.project_id=? AND j.status='posted' AND a.type='expense' AND a.subtype != 'cogs'
       ORDER BY j.date DESC LIMIT 50`,
    )
    .all(companyId, id);
  const invoices = db
    .prepare(
      `SELECT id, number, date, total, status FROM invoices WHERE company_id=? AND project_id=? AND type='sales' ORDER BY date DESC`,
    )
    .all(companyId, id);
  return {
    ...project,
    financials: fin,
    budget_used_pct: budget > 0 ? round2(((fin.cogs + fin.expenses) / budget) * 100) : 0,
    budget_remaining: round2(budget - fin.cogs - fin.expenses),
    tasks,
    taskStats: {
      total: tasks.length,
      done: tasks.filter((t) => t.status === 'done').length,
      overdue: tasks.filter((t) => t.status !== 'done' && t.due_date && String(t.due_date) < new Date().toISOString().slice(0, 10)).length,
    },
    expenses,
    invoices,
  };
}
