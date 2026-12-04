/**
 * Read-only list queries for the UI and the API. Everything is scoped by
 * `company_id`; nothing here mutates data.
 */
import type { DB } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { AccountRow } from '@/lib/types';
import { round2 } from '@/lib/core/money';

const like = (s: string) => `%${s}%`;

/* ───────────── Invoices & orders ───────────── */

export interface InvoiceListOpts {
  type?: string; status?: string; search?: string; from?: string; to?: string; counterpartyId?: string; projectId?: string; limit?: number;
}
export function listInvoices(db: DB, companyId: string, opts: InvoiceListOpts = {}) {
  const where = ['i.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId, limit: opts.limit ?? 300 };
  if (opts.type) { where.push('i.type = @type'); params.type = opts.type; }
  if (opts.status) { where.push('i.status = @status'); params.status = opts.status; }
  if (opts.from) { where.push('i.date >= @from'); params.from = opts.from; }
  if (opts.to) { where.push('i.date <= @to'); params.to = opts.to; }
  if (opts.counterpartyId) { where.push('i.counterparty_id = @counterpartyId'); params.counterpartyId = opts.counterpartyId; }
  if (opts.projectId) { where.push('i.project_id = @projectId'); params.projectId = opts.projectId; }
  if (opts.search) {
    where.push('(i.number LIKE @q OR COALESCE(cp.name, \'\') LIKE @q OR COALESCE(i.notes, \'\') LIKE @q)');
    params.q = like(opts.search);
  }
  return db
    .prepare(
      `SELECT i.*, COALESCE(c.name, s.name) AS counterparty_name, p.name AS project_name
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.counterparty_id AND i.type = 'sales'
       LEFT JOIN suppliers s ON s.id = i.counterparty_id AND i.type = 'purchase'
       LEFT JOIN projects p ON p.id = i.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY i.date DESC, i.created_at DESC LIMIT @limit`,
    )
    .all(params) as Array<Row<'invoices'> & { counterparty_name: string | null; project_name: string | null }>;
}

export function listOrders(db: DB, companyId: string, opts: { type?: string; status?: string; search?: string } = {}) {
  const where = ['o.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.type) { where.push('o.type = @type'); params.type = opts.type; }
  if (opts.status) { where.push('o.status = @status'); params.status = opts.status; }
  if (opts.search) { where.push('(o.number LIKE @q OR COALESCE(cp.name, \'\') LIKE @q)'); params.q = like(opts.search); }
  return db
    .prepare(
      `SELECT o.*, COALESCE(c.name, s.name) AS counterparty_name,
              (SELECT COUNT(*) FROM order_lines ol WHERE ol.order_id = o.id) AS line_count,
              (SELECT COALESCE(SUM(ol.qty), 0) FROM order_lines ol WHERE ol.order_id = o.id) AS total_qty,
              (SELECT COALESCE(SUM(ol.qty_invoiced), 0) FROM order_lines ol WHERE ol.order_id = o.id) AS invoiced_qty
       FROM orders o
       LEFT JOIN customers c ON c.id = o.counterparty_id AND o.type = 'sales'
       LEFT JOIN suppliers s ON s.id = o.counterparty_id AND o.type = 'purchase'
       WHERE ${where.join(' AND ')} ORDER BY o.date DESC, o.created_at DESC`,
    )
    .all(params) as Array<Row<'orders'> & { counterparty_name: string | null; line_count: number; total_qty: number; invoiced_qty: number }>;
}

/* ───────────── Payments & cash ───────────── */

export function listPayments(db: DB, companyId: string, opts: { direction?: string; kind?: string; status?: string; from?: string; to?: string; search?: string; cashAccountId?: string; limit?: number } = {}) {
  const where = ['p.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId, limit: opts.limit ?? 300 };
  if (opts.direction) { where.push('p.direction = @direction'); params.direction = opts.direction; }
  if (opts.kind) { where.push('p.kind = @kind'); params.kind = opts.kind; }
  if (opts.status) { where.push('p.status = @status'); params.status = opts.status; }
  if (opts.from) { where.push('p.date >= @from'); params.from = opts.from; }
  if (opts.to) { where.push('p.date <= @to'); params.to = opts.to; }
  if (opts.cashAccountId) { where.push('(p.cash_account_id = @cashAccountId OR p.to_cash_account_id = @cashAccountId)'); params.cashAccountId = opts.cashAccountId; }
  if (opts.search) {
    where.push('(p.number LIKE @q OR COALESCE(p.description, \'\') LIKE @q OR COALESCE(p.reference, \'\') LIKE @q OR COALESCE(cp.name, \'\') LIKE @q)');
    params.q = like(opts.search);
  }
  return db
    .prepare(
      `SELECT p.*, ca.name AS cash_account_name, tca.name AS to_cash_account_name, COALESCE(c.name, s.name, e.full_name) AS counterparty_name
       FROM payments p
       JOIN cash_accounts ca ON ca.id = p.cash_account_id
       LEFT JOIN cash_accounts tca ON tca.id = p.to_cash_account_id
       LEFT JOIN customers c ON c.id = p.counterparty_id AND p.counterparty_type = 'customer'
       LEFT JOIN suppliers s ON s.id = p.counterparty_id AND p.counterparty_type = 'supplier'
       LEFT JOIN employees e ON e.id = p.counterparty_id AND p.counterparty_type = 'employee'
       WHERE ${where.join(' AND ')} ORDER BY p.date DESC, p.created_at DESC LIMIT @limit`,
    )
    .all(params) as Array<Row<'payments'> & { cash_account_name: string; to_cash_account_name: string | null; counterparty_name: string | null }>;
}

export function listReconciliations(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT r.*, ca.name AS cash_account_name,
              (SELECT COUNT(*) FROM reconciliation_lines rl WHERE rl.reconciliation_id = r.id) AS line_count,
              (SELECT COUNT(*) FROM reconciliation_lines rl WHERE rl.reconciliation_id = r.id AND rl.is_cleared = 1) AS cleared_count
       FROM reconciliations r JOIN cash_accounts ca ON ca.id = r.cash_account_id
       WHERE r.company_id = ? ORDER BY r.period_end DESC`,
    )
    .all(companyId) as Array<Row<'reconciliations'> & { cash_account_name: string; line_count: number; cleared_count: number }>;
}

export function listBudgets(db: DB, companyId: string, from: string, to: string) {
  return db
    .prepare(
      `SELECT b.*, a.code AS account_code, a.name AS account_name
       FROM budgets b JOIN accounts a ON a.id = b.account_id
       WHERE b.company_id = ? AND b.period_start <= ? AND b.period_end >= ? ORDER BY b.period_start, a.code`,
    )
    .all(companyId, to, from) as Array<Row<'budgets'> & { account_code: string; account_name: string }>;
}

/* ───────────── Accounting ───────────── */

export function chartOfAccounts(db: DB, companyId: string, asOf: string) {
  return db
    .prepare(
      `SELECT a.*, COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit,
              COALESCE(SUM(jl.debit - jl.credit), 0) AS raw_balance
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id AND jl.company_id = a.company_id
       LEFT JOIN journal_entries j ON j.id = jl.entry_id AND j.status = 'posted' AND j.date <= @asOf
       WHERE a.company_id = @companyId
       GROUP BY a.id ORDER BY a.code`,
    )
    .all({ companyId, asOf }) as Array<AccountRow & { debit: number; credit: number; raw_balance: number }>;
}

export function listPeriods(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM journal_entries j WHERE j.company_id = p.company_id AND j.date BETWEEN p.start_date AND p.end_date AND j.is_closing = 0) AS entry_count
       FROM accounting_periods p WHERE p.company_id = ? ORDER BY p.start_date DESC`,
    )
    .all(companyId) as Array<Row<'accounting_periods'> & { entry_count: number }>;
}

export function listJournal(db: DB, companyId: string, opts: { from?: string; to?: string; accountId?: string; sourceType?: string; search?: string; status?: string; limit?: number } = {}) {
  const where = ['j.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId, limit: opts.limit ?? 200 };
  if (opts.from) { where.push('j.date >= @from'); params.from = opts.from; }
  if (opts.to) { where.push('j.date <= @to'); params.to = opts.to; }
  if (opts.sourceType) { where.push('j.source_type = @sourceType'); params.sourceType = opts.sourceType; }
  if (opts.status) { where.push('j.status = @status'); params.status = opts.status; }
  if (opts.search) { where.push('(j.number LIKE @q OR j.description LIKE @q)'); params.q = like(opts.search); }
  if (opts.accountId) { where.push('EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.entry_id = j.id AND jl.account_id = @accountId)'); params.accountId = opts.accountId; }
  return db
    .prepare(
      `SELECT j.*, u.full_name AS created_by_name
       FROM journal_entries j LEFT JOIN users u ON u.id = j.created_by
       WHERE ${where.join(' AND ')} ORDER BY j.date DESC, j.created_at DESC LIMIT @limit`,
    )
    .all(params) as Array<Row<'journal_entries'> & { created_by_name: string | null }>;
}

export function journalEntry(db: DB, companyId: string, id: string) {
  const entry = db
    .prepare('SELECT j.*, u.full_name AS created_by_name FROM journal_entries j LEFT JOIN users u ON u.id = j.created_by WHERE j.company_id = ? AND j.id = ?')
    .get(companyId, id) as (Row<'journal_entries'> & { created_by_name: string | null }) | undefined;
  if (!entry) return null;
  const lines = db
    .prepare(
      `SELECT jl.*, a.code AS account_code, a.name AS account_name, a.type AS account_type
       FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
       WHERE jl.entry_id = ? ORDER BY jl.debit DESC, a.code`,
    )
    .all(id) as Array<Row<'journal_lines'> & { account_code: string; account_name: string; account_type: string }>;
  return { ...entry, lines };
}

/* ───────────── Inventory ───────────── */

export function listStockBalances(db: DB, companyId: string, opts: { warehouseId?: string; search?: string; lowOnly?: boolean; type?: string } = {}) {
  const where = ['p.company_id = @companyId', 'p.type != \'service\''];
  const params: Record<string, unknown> = { companyId };
  if (opts.warehouseId) { where.push('sb.warehouse_id = @warehouseId'); params.warehouseId = opts.warehouseId; }
  if (opts.type) { where.push('p.type = @type'); params.type = opts.type; }
  if (opts.search) { where.push('(p.name LIKE @q OR p.sku LIKE @q)'); params.q = like(opts.search); }
  if (opts.lowOnly) where.push('p.min_stock > 0 AND COALESCE(sb.qty, 0) < p.min_stock');
  return db
    .prepare(
      `SELECT p.id AS product_id, p.sku, p.name, p.type, p.unit, p.cost_price, p.sale_price, p.min_stock,
              w.id AS warehouse_id, w.name AS warehouse_name, w.type AS warehouse_type,
              COALESCE(sb.qty, 0) AS qty, ROUND(COALESCE(sb.qty, 0) * p.cost_price, 2) AS value,
              sb.location_id, sb.qty IS NOT NULL AS has_balance,
              (SELECT COALESCE(SUM(t.qty), 0) FROM stock_balances t WHERE t.company_id = p.company_id AND t.product_id = p.id) AS total_qty
       FROM products p
       JOIN warehouses w ON w.company_id = p.company_id
       LEFT JOIN stock_balances sb ON sb.company_id = p.company_id AND sb.product_id = p.id AND sb.warehouse_id = w.id
       WHERE ${where.join(' AND ')}
       ORDER BY p.name, w.name`,
    )
    .all(params) as Array<{
      product_id: string; sku: string; name: string; type: string; unit: string; cost_price: number; sale_price: number; min_stock: number;
      warehouse_id: string; warehouse_name: string; warehouse_type: string; qty: number; value: number; location_id: string | null;
      has_balance: number; total_qty: number;
    }>;
}

export function listStockMovements(db: DB, companyId: string, opts: { productId?: string; warehouseId?: string; type?: string; from?: string; to?: string; limit?: number } = {}) {
  const where = ['m.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId, limit: opts.limit ?? 300 };
  if (opts.productId) { where.push('m.product_id = @productId'); params.productId = opts.productId; }
  if (opts.warehouseId) { where.push('(m.warehouse_id = @warehouseId OR m.to_warehouse_id = @warehouseId)'); params.warehouseId = opts.warehouseId; }
  if (opts.type) { where.push('m.type = @type'); params.type = opts.type; }
  if (opts.from) { where.push('m.date >= @from'); params.from = opts.from; }
  if (opts.to) { where.push('m.date <= @to'); params.to = opts.to; }
  return db
    .prepare(
      `SELECT m.*, p.sku, p.name AS product_name, p.unit, w.name AS warehouse_name, tw.name AS to_warehouse_name
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN warehouses w ON w.id = m.warehouse_id
       LEFT JOIN warehouses tw ON tw.id = m.to_warehouse_id
       WHERE ${where.join(' AND ')} ORDER BY m.date DESC, m.created_at DESC LIMIT @limit`,
    )
    .all(params) as Array<Row<'stock_movements'> & { sku: string; product_name: string; unit: string; warehouse_name: string; to_warehouse_name: string | null }>;
}

export function listStockCounts(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT sc.*, w.name AS warehouse_name,
              (SELECT COUNT(*) FROM stock_count_lines l WHERE l.count_id = sc.id) AS line_count,
              (SELECT COALESCE(SUM(ABS(l.amount)), 0) FROM stock_count_lines l WHERE l.count_id = sc.id) AS net_amount
       FROM stock_counts sc JOIN warehouses w ON w.id = sc.warehouse_id
       WHERE sc.company_id = ? ORDER BY sc.date DESC`,
    )
    .all(companyId) as Array<Row<'stock_counts'> & { warehouse_name: string; line_count: number; net_amount: number }>;
}

export function stockCountDetail(db: DB, companyId: string, id: string) {
  const count = db
    .prepare('SELECT sc.*, w.name AS warehouse_name FROM stock_counts sc JOIN warehouses w ON w.id = sc.warehouse_id WHERE sc.company_id = ? AND sc.id = ?')
    .get(companyId, id) as (Row<'stock_counts'> & { warehouse_name: string }) | undefined;
  if (!count) return null;
  const lines = db
    .prepare(
      `SELECT l.*, p.sku, p.name AS product_name, p.unit FROM stock_count_lines l
       JOIN products p ON p.id = l.product_id WHERE l.count_id = ? ORDER BY p.name`,
    )
    .all(id) as Array<Row<'stock_count_lines'> & { sku: string; product_name: string; unit: string }>;
  return { ...count, lines };
}

/* ───────────── Production ───────────── */

export function listProductionOrders(db: DB, companyId: string, opts: { status?: string; from?: string; to?: string; search?: string } = {}) {
  const where = ['o.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.status) { where.push('o.status = @status'); params.status = opts.status; }
  if (opts.from) { where.push('o.planned_start >= @from'); params.from = opts.from; }
  if (opts.to) { where.push('o.planned_start <= @to'); params.to = opts.to; }
  if (opts.search) { where.push('(o.number LIKE @q OR p.name LIKE @q)'); params.q = like(opts.search); }
  return db
    .prepare(
      `SELECT o.*, p.sku, p.name AS product_name, p.unit, w.name AS warehouse_name, b.name AS bom_name,
              (SELECT COUNT(*) FROM production_stages s WHERE s.order_id = o.id) AS stage_count,
              (SELECT COUNT(*) FROM production_stages s WHERE s.order_id = o.id AND s.status = 'done') AS stages_done
       FROM production_orders o
       JOIN products p ON p.id = o.product_id
       JOIN warehouses w ON w.id = o.warehouse_id
       LEFT JOIN boms b ON b.id = o.bom_id
       WHERE ${where.join(' AND ')} ORDER BY o.planned_start DESC, o.created_at DESC`,
    )
    .all(params) as Array<Row<'production_orders'> & { sku: string; product_name: string; unit: string; warehouse_name: string; bom_name: string | null; stage_count: number; stages_done: number }>;
}

export function listBoms(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT b.*, p.sku, p.name AS product_name, p.unit,
              (SELECT COUNT(*) FROM bom_lines bl WHERE bl.bom_id = b.id) AS line_count
       FROM boms b JOIN products p ON p.id = b.product_id WHERE b.company_id = ? ORDER BY p.name`,
    )
    .all(companyId) as Array<Row<'boms'> & { sku: string; product_name: string; unit: string; line_count: number }>;
}

/* ───────────── HR ───────────── */

export function listPayrollRuns(db: DB, companyId: string) {
  return db
    .prepare('SELECT * FROM payroll_runs WHERE company_id = ? ORDER BY month DESC')
    .all(companyId) as Array<Row<'payroll_runs'>>;
}

export function listPayrollItems(db: DB, companyId: string, month?: string) {
  const where = ['pi.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (month) { where.push('pi.month = @month'); params.month = month; }
  return db
    .prepare(
      `SELECT pi.*, e.full_name, e.code AS employee_code FROM payroll_items pi
       JOIN employees e ON e.id = pi.employee_id WHERE ${where.join(' AND ')} ORDER BY pi.month DESC, pi.date DESC`,
    )
    .all(params) as Array<Row<'payroll_items'> & { full_name: string; employee_code: string }>;
}

export function listAttendance(db: DB, companyId: string, from: string, to: string, employeeId?: string) {
  const where = ['a.company_id = @companyId', 'a.date BETWEEN @from AND @to'];
  const params: Record<string, unknown> = { companyId, from, to };
  if (employeeId) { where.push('a.employee_id = @employeeId'); params.employeeId = employeeId; }
  return db
    .prepare(
      `SELECT a.*, e.full_name, e.code AS employee_code, d.name AS department_name FROM attendance a
       JOIN employees e ON e.id = a.employee_id LEFT JOIN departments d ON d.id = e.department_id
       WHERE ${where.join(' AND ')} ORDER BY a.date DESC, e.full_name`,
    )
    .all(params) as Array<Row<'attendance'> & { full_name: string; employee_code: string; department_name: string | null }>;
}

export function attendanceSummary(db: DB, companyId: string, from: string, to: string) {
  return db
    .prepare(
      `SELECT e.id AS employee_id, e.full_name, e.code AS employee_code, d.name AS department_name,
              COUNT(a.id) AS days_logged,
              SUM(CASE WHEN a.status IN ('present','late','remote') THEN 1 ELSE 0 END) AS days_worked,
              SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS days_absent,
              SUM(CASE WHEN a.status = 'late' THEN 1 ELSE 0 END) AS days_late,
              COALESCE(SUM(a.hours), 0) AS hours, COALESCE(SUM(a.overtime_hours), 0) AS overtime_hours
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN attendance a ON a.employee_id = e.id AND a.company_id = e.company_id AND a.date BETWEEN @from AND @to
       WHERE e.company_id = @companyId AND e.status = 'active'
       GROUP BY e.id ORDER BY d.name, e.full_name`,
    )
    .all({ companyId, from, to }) as Array<{
      employee_id: string; full_name: string; employee_code: string; department_name: string | null;
      days_logged: number; days_worked: number; days_absent: number; days_late: number; hours: number; overtime_hours: number;
    }>;
}

export function listLeaves(db: DB, companyId: string, opts: { status?: string; employeeId?: string } = {}) {
  const where = ['l.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.status) { where.push('l.status = @status'); params.status = opts.status; }
  if (opts.employeeId) { where.push('l.employee_id = @employeeId'); params.employeeId = opts.employeeId; }
  return db
    .prepare(
      `SELECT l.*, e.full_name, e.code AS employee_code, d.name AS department_name, u.full_name AS approved_by_name
       FROM leaves l JOIN employees e ON e.id = l.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN users u ON u.id = l.approved_by
       WHERE ${where.join(' AND ')} ORDER BY l.start_date DESC`,
    )
    .all(params) as Array<Row<'leaves'> & { full_name: string; employee_code: string; department_name: string | null; approved_by_name: string | null }>;
}

/* ───────────── Taxes ───────────── */

export function listTaxPeriods(db: DB, companyId: string, opts: { from?: string; to?: string; status?: string } = {}) {
  const where = ['company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.from) { where.push('period_start >= @from'); params.from = opts.from; }
  if (opts.to) { where.push('period_start <= @to'); params.to = opts.to; }
  if (opts.status) { where.push('status = @status'); params.status = opts.status; }
  return db
    .prepare(`SELECT * FROM tax_periods WHERE ${where.join(' AND ')} ORDER BY period_start DESC, tax_type`)
    .all(params) as Array<Row<'tax_periods'>>;
}

export function listTaxSettings(db: DB, companyId: string) {
  return db.prepare('SELECT * FROM tax_settings WHERE company_id = ? ORDER BY tax_type, effective_from DESC').all(companyId) as Array<Row<'tax_settings'>>;
}

/* ───────────── Assets ───────────── */

export function listAssets(db: DB, companyId: string, opts: { status?: string; category?: string; search?: string } = {}) {
  const where = ['a.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.status) { where.push('a.status = @status'); params.status = opts.status; }
  if (opts.category) { where.push('a.category = @category'); params.category = opts.category; }
  if (opts.search) { where.push('(a.name LIKE @q OR a.code LIKE @q)'); params.q = like(opts.search); }
  return db
    .prepare(
      `SELECT a.*, e.full_name AS responsible_name, acc.code AS expense_account_code
       FROM assets a LEFT JOIN employees e ON e.id = a.responsible_employee_id LEFT JOIN accounts acc ON acc.id = a.expense_account_id
       WHERE ${where.join(' AND ')} ORDER BY a.acquisition_date DESC`,
    )
    .all(params) as Array<Row<'assets'> & { responsible_name: string | null; expense_account_code: string | null }>;
}

export function assetHistory(db: DB, companyId: string, assetId: string) {
  const depreciations = db
    .prepare('SELECT * FROM asset_depreciations WHERE company_id = ? AND asset_id = ? ORDER BY month DESC')
    .all(companyId, assetId) as Array<Row<'asset_depreciations'>>;
  const maintenance = db
    .prepare('SELECT * FROM asset_maintenance WHERE company_id = ? AND asset_id = ? ORDER BY date DESC')
    .all(companyId, assetId) as Array<Row<'asset_maintenance'>>;
  return { depreciations, maintenance };
}

/* ───────────── Projects, documents, approvals ───────────── */

export function listProjects(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT p.*, c.name AS customer_name, e.full_name AS manager_name,
              (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
              (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS tasks_done
       FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN employees e ON e.id = p.manager_id
       WHERE p.company_id = ? ORDER BY p.start_date DESC`,
    )
    .all(companyId) as Array<Row<'projects'> & { customer_name: string | null; manager_name: string | null; task_count: number; tasks_done: number }>;
}

export function listTasks(db: DB, companyId: string, projectId?: string) {
  const where = ['t.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (projectId) { where.push('t.project_id = @projectId'); params.projectId = projectId; }
  return db
    .prepare(
      `SELECT t.*, e.full_name AS assignee_name, p.name AS project_name FROM tasks t
       LEFT JOIN employees e ON e.id = t.assignee_id LEFT JOIN projects p ON p.id = t.project_id
       WHERE ${where.join(' AND ')} ORDER BY t.due_date`,
    )
    .all(params) as Array<Row<'tasks'> & { assignee_name: string | null; project_name: string | null }>;
}

export function listDocuments(db: DB, companyId: string, opts: { category?: string; status?: string; search?: string } = {}) {
  const where = ['d.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.category) { where.push('d.category = @category'); params.category = opts.category; }
  if (opts.status) { where.push('d.status = @status'); params.status = opts.status; }
  if (opts.search) { where.push('(d.title LIKE @q OR d.number LIKE @q OR COALESCE(d.tags, \'\') LIKE @q)'); params.q = like(opts.search); }
  return db
    .prepare(
      `SELECT d.*, COALESCE(c.name, s.name) AS counterparty_name, u.full_name AS created_by_name,
              (SELECT COUNT(*) FROM attachments at WHERE at.document_id = d.id) AS attachment_count
       FROM documents d
       LEFT JOIN customers c ON c.id = d.counterparty_id AND d.counterparty_type = 'customer'
       LEFT JOIN suppliers s ON s.id = d.counterparty_id AND d.counterparty_type = 'supplier'
       LEFT JOIN users u ON u.id = d.created_by
       WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.created_at DESC`,
    )
    .all(params) as Array<Row<'documents'> & { counterparty_name: string | null; created_by_name: string | null; attachment_count: number }>;
}

export function listApprovals(db: DB, companyId: string, opts: { status?: string; type?: string } = {}) {
  const where = ['a.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.status) { where.push('a.status = @status'); params.status = opts.status; }
  if (opts.type) { where.push('a.type = @type'); params.type = opts.type; }
  return db
    .prepare(
      `SELECT a.*, u.full_name AS requested_by_name, du.full_name AS decided_by_name
       FROM approvals a LEFT JOIN users u ON u.id = a.requested_by LEFT JOIN users du ON du.id = a.decided_by
       WHERE ${where.join(' AND ')} ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.requested_at DESC`,
    )
    .all(params) as Array<Row<'approvals'> & { requested_by_name: string | null; decided_by_name: string | null }>;
}

export function approvalHistory(db: DB, approvalId: string) {
  return db
    .prepare('SELECT h.*, u.full_name AS actor_name FROM approval_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.approval_id = ? ORDER BY h.created_at')
    .all(approvalId) as Array<Row<'approval_history'> & { actor_name: string | null }>;
}

/* ───────────── System ───────────── */

export function listAuditLogs(db: DB, companyId: string, limit = 100) {
  return db
    .prepare(
      `SELECT l.*, u.full_name AS user_name, u.email AS user_email FROM audit_logs l
       LEFT JOIN users u ON u.id = l.user_id WHERE l.company_id = ? ORDER BY l.created_at DESC LIMIT ?`,
    )
    .all(companyId, limit) as Array<Row<'audit_logs'> & { user_name: string | null; user_email: string | null }>;
}

export function listUsers(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.phone, u.is_active, u.is_demo, u.last_login_at, u.email_verified_at,
              m.role, m.id AS membership_id, m.is_active AS membership_active, m.branch_id, m.department_id, m.job_title,
              br.name AS branch_name, dp.name AS department_name
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN branches br ON br.id = m.branch_id
       LEFT JOIN departments dp ON dp.id = m.department_id
       WHERE m.company_id = ? ORDER BY u.full_name`,
    )
    .all(companyId) as Array<{
    id: string; email: string; full_name: string; phone: string | null; is_active: number; is_demo: number; last_login_at: string | null;
    email_verified_at: string | null; role: string; membership_id: string; membership_active: number;
    branch_id: string | null; department_id: string | null; job_title: string | null; branch_name: string | null; department_name: string | null;
  }>;
}

export function listShifts(db: DB, companyId: string) {
  return db.prepare('SELECT * FROM shifts WHERE company_id = ? ORDER BY name').all(companyId) as Array<Row<'shifts'>>;
}

/** Overall ledger totals used by the accounting overview. */
export function ledgerTotals(db: DB, companyId: string, asOf: string) {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT j.id) AS entries, COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
       FROM journal_entries j JOIN journal_lines jl ON jl.entry_id = j.id
       WHERE j.company_id = ? AND j.status = 'posted' AND j.date <= ?`,
    )
    .get(companyId, asOf) as { entries: number; debit: number; credit: number };
  return { entries: row.entries, debit: round2(row.debit), credit: round2(row.credit), isBalanced: Math.abs(row.debit - row.credit) < 0.01 };
}
