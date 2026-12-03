import type { DB } from '@/lib/db';
import { addDays, addMonths, diffDays, eachMonth, endOfMonth, isValidDate, startOfMonth, startOfQuarter, startOfWeek, startOfYear, todayISO } from '@/lib/core/dates';
import { growth, round2, sum2 } from '@/lib/core/money';
import { unprocessable } from '@/lib/core/errors';
import { accountBalance, accountByCode } from '@/lib/accounting/engine';
import { balanceSheet, profitAndLoss } from '@/lib/accounting/reports';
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

interface LedgerRow {
  entry_id: string;
  date: string;
  number: string;
  description: string;
  source_type: string | null;
  source_id: string | null;
  is_closing: number;
  account_id: string;
  code: string;
  name: string;
  type: string;
  subtype: string | null;
  debit: number;
  credit: number;
}

function loadLedger(db: DB, companyId: string, from: string, to: string): LedgerRow[] {
  return db
    .prepare(
      `SELECT j.id AS entry_id, j.date, j.number, j.description, j.source_type, j.source_id, j.is_closing,
              a.id AS account_id, a.code, a.name, a.type, a.subtype, jl.debit, jl.credit
       FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?`,
    )
    .all(companyId, from, to) as LedgerRow[];
}

function bucketOf(date: string, gran: 'day' | 'week' | 'month'): string {
  if (gran === 'day') return date;
  if (gran === 'month') return date.slice(0, 7);
  return startOfWeek(date);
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
export function financialSeries(
  db: DB,
  companyId: string,
  from: string,
  to: string,
  granularity?: 'day' | 'week' | 'month',
): { granularity: 'day' | 'week' | 'month'; points: SeriesPoint[] } {
  const rows = loadLedger(db, companyId, from, to);
  const gran = granularity ?? pickGranularity(from, to);
  const points = new Map<string, { revenue: number; cogs: number; expenses: number; cashIn: number; cashOut: number }>();
  const ensure = (k: string) => {
    let p = points.get(k);
    if (!p) {
      p = { revenue: 0, cogs: 0, expenses: 0, cashIn: 0, cashOut: 0 };
      points.set(k, p);
    }
    return p;
  };

  // cash lines grouped by entry to exclude internal transfers
  const entryCash = new Map<string, { cash: number; nonCash: number }>();
  for (const r of rows) {
    const isCash = r.type === 'asset' && (r.subtype === 'cash' || r.subtype === 'bank');
    const cur = entryCash.get(r.entry_id) ?? { cash: 0, nonCash: 0 };
    if (isCash) cur.cash++;
    else cur.nonCash++;
    entryCash.set(r.entry_id, cur);

    if (r.is_closing) continue;
    const p = ensure(bucketOf(r.date, gran));
    if (r.type === 'revenue') p.revenue = round2(p.revenue + r.credit - r.debit);
    else if (r.type === 'expense') {
      p.expenses = round2(p.expenses + r.debit - r.credit);
      if (r.subtype === 'cogs') p.cogs = round2(p.cogs + r.debit - r.credit);
    }
  }
  for (const r of rows) {
    const isCash = r.type === 'asset' && (r.subtype === 'cash' || r.subtype === 'bank');
    if (!isCash) continue;
    const info = entryCash.get(r.entry_id);
    if (info && info.nonCash === 0) continue; // internal transfer
    const p = ensure(bucketOf(r.date, gran));
    if (r.debit > 0) p.cashIn = round2(p.cashIn + r.debit);
    if (r.credit > 0) p.cashOut = round2(p.cashOut + r.credit);
  }
  const seriesPoints: SeriesPoint[] = [...points.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, p]) => ({
      key,
      label: gran === 'month' ? key : gran === 'week' ? key.slice(5) : key.slice(5).replace('-', '.'),
      revenue: p.revenue,
      expenses: p.expenses,
      grossProfit: round2(p.revenue - p.cogs),
      netProfit: round2(p.revenue - p.expenses),
      cashIn: p.cashIn,
      cashOut: p.cashOut,
    }));
  return { granularity: gran, points: seriesPoints };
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

function taxObligations(db: DB, companyId: string, asOf: string): number {
  const codes = ['4410', '5110', '5120', '5130', '5140'];
  let total = 0;
  for (const code of codes) {
    const acc = accountByCode(db, companyId, code);
    const bal = accountBalance(db, companyId, acc.id, asOf); // debit − credit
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
  const cash = accountBalance(db, companyId, accountByCode(db, companyId, '3000').id, asOf);
  const bank = round2(
    accountBalance(db, companyId, accountByCode(db, companyId, '3100').id, asOf) +
      accountBalance(db, companyId, accountByCode(db, companyId, '3200').id, asOf) +
      accountBalance(db, companyId, accountByCode(db, companyId, '3300').id, asOf),
  );
  const arRows = outstandingAsOf(db, companyId, 'sales', asOf);
  const apRows = outstandingAsOf(db, companyId, 'purchase', asOf);
  const receivable = sum2(arRows.map((r) => r.outstanding));
  const payable = sum2(apRows.map((r) => r.outstanding));
  const inventory = inventoryValueFromLedger(db, companyId, asOf);
  const tax = taxObligations(db, companyId, asOf);

  // ── Time series from the ledger ──
  const series = financialSeries(db, companyId, period.from, period.to, granularity);

  // the period's ledger rows drive the expense structure below
  const rows = loadLedger(db, companyId, period.from, period.to);

  // ── Monthly comparison (trailing 12 months ending at the period end) ──
  const monthsFrom = addMonths(startOfMonth(asOf), -11);
  const monthlyRows = loadLedger(db, companyId, monthsFrom, asOf);
  const monthlyMap = new Map<string, { revenue: number; expenses: number }>();
  for (const m of eachMonth(monthsFrom, asOf)) monthlyMap.set(m, { revenue: 0, expenses: 0 });
  for (const r of monthlyRows) {
    if (r.is_closing) continue;
    const p = monthlyMap.get(r.date.slice(0, 7));
    if (!p) continue;
    if (r.type === 'revenue') p.revenue = round2(p.revenue + r.credit - r.debit);
    else if (r.type === 'expense') p.expenses = round2(p.expenses + r.debit - r.credit);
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
  for (const r of rows) {
    if (r.is_closing || r.type !== 'expense') continue;
    const g = expGroups[r.subtype ?? 'other_expense'] ?? expGroups.other_expense;
    g.amount = round2(g.amount + r.debit - r.credit);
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
  for (const id of byCustomer.keys()) {
    if (!customerNames.has(id)) {
      const c = db.prepare('SELECT name FROM customers WHERE id=?').get(id) as { name: string } | undefined;
      if (c) customerNames.set(id, c.name);
    }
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

  const bs = balanceSheet(db, companyId, asOf);
  const lowStock = lowStockProducts(db, companyId).slice(0, 8).map((p) => ({ id: p.id, sku: p.sku, name: p.name, qty: p.qty, minStock: p.min_stock, unit: p.unit }));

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
  };
}

/* ───────────────────────── Business intelligence ───────────────────────── */

export function businessAnalytics(db: DB, companyId: string, periodKey: string, from?: string, to?: string) {
  const today = todayISO();
  const period = resolvePeriod(periodKey, today, from, to);
  const asOf = period.to;
  const pnl = profitAndLoss(db, companyId, period.from, period.to);
  const prev = profitAndLoss(db, companyId, period.prevFrom, period.prevTo);
  const bs = balanceSheet(db, companyId, asOf);
  const days = Math.max(1, diffDays(period.from, period.to) + 1);
  const prevDays = Math.max(1, diffDays(period.prevFrom, period.prevTo) + 1);

  // Monthly trend (trailing 12 months)
  const monthsFrom = addMonths(startOfMonth(asOf), -11);
  const trendRows = loadLedger(db, companyId, monthsFrom, asOf);
  const trendMap = new Map<string, { revenue: number; cogs: number; expenses: number; cashIn: number; cashOut: number }>();
  for (const m of eachMonth(monthsFrom, asOf)) trendMap.set(m, { revenue: 0, cogs: 0, expenses: 0, cashIn: 0, cashOut: 0 });
  const entryCash = new Map<string, { cash: number; nonCash: number }>();
  for (const r of trendRows) {
    const isCash = r.type === 'asset' && (r.subtype === 'cash' || r.subtype === 'bank');
    const e = entryCash.get(r.entry_id) ?? { cash: 0, nonCash: 0 };
    if (isCash) e.cash++; else e.nonCash++;
    entryCash.set(r.entry_id, e);
    if (r.is_closing) continue;
    const p = trendMap.get(r.date.slice(0, 7));
    if (!p) continue;
    if (r.type === 'revenue') p.revenue = round2(p.revenue + r.credit - r.debit);
    else if (r.type === 'expense') {
      p.expenses = round2(p.expenses + r.debit - r.credit);
      if (r.subtype === 'cogs') p.cogs = round2(p.cogs + r.debit - r.credit);
    }
  }
  for (const r of trendRows) {
    const isCash = r.type === 'asset' && (r.subtype === 'cash' || r.subtype === 'bank');
    if (!isCash) continue;
    const e = entryCash.get(r.entry_id);
    if (e && e.nonCash === 0) continue;
    const p = trendMap.get(r.date.slice(0, 7));
    if (!p) continue;
    p.cashIn = round2(p.cashIn + r.debit);
    p.cashOut = round2(p.cashOut + r.credit);
  }
  const trend = [...trendMap.entries()].map(([month, p]) => ({
    month,
    revenue: p.revenue,
    cogs: p.cogs,
    expenses: p.expenses,
    grossProfit: round2(p.revenue - p.cogs),
    netProfit: round2(p.revenue - p.expenses),
    grossMargin: p.revenue > 0 ? round2(((p.revenue - p.cogs) / p.revenue) * 100) : 0,
    netMargin: p.revenue > 0 ? round2(((p.revenue - p.expenses) / p.revenue) * 100) : 0,
    cashIn: p.cashIn,
    cashOut: p.cashOut,
    netCash: round2(p.cashIn - p.cashOut),
  }));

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

  const customers = [...customerMap.values()]
    .map((c) => {
      const debt = arByCustomer.get(c.id) ?? { outstanding: 0, overdue: 0, oldest: 0 };
      return {
        id: c.id,
        name: customerNames.get(c.id) ?? (db.prepare('SELECT name FROM customers WHERE id=?').get(c.id) as { name: string } | undefined)?.name ?? '—',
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
         FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
         WHERE jl.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense'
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
       FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense' AND a.subtype != 'cogs'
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
      cash: cashTotal, receivable, payable, inventory: inventoryValue, tax: taxObligations(db, companyId, asOf),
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
