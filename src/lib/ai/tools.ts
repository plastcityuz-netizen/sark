/**
 * Read-only tools the AI CFO can call (Gemini function calling).
 *
 * Every tool runs against the caller's company only and is offered to the
 * model only when the signed-in role holds one of its permissions, so the
 * assistant can never read a figure the user could not open in the UI.
 * Tools return compact JSON; the model turns it into prose.
 */
import type { DB } from '@/lib/db';
import { diffDays, todayISO } from '@/lib/core/dates';
import { growth, round2, sum2 } from '@/lib/core/money';
import { profitAndLoss } from '@/lib/accounting/reports';
import { dashboard, outstandingAsOf, resolvePeriod } from '@/lib/services/analytics';
import { budgetVsActual, cashAccountsWithBalance, cashForecast } from '@/lib/services/finance';
import { lowStockProducts } from '@/lib/services/inventory';
import { taxOverview } from '@/lib/services/taxes';
import { payrollSummary } from '@/lib/services/hr';
import { productionAnalytics } from '@/lib/services/production';
import { dashboardInsights } from './engine';
import type { GeminiFunctionDeclaration } from './gemini';

export interface ToolContext {
  db: DB;
  companyId: string;
  permissions: string[];
  today: string;
}

export interface CfoTool {
  declaration: GeminiFunctionDeclaration;
  /** The tool is offered when the user holds at least one of these permissions. */
  anyOf: string[];
  run: (c: ToolContext, args: Record<string, unknown>) => unknown;
}

const PERIOD_ENUM = ['today', 'week', 'month', 'last_month', 'quarter', 'year', 'last30'];
const PERIOD_PROPERTY = {
  type: 'string',
  enum: PERIOD_ENUM,
  description: 'Reporting period relative to today. Defaults to the current month.',
} as const;

function periodOf(c: ToolContext, args: Record<string, unknown>, fallback = 'month') {
  const key = typeof args.period === 'string' && args.period ? args.period : fallback;
  const from = typeof args.from === 'string' ? args.from : undefined;
  const to = typeof args.to === 'string' ? args.to : undefined;
  try {
    return resolvePeriod(key, c.today, from, to);
  } catch {
    return resolvePeriod(fallback, c.today);
  }
}

function intArg(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

function pnlTotals(pnl: ReturnType<typeof profitAndLoss>) {
  const revenue = round2(pnl.salesRevenue + pnl.otherIncome + pnl.financialIncome);
  const expenses = round2(pnl.cogs + pnl.operatingExpenses + pnl.financialExpense + pnl.otherExpense + pnl.incomeTax);
  return { revenue, expenses, grossProfit: round2(pnl.grossProfit), netProfit: round2(pnl.netProfit) };
}

function receivables(c: ToolContext, type: 'sales' | 'purchase', limit: number, overdueOnly: boolean) {
  const rows = outstandingAsOf(c.db, c.companyId, type, c.today).filter((r) => r.outstanding > 0.01);
  const byParty = new Map<string, { name: string; outstanding: number; invoices: number; overdue: number; maxDaysOverdue: number }>();
  for (const r of rows) {
    const days = diffDays(r.due_date, c.today);
    const cur = byParty.get(r.counterparty_id) ?? { name: r.counterparty_name, outstanding: 0, invoices: 0, overdue: 0, maxDaysOverdue: 0 };
    cur.outstanding = round2(cur.outstanding + r.outstanding);
    cur.invoices += 1;
    if (days > 0) {
      cur.overdue = round2(cur.overdue + r.outstanding);
      cur.maxDaysOverdue = Math.max(cur.maxDaysOverdue, days);
    }
    byParty.set(r.counterparty_id, cur);
  }
  let list = [...byParty.values()].sort((a, b) => b.outstanding - a.outstanding);
  const total = sum2(list.map((p) => p.outstanding));
  const overdueTotal = sum2(list.map((p) => p.overdue));
  if (overdueOnly) list = list.filter((p) => p.overdue > 0);
  return {
    as_of: c.today,
    total_outstanding: total,
    total_overdue: overdueTotal,
    counterparties: byParty.size,
    invoices: rows.length,
    top: list.slice(0, limit),
  };
}

export const CFO_TOOLS: CfoTool[] = [
  {
    anyOf: ['accounting.view', 'finance.view'],
    declaration: {
      name: 'get_financial_summary',
      description: 'Profit and loss for a period: revenue, expenses, gross profit, net profit, margins and growth versus the previous period. Use for questions about profit, revenue, costs or "why did profit change".',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY } },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const pnl = profitAndLoss(c.db, c.companyId, p.from, p.to);
      const prev = profitAndLoss(c.db, c.companyId, p.prevFrom, p.prevTo);
      const cur = pnlTotals(pnl);
      const old = pnlTotals(prev);
      return {
        period: { label: p.label, from: p.from, to: p.to, previous_from: p.prevFrom, previous_to: p.prevTo },
        currency: 'UZS',
        revenue: cur.revenue,
        expenses: cur.expenses,
        gross_profit: cur.grossProfit,
        net_profit: cur.netProfit,
        gross_margin_pct: pnl.grossMargin,
        net_margin_pct: pnl.netMargin,
        growth_pct: { revenue: growth(cur.revenue, old.revenue), expenses: growth(cur.expenses, old.expenses), net_profit: growth(cur.netProfit, old.netProfit) },
        previous: old,
        breakdown: {
          sales_revenue: pnl.salesRevenue,
          other_income: pnl.otherIncome,
          financial_income: pnl.financialIncome,
          cost_of_goods_sold: pnl.cogs,
          operating_expenses: pnl.operatingExpenses,
          financial_expense: pnl.financialExpense,
          other_expense: pnl.otherExpense,
          income_tax: pnl.incomeTax,
        },
      };
    },
  },
  {
    anyOf: ['finance.view'],
    declaration: {
      name: 'get_cash_position',
      description: 'Current cash and bank balances per account, the total, and a 30-day cash forecast summary. Use for "how much money do we have", liquidity and cash-flow questions.',
      parameters: { type: 'object', properties: {} },
    },
    run: (c) => {
      const accounts = cashAccountsWithBalance(c.db, c.companyId, c.today);
      const total = sum2(accounts.map((a) => a.balance));
      const fc = cashForecast(c.db, c.companyId, 30);
      return {
        as_of: c.today,
        currency: 'UZS',
        total,
        accounts: accounts.map((a) => ({ name: a.name, type: a.type, balance: a.balance })),
        forecast_30_days: { end_balance: fc.endBalance, lowest_balance: fc.min.balance, lowest_date: fc.min.date, expected_in: fc.totalIn, expected_out: fc.totalOut },
      };
    },
  },
  {
    anyOf: ['sales.view'],
    declaration: {
      name: 'get_receivables',
      description: 'Customer debt (accounts receivable): total outstanding, overdue amount and the largest debtors. Use for questions about debtors, overdue invoices and collections.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: 'How many customers to return (1-20, default 10).' },
          overdue_only: { type: 'boolean', description: 'Return only customers with overdue debt.' },
        },
      },
    },
    run: (c, args) => receivables(c, 'sales', intArg(args.limit, 10, 1, 20), args.overdue_only === true),
  },
  {
    anyOf: ['purchases.view', 'finance.view'],
    declaration: {
      name: 'get_payables',
      description: 'Supplier debt (accounts payable): total outstanding, overdue amount and the largest creditors. Use for questions about what the company owes and upcoming payments.',
      parameters: { type: 'object', properties: { limit: { type: 'integer', description: 'How many suppliers to return (1-20, default 10).' } } },
    },
    run: (c, args) => receivables(c, 'purchase', intArg(args.limit, 10, 1, 20), false),
  },
  {
    anyOf: ['sales.view'],
    declaration: {
      name: 'get_top_products',
      description: 'Best-selling products for a period with revenue, quantity, cost and margin. Use for questions about which products sell best or are most profitable.',
      parameters: {
        type: 'object',
        properties: { period: PERIOD_PROPERTY, limit: { type: 'integer', description: 'How many products (1-20, default 10).' } },
      },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const rows = c.db
        .prepare(
          `SELECT p.name, p.sku, p.unit, ROUND(SUM(il.line_total), 2) AS revenue, ROUND(SUM(il.qty), 2) AS qty, ROUND(SUM(il.cost_amount), 2) AS cost
           FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id JOIN products p ON p.id = il.product_id
           WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
           GROUP BY p.id ORDER BY revenue DESC LIMIT ?`,
        )
        .all(c.companyId, p.from, p.to, intArg(args.limit, 10, 1, 20)) as Array<{ name: string; sku: string; unit: string; revenue: number; qty: number; cost: number }>;
      return {
        period: { label: p.label, from: p.from, to: p.to },
        products: rows.map((r) => ({ ...r, margin: round2(r.revenue - r.cost), margin_pct: r.revenue > 0 ? round2(((r.revenue - r.cost) / r.revenue) * 100) : 0 })),
      };
    },
  },
  {
    anyOf: ['sales.view'],
    declaration: {
      name: 'get_top_customers',
      description: 'Largest customers by sales revenue for a period, with invoice counts. Use for questions about customers, key accounts and concentration risk.',
      parameters: {
        type: 'object',
        properties: { period: PERIOD_PROPERTY, limit: { type: 'integer', description: 'How many customers (1-20, default 10).' } },
      },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const rows = c.db
        .prepare(
          `SELECT c.name, COUNT(i.id) AS invoices, ROUND(SUM(i.total), 2) AS revenue
           FROM invoices i JOIN customers c ON c.id = i.counterparty_id
           WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
           GROUP BY c.id ORDER BY revenue DESC LIMIT ?`,
        )
        .all(c.companyId, p.from, p.to, intArg(args.limit, 10, 1, 20));
      return { period: { label: p.label, from: p.from, to: p.to }, customers: rows };
    },
  },
  {
    anyOf: ['inventory.view'],
    declaration: {
      name: 'get_low_stock',
      description: 'Products at or below their minimum stock level. Use for warehouse, restocking and stock-out questions.',
      parameters: { type: 'object', properties: { limit: { type: 'integer', description: 'How many products (1-30, default 15).' } } },
    },
    run: (c, args) => {
      const rows = lowStockProducts(c.db, c.companyId);
      return {
        count: rows.length,
        restock_value: sum2(rows.map((r) => round2((r.min_stock - r.qty) * r.cost_price))),
        products: rows.slice(0, intArg(args.limit, 15, 1, 30)).map((r) => ({ name: r.name, sku: r.sku, qty: round2(r.qty), min_stock: r.min_stock, unit: r.unit })),
      };
    },
  },
  {
    anyOf: ['accounting.view', 'finance.view'],
    declaration: {
      name: 'get_expense_breakdown',
      description: 'Expenses by ledger account for a period, largest first. Use for questions about where costs come from and which expense categories grew.',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY, limit: { type: 'integer', description: 'How many accounts (1-20, default 10).' } } },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const rows = c.db
        .prepare(
          `SELECT a.code, a.name, ROUND(SUM(jl.debit - jl.credit), 2) AS amount
           FROM journal_entries j
           CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
           JOIN accounts a ON a.id = jl.account_id
           WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND a.type='expense' AND j.date BETWEEN ? AND ?
           GROUP BY a.id HAVING amount > 0.01 ORDER BY amount DESC LIMIT ?`,
        )
        .all(c.companyId, p.from, p.to, intArg(args.limit, 10, 1, 20)) as Array<{ code: string; name: string; amount: number }>;
      const total = sum2(rows.map((r) => r.amount));
      return { period: { label: p.label, from: p.from, to: p.to }, total, accounts: rows.map((r) => ({ ...r, share_pct: total > 0 ? round2((r.amount / total) * 100) : 0 })) };
    },
  },
  {
    anyOf: ['taxes.view'],
    declaration: {
      name: 'get_tax_status',
      description: 'Tax liabilities by tax type, unpaid amounts, next due dates and overdue periods. Use for tax questions and deadlines.',
      parameters: { type: 'object', properties: {} },
    },
    run: (c) => {
      const t = taxOverview(c.db, c.companyId, c.today);
      return {
        as_of: t.asOf,
        total_liability: t.totalLiability,
        taxes: t.types.map((x) => ({
          type: x.tax_type,
          label: x.label,
          rate_pct: x.setting.rate,
          liability: x.liability,
          unpaid: x.unpaidAmount,
          overdue_periods: x.overdueCount,
          overdue_amount: x.overdueAmount,
          next_due: x.nextDue ? { date: x.nextDue.due_date, amount: round2(x.nextDue.tax_amount - x.nextDue.paid_amount) } : null,
        })),
        note: 'Tax rates are configured in the system; demo calculations are not an official tax filing.',
      };
    },
  },
  {
    anyOf: ['payroll.view', 'hr.view'],
    declaration: {
      name: 'get_payroll_summary',
      description: 'Payroll totals (gross, net, taxes) and cost by department for a period. Use for salary, headcount cost and payroll questions.',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY } },
    },
    run: (c, args) => {
      const p = periodOf(c, args, 'last_month');
      const s = payrollSummary(c.db, c.companyId, p.from, p.to);
      return {
        period: { label: p.label, from: p.from, to: p.to },
        runs: s.runs.length,
        totals: s.totals,
        by_department: (s.byDepartment as Array<{ department: string | null; gross: number; net: number; employees: number }>).slice(0, 10),
      };
    },
  },
  {
    anyOf: ['production.view'],
    declaration: {
      name: 'get_production_summary',
      description: 'Production orders for a period: output, defect rate, on-time rate, standard vs actual cost. Use for manufacturing, cost variance and quality questions.',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY } },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const a = productionAnalytics(c.db, c.companyId, p.from, p.to);
      return {
        period: { label: p.label, from: p.from, to: p.to },
        orders: a.orders,
        completed: a.completed,
        in_progress: a.inProgress,
        delayed: a.delayed,
        output_qty: a.totalQty,
        defect_rate_pct: a.defectRate,
        on_time_rate_pct: a.onTimeRate,
        standard_cost: a.standardCost,
        actual_cost: a.actualCost,
        cost_variance_pct: a.costVariancePct,
        unit_cost: a.unitCost,
        by_status: a.byStatus,
      };
    },
  },
  {
    anyOf: ['sales.view', 'purchases.view'],
    declaration: {
      name: 'get_orders_summary',
      description: 'Sales and purchase orders for a period by status and delivery status, with totals and the number of photo evidence files. Use for order, delivery and logistics questions.',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY } },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const rows = c.db
        .prepare(
          `SELECT o.type, o.status, o.delivery_status, COUNT(*) AS count, ROUND(SUM(o.total), 2) AS total
           FROM orders o WHERE o.company_id=? AND o.date BETWEEN ? AND ?
           GROUP BY o.type, o.status, o.delivery_status ORDER BY o.type, count DESC`,
        )
        .all(c.companyId, p.from, p.to) as Array<{ type: string; status: string; delivery_status: string; count: number; total: number }>;
      const evidence = c.db
        .prepare(
          `SELECT COUNT(*) AS files, COUNT(DISTINCT e.order_id) AS orders
           FROM order_evidence e JOIN orders o ON o.id = e.order_id
           WHERE o.company_id=? AND o.date BETWEEN ? AND ?`,
        )
        .get(c.companyId, p.from, p.to) as { files: number; orders: number };
      return {
        period: { label: p.label, from: p.from, to: p.to },
        orders: rows,
        total_amount: sum2(rows.map((r) => r.total)),
        evidence: { files: evidence.files, orders_with_evidence: evidence.orders },
      };
    },
  },
  {
    anyOf: ['finance.view'],
    declaration: {
      name: 'get_budget_vs_actual',
      description: 'Budget plan versus actual spending for a period. Use for budget control and overrun questions.',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY } },
    },
    run: (c, args) => {
      const p = periodOf(c, args);
      const rows = budgetVsActual(c.db, c.companyId, p.from, p.to);
      return {
        period: { label: p.label, from: p.from, to: p.to },
        budgets: rows.slice(0, 12).map((b) => ({ name: b.name, category: b.category, planned: b.planned, actual: b.actual, used_pct: b.used_pct, status: b.status })),
        total_planned: sum2(rows.map((b) => b.planned)),
        total_actual: sum2(rows.map((b) => b.actual)),
      };
    },
  },
  {
    anyOf: ['finance.view'],
    declaration: {
      name: 'get_cash_forecast',
      description: 'Projected cash balance for the next N days: opening balance, expected inflows and outflows, lowest point. Use for liquidity planning and "can we afford" questions.',
      parameters: { type: 'object', properties: { days: { type: 'integer', description: 'Horizon in days (7-180, default 30).' } } },
    },
    run: (c, args) => {
      const days = intArg(args.days, 30, 7, 180);
      const fc = cashForecast(c.db, c.companyId, days);
      return {
        today: fc.today,
        days,
        opening_balance: fc.opening,
        end_balance: fc.endBalance,
        lowest_balance: fc.min.balance,
        lowest_date: fc.min.date,
        expected_in: fc.totalIn,
        expected_out: fc.totalOut,
        assumptions: fc.assumptions,
      };
    },
  },
  {
    anyOf: ['dashboard.view'],
    declaration: {
      name: 'get_business_health',
      description: 'Overall company health for a period: KPI totals (revenue, expenses, profit, cash, receivables, payables, inventory, tax), integrity checks and rule-based insights. Use for general analysis, summaries and "how is the business doing".',
      parameters: { type: 'object', properties: { period: PERIOD_PROPERTY } },
    },
    run: (c, args) => {
      const p = periodOf(c, args, 'last30');
      const d = dashboard(c.db, c.companyId, p.key, p.from, p.to);
      const k = d.kpis;
      return {
        period: { label: d.period.label, from: d.period.from, to: d.period.to },
        currency: 'UZS',
        revenue: k.revenue,
        expenses: k.expenses,
        gross_profit: k.grossProfit,
        net_profit: k.netProfit,
        profit_margin_pct: k.profitMargin,
        revenue_growth_pct: k.revenueGrowth,
        cash: round2(k.cash + k.bank),
        receivable: k.receivable,
        payable: k.payable,
        inventory: k.inventory,
        tax_liability: k.tax,
        sales_invoices: d.sales.invoices,
        average_check: d.sales.averageCheck,
        overdue_receivables: { count: d.overdueInvoices.count, total: d.overdueInvoices.total },
        dso_days: d.arAging.dso,
        low_stock_products: d.lowStock.length,
        pending_approvals: d.approvals.count,
        checks: d.checks,
        insights: dashboardInsights(c.db, c.companyId, d.period).map((i) => ({ kind: i.kind, title: i.title, text: i.text })),
      };
    },
  },
  {
    anyOf: ['dashboard.view'],
    declaration: {
      name: 'get_company_profile',
      description: 'Facts about the company / the plant itself: name, legal form, tax id (STIR), business activity, address and contacts, director and chief accountant, branches, warehouses, departments, headcount, product assortment, customers and suppliers, production orders. Use for "tell me about the company", "what does the plant produce", "how many people work here", "where are we located", "who is the director".',
      parameters: { type: 'object', properties: {} },
    },
    run: (c) => {
      const company = c.db.prepare('SELECT * FROM companies WHERE id=?').get(c.companyId) as Record<string, unknown> | undefined;
      if (!company) return { error: 'Company not found' };
      const count = (sql: string) => (c.db.prepare(sql).get(c.companyId) as { n: number }).n;
      const departments = c.db
        .prepare(
          `SELECT d.name, COUNT(e.id) AS headcount FROM departments d
           LEFT JOIN employees e ON e.department_id = d.id AND e.status = 'active'
           WHERE d.company_id=? GROUP BY d.id ORDER BY headcount DESC`,
        )
        .all(c.companyId);
      const products = c.db
        .prepare(
          `SELECT p.name, p.sku, p.type, p.unit, p.sale_price, COALESCE(SUM(sb.qty), 0) AS stock_qty
           FROM products p LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.company_id = p.company_id
           WHERE p.company_id=? AND p.is_active=1 GROUP BY p.id ORDER BY p.type='finished' DESC, p.name`,
        )
        .all(c.companyId);
      const production = c.db.prepare('SELECT status, COUNT(*) AS orders FROM production_orders WHERE company_id=? GROUP BY status').all(c.companyId);
      return {
        name: company.name,
        legal_form: company.legal_form,
        stir: company.stir,
        business_activity: company.business_type,
        founded: String(company.created_at ?? '').slice(0, 4),
        address: company.address,
        phone: company.phone,
        email: company.email,
        website: company.website,
        director: company.director,
        chief_accountant: company.chief_accountant,
        currency: company.currency,
        branches: c.db.prepare('SELECT name, code, address FROM branches WHERE company_id=? AND is_active=1').all(c.companyId),
        warehouses: c.db.prepare('SELECT name, code, type FROM warehouses WHERE company_id=? AND is_active=1').all(c.companyId),
        departments,
        employees_active: count("SELECT COUNT(*) AS n FROM employees WHERE company_id=? AND status='active'"),
        products,
        customers_active: count('SELECT COUNT(*) AS n FROM customers WHERE company_id=? AND is_active=1'),
        suppliers_active: count('SELECT COUNT(*) AS n FROM suppliers WHERE company_id=? AND is_active=1'),
        cash_accounts: c.db.prepare('SELECT name, type, bank_name FROM cash_accounts WHERE company_id=? AND is_active=1').all(c.companyId),
        production_orders: production,
      };
    },
  },
];

/** Tool declarations the signed-in user is allowed to call. */
export function availableTools(permissions: string[]): CfoTool[] {
  const set = new Set(permissions);
  return CFO_TOOLS.filter((t) => t.anyOf.some((p) => set.has(p)));
}

export function findTool(name: string): CfoTool | undefined {
  return CFO_TOOLS.find((t) => t.declaration.name === name);
}

/** Runs a tool and always returns a JSON-serialisable result (errors included). */
export function runTool(name: string, c: ToolContext, args: Record<string, unknown>): { ok: boolean; result: unknown } {
  const tool = findTool(name);
  if (!tool) return { ok: false, result: { error: `Unknown tool: ${name}` } };
  if (!tool.anyOf.some((p) => c.permissions.includes(p))) return { ok: false, result: { error: 'Permission denied for this tool' } };
  try {
    return { ok: true, result: tool.run(c, args ?? {}) };
  } catch (err) {
    return { ok: false, result: { error: err instanceof Error ? err.message : 'Tool failed' } };
  }
}

/** Context for tool execution. */
export function toolContext(db: DB, companyId: string, permissions: string[]): ToolContext {
  return { db, companyId, permissions, today: todayISO() };
}
