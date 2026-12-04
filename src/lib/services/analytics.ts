import type { DB } from '@/lib/db';
import { addDays, addMonths, diffDays, eachDay, eachMonth, endOfMonth, isValidDate, startOfMonth, startOfQuarter, startOfWeek, startOfYear, todayISO } from '@/lib/core/dates';
import { growth, round2, sum2 } from '@/lib/core/money';
import { unprocessable } from '@/lib/core/errors';
import { balanceSheetFromSnapshot, ledgerSnapshot, profitAndLoss } from '@/lib/accounting/reports';
import { inventoryValueFromLedger, lowStockProducts } from './inventory';
import { PERIOD_LABELS } from '@/lib/labels';
export { PERIOD_LABELS };

export interface Period {
  key: string;
  label: string;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
}

export function resolvePeriod(key: string, today: string, from?: string, to?: string): Period {
  const k = key && (key in PERIOD_LABELS) ? key : 'last30';
  let f: string;
  let t = today;
  let pf: string;
  let pt: string;
  switch (k) {
    case 'today':
      f = today; pf = addDays(today, -1); pt = pf;
      break;
    case 'week':
      f = startOfWeek(today); pf = addDays(f, -7); pt = addDays(f, -1);
      break;
    case 'month': {
      f = startOfMonth(today);
      const elapsed = diffDays(f, today);
      pf = addMonths(f, -1);
      pt = addDays(pf, elapsed);
      const prevEnd = endOfMonth(pf);
      if (pt > prevEnd) pt = prevEnd;
      break;
    }
    case 'last_month': {
      f = addMonths(startOfMonth(today), -1);
      t = endOfMonth(f);
      pf = addMonths(f, -1);
      pt = endOfMonth(pf);
      break;
    }
    case 'quarter': {
      f = startOfQuarter(today);
      const elapsed = diffDays(f, today);
      pf = addMonths(f, -3);
      pt = addDays(pf, elapsed);
      break;
    }
    case 'year': {
      f = startOfYear(today);
      const elapsed = diffDays(f, today);
      pf = addDays(f, -365);
      pt = addDays(pf, elapsed);
      break;
    }
    case 'custom': {
      if (!isValidDate(from) || !isValidDate(to)) throw unprocessable('Maxsus davr uchun boshlanish va tugash sanalarini kiriting', 'INVALID_PERIOD');
      if (to < from) throw unprocessable('Tugash sanasi boshlanish sanasidan oldin bo‘lmasligi kerak', 'INVALID_PERIOD');
      if (diffDays(from, to) > 366 * 5) throw unprocessable('Davr 5 yildan oshmasligi kerak', 'PERIOD_TOO_LONG');
      f = from; t = to;
      const len = diffDays(f, t) + 1;
      pf = addDays(f, -len);
      pt = addDays(f, -1);
      break;
    }
    default:
      f = addDays(today, -29);
      pf = addDays(f, -30);
      pt = addDays(f, -1);
  }
  return { key: k, label: PERIOD_LABELS[k], from: f, to: t, prevFrom: pf, prevTo: pt };
}

export function pickGranularity(from: string, to: string): 'day' | 'week' | 'month' {
  const days = diffDays(from, to) + 1;
  return days <= 45 ? 'day' : days <= 180 ? 'week' : 'month';
}

export interface SeriesPoint {
  key: string;
  label: string;
  revenue: number;
  expenses: number;
  /** Cost of goods sold only (the expense accounts with subtype `cogs`). */
  cogs: number;
  grossProfit: number;
  netProfit: number;
  cashIn: number;
  cashOut: number;
}

/**
 * Revenue, expenses, profit and cash movement per day / week / month, computed
 * from the posted ledger. `granularity` defaults to a sensible bucket for the
 * range; the dashboard lets the user switch it.
 */
/**
 * Revenue, expenses, profit and cash movement per day / week / month, computed
 * from the posted ledger. `granularity` defaults to a sensible bucket for the
 * range; the dashboard lets the user switch it.
 *
 * The aggregation runs in SQL and returns one row per bucket, so a year of
 * ledger lines is never materialised as JavaScript objects. The join order is
 * fixed (entries first) so the date range drives the scan.
 */
export function financialSeries(
  db: DB,
  companyId: string,
  from: string,
  to: string,
  granularity?: 'day' | 'week' | 'month',
): { granularity: 'day' | 'week' | 'month'; points: SeriesPoint[] } {
  const gran = granularity ?? pickGranularity(from, to);
  // Monday of the week, like `startOfWeek`
  const bucket = gran === 'day' ? 'j.date' : gran === 'month' ? "substr(j.date, 1, 7)" : "date(j.date, '-' || ((CAST(strftime('%w', j.date) AS INTEGER) + 6) % 7) || ' days')";
  const rows = db
    .prepare(
      `SELECT ${bucket} AS key,
              COALESCE(SUM(CASE WHEN j.is_closing=0 AND a.type='revenue' THEN jl.credit - jl.debit ELSE 0 END), 0) AS revenue,
              COALESCE(SUM(CASE WHEN j.is_closing=0 AND a.type='revenue' AND a.subtype='sales' THEN jl.credit - jl.debit ELSE 0 END), 0) AS sales,
              COALESCE(SUM(CASE WHEN j.is_closing=0 AND a.type='expense' THEN jl.debit - jl.credit ELSE 0 END), 0) AS expenses,
              COALESCE(SUM(CASE WHEN j.is_closing=0 AND a.type='expense' AND a.subtype='cogs' THEN jl.debit - jl.credit ELSE 0 END), 0) AS cogs,
              COALESCE(SUM(CASE WHEN a.type='asset' AND a.subtype IN ('cash','bank') AND jl.debit > 0 AND EXISTS (
                SELECT 1 FROM journal_lines jl2 JOIN accounts a2 ON a2.id = jl2.account_id
                WHERE jl2.entry_id = j.id AND NOT (a2.type='asset' AND a2.subtype IN ('cash','bank'))
              ) THEN jl.debit ELSE 0 END), 0) AS cash_in,
              COALESCE(SUM(CASE WHEN a.type='asset' AND a.subtype IN ('cash','bank') AND jl.credit > 0 AND EXISTS (
                SELECT 1 FROM journal_lines jl2 JOIN accounts a2 ON a2.id = jl2.account_id
                WHERE jl2.entry_id = j.id AND NOT (a2.type='asset' AND a2.subtype IN ('cash','bank'))
              ) THEN jl.credit ELSE 0 END), 0) AS cash_out
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?
       GROUP BY key
       ORDER BY key`,
    )
    .all(companyId, from, to) as Array<{ key: string; revenue: number; sales: number; expenses: number; cogs: number; cash_in: number; cash_out: number }>;
  const points: SeriesPoint[] = rows.map((r) => {
    const revenue = round2(r.revenue);
    const expenses = round2(r.expenses);
    const cogs = round2(r.cogs);
    return {
      key: r.key,
      label: gran === 'month' ? r.key : gran === 'week' ? r.key.slice(5) : r.key.slice(5).replace('-', '.'),
      revenue,
      expenses,
      cogs,
      // gross profit is sales revenue less cost of goods sold — the same identity as the P&L
      grossProfit: round2(round2(r.sales) - cogs),
      netProfit: round2(revenue - expenses),
      cashIn: round2(r.cash_in),
      cashOut: round2(r.cash_out),
    };
  });
  return { granularity: gran, points };
}

export interface PeriodBucket {
  key: string;
  label: string;
  from: string;
  to: string;
}

const MONTH_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
const dayMonth = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Every bucket of a range at the given granularity, including the empty ones. */
export function periodBuckets(from: string, to: string, granularity: 'day' | 'week' | 'month'): PeriodBucket[] {
  const out: PeriodBucket[] = [];
  if (granularity === 'day') {
    for (const d of eachDay(from, to)) out.push({ key: d, label: dayMonth(d), from: d, to: d });
    return out;
  }
  if (granularity === 'week') {
    let start = startOfWeek(from);
    for (let guard = 0; start <= to && guard < 400; guard++) {
      const end = addDays(start, 6);
      out.push({ key: start, label: `${dayMonth(start)}–${dayMonth(end)}`, from: start < from ? from : start, to: end > to ? to : end });
      start = addDays(start, 7);
    }
    return out;
  }
  for (const m of eachMonth(from, to)) {
    const start = `${m}-01`;
    const end = endOfMonth(start);
    out.push({ key: m, label: `${MONTH_SHORT[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`, from: start < from ? from : start, to: end > to ? to : end });
  }
  return out;
}

/** Running total of dated deltas, sampled at the end of every bucket. */
function sweep(opening: number, deltas: Array<{ date: string; delta: number }>, buckets: PeriodBucket[]): number[] {
  const out: number[] = [];
  let i = 0;
  let running = opening;
  for (const b of buckets) {
    while (i < deltas.length && deltas[i].date <= b.to) {
      running += deltas[i].delta;
      i++;
    }
    out.push(running);
  }
  return out;
}

type BalanceKind = 'cash' | 'inventory' | 'tax';

function balanceKind(type: string, subtype: string | null, code: string): BalanceKind | null {
  if (type === 'asset' && (subtype === 'cash' || subtype === 'bank')) return 'cash';
  if (type === 'asset' && (subtype === 'inventory' || subtype === 'wip')) return 'inventory';
  if (TAX_CODES.includes(code)) return 'tax';
  return null;
}

/**
 * Cash, inventory and tax balances at the end of every bucket. The closing
 * balance of each account comes from the ledger snapshot; the in-range
 * movements are walked backwards from it, so the last point is the KPI value.
 */
function ledgerBalanceSeries(
  db: DB,
  companyId: string,
  from: string,
  to: string,
  buckets: PeriodBucket[],
  snapshot: ReturnType<typeof ledgerSnapshot>,
): { cash: number[]; inventory: number[]; tax: number[] } {
  const rows = db
    .prepare(
      `SELECT j.date AS date, a.code AS code, SUM(jl.debit - jl.credit) AS delta
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?
         AND ((a.type='asset' AND a.subtype IN ('cash','bank')) OR (a.type='asset' AND a.subtype IN ('inventory','wip')) OR a.code IN (${TAX_CODES.map(() => '?').join(',')}))
       GROUP BY j.date, a.code ORDER BY j.date`,
    )
    .all(companyId, from, to, ...TAX_CODES) as Array<{ date: string; code: string; delta: number }>;

  const accounts = new Map<string, { kind: BalanceKind; end: number; deltas: Array<{ date: string; delta: number }> }>();
  for (const r of snapshot.rows) {
    const kind = balanceKind(r.type, r.subtype, r.code);
    if (kind) accounts.set(r.code, { kind, end: snapshot.byCode.get(r.code) ?? 0, deltas: [] });
  }
  for (const r of rows) accounts.get(r.code)?.deltas.push({ date: r.date, delta: r.delta });

  const cash = buckets.map(() => 0);
  const inventory = buckets.map(() => 0);
  const tax = buckets.map(() => 0);
  for (const acc of accounts.values()) {
    const moved = acc.deltas.reduce((a, d) => a + d.delta, 0);
    const series = sweep(round2(acc.end - moved), acc.deltas, buckets);
    for (let i = 0; i < buckets.length; i++) {
      if (acc.kind === 'cash') cash[i] += series[i];
      else if (acc.kind === 'inventory') inventory[i] += series[i];
      else if (series[i] < 0) tax[i] -= series[i];
    }
  }
  return { cash: cash.map(round2), inventory: inventory.map(round2), tax: tax.map(round2) };
}

/**
 * Receivable / payable balance at the end of every bucket, from the same
 * invoice sub-ledger as `outstandingAsOf`. An allocation counts from the later
 * of its payment date and its invoice date, which is exactly when both are on
 * the books.
 */
function subledgerSeries(db: DB, companyId: string, type: 'sales' | 'purchase', from: string, to: string, buckets: PeriodBucket[]): number[] {
  const opening = (
    db
      .prepare(
        `SELECT COALESCE((SELECT SUM(i.total) FROM invoices i WHERE i.company_id=? AND i.type=? AND i.status NOT IN ('void','draft') AND i.date < ?), 0)
              - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id JOIN invoices i ON i.id = pa.invoice_id
                          WHERE i.company_id=? AND i.type=? AND i.status NOT IN ('void','draft') AND p.status='posted' AND MAX(p.date, i.date) < ?), 0) AS bal`,
      )
      .get(companyId, type, from, companyId, type, from) as { bal: number }
  ).bal;
  const events = db
    .prepare(
      `SELECT i.date AS date, i.total AS delta FROM invoices i WHERE i.company_id=? AND i.type=? AND i.status NOT IN ('void','draft') AND i.date BETWEEN ? AND ?
       UNION ALL
       SELECT MAX(p.date, i.date) AS date, -pa.amount AS delta FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id JOIN invoices i ON i.id = pa.invoice_id
         WHERE i.company_id=? AND i.type=? AND i.status NOT IN ('void','draft') AND p.status='posted' AND MAX(p.date, i.date) BETWEEN ? AND ?
       ORDER BY date`,
    )
    .all(companyId, type, from, to, companyId, type, from, to) as Array<{ date: string; delta: number }>;
  return sweep(opening, events, buckets).map(round2);
}

/** Receivables / payables from the invoice sub-ledger as of a date. */
export function outstandingAsOf(db: DB, companyId: string, type: 'sales' | 'purchase', asOf: string) {
  return db
    .prepare(
      `SELECT i.id, i.number, i.date, i.due_date, i.total, i.counterparty_id, i.status,
              CASE WHEN i.type='sales' THEN c.name ELSE s.name END AS counterparty_name,
              ROUND(i.total - COALESCE((
                SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
                WHERE pa.invoice_id = i.id AND p.status='posted' AND p.date <= ?
              ), 0), 2) AS outstanding
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.counterparty_id AND i.type='sales'
       LEFT JOIN suppliers s ON s.id = i.counterparty_id AND i.type='purchase'
       WHERE i.company_id=? AND i.type=? AND i.status NOT IN ('void','draft') AND i.date <= ?`,
    )
    .all(asOf, companyId, type, asOf) as Array<{
    id: string; number: string; date: string; due_date: string; total: number; counterparty_id: string; status: string;
    counterparty_name: string; outstanding: number;
  }>;
}

export function agingBuckets(rows: Array<{ due_date: string; outstanding: number }>, asOf: string) {
  const buckets = { current: 0, d30: 0, d60: 0, d90: 0 };
  for (const r of rows) {
    if (r.outstanding <= 0.01) continue;
    const overdue = diffDays(r.due_date, asOf);
    if (overdue <= 0) buckets.current = round2(buckets.current + r.outstanding);
    else if (overdue <= 30) buckets.d30 = round2(buckets.d30 + r.outstanding);
    else if (overdue <= 60) buckets.d60 = round2(buckets.d60 + r.outstanding);
    else buckets.d90 = round2(buckets.d90 + r.outstanding);
  }
  return buckets;
}

const TAX_CODES = ['4410', '5110', '5120', '5130', '5140'];

/** Tax payable: the credit balances of the tax accounts in a ledger snapshot. */
function taxObligations(balances: Map<string, number>): number {
  let total = 0;
  for (const code of TAX_CODES) {
    const bal = balances.get(code) ?? 0; // debit − credit
    if (bal < 0) total = round2(total - bal);
  }
  return total;
}

export interface DashboardData {
  period: Period;
  kpis: {
    revenue: number; revenueGrowth: number | null;
    expenses: number; expensesGrowth: number | null;
    grossProfit: number; grossProfitGrowth: number | null;
    netProfit: number; netProfitGrowth: number | null;
    profitMargin: number; marginChange: number;
    cash: number; bank: number;
    receivable: number; payable: number;
    inventory: number; tax: number;
    monthlyGrowth: number | null;
  };
  pnl: ReturnType<typeof profitAndLoss>;
  prevPnl: ReturnType<typeof profitAndLoss>;
  series: { granularity: 'day' | 'week' | 'month'; points: SeriesPoint[] };
  monthly: Array<{ month: string; label: string; revenue: number; expenses: number; netProfit: number; inRange: boolean }>;
  expenseBreakdown: Array<{ key: string; label: string; amount: number; pct: number }>;
  sales: {
    invoices: number; averageCheck: number; totalQty: number;
    byCategory: Array<{ name: string; revenue: number; qty: number }>;
    topCustomers: Array<{ id: string; name: string; revenue: number; invoices: number; outstanding: number }>;
    topProducts: Array<{ id: string; name: string; sku: string; revenue: number; qty: number; unit: string }>;
  };
  recent: Array<{ id: string; number: string; date: string; description: string; amount: number; sourceType: string | null }>;
  approvals: { count: number; items: Array<{ id: string; number: string; title: string; amount: number; type: string; requestedAt: string }> };
  upcomingPayments: Array<{ id: string; type: string; title: string; date: string; amount: number; days: number }>;
  overdueInvoices: { count: number; total: number; items: Array<{ id: string; number: string; counterparty: string; dueDate: string; days: number; outstanding: number }> };
  arAging: { total: number; current: number; d30: number; d60: number; d90: number; dso: number };
  apAging: { total: number; current: number; d30: number; d60: number; d90: number };
  lowStock: Array<{ id: string; sku: string; name: string; qty: number; minStock: number; unit: string }>;
  checks: { profitIdentity: boolean; balanceSheetBalanced: boolean; balanceDifference: number };
  /** The same figures for the comparison period (balances as of `period.prevTo`). */
  prevKpis: {
    revenue: number; expenses: number; grossProfit: number; netProfit: number;
    cash: number; bank: number; receivable: number; payable: number; inventory: number; tax: number;
  };
  /** Per-bucket values behind every KPI card; the last point equals the KPI. */
  spark: {
    buckets: PeriodBucket[];
    revenue: number[]; expenses: number[]; grossProfit: number[]; netProfit: number[];
    cash: number[]; receivable: number[]; payable: number[]; inventory: number[]; tax: number[];
  };
  /** No posted entry at all in the company / in the selected period. */
  hasData: boolean;
  periodEmpty: boolean;
  /** Stock items at or below their minimum, and the number of items that have a minimum at all. */
  lowStockCount: number;
  stockSkuCount: number;
  /** Share of tracked stock items at or below their minimum (0..1). */
  lowStockShare: number;
  /** Unpaid tax periods whose due date has passed. */
  taxOverdue: { count: number; total: number };
}

export function dashboard(db: DB, companyId: string, periodKey: string, from?: string, to?: string, granularity?: 'day' | 'week' | 'month'): DashboardData {
  const today = todayISO();
  const period = resolvePeriod(periodKey, today, from, to);
  const pnl = profitAndLoss(db, companyId, period.from, period.to);
  const prev = profitAndLoss(db, companyId, period.prevFrom, period.prevTo);

  const revenue = round2(pnl.salesRevenue + pnl.otherIncome + pnl.financialIncome);
  const prevRevenue = round2(prev.salesRevenue + prev.otherIncome + prev.financialIncome);
  const expenses = round2(pnl.cogs + pnl.operatingExpenses + pnl.financialExpense + pnl.otherExpense + pnl.incomeTax);
  const prevExpenses = round2(prev.cogs + prev.operatingExpenses + prev.financialExpense + prev.otherExpense + prev.incomeTax);

  const asOf = period.to;
  // cash, bank, tax, inventory and the balance-sheet check all come from one pass over the ledger
  const snapshot = ledgerSnapshot(db, companyId, asOf);
  const balances = snapshot.byCode;
  const cash = balances.get('3000') ?? 0;
  const bank = round2((balances.get('3100') ?? 0) + (balances.get('3200') ?? 0) + (balances.get('3300') ?? 0));
  const arRows = outstandingAsOf(db, companyId, 'sales', asOf);
  const apRows = outstandingAsOf(db, companyId, 'purchase', asOf);
  const receivable = sum2(arRows.map((r) => r.outstanding));
  const payable = sum2(apRows.map((r) => r.outstanding));
  let inventory = 0;
  for (const r of snapshot.rows) {
    if (r.type === 'asset' && (r.subtype === 'inventory' || r.subtype === 'wip')) inventory = round2(inventory + r.raw);
  }
  let tax = 0;
  for (const code of TAX_CODES) {
    const bal = balances.get(code) ?? 0;
    if (bal < 0) tax = round2(tax - bal);
  }

  // ── Time series from the ledger (aggregated in SQL) ──
  const series = financialSeries(db, companyId, period.from, period.to, granularity);

  // ── Monthly comparison (trailing 12 months ending at the period end) ──
  const monthsFrom = addMonths(startOfMonth(asOf), -11);
  const monthlySeries = financialSeries(db, companyId, monthsFrom, asOf, 'month').points;
  const monthlyMap = new Map<string, { revenue: number; expenses: number }>();
  for (const m of eachMonth(monthsFrom, asOf)) monthlyMap.set(m, { revenue: 0, expenses: 0 });
  for (const p of monthlySeries) {
    const cur = monthlyMap.get(p.key);
    if (cur) monthlyMap.set(p.key, { revenue: p.revenue, expenses: p.expenses });
  }
  const monthly = [...monthlyMap.entries()].map(([month, p]) => ({
    month,
    label: month,
    revenue: p.revenue,
    expenses: p.expenses,
    netProfit: round2(p.revenue - p.expenses),
    inRange: month >= period.from.slice(0, 7) && month <= period.to.slice(0, 7),
  }));

  // ── Expense breakdown ──
  const expGroups: Record<string, { label: string; amount: number }> = {
    cogs: { label: 'Sotilgan mahsulot tannarxi', amount: 0 },
    production_overhead: { label: 'Ishlab chiqarish xarajatlari', amount: 0 },
    admin: { label: 'Ma’muriy xarajatlar', amount: 0 },
    selling: { label: 'Sotuv xarajatlari', amount: 0 },
    other_expense: { label: 'Boshqa xarajatlar', amount: 0 },
    financial: { label: 'Moliyaviy xarajatlar', amount: 0 },
    income_tax: { label: 'Foyda solig‘i', amount: 0 },
  };
  const expenseRows = db
    .prepare(
      `SELECT a.subtype, COALESCE(SUM(jl.debit - jl.credit), 0) AS amount
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense'
       GROUP BY a.subtype`,
    )
    .all(companyId, period.from, period.to) as Array<{ subtype: string | null; amount: number }>;
  for (const r of expenseRows) {
    const g = expGroups[r.subtype ?? 'other_expense'] ?? expGroups.other_expense;
    g.amount = round2(r.amount);
  }
  const expenseBreakdown = Object.entries(expGroups)
    .map(([key, g]) => ({ key, label: g.label, amount: g.amount, pct: expenses > 0 ? round2((g.amount / expenses) * 100) : 0 }))
    .filter((g) => Math.abs(g.amount) > 0.01)
    .sort((a, b) => b.amount - a.amount);

  // ── Sales analytics ──
  const salesRows = db
    .prepare(
      `SELECT il.product_id, il.qty, il.line_total, il.cost_amount, p.name AS product_name, p.sku, p.unit,
              COALESCE(pc.name, 'Boshqa') AS category_name, i.id AS invoice_id, i.counterparty_id
       FROM invoice_lines il
       JOIN invoices i ON i.id = il.invoice_id
       JOIN products p ON p.id = il.product_id
       LEFT JOIN product_categories pc ON pc.id = p.category_id
       WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?`,
    )
    .all(companyId, period.from, period.to) as Array<{
    product_id: string; qty: number; line_total: number; cost_amount: number; product_name: string; sku: string; unit: string;
    category_name: string; invoice_id: string; counterparty_id: string;
  }>;

  const byCategory = new Map<string, { name: string; revenue: number; qty: number }>();
  const byProduct = new Map<string, { id: string; name: string; sku: string; unit: string; revenue: number; qty: number; cost: number }>();
  const byCustomer = new Map<string, { id: string; revenue: number; invoices: Set<string> }>();
  const invoiceIds = new Set<string>();
  for (const s of salesRows) {
    invoiceIds.add(s.invoice_id);
    const c = byCategory.get(s.category_name) ?? { name: s.category_name, revenue: 0, qty: 0 };
    c.revenue = round2(c.revenue + s.line_total);
    c.qty = round2(c.qty + s.qty);
    byCategory.set(s.category_name, c);
    const p = byProduct.get(s.product_id) ?? { id: s.product_id, name: s.product_name, sku: s.sku, unit: s.unit, revenue: 0, qty: 0, cost: 0 };
    p.revenue = round2(p.revenue + s.line_total);
    p.qty = round2(p.qty + s.qty);
    p.cost = round2(p.cost + s.cost_amount);
    byProduct.set(s.product_id, p);
    const cu = byCustomer.get(s.counterparty_id) ?? { id: s.counterparty_id, revenue: 0, invoices: new Set<string>() };
    cu.revenue = round2(cu.revenue + s.line_total);
    cu.invoices.add(s.invoice_id);
    byCustomer.set(s.counterparty_id, cu);
  }
  const outstandingByCustomer = new Map<string, number>();
  for (const r of arRows) outstandingByCustomer.set(r.counterparty_id, round2((outstandingByCustomer.get(r.counterparty_id) ?? 0) + r.outstanding));
  const customerNames = new Map<string, string>();
  for (const r of arRows) customerNames.set(r.counterparty_id, r.counterparty_name);
  const unnamed = [...byCustomer.keys()].filter((id) => !customerNames.has(id));
  if (unnamed.length) {
    const rowsIn = db
      .prepare(`SELECT id, name FROM customers WHERE company_id=? AND id IN (${unnamed.map(() => '?').join(',')})`)
      .all(companyId, ...unnamed) as Array<{ id: string; name: string }>;
    for (const c of rowsIn) customerNames.set(c.id, c.name);
  }

  const salesRevenue = sum2(salesRows.map((s) => s.line_total));
  const sales = {
    invoices: invoiceIds.size,
    averageCheck: invoiceIds.size ? round2(salesRevenue / invoiceIds.size) : 0,
    totalQty: round2(salesRows.reduce((a, s) => a + s.qty, 0)),
    byCategory: [...byCategory.values()].sort((a, b) => b.revenue - a.revenue),
    topCustomers: [...byCustomer.values()]
      .map((c) => ({ id: c.id, name: customerNames.get(c.id) ?? '—', revenue: c.revenue, invoices: c.invoices.size, outstanding: outstandingByCustomer.get(c.id) ?? 0 }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8),
    topProducts: [...byProduct.values()]
      .map((p) => ({ id: p.id, name: p.name, sku: p.sku, unit: p.unit, revenue: p.revenue, qty: p.qty }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8),
  };

  // ── Recent transactions ──
  const recent = db
    .prepare(
      `SELECT j.id, j.number, j.date, j.description, j.source_type, j.total_debit AS amount
       FROM journal_entries j
       WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ?
       ORDER BY j.date DESC, j.created_at DESC LIMIT 10`,
    )
    .all(companyId, period.from, period.to) as Array<{ id: string; number: string; date: string; description: string; source_type: string | null; amount: number }>;

  // ── Approvals ──
  const approvalItems = db
    .prepare("SELECT id, number, title, amount, type, requested_at FROM approvals WHERE company_id=? AND status='pending' ORDER BY requested_at DESC LIMIT 6")
    .all(companyId) as Array<{ id: string; number: string; title: string; amount: number; type: string; requested_at: string }>;
  const approvalCount = (db.prepare("SELECT COUNT(*) AS c FROM approvals WHERE company_id=? AND status='pending'").get(companyId) as { c: number }).c;

  // ── Overdue invoices (as of the period end) ──
  const overdueRows = arRows
    .filter((r) => r.outstanding > 0.01 && r.due_date < asOf)
    .sort((a, b) => b.outstanding - a.outstanding);
  const overdueInvoices = {
    count: overdueRows.length,
    total: sum2(overdueRows.map((r) => r.outstanding)),
    items: overdueRows.slice(0, 8).map((r) => ({
      id: r.id, number: r.number, counterparty: r.counterparty_name, dueDate: r.due_date,
      days: diffDays(r.due_date, asOf), outstanding: r.outstanding,
    })),
  };

  // ── Upcoming payments (30 days after the period end) ──
  const upcomingPayments = apRows
    .filter((r) => r.outstanding > 0.01 && r.due_date >= asOf && r.due_date <= addDays(asOf, 30))
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 8)
    .map((r) => ({ id: r.id, type: 'supplier', title: `${r.number} — ${r.counterparty_name}`, date: r.due_date, amount: r.outstanding, days: diffDays(asOf, r.due_date) }));

  const arAgingBuckets = agingBuckets(arRows, asOf);
  const daysInPeriod = Math.max(1, diffDays(period.from, period.to) + 1);
  const dso = salesRevenue > 0 ? Math.round((receivable / salesRevenue) * daysInPeriod) : 0;

  const bs = balanceSheetFromSnapshot(snapshot);
  const lowStockAll = lowStockProducts(db, companyId);
  const lowStock = lowStockAll.slice(0, 8).map((p) => ({ id: p.id, sku: p.sku, name: p.name, qty: p.qty, minStock: p.min_stock, unit: p.unit }));

  // ── Comparison period: balance-sheet figures one period earlier ──
  // The snapshot is as of `period.to`, so the movement after `prevTo` is subtracted from it.
  const prevMoves = db
    .prepare(
      `SELECT a.code AS code, a.type AS type, a.subtype AS subtype, SUM(jl.debit - jl.credit) AS delta
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.date > ? AND j.date <= ?
         AND ((a.type='asset' AND a.subtype IN ('cash','bank')) OR (a.type='asset' AND a.subtype IN ('inventory','wip')) OR a.code IN (${TAX_CODES.map(() => '?').join(',')}))
       GROUP BY a.code`,
    )
    .all(companyId, period.prevTo, period.to, ...TAX_CODES) as Array<{ code: string; type: string; subtype: string | null; delta: number }>;
  let prevCash = 0;
  let prevBank = 0;
  let prevInventory = 0;
  let prevTax = 0;
  for (const r of prevMoves) {
    const kind = balanceKind(r.type, r.subtype, r.code);
    const before = round2((balances.get(r.code) ?? 0) - r.delta);
    if (kind === 'cash') {
      if (r.code === '3000') prevCash = round2(prevCash + before);
      else prevBank = round2(prevBank + before);
    } else if (kind === 'inventory') prevInventory = round2(prevInventory + before);
    else if (before < 0) prevTax = round2(prevTax - before);
  }
  const prevReceivable = sum2(outstandingAsOf(db, companyId, 'sales', period.prevTo).map((r) => r.outstanding));
  const prevPayable = sum2(outstandingAsOf(db, companyId, 'purchase', period.prevTo).map((r) => r.outstanding));

  // ── Sparklines: one value per bucket, real figures only ──
  const buckets = periodBuckets(period.from, period.to, series.granularity);
  const pointByKey = new Map(series.points.map((p) => [p.key, p]));
  const flow = buckets.map((b) => pointByKey.get(b.key));
  const ledgerSeries = ledgerBalanceSeries(db, companyId, period.from, period.to, buckets, snapshot);
  const receivableSeries = subledgerSeries(db, companyId, 'sales', period.from, period.to, buckets);
  const payableSeries = subledgerSeries(db, companyId, 'purchase', period.from, period.to, buckets);
  // the last bucket ends on `period.to`, so pin it to the headline figure (removes cent-level drift)
  const last = buckets.length - 1;
  if (last >= 0) {
    ledgerSeries.cash[last] = round2(cash + bank);
    ledgerSeries.inventory[last] = inventory;
    ledgerSeries.tax[last] = tax;
    receivableSeries[last] = receivable;
    payableSeries[last] = payable;
  }

  const hasData = Boolean(db.prepare("SELECT 1 FROM journal_entries WHERE company_id=? AND status='posted' LIMIT 1").get(companyId));
  const periodEmpty = !db.prepare("SELECT 1 FROM journal_entries WHERE company_id=? AND status='posted' AND date BETWEEN ? AND ? LIMIT 1").get(companyId, period.from, period.to);
  const trackedSkus = (db.prepare("SELECT COUNT(*) AS c FROM products WHERE company_id=? AND is_active=1 AND type != 'service' AND min_stock > 0").get(companyId) as { c: number }).c;
  const taxOverdue = db
    .prepare("SELECT COUNT(*) AS c, COALESCE(SUM(tax_amount - paid_amount), 0) AS total FROM tax_periods WHERE company_id=? AND status != 'paid' AND due_date < ? AND tax_amount - paid_amount > 0.01")
    .get(companyId, asOf) as { c: number; total: number };

  return {
    period,
    kpis: {
      revenue,
      revenueGrowth: growth(revenue, prevRevenue),
      expenses,
      expensesGrowth: growth(expenses, prevExpenses),
      grossProfit: pnl.grossProfit,
      grossProfitGrowth: growth(pnl.grossProfit, prev.grossProfit),
      netProfit: pnl.netProfit,
      netProfitGrowth: growth(pnl.netProfit, prev.netProfit),
      profitMargin: revenue > 0 ? round2((pnl.netProfit / revenue) * 100) : 0,
      marginChange: round2((revenue > 0 ? (pnl.netProfit / revenue) * 100 : 0) - (prevRevenue > 0 ? (prev.netProfit / prevRevenue) * 100 : 0)),
      cash,
      bank,
      receivable,
      payable,
      inventory,
      tax,
      monthlyGrowth: growth(revenue, prevRevenue),
    },
    pnl,
    prevPnl: prev,
    series,
    monthly,
    expenseBreakdown,
    sales,
    recent: recent.map((r) => ({ id: r.id, number: r.number, date: r.date, description: r.description, amount: r.amount, sourceType: r.source_type })),
    approvals: { count: approvalCount, items: approvalItems.map((r) => ({ ...r, requestedAt: r.requested_at })) },
    upcomingPayments,
    overdueInvoices,
    arAging: { total: receivable, ...arAgingBuckets, dso },
    apAging: { total: payable, ...agingBuckets(apRows, asOf) },
    lowStock,
    checks: {
      profitIdentity: Math.abs(revenue - expenses - pnl.netProfit) < 0.02,
      balanceSheetBalanced: bs.isBalanced,
      balanceDifference: bs.difference,
    },
    prevKpis: {
      revenue: prevRevenue,
      expenses: prevExpenses,
      grossProfit: prev.grossProfit,
      netProfit: prev.netProfit,
      cash: prevCash,
      bank: prevBank,
      receivable: prevReceivable,
      payable: prevPayable,
      inventory: prevInventory,
      tax: prevTax,
    },
    spark: {
      buckets,
      revenue: flow.map((p) => p?.revenue ?? 0),
      expenses: flow.map((p) => p?.expenses ?? 0),
      grossProfit: flow.map((p) => p?.grossProfit ?? 0),
      netProfit: flow.map((p) => p?.netProfit ?? 0),
      cash: ledgerSeries.cash,
      receivable: receivableSeries,
      payable: payableSeries,
      inventory: ledgerSeries.inventory,
      tax: ledgerSeries.tax,
    },
    hasData,
    periodEmpty,
    lowStockCount: lowStockAll.length,
    stockSkuCount: trackedSkus,
    lowStockShare: trackedSkus > 0 ? lowStockAll.length / trackedSkus : 0,
    taxOverdue: { count: taxOverdue.c, total: round2(taxOverdue.total) },
  };
}

/* ───────────────────────── Business intelligence ───────────────────────── */

export function businessAnalytics(db: DB, companyId: string, periodKey: string, from?: string, to?: string) {
  const today = todayISO();
  const period = resolvePeriod(periodKey, today, from, to);
  const asOf = period.to;
  const pnl = profitAndLoss(db, companyId, period.from, period.to);
  const prev = profitAndLoss(db, companyId, period.prevFrom, period.prevTo);
  const snapshot = ledgerSnapshot(db, companyId, asOf);
  const bs = balanceSheetFromSnapshot(snapshot);
  const days = Math.max(1, diffDays(period.from, period.to) + 1);
  const prevDays = Math.max(1, diffDays(period.prevFrom, period.prevTo) + 1);

  // Monthly trend (trailing 12 months), aggregated in SQL
  const monthsFrom = addMonths(startOfMonth(asOf), -11);
  const trendPoints = new Map(financialSeries(db, companyId, monthsFrom, asOf, 'month').points.map((p) => [p.key, p]));
  const trend = eachMonth(monthsFrom, asOf).map((month) => {
    const p = trendPoints.get(month);
    const revenue = p?.revenue ?? 0;
    const cogs = p?.cogs ?? 0;
    const expenses = p?.expenses ?? 0;
    const cashIn = p?.cashIn ?? 0;
    const cashOut = p?.cashOut ?? 0;
    return {
      month,
      revenue,
      cogs,
      expenses,
      grossProfit: round2(revenue - cogs),
      netProfit: round2(revenue - expenses),
      grossMargin: revenue > 0 ? round2(((revenue - cogs) / revenue) * 100) : 0,
      netMargin: revenue > 0 ? round2(((revenue - expenses) / revenue) * 100) : 0,
      cashIn,
      cashOut,
      netCash: round2(cashIn - cashOut),
    };
  });

  // Sales lines for the period
  const salesLines = db
    .prepare(
      `SELECT il.product_id, il.qty, il.line_total, il.cost_amount, il.discount_pct, p.name AS product_name, p.sku, p.unit,
              COALESCE(pc.name, 'Boshqa') AS category_name, i.id AS invoice_id, i.counterparty_id, i.date
       FROM invoice_lines il
       JOIN invoices i ON i.id = il.invoice_id
       JOIN products p ON p.id = il.product_id
       LEFT JOIN product_categories pc ON pc.id = p.category_id
       WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?`,
    )
    .all(companyId, period.from, period.to) as Array<{
    product_id: string; qty: number; line_total: number; cost_amount: number; discount_pct: number; product_name: string; sku: string;
    unit: string; category_name: string; invoice_id: string; counterparty_id: string; date: string;
  }>;

  const productMap = new Map<string, { id: string; name: string; sku: string; unit: string; category: string; revenue: number; cost: number; qty: number }>();
  const customerMap = new Map<string, { id: string; revenue: number; cost: number; invoices: Set<string>; qty: number }>();
  for (const s of salesLines) {
    const p = productMap.get(s.product_id) ?? { id: s.product_id, name: s.product_name, sku: s.sku, unit: s.unit, category: s.category_name, revenue: 0, cost: 0, qty: 0 };
    p.revenue = round2(p.revenue + s.line_total);
    p.cost = round2(p.cost + s.cost_amount);
    p.qty = round2(p.qty + s.qty);
    productMap.set(s.product_id, p);
    const c = customerMap.get(s.counterparty_id) ?? { id: s.counterparty_id, revenue: 0, cost: 0, invoices: new Set<string>(), qty: 0 };
    c.revenue = round2(c.revenue + s.line_total);
    c.cost = round2(c.cost + s.cost_amount);
    c.qty = round2(c.qty + s.qty);
    c.invoices.add(s.invoice_id);
    customerMap.set(s.counterparty_id, c);
  }

  const arRows = outstandingAsOf(db, companyId, 'sales', asOf);
  const apRows = outstandingAsOf(db, companyId, 'purchase', asOf);
  const arByCustomer = new Map<string, { outstanding: number; overdue: number; oldest: number }>();
  for (const r of arRows) {
    const cur = arByCustomer.get(r.counterparty_id) ?? { outstanding: 0, overdue: 0, oldest: 0 };
    if (r.outstanding > 0.01) {
      cur.outstanding = round2(cur.outstanding + r.outstanding);
      const d = diffDays(r.due_date, asOf);
      if (d > 0) {
        cur.overdue = round2(cur.overdue + r.outstanding);
        cur.oldest = Math.max(cur.oldest, d);
      }
    }
    arByCustomer.set(r.counterparty_id, cur);
  }
  const customerNames = new Map<string, string>();
  for (const r of arRows) customerNames.set(r.counterparty_id, r.counterparty_name);

  const unnamed = [...customerMap.keys()].filter((id) => !customerNames.has(id));
  if (unnamed.length) {
    const rowsIn = db
      .prepare(`SELECT id, name FROM customers WHERE company_id=? AND id IN (${unnamed.map(() => '?').join(',')})`)
      .all(companyId, ...unnamed) as Array<{ id: string; name: string }>;
    for (const c of rowsIn) customerNames.set(c.id, c.name);
  }

  const customers = [...customerMap.values()]
    .map((c) => {
      const debt = arByCustomer.get(c.id) ?? { outstanding: 0, overdue: 0, oldest: 0 };
      return {
        id: c.id,
        name: customerNames.get(c.id) ?? '—',
        revenue: c.revenue,
        cost: c.cost,
        profit: round2(c.revenue - c.cost),
        margin: c.revenue > 0 ? round2(((c.revenue - c.cost) / c.revenue) * 100) : 0,
        invoices: c.invoices.size,
        avgCheck: c.invoices.size ? round2(c.revenue / c.invoices.size) : 0,
        outstanding: debt.outstanding,
        overdue: debt.overdue,
        oldestDays: debt.oldest,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const products = [...productMap.values()]
    .map((p) => ({
      ...p,
      profit: round2(p.revenue - p.cost),
      margin: p.revenue > 0 ? round2(((p.revenue - p.cost) / p.revenue) * 100) : 0,
      unitCost: p.qty > 0 ? round2(p.cost / p.qty) : 0,
      avgPrice: p.qty > 0 ? round2(p.revenue / p.qty) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Expenses by account (period vs previous)
  const expenseRows = (f: string, t: string) =>
    db
      .prepare(
        `SELECT a.id, a.code, a.name, a.subtype, COALESCE(SUM(jl.debit - jl.credit), 0) AS amount
         FROM journal_entries j
         CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense'
         GROUP BY a.id HAVING ABS(SUM(jl.debit - jl.credit)) > 0.01 ORDER BY amount DESC`,
      )
      .all(companyId, f, t) as Array<{ id: string; code: string; name: string; subtype: string | null; amount: number }>;
  const expCur = expenseRows(period.from, period.to);
  const expPrev = new Map(expenseRows(period.prevFrom, period.prevTo).map((r) => [r.id, r.amount]));
  const expenses = expCur.map((r) => ({
    ...r,
    previous: expPrev.get(r.id) ?? 0,
    change: growth(r.amount, expPrev.get(r.id) ?? 0),
    changeAmount: round2(r.amount - (expPrev.get(r.id) ?? 0)),
  }));

  const topExpenseEntries = db
    .prepare(
      `SELECT j.id, j.number, j.date, j.description, jl.debit - jl.credit AS amount, a.code, a.name
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense' AND a.subtype != 'cogs'
       ORDER BY amount DESC LIMIT 10`,
    )
    .all(companyId, period.from, period.to);

  // Inventory analytics
  const inventoryValue = inventoryValueFromLedger(db, companyId, asOf);
  const prevInventory = inventoryValueFromLedger(db, companyId, period.prevTo);
  const avgInventory = round2((inventoryValue + prevInventory) / 2);
  const inventoryByWarehouse = db
    .prepare(
      `SELECT w.name, ROUND(COALESCE(SUM(sb.qty * p.cost_price), 0), 2) AS value, ROUND(COALESCE(SUM(sb.qty), 0), 2) AS qty
       FROM warehouses w
       LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id AND sb.company_id = w.company_id
       LEFT JOIN products p ON p.id = sb.product_id
       WHERE w.company_id=? GROUP BY w.id ORDER BY value DESC`,
    )
    .all(companyId) as Array<{ name: string; value: number; qty: number }>;
  const slowMovers = db
    .prepare(
      `SELECT p.id, p.name, p.sku, p.unit, ROUND(COALESCE(SUM(sb.qty), 0), 2) AS qty, ROUND(COALESCE(SUM(sb.qty), 0) * p.cost_price, 2) AS value,
              (SELECT MAX(sm.date) FROM stock_movements sm WHERE sm.company_id = p.company_id AND sm.product_id = p.id) AS last_move
       FROM products p LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.company_id = p.company_id
       WHERE p.company_id=? AND p.type != 'service' AND p.is_active = 1
       GROUP BY p.id HAVING qty > 0 ORDER BY last_move ASC LIMIT 10`,
    )
    .all(companyId) as Array<{ id: string; name: string; sku: string; unit: string; qty: number; value: number; last_move: string | null }>;

  // Ratios
  const sectionTotal = (sections: Array<{ key: string; total: number }>, keys: string[]) =>
    sum2(sections.filter((s) => keys.includes(s.key)).map((s) => s.total));
  const currentAssets = sectionTotal(bs.assets, ['inventory', 'receivable', 'tax_asset', 'cash', 'other_asset']);
  const inventorySection = sectionTotal(bs.assets, ['inventory']);
  const currentLiabilities = sectionTotal(bs.liabilities, ['payable', 'tax', 'payroll', 'other_liability']);
  const totalAssets = bs.totalAssets;
  const totalLiabilities = bs.totalLiabilities;
  const totalEquity = bs.totalEquity;
  const cashTotal = sectionTotal(bs.assets, ['cash']);
  const receivable = sum2(arRows.map((r) => r.outstanding));
  const payable = sum2(apRows.map((r) => r.outstanding));
  const salesRevenue = sum2(salesLines.map((s) => s.line_total));
  const ratios = {
    currentRatio: currentLiabilities > 0 ? round2(currentAssets / currentLiabilities) : null,
    quickRatio: currentLiabilities > 0 ? round2((currentAssets - inventorySection) / currentLiabilities) : null,
    cashRatio: currentLiabilities > 0 ? round2(cashTotal / currentLiabilities) : null,
    debtToEquity: totalEquity > 0 ? round2(totalLiabilities / totalEquity) : null,
    roa: totalAssets > 0 ? round2((pnl.netProfit / totalAssets) * 100 * (365 / days)) : null,
    roe: totalEquity > 0 ? round2((pnl.netProfit / totalEquity) * 100 * (365 / days)) : null,
    grossMargin: pnl.grossMargin,
    netMargin: pnl.netMargin,
    inventoryTurnover: avgInventory > 0 ? round2((pnl.cogs / avgInventory) * (365 / days)) : null,
    daysInventory: avgInventory > 0 && pnl.cogs > 0 ? Math.round((avgInventory / pnl.cogs) * days) : null,
    dso: salesRevenue > 0 ? Math.round((receivable / salesRevenue) * days) : null,
    dpo: pnl.cogs > 0 ? Math.round((payable / pnl.cogs) * days) : null,
    ccc: null as number | null,
  };
  ratios.ccc = ratios.daysInventory !== null && ratios.dso !== null && ratios.dpo !== null ? ratios.daysInventory + ratios.dso - ratios.dpo : null;

  const revenue = round2(pnl.salesRevenue + pnl.otherIncome + pnl.financialIncome);
  const prevRevenue = round2(prev.salesRevenue + prev.otherIncome + prev.financialIncome);
  const totalExpenses = round2(pnl.cogs + pnl.operatingExpenses + pnl.financialExpense + pnl.otherExpense + pnl.incomeTax);
  const prevTotalExpenses = round2(prev.cogs + prev.operatingExpenses + prev.financialExpense + prev.otherExpense + prev.incomeTax);

  return {
    period,
    summary: {
      revenue, prevRevenue, revenueGrowth: growth(revenue, prevRevenue),
      expenses: totalExpenses, prevExpenses: prevTotalExpenses, expensesGrowth: growth(totalExpenses, prevTotalExpenses),
      grossProfit: pnl.grossProfit, prevGrossProfit: prev.grossProfit, grossProfitGrowth: growth(pnl.grossProfit, prev.grossProfit),
      netProfit: pnl.netProfit, prevNetProfit: prev.netProfit, netProfitGrowth: growth(pnl.netProfit, prev.netProfit),
      grossMargin: pnl.grossMargin, prevGrossMargin: prev.grossMargin,
      netMargin: pnl.netMargin, prevNetMargin: prev.netMargin,
      cash: cashTotal, receivable, payable, inventory: inventoryValue, tax: taxObligations(snapshot.byCode),
      totalAssets, totalLiabilities, totalEquity,
      salesInvoices: new Set(salesLines.map((s) => s.invoice_id)).size,
      avgCheck: new Set(salesLines.map((s) => s.invoice_id)).size ? round2(salesRevenue / new Set(salesLines.map((s) => s.invoice_id)).size) : 0,
    },
    trend,
    customers,
    products,
    expenses,
    topExpenseEntries,
    arAging: { total: receivable, ...agingBuckets(arRows, asOf) },
    apAging: { total: payable, ...agingBuckets(apRows, asOf) },
    inventory: {
      value: inventoryValue,
      prevValue: prevInventory,
      avg: avgInventory,
      byWarehouse: inventoryByWarehouse,
      slowMovers,
      lowStock: lowStockProducts(db, companyId),
    },
    ratios,
    balanceSheet: { totalAssets, totalLiabilities, totalEquity, isBalanced: bs.isBalanced, difference: bs.difference },
    days,
    prevDays,
  };
}
