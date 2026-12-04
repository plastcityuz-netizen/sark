import type { DB } from '@/lib/db';
import { round2, sum2 } from '@/lib/core/money';
import { accountById, unclosedProfit } from './engine';
import { notFound } from '@/lib/core/errors';
import { CF_LABELS } from '@/lib/labels';
export { CF_LABELS };

/* ───────────────────────── Trial balance ───────────────────────── */

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: string;
  openingDebit: number;
  openingCredit: number;
  debit: number;
  credit: number;
  closingDebit: number;
  closingCredit: number;
}

export interface TrialBalance {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totals: { openingDebit: number; openingCredit: number; debit: number; credit: number; closingDebit: number; closingCredit: number };
  isBalanced: boolean;
}

export function trialBalance(db: DB, companyId: string, from: string, to: string): TrialBalance {
  const rows = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.type,
        COALESCE(SUM(CASE WHEN j.date < @from THEN jl.debit - jl.credit ELSE 0 END), 0) AS opening_raw,
        COALESCE(SUM(CASE WHEN j.date >= @from THEN jl.debit ELSE 0 END), 0) AS debit,
        COALESCE(SUM(CASE WHEN j.date >= @from THEN jl.credit ELSE 0 END), 0) AS credit,
        COALESCE(SUM(jl.debit - jl.credit), 0) AS closing_raw
       FROM accounts a
       JOIN journal_lines jl ON jl.account_id = a.id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE a.company_id = @companyId AND j.company_id = @companyId AND j.status='posted' AND j.date <= @to
       GROUP BY a.id
       HAVING ABS(opening_raw) > 0.005 OR debit > 0.005 OR credit > 0.005 OR ABS(closing_raw) > 0.005
       ORDER BY a.code`,
    )
    .all({ companyId, from, to }) as Array<{
    id: string; code: string; name: string; type: string;
    opening_raw: number; debit: number; credit: number; closing_raw: number;
  }>;

  const out: TrialBalanceRow[] = rows.map((r) => ({
    accountId: r.id,
    code: r.code,
    name: r.name,
    type: r.type,
    openingDebit: r.opening_raw > 0.005 ? round2(r.opening_raw) : 0,
    openingCredit: r.opening_raw < -0.005 ? round2(-r.opening_raw) : 0,
    debit: round2(r.debit),
    credit: round2(r.credit),
    closingDebit: r.closing_raw > 0.005 ? round2(r.closing_raw) : 0,
    closingCredit: r.closing_raw < -0.005 ? round2(-r.closing_raw) : 0,
  }));

  const totals = {
    openingDebit: sum2(out.map((r) => r.openingDebit)),
    openingCredit: sum2(out.map((r) => r.openingCredit)),
    debit: sum2(out.map((r) => r.debit)),
    credit: sum2(out.map((r) => r.credit)),
    closingDebit: sum2(out.map((r) => r.closingDebit)),
    closingCredit: sum2(out.map((r) => r.closingCredit)),
  };
  const isBalanced =
    Math.abs(totals.debit - totals.credit) < 0.01 && Math.abs(totals.closingDebit - totals.closingCredit) < 0.01;
  return { from, to, rows: out, totals, isBalanced };
}

/* ───────────────────────── Balance sheet ───────────────────────── */

export interface BsRow {
  accountId: string | null;
  code: string;
  name: string;
  amount: number;
  contra?: boolean;
}

export interface BsSection {
  key: string;
  title: string;
  rows: BsRow[];
  total: number;
}

export interface BalanceSheet {
  asOf: string;
  assets: BsSection[];
  liabilities: BsSection[];
  equity: BsSection[];
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  isBalanced: boolean;
  difference: number;
}

const ASSET_SECTIONS: Array<{ key: string; title: string; subtypes: string[] }> = [
  { key: 'fixed', title: 'Asosiy vositalar', subtypes: ['fixed_assets', 'accumulated_depreciation'] },
  { key: 'intangible', title: 'Nomoddiy aktivlar', subtypes: ['intangible'] },
  { key: 'lti', title: 'Uzoq muddatli investitsiyalar', subtypes: ['long_term_investments'] },
  { key: 'inventory', title: 'Zaxiralar va tugallanmagan ishlab chiqarish', subtypes: ['inventory', 'wip'] },
  { key: 'receivable', title: 'Debitorlik qarzlari', subtypes: ['receivable', 'advance_given'] },
  { key: 'tax_asset', title: 'Soliq hisob-kitoblari (debitorlik)', subtypes: ['tax'] },
  { key: 'cash', title: 'Pul mablag‘lari', subtypes: ['cash', 'bank'] },
  { key: 'other_asset', title: 'Boshqa aktivlar', subtypes: ['other_asset'] },
];

const LIABILITY_SECTIONS: Array<{ key: string; title: string; subtypes: string[] }> = [
  { key: 'payable', title: 'Kreditorlik qarzlari', subtypes: ['payable', 'advance_received'] },
  { key: 'tax', title: 'Soliq majburiyatlari', subtypes: ['tax'] },
  { key: 'payroll', title: 'Mehnat haqi bo‘yicha majburiyatlar', subtypes: ['payroll'] },
  { key: 'loan', title: 'Bank kreditlari va qarzlar', subtypes: ['loan'] },
  { key: 'other_liability', title: 'Boshqa majburiyatlar', subtypes: ['other_liability'] },
];

const EQUITY_SECTIONS: Array<{ key: string; title: string; subtypes: string[] }> = [
  { key: 'capital', title: 'Ustav va zaxira kapitali', subtypes: ['capital', 'reserve'] },
  { key: 'retained', title: 'Taqsimlanmagan foyda (zarar)', subtypes: ['retained_earnings'] },
];

/**
 * One pass over the posted ledger up to `asOf`: the raw balance of every
 * account plus the movement of the still-open periods. The dashboard needs the
 * balance sheet, cash/bank/tax and inventory figures at the same date — taken
 * from this snapshot they cost a single scan instead of one scan per figure.
 */
export interface LedgerSnapshot {
  asOf: string;
  rows: Array<{
    id: string; code: string; name: string; type: string; subtype: string | null; normal_side: string;
    /** debit − credit of all posted lines up to `asOf`. */
    raw: number;
    /** debit − credit of the non-closing lines after the last closed period. */
    unclosed: number;
  }>;
  byCode: Map<string, number>;
  /** Profit of the periods that are not closed yet (same as `unclosedProfit`). */
  unclosedProfit: number;
}

export function ledgerSnapshot(db: DB, companyId: string, asOf: string): LedgerSnapshot {
  const lastClosed = (
    db
      .prepare("SELECT MAX(end_date) AS d FROM accounting_periods WHERE company_id=? AND status='closed' AND end_date <= ?")
      .get(companyId, asOf) as { d: string | null }
  ).d ?? '';
  const rows = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.type, a.subtype, a.normal_side,
              COALESCE(SUM(jl.debit - jl.credit), 0) AS raw,
              COALESCE(SUM(CASE WHEN j.is_closing=0 AND j.date > @lastClosed THEN jl.debit - jl.credit ELSE 0 END), 0) AS unclosed
       FROM accounts a
       JOIN journal_lines jl ON jl.account_id = a.id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE a.company_id=@companyId AND j.company_id=@companyId AND j.status='posted' AND j.date <= @asOf
       GROUP BY a.id
       ORDER BY a.code`,
    )
    .all({ companyId, asOf, lastClosed }) as LedgerSnapshot['rows'];
  const byCode = new Map<string, number>();
  let profit = 0;
  for (const r of rows) {
    byCode.set(r.code, round2(r.raw));
    if (r.type === 'revenue' || r.type === 'expense') profit = round2(profit - r.unclosed);
  }
  return { asOf, rows, byCode, unclosedProfit: profit };
}

export function balanceSheet(db: DB, companyId: string, asOf: string): BalanceSheet {
  return balanceSheetFromSnapshot(ledgerSnapshot(db, companyId, asOf));
}

export function balanceSheetFromSnapshot(snapshot: LedgerSnapshot): BalanceSheet {
  const asOf = snapshot.asOf;
  const rows = snapshot.rows.filter((r) => (r.type === 'asset' || r.type === 'liability' || r.type === 'equity') && Math.abs(r.raw) > 0.005);

  interface Bucket { accountId: string; code: string; name: string; subtype: string | null; amount: number; contra: boolean }
  const assetBuckets: Bucket[] = [];
  const liabilityBuckets: Bucket[] = [];
  const equityBuckets: Bucket[] = [];

  for (const r of rows) {
    // natural balance: positive when the account behaves as expected
    const natural = r.normal_side === 'debit' ? round2(r.raw) : round2(-r.raw);
    const contra = r.normal_side === 'credit' && r.type === 'asset';
    // a contra asset (accumulated depreciation) reduces the section it belongs to
    const b: Bucket = { accountId: r.id, code: r.code, name: r.name, subtype: r.subtype, amount: contra ? round2(r.raw) : natural, contra };
    if (r.type === 'asset') {
      if (natural >= 0) assetBuckets.push(b);
      else liabilityBuckets.push({ ...b, amount: round2(-natural), contra: false }); // reclassified
    } else if (r.type === 'liability') {
      if (natural >= 0) liabilityBuckets.push(b);
      else assetBuckets.push({ ...b, amount: round2(-natural), contra: false });
    } else {
      equityBuckets.push(b);
    }
  }

  const build = (defs: typeof ASSET_SECTIONS, buckets: Bucket[]): BsSection[] => {
    const sections: BsSection[] = [];
    for (const def of defs) {
      const rowsIn = buckets
        .filter((b) => def.subtypes.includes(b.subtype ?? ''))
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((b) => ({ accountId: b.accountId, code: b.code, name: b.name, amount: b.amount, contra: b.contra }));
      if (rowsIn.length) sections.push({ key: def.key, title: def.title, rows: rowsIn, total: sum2(rowsIn.map((r) => r.amount)) });
    }
    return sections;
  };

  const assets = build(ASSET_SECTIONS, assetBuckets);
  const liabilities = build(LIABILITY_SECTIONS, liabilityBuckets);
  const equity = build(EQUITY_SECTIONS, equityBuckets);

  const currentProfit = snapshot.unclosedProfit;
  if (Math.abs(currentProfit) > 0.005) {
    equity.push({
      key: 'current',
      title: 'Joriy davr foydasi (yopilmagan davrlar)',
      rows: [{ accountId: null, code: '', name: 'Hisoblangan sof foyda', amount: currentProfit }],
      total: currentProfit,
    });
  }

  const totalAssets = sum2(assets.map((s) => s.total));
  const totalLiabilities = sum2(liabilities.map((s) => s.total));
  const totalEquity = sum2(equity.map((s) => s.total));
  const difference = round2(totalAssets - totalLiabilities - totalEquity);

  return {
    asOf,
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    isBalanced: Math.abs(difference) < 0.01,
    difference,
  };
}

/* ───────────────────────── Profit & loss ───────────────────────── */

export interface PnlAccountRow {
  accountId: string;
  code: string;
  name: string;
  amount: number;
}

export interface PnlLine {
  key: string;
  label: string;
  amount: number;
  kind: 'item' | 'subtotal' | 'total';
  rows?: PnlAccountRow[];
}

export interface ProfitAndLoss {
  from: string;
  to: string;
  salesRevenue: number;
  otherIncome: number;
  cogs: number;
  grossProfit: number;
  operatingExpenses: number;
  operatingProfit: number;
  financialIncome: number;
  financialExpense: number;
  otherExpense: number;
  profitBeforeTax: number;
  incomeTax: number;
  netProfit: number;
  grossMargin: number;
  netMargin: number;
  lines: PnlLine[];
}

export function profitAndLoss(db: DB, companyId: string, from: string, to: string): ProfitAndLoss {
  const rows = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.type, a.subtype,
              COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
       FROM accounts a
       JOIN journal_lines jl ON jl.account_id = a.id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE a.company_id=? AND j.company_id=? AND j.status='posted' AND j.is_closing=0
         AND j.date BETWEEN ? AND ? AND a.type IN ('revenue','expense')
       GROUP BY a.id
       HAVING ABS(SUM(jl.debit - jl.credit)) > 0.005
       ORDER BY a.code`,
    )
    .all(companyId, companyId, from, to) as Array<{
    id: string; code: string; name: string; type: string; subtype: string | null; debit: number; credit: number;
  }>;

  const group = (type: string, subtypes: string[]): PnlAccountRow[] =>
    rows
      .filter((r) => r.type === type && subtypes.includes(r.subtype ?? ''))
      .map((r) => ({
        accountId: r.id,
        code: r.code,
        name: r.name,
        amount: round2(r.type === 'revenue' ? r.credit - r.debit : r.debit - r.credit),
      }))
      .filter((r) => Math.abs(r.amount) > 0.005);

  const total = (rowsIn: PnlAccountRow[]) => sum2(rowsIn.map((r) => r.amount));

  const salesRows = group('revenue', ['sales']);
  const otherIncomeRows = group('revenue', ['other_income']);
  const finIncomeRows = group('revenue', ['financial']);
  const cogsRows = group('expense', ['cogs']);
  const opexRows = group('expense', ['production_overhead', 'admin', 'selling']);
  const finExpRows = group('expense', ['financial']);
  const otherExpRows = group('expense', ['other_expense']);
  const taxRows = group('expense', ['income_tax']);

  const salesRevenue = total(salesRows);
  const otherIncome = total(otherIncomeRows);
  const cogs = total(cogsRows);
  const grossProfit = round2(salesRevenue - cogs);
  const operatingExpenses = total(opexRows);
  const operatingProfit = round2(grossProfit + otherIncome - operatingExpenses);
  const financialIncome = total(finIncomeRows);
  const financialExpense = total(finExpRows);
  const otherExpense = total(otherExpRows);
  const profitBeforeTax = round2(operatingProfit + financialIncome - financialExpense - otherExpense);
  const incomeTax = total(taxRows);
  const netProfit = round2(profitBeforeTax - incomeTax);

  const lines: PnlLine[] = [
    { key: 'sales', label: 'Sotuvdan tushum (QQS siz)', amount: salesRevenue, kind: 'item', rows: salesRows },
    { key: 'cogs', label: 'Sotilgan mahsulot tannarxi', amount: -cogs, kind: 'item', rows: cogsRows },
    { key: 'gross', label: 'Yalpi foyda', amount: grossProfit, kind: 'subtotal' },
  ];
  if (otherIncomeRows.length) lines.push({ key: 'other_income', label: 'Boshqa operatsion daromadlar', amount: otherIncome, kind: 'item', rows: otherIncomeRows });
  lines.push({ key: 'opex', label: 'Operatsion xarajatlar', amount: -operatingExpenses, kind: 'item', rows: opexRows });
  lines.push({ key: 'operating', label: 'Operatsion foyda', amount: operatingProfit, kind: 'subtotal' });
  if (finIncomeRows.length) lines.push({ key: 'fin_income', label: 'Moliyaviy daromadlar', amount: financialIncome, kind: 'item', rows: finIncomeRows });
  if (finExpRows.length) lines.push({ key: 'fin_expense', label: 'Moliyaviy xarajatlar', amount: -financialExpense, kind: 'item', rows: finExpRows });
  if (otherExpRows.length) lines.push({ key: 'other_expense', label: 'Boshqa xarajatlar (brak, yo‘qotishlar)', amount: -otherExpense, kind: 'item', rows: otherExpRows });
  lines.push({ key: 'pbt', label: 'Soliqgacha foyda', amount: profitBeforeTax, kind: 'subtotal' });
  if (taxRows.length) lines.push({ key: 'tax', label: 'Foyda solig‘i', amount: -incomeTax, kind: 'item', rows: taxRows });
  lines.push({ key: 'net', label: 'Sof foyda', amount: netProfit, kind: 'total' });

  return {
    from,
    to,
    salesRevenue,
    otherIncome,
    cogs,
    grossProfit,
    operatingExpenses,
    operatingProfit,
    financialIncome,
    financialExpense,
    otherExpense,
    profitBeforeTax,
    incomeTax,
    netProfit,
    grossMargin: salesRevenue ? round2((grossProfit / salesRevenue) * 100) : 0,
    netMargin: salesRevenue ? round2((netProfit / salesRevenue) * 100) : 0,
    lines,
  };
}

/* ───────────────────────── General ledger ───────────────────────── */

export interface LedgerRow {
  lineId: string;
  entryId: string;
  date: string;
  number: string;
  description: string;
  memo: string | null;
  sourceType: string | null;
  sourceId: string | null;
  debit: number;
  credit: number;
  balance: number;
}

export interface GeneralLedger {
  account: { id: string; code: string; name: string; type: string; normal_side: string };
  from: string;
  to: string;
  opening: number;
  totalDebit: number;
  totalCredit: number;
  closing: number;
  rows: LedgerRow[];
}

export function generalLedger(db: DB, companyId: string, accountId: string, from: string, to: string): GeneralLedger {
  const account = accountById(db, companyId, accountId);
  const openingRow = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id
       WHERE jl.company_id=? AND jl.account_id=? AND j.status='posted' AND j.date < ?`,
    )
    .get(companyId, accountId, from) as { bal: number };
  const opening = round2(openingRow.bal);

  const rows = db
    .prepare(
      `SELECT jl.id AS line_id, j.id AS entry_id, j.date, j.number, j.description, jl.memo, j.source_type, j.source_id,
              jl.debit, jl.credit
       FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id
       WHERE jl.company_id=? AND jl.account_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?
       ORDER BY j.date, j.number, jl.id`,
    )
    .all(companyId, accountId, from, to) as Array<{
    line_id: string; entry_id: string; date: string; number: string; description: string; memo: string | null;
    source_type: string | null; source_id: string | null; debit: number; credit: number;
  }>;

  let running = opening;
  const out: LedgerRow[] = rows.map((r) => {
    running = round2(running + r.debit - r.credit);
    return {
      lineId: r.line_id,
      entryId: r.entry_id,
      date: r.date,
      number: r.number,
      description: r.description,
      memo: r.memo,
      sourceType: r.source_type,
      sourceId: r.source_id,
      debit: round2(r.debit),
      credit: round2(r.credit),
      balance: running,
    };
  });

  return {
    account: { id: account.id, code: account.code, name: account.name, type: account.type, normal_side: account.normal_side },
    from,
    to,
    opening,
    totalDebit: sum2(out.map((r) => r.debit)),
    totalCredit: sum2(out.map((r) => r.credit)),
    closing: running,
    rows: out,
  };
}

/* ───────────────────────── Cash flow (direct) ───────────────────────── */

export interface CashFlowItem {
  category: string;
  label: string;
  amount: number;
}

export interface CashFlowStatement {
  from: string;
  to: string;
  opening: number;
  inflows: CashFlowItem[];
  outflows: CashFlowItem[];
  totalIn: number;
  totalOut: number;
  net: number;
  closing: number;
  internal: number;
}

export function cashFlow(db: DB, companyId: string, from: string, to: string): CashFlowStatement {
  const openingRow = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND j.status='posted' AND j.date < ? AND a.type='asset' AND a.subtype IN ('cash','bank')`,
    )
    .get(companyId, from) as { bal: number };
  const opening = round2(openingRow.bal);

  // Every posted line of the entries in the range, fetched once: the cash lines
  // and the lines they are matched against. (Querying the counter lines per
  // entry turned this statement into an N+1 on large ledgers.) The join order
  // is fixed so the date range drives the scan.
  const lines = db
    .prepare(
      `SELECT jl.entry_id, jl.debit, jl.credit, COALESCE(a.cf_category, 'other') AS cf,
              (a.type='asset' AND a.subtype IN ('cash','bank')) AS is_cash
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?`,
    )
    .all(companyId, from, to) as Array<{ entry_id: string; debit: number; credit: number; cf: string; is_cash: number }>;

  const cashLines: Array<{ entry_id: string; debit: number; credit: number }> = [];
  const countersByEntry = new Map<string, Array<{ debit: number; credit: number; cf: string }>>();
  for (const l of lines) {
    if (l.is_cash) {
      cashLines.push(l);
      continue;
    }
    const list = countersByEntry.get(l.entry_id);
    if (list) list.push(l);
    else countersByEntry.set(l.entry_id, [l]);
  }

  const inMap = new Map<string, number>();
  const outMap = new Map<string, number>();
  let internal = 0;

  for (const cl of cashLines) {
    const net = round2(cl.debit - cl.credit); // + inflow, − outflow
    if (Math.abs(net) < 0.005) continue;
    const counters = countersByEntry.get(cl.entry_id) ?? [];
    // weight by the opposite side of the entry
    const side = net > 0 ? 'credit' : 'debit';
    const weights = counters.map((c) => (side === 'credit' ? c.credit : c.debit));
    const totalWeight = sum2(weights);
    if (totalWeight < 0.005) {
      const key = 'other';
      const map = net > 0 ? inMap : outMap;
      map.set(key, round2((map.get(key) ?? 0) + Math.abs(net)));
      continue;
    }
    counters.forEach((c, i) => {
      if (weights[i] <= 0) return;
      const share = round2((Math.abs(net) * weights[i]) / totalWeight);
      if (c.cf === 'internal') {
        internal = round2(internal + share);
        return;
      }
      const map = net > 0 ? inMap : outMap;
      map.set(c.cf, round2((map.get(c.cf) ?? 0) + share));
    });
  }

  const toItems = (m: Map<string, number>): CashFlowItem[] =>
    [...m.entries()]
      .map(([category, amount]) => ({ category, label: CF_LABELS[category] ?? CF_LABELS.other, amount }))
      .filter((i) => Math.abs(i.amount) > 0.005)
      .sort((a, b) => b.amount - a.amount);

  const inflows = toItems(inMap);
  const outflows = toItems(outMap);
  const totalIn = sum2(inflows.map((i) => i.amount));
  const totalOut = sum2(outflows.map((i) => i.amount));
  const net = round2(totalIn - totalOut);

  return {
    from,
    to,
    opening,
    inflows,
    outflows,
    totalIn,
    totalOut,
    net,
    closing: round2(opening + net),
    internal,
  };
}

/** Total cash + bank balance as of a date. */
export function cashBalance(db: DB, companyId: string, asOf?: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND j.status='posted' ${asOf ? 'AND j.date <= ?' : ''}
         AND a.type='asset' AND a.subtype IN ('cash','bank')`,
    )
    .get(...(asOf ? [companyId, asOf] : [companyId])) as { bal: number };
  return round2(row.bal);
}

/** Receivables / payables from the general ledger (control accounts). */
export function ledgerBalanceBySubtype(db: DB, companyId: string, subtype: string, asOf?: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM accounts a
       CROSS JOIN journal_lines jl ON jl.account_id = a.id AND jl.company_id = a.company_id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE a.company_id=? AND j.status='posted' ${asOf ? 'AND j.date <= ?' : ''} AND a.subtype=?`,
    )
    .get(...(asOf ? [companyId, asOf, subtype] : [companyId, subtype])) as { bal: number };
  return round2(row.bal);
}

export function accountActivity(db: DB, companyId: string, from: string, to: string) {
  return db
    .prepare(
      `SELECT a.id, a.code, a.name, a.type, a.subtype,
              COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
       FROM accounts a
       JOIN journal_lines jl ON jl.account_id = a.id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE a.company_id=? AND j.company_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?
       GROUP BY a.id
       ORDER BY a.code`,
    )
    .all(companyId, companyId, from, to) as Array<{
    id: string; code: string; name: string; type: string; subtype: string | null; debit: number; credit: number;
  }>;
}

export function requireCompany(db: DB, companyId: string) {
  const row = db.prepare('SELECT * FROM companies WHERE id=?').get(companyId);
  if (!row) throw notFound('Kompaniya topilmadi');
  return row as { id: string; name: string; currency: string; is_demo: number; vat_payer: number };
}
