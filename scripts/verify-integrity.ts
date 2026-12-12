/**
 * Integrity checks over the seeded database (run after `npm run db:seed`).
 *
 * Every check compares two independently computed numbers, e.g. the general
 * ledger against the sub-ledgers, and fails loudly on any difference.
 *
 *   npm run test:integrity
 */
import { getDb } from '../src/lib/db';
import { todayISO, lastDayOfMonth } from '../src/lib/core/dates';
import { round2 } from '../src/lib/core/money';
import { accountBalance, accountByCode } from '../src/lib/accounting/engine';
import { ACCOUNT_CODES as C } from '../src/lib/accounting/chart';
import { balanceSheet, cashFlow, profitAndLoss, trialBalance } from '../src/lib/accounting/reports';
import { inventoryValueFromLedger, stockBalance } from '../src/lib/services/inventory';
import { counterpartyBalance } from '../src/lib/services/invoices';
import { dashboard, resolvePeriod } from '../src/lib/services/analytics';
import { analyze } from '../src/lib/ai/engine';

const db = getDb();
const today = todayISO();
let failures = 0;
let checks = 0;

function check(name: string, ok: boolean, detail = '') {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const money = (n: number) => `${round2(n).toLocaleString('ru-RU')} so‘m`;
const near = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol;

const companies = db.prepare('SELECT id, name FROM companies ORDER BY id').all() as Array<{ id: string; name: string }>;
check('Kamida 2 ta demo kompaniya mavjud', companies.length >= 2, `${companies.length} ta`);

for (const c of companies) {
  console.log(`\n■ ${c.name} (${c.id})`);

  // ── 1. Journal: every entry balanced, trial balance balanced ──
  const unbalanced = db
    .prepare(
      `SELECT j.id, j.number, ROUND(SUM(jl.debit) - SUM(jl.credit), 2) AS diff
       FROM journal_entries j JOIN journal_lines jl ON jl.entry_id = j.id
       WHERE j.company_id=? GROUP BY j.id HAVING ABS(diff) > 0.005`,
    )
    .all(c.id) as Array<{ number: string; diff: number }>;
  check('Barcha provodkalar balanslangan', unbalanced.length === 0, unbalanced.length ? JSON.stringify(unbalanced.slice(0, 3)) : '');

  const tb = trialBalance(db, c.id, '2000-01-01', today);
  check('Aylanma vedomost balansi', tb.isBalanced && near(tb.totals.closingDebit, tb.totals.closingCredit), `debet ${money(tb.totals.closingDebit)} / kredit ${money(tb.totals.closingCredit)}`);

  const bs = balanceSheet(db, c.id, today);
  check('Balans aktivi = passivi', bs.isBalanced, `farq ${money(bs.difference ?? 0)}`);

  // ── 2. Profit identity for every month with activity ──
  const months = db
    .prepare("SELECT DISTINCT substr(date, 1, 7) AS m FROM journal_entries WHERE company_id=? AND is_closing=0 ORDER BY m")
    .all(c.id) as Array<{ m: string }>;
  let profitOk = true;
  let profitDetail = '';
  for (const { m } of months) {
    const pnl = profitAndLoss(db, c.id, `${m}-01`, lastDayOfMonth(m));
    const revenue = pnl.salesRevenue + pnl.otherIncome + pnl.financialIncome;
    const expenses = pnl.cogs + pnl.operatingExpenses + pnl.financialExpense + pnl.otherExpense + pnl.incomeTax;
    if (!near(revenue - expenses, pnl.netProfit)) {
      profitOk = false;
      profitDetail = `${m}: ${money(revenue - expenses)} ≠ ${money(pnl.netProfit)}`;
    }
  }
  check(`Foyda identifikatsiyasi (${months.length} oy)`, profitOk, profitDetail);

  // ── 3. Closing entries zero the P&L accounts of closed periods ──
  const closed = db.prepare("SELECT COUNT(*) AS c, MAX(end_date) AS last FROM accounting_periods WHERE company_id=? AND status='closed'").get(c.id) as { c: number; last: string | null };
  const leftover = closed.last
    ? (db
        .prepare(
          `SELECT a.code, ROUND(SUM(jl.debit - jl.credit), 2) AS bal
           FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
           WHERE jl.company_id=? AND j.status='posted' AND j.date <= ? AND a.type IN ('revenue','expense')
           GROUP BY a.code HAVING ABS(bal) > 0.02`,
        )
        .all(c.id, closed.last) as Array<{ code: string; bal: number }>)
    : [];
  check(`Yopilgan davrlarda P&L hisoblari nolga teng (${closed.c} davr)`, leftover.length === 0, JSON.stringify(leftover.slice(0, 3)));

  // ── 4. Sub-ledger ↔ general ledger ──
  // 4010 / 6010 also carry warehouse documents that have no invoice behind them
  // (a goods receipt on credit, a dispatch against a receivable), so the
  // invoice-related part of the account is compared with the invoice sub-ledger.
  const nonInvoicePart = (code: string) =>
    (
      db
        .prepare(
          `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS s
           FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
           WHERE jl.company_id=? AND j.status='posted' AND a.code=? AND j.source_type NOT IN ('invoice','invoice_void','payment')`,
        )
        .get(c.id, code) as { s: number }
    ).s;

  const arLedger = accountBalance(db, c.id, accountByCode(db, c.id, C.receivable).id, today);
  const arOther = nonInvoicePart(C.receivable);
  const arSub = (
    db
      .prepare("SELECT COALESCE(SUM(total - paid_amount), 0) AS s FROM invoices WHERE company_id=? AND type='sales' AND status IN ('posted','partial','paid')")
      .get(c.id) as { s: number }
  ).s;
  check('Debitorlik: GL 4010 = hisob-fakturalar qoldig‘i', near(arLedger - arOther, arSub), `${money(arLedger - arOther)} / ${money(arSub)}`);

  const apLedger = accountBalance(db, c.id, accountByCode(db, c.id, C.payable).id, today);
  const apOther = nonInvoicePart(C.payable);
  const apSub = -(
    db
      .prepare("SELECT COALESCE(SUM(total - paid_amount), 0) AS s FROM invoices WHERE company_id=? AND type='purchase' AND status IN ('posted','partial','paid')")
      .get(c.id) as { s: number }
  ).s;
  check('Kreditorlik: GL 6010 = hisob-fakturalar qoldig‘i', near(apLedger - apOther, apSub), `${money(apLedger - apOther)} / ${money(apSub)}`);

  const stockSub = (
    db
      .prepare(
        `SELECT COALESCE(SUM(sb.qty * p.cost_price), 2) AS v FROM stock_balances sb
         JOIN products p ON p.id = sb.product_id WHERE sb.company_id=?`,
      )
      .get(c.id) as { v: number }
  ).v;
  const stockLedger = (
    db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal FROM journal_lines jl
         JOIN journal_entries j ON j.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
         WHERE jl.company_id=? AND j.status='posted' AND j.date <= ? AND a.type='asset' AND a.subtype='inventory'`,
      )
      .get(c.id, today) as { bal: number }
  ).bal;
  const wip = inventoryValueFromLedger(db, c.id, today) - stockLedger;
  check('Zaxira: ombor qoldig‘i = GL zaxira hisoblari', near(stockSub, stockLedger, Math.max(50, stockSub * 0.001)), `${money(stockSub)} / ${money(stockLedger)}`);
  check('Tugallanmagan ishlab chiqarish (2010) manfiy emas', wip >= -0.01, money(wip));

  const neg = db.prepare('SELECT COUNT(*) AS c FROM stock_balances WHERE company_id=? AND qty < -0.0001').get(c.id) as { c: number };
  check('Manfiy ombor qoldig‘i yo‘q', neg.c === 0, `${neg.c} ta`);

  const negBank = db
    .prepare(
      `SELECT a.code, ROUND(SUM(jl.debit - jl.credit), 2) AS bal FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND j.status='posted' AND a.subtype IN ('cash','bank') GROUP BY a.code HAVING bal < -0.01`,
    )
    .all(c.id) as Array<{ code: string; bal: number }>;
  check('Pul hisoblari manfiy emas', negBank.length === 0, JSON.stringify(negBank));

  // ── 5. Invoices: paid amount = allocations of posted payments ──
  const allocMismatch = db
    .prepare(
      `SELECT i.number, i.paid_amount, COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa
         JOIN payments p ON p.id = pa.payment_id WHERE pa.invoice_id = i.id AND p.status='posted'), 0) AS alloc
       FROM invoices i WHERE i.company_id=? AND i.status != 'void'`,
    )
    .all(c.id) as Array<{ number: string; paid_amount: number; alloc: number }>;
  const badAlloc = allocMismatch.filter((r) => !near(r.paid_amount, r.alloc));
  check('Hisob-faktura to‘langan summasi = allokatsiyalar', badAlloc.length === 0, JSON.stringify(badAlloc.slice(0, 3)));

  const badStatus = db
    .prepare(
      `SELECT number, status, total, paid_amount FROM invoices WHERE company_id=? AND status != 'void'
       AND ((status='paid' AND ABS(total - paid_amount) > 0.02) OR (status='posted' AND paid_amount > 0.02) OR (status='partial' AND (paid_amount <= 0.01 OR paid_amount >= total - 0.01)))`,
    )
    .all(c.id) as Array<{ number: string }>;
  check('Hisob-faktura statuslari to‘g‘ri', badStatus.length === 0, JSON.stringify(badStatus.slice(0, 3)));

  // ── 6. Counterparty balances ──
  let cpBad = 0;
  const cps = db
    .prepare(
      `SELECT id, type FROM invoices WHERE company_id=? AND status IN ('posted','partial','paid') GROUP BY id, type`,
    )
    .all(c.id) as Array<{ id: string; type: string }>;
  const seen = new Set<string>();
  for (const row of cps) {
    const key = `${row.type}:${row.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const sub = counterpartyBalance(db, c.id, row.type as 'sales' | 'purchase', row.id);
    const acc = row.type === 'sales' ? C.receivable : C.payable;
    const gl = (
      db
        .prepare(
          `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS b FROM journal_lines jl
           JOIN journal_entries j ON j.id = jl.entry_id
           WHERE jl.company_id=? AND jl.account_id=? AND jl.counterparty_id=? AND j.status='posted'`,
        )
        .get(c.id, accountByCode(db, c.id, acc).id, row.id) as { b: number }
    ).b;
    if (!near(sub, row.type === 'sales' ? gl : -gl, 0.05)) cpBad++;
  }
  check(`Kontragent qoldiqlari: GL = hisob-fakturalar (${seen.size} ta)`, cpBad === 0, cpBad ? `${cpBad} ta farq` : '');

  // ── 7. Stock movements equal the balance ──
  let movBad = 0;
  const prods = db.prepare('SELECT id FROM products WHERE company_id=?').all(c.id) as Array<{ id: string }>;
  for (const p of prods) {
    const mov = (
      db
        .prepare('SELECT COALESCE(SUM(qty * direction), 4) AS q FROM stock_movements WHERE company_id=? AND product_id=?')
        .get(c.id, p.id) as { q: number }
    ).q;
    const bal = stockBalance(db, c.id, p.id);
    if (!near(mov, bal, 0.001)) movBad++;
  }
  check(`Ombor: harakatlar yig‘indisi = qoldiq (${prods.length} mahsulot)`, movBad === 0, movBad ? `${movBad} ta farq` : '');

  // ── 8. Cash flow report ties to the cash balance ──
  const cf = cashFlow(db, c.id, '2000-01-01', today);
  const cashGl = accountBalance(db, c.id, accountByCode(db, c.id, C.cash).id, today) + accountBalance(db, c.id, accountByCode(db, c.id, C.bank).id, today) + accountBalance(db, c.id, accountByCode(db, c.id, C.otherCash).id, today);
  check('Pul oqimi hisoboti = pul qoldig‘i', near(cf.closing, cashGl, 0.05), `${money(cf.closing)} / ${money(cashGl)}`);

  // ── 9. Payroll and taxes ──
  const payrollBad = db
    .prepare(
      `SELECT r.month, r.total_gross, COALESCE((SELECT SUM(gross) FROM payslips ps WHERE ps.run_id = r.id), 0) AS lines
       FROM payroll_runs r WHERE r.company_id=?`,
    )
    .all(c.id) as Array<{ month: string; total_gross: number; lines: number }>;
  check('Ish haqi: yig‘indi = qatorlar', payrollBad.every((r) => near(r.total_gross, r.lines, 0.05)), '');

  const taxBad = db
    .prepare("SELECT id, tax_amount, paid_amount FROM tax_periods WHERE company_id=? AND paid_amount > tax_amount + 0.02")
    .all(c.id) as Array<{ id: string }>;
  check('Soliq: to‘langan ≤ hisoblangan', taxBad.length === 0, JSON.stringify(taxBad.slice(0, 3)));

  // ── 10. Company isolation ──
  const leak = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM invoices i JOIN companies c2 ON c2.id = i.company_id WHERE i.company_id = ? AND i.counterparty_id NOT IN (SELECT id FROM customers WHERE company_id = ?) AND i.counterparty_id NOT IN (SELECT id FROM suppliers WHERE company_id = ?)) AS inv,
              (SELECT COUNT(*) FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id WHERE j.company_id != jl.company_id) AS jl`,
    )
    .get(c.id, c.id, c.id) as { inv: number; jl: number };
  check('Kompaniyalararo ma’lumot izolyatsiyasi', leak.inv === 0 && leak.jl === 0, JSON.stringify(leak));

  // ── 11. Analytics and AI respond without errors ──
  const period = resolvePeriod('month', today);
  const dash = dashboard(db, c.id, 'month');
  check('Dashboard hisoboti', dash.checks.balanceSheetBalanced && dash.checks.profitIdentity, `tushum ${money(dash.kpis.revenue)}, sof foyda ${money(dash.kpis.netProfit)}`);
  const ai = analyze(db, c.id, 'Bu oy sotuv qanday?', { periodKey: 'month' });
  check('AI tahlil javobi', typeof ai.answer === 'string' && ai.answer.length > 0 && !!ai.evidence, `${ai.intent} / ${ai.mode}`);
  void period;
}

console.log(`\n${failures === 0 ? '✅' : '❌'} ${checks - failures}/${checks} tekshiruv muvaffaqiyatli`);
process.exit(failures === 0 ? 0 : 1);
