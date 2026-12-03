import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Ctx, JournalLineInput } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { addMonths, daysInMonth, isValidDate, lastDayOfMonth, nowISO, todayISO } from '@/lib/core/dates';
import { round2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountBalance, accountByCode, assertPeriodOpen, postEntry } from '@/lib/accounting/engine';
import { profitAndLoss } from '@/lib/accounting/reports';
import { getTaxSetting, TAX_TYPE_LABELS } from './tax-settings';
import { createPayment } from './finance';

function dueDateFor(periodEnd: string, deadlineDay: number): string {
  const next = addMonths(periodEnd, 1);
  const day = Math.min(Math.max(deadlineDay, 1), daysInMonth(next.slice(0, 7)));
  return `${next.slice(0, 7)}-${String(day).padStart(2, '0')}`;
}

export interface TaxPeriodRow {
  id: string;
  company_id: string;
  tax_type: string;
  period_start: string;
  period_end: string;
  base_amount: number;
  tax_amount: number;
  paid_amount: number;
  due_date: string;
  status: string;
  filed_at: string | null;
  paid_at: string | null;
  journal_entry_id: string | null;
  notes: string | null;
}

/**
 * Calculates tax obligations for a month from the actual records
 * (invoices, payroll, P&L) using the rate in force at the period end.
 */
export function calculateTaxPeriods(db: DB, ctx: Ctx, month: string) {
  return tx(db, () => {
    if (!/^\d{4}-\d{2}$/.test(month)) throw unprocessable('Oy formati noto‘g‘ri (YYYY-MM)', 'INVALID_MONTH');
    const periodStart = `${month}-01`;
    const periodEnd = lastDayOfMonth(month);
    assertPeriodOpen(db, ctx.companyId, periodEnd);

    const results: TaxPeriodRow[] = [];
    for (const taxType of ['qqs', 'profit', 'jshds', 'social']) {
      const setting = getTaxSetting(db, ctx.companyId, taxType, periodEnd);
      if (!setting) continue;

      let base = 0;
      let amount = 0;
      let notes = '';

      if (taxType === 'qqs') {
        const sales = db
          .prepare(
            `SELECT COALESCE(SUM(il.line_total), 0) AS base, COALESCE(SUM(il.tax_amount), 0) AS tax
             FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
             WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?`,
          )
          .get(ctx.companyId, periodStart, periodEnd) as { base: number; tax: number };
        const purch = db
          .prepare(
            `SELECT COALESCE(SUM(il.tax_amount), 0) AS tax
             FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
             WHERE i.company_id=? AND i.type='purchase' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?`,
          )
          .get(ctx.companyId, periodStart, periodEnd) as { tax: number };
        base = round2(sales.base);
        const net = round2(sales.tax - purch.tax);
        amount = Math.max(net, 0);
        notes = `Chiqish QQS ${sales.tax.toLocaleString('ru-RU')} − kirish QQS ${purch.tax.toLocaleString('ru-RU')} = ${net.toLocaleString('ru-RU')} so‘m`;
        if (net < 0) notes += ' (ortiqcha kirish QQS keyingi davrga o‘tkaziladi)';
      } else if (taxType === 'profit') {
        const pnl = profitAndLoss(db, ctx.companyId, periodStart, periodEnd);
        base = Math.max(pnl.profitBeforeTax, 0);
        amount = round2((base * setting.rate) / 100);
        notes = `Soliqgacha foyda ${pnl.profitBeforeTax.toLocaleString('ru-RU')} so‘m × ${setting.rate}%`;
      } else {
        const run = db
          .prepare('SELECT total_gross, total_income_tax, total_social_tax FROM payroll_runs WHERE company_id=? AND month=?')
          .get(ctx.companyId, month) as { total_gross: number; total_income_tax: number; total_social_tax: number } | undefined;
        base = round2(run?.total_gross ?? 0);
        amount = taxType === 'jshds' ? round2(run?.total_income_tax ?? 0) : round2(run?.total_social_tax ?? 0);
        notes = run ? `Ish haqi fondi ${base.toLocaleString('ru-RU')} so‘m` : 'Ish haqi hisoblanmagan';
      }

      const dueDate = dueDateFor(periodEnd, setting.deadline_day);
      const existing = db
        .prepare('SELECT * FROM tax_periods WHERE company_id=? AND tax_type=? AND period_start=?')
        .get(ctx.companyId, taxType, periodStart) as TaxPeriodRow | undefined;

      let id: string;
      let postedAmount = 0;
      if (!existing) {
        id = newId('txp');
        db.prepare(
          `INSERT INTO tax_periods (id, company_id, tax_type, period_start, period_end, base_amount, tax_amount, paid_amount,
            due_date, status, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'calculated', ?, ?)`,
        ).run(id, ctx.companyId, taxType, periodStart, periodEnd, base, amount, dueDate, notes, nowISO());
      } else {
        id = existing.id;
        if (existing.status === 'paid') {
          results.push(existing);
          continue;
        }
        postedAmount = existing.journal_entry_id ? existing.tax_amount : 0;
        db.prepare('UPDATE tax_periods SET base_amount=?, tax_amount=?, due_date=?, notes=? WHERE id=?').run(base, amount, dueDate, notes, id);
      }

      if (taxType === 'profit' && setting.account_id && setting.expense_account_id) {
        const delta = round2(amount - postedAmount);
        if (Math.abs(delta) > 0.01) {
          const lines: JournalLineInput[] =
            delta > 0
              ? [
                  { accountId: setting.expense_account_id, debit: delta, credit: 0, memo: `Foyda solig‘i ${month}` },
                  { accountId: setting.account_id, debit: 0, credit: delta, memo: `Foyda solig‘i ${month}` },
                ]
              : [
                  { accountId: setting.account_id, debit: -delta, credit: 0, memo: `Foyda solig‘i tuzatishi ${month}` },
                  { accountId: setting.expense_account_id, debit: 0, credit: -delta, memo: `Foyda solig‘i tuzatishi ${month}` },
                ];
          const entry = postEntry(db, ctx.companyId, {
            date: periodEnd,
            description: `Foyda solig‘i hisoblandi — ${month}`,
            sourceType: 'tax',
            sourceId: id,
            createdBy: ctx.userId,
            lines,
          });
          db.prepare('UPDATE tax_periods SET journal_entry_id=? WHERE id=?').run(entry.id, id);
        }
      }
      results.push(db.prepare('SELECT * FROM tax_periods WHERE id=?').get(id) as TaxPeriodRow);
    }
    return results;
  });
}

export function payTax(db: DB, ctx: Ctx, input: { taxPeriodId: string; cashAccountId: string; date: string; amount?: number }) {
  return tx(db, () => {
    const tp = db.prepare('SELECT * FROM tax_periods WHERE company_id=? AND id=?').get(ctx.companyId, input.taxPeriodId) as TaxPeriodRow | undefined;
    if (!tp) throw notFound('Soliq davri topilmadi');
    if (tp.status === 'paid') throw conflict('Ushbu davr solig‘i to‘langan', 'ALREADY_PAID');
    const outstanding = round2(tp.tax_amount - tp.paid_amount);
    if (outstanding <= 0) throw unprocessable('To‘lanadigan summa yo‘q', 'NOTHING_TO_PAY');
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    const amount = input.amount !== undefined ? round2(Number(input.amount)) : outstanding;
    if (!(amount > 0) || amount > outstanding + 0.01) {
      throw unprocessable(`To‘lov summasi 0 dan katta va qoldiqdan (${outstanding.toLocaleString('ru-RU')}) oshmasligi kerak`, 'INVALID_AMOUNT');
    }
    const result = createPayment(db, ctx, {
      date: input.date,
      direction: 'out',
      kind: 'tax',
      counterpartyType: 'tax',
      cashAccountId: input.cashAccountId,
      amount,
      description: `${TAX_TYPE_LABELS[tp.tax_type] ?? tp.tax_type} — ${tp.period_start.slice(0, 7)}`,
      taxPeriodId: tp.id,
      skipApproval: true,
    });
    return { payment: result.payment, taxPeriod: db.prepare('SELECT * FROM tax_periods WHERE id=?').get(tp.id) };
  });
}

export function taxOverview(db: DB, companyId: string, asOf = todayISO()) {
  const settings = db
    .prepare('SELECT * FROM tax_settings WHERE company_id=? ORDER BY tax_type, effective_from DESC')
    .all(companyId) as Array<{
    id: string; tax_type: string; name: string; rate: number; effective_from: string; effective_to: string | null;
    base: string | null; deadline_day: number; frequency: string; account_id: string | null; is_active: number; is_verified: number; source_note: string | null;
  }>;

  const today = todayISO();
  const types = settings.map((s) => {
    const liability = s.account_id ? round2(-accountBalance(db, companyId, s.account_id, asOf)) : 0;
    const periods = db
      .prepare('SELECT * FROM tax_periods WHERE company_id=? AND tax_type=? ORDER BY period_start DESC LIMIT 12')
      .all(companyId, s.tax_type) as TaxPeriodRow[];
    const open = periods.filter((p) => p.status !== 'paid' && p.tax_amount - p.paid_amount > 0.01);
    const next = open.filter((p) => p.due_date >= today).sort((a, b) => a.due_date.localeCompare(b.due_date))[0] ?? null;
    const overdue = open.filter((p) => p.due_date < today);
    return {
      tax_type: s.tax_type,
      label: TAX_TYPE_LABELS[s.tax_type] ?? s.name,
      setting: s,
      liability,
      periods,
      nextDue: next,
      overdueCount: overdue.length,
      overdueAmount: round2(overdue.reduce((a, p) => a + (p.tax_amount - p.paid_amount), 0)),
      unpaidAmount: round2(open.reduce((a, p) => a + (p.tax_amount - p.paid_amount), 0)),
    };
  });

  const payments = db
    .prepare(
      `SELECT p.id, p.number, p.date, p.amount, p.description, p.tax_period_id, tp.tax_type, tp.period_start
       FROM payments p LEFT JOIN tax_periods tp ON tp.id = p.tax_period_id
       WHERE p.company_id=? AND p.kind='tax' AND p.status='posted' ORDER BY p.date DESC LIMIT 50`,
    )
    .all(companyId);

  return {
    asOf,
    types,
    totalLiability: round2(types.reduce((a, t) => a + Math.max(t.liability, 0), 0)),
    payments,
    disclaimer:
      'Soliq stavkalari va muddatlar tizimda sozlanadi. DEMO hisob-kitoblar rasmiy soliq hisoboti emas — ko‘rsatkichlarni soliq organi ma’lumotlari bilan tekshiring.',
  };
}

export function taxCalendar(db: DB, companyId: string, from: string, to: string) {
  const periods = db
    .prepare(
      `SELECT tp.*, ts.name AS tax_name, ts.rate
       FROM tax_periods tp
       LEFT JOIN tax_settings ts ON ts.company_id = tp.company_id AND ts.tax_type = tp.tax_type AND ts.is_active = 1
       WHERE tp.company_id=? AND tp.due_date BETWEEN ? AND ?
       ORDER BY tp.due_date`,
    )
    .all(companyId, from, to) as Array<TaxPeriodRow & { tax_name: string | null; rate: number }>;
  const today = todayISO();
  return periods.map((p) => ({
    ...p,
    label: TAX_TYPE_LABELS[p.tax_type] ?? p.tax_name ?? p.tax_type,
    outstanding: round2(p.tax_amount - p.paid_amount),
    isOverdue: p.status !== 'paid' && p.due_date < today,
    daysLeft: Math.round((new Date(p.due_date).getTime() - new Date(today).getTime()) / 86400000),
  }));
}

export function markTaxFiled(db: DB, ctx: Ctx, taxPeriodId: string) {
  const tp = db.prepare('SELECT id, status FROM tax_periods WHERE company_id=? AND id=?').get(ctx.companyId, taxPeriodId) as { id: string; status: string } | undefined;
  if (!tp) throw notFound('Soliq davri topilmadi');
  db.prepare("UPDATE tax_periods SET status=CASE WHEN status='paid' THEN 'paid' ELSE 'filed' END, filed_at=? WHERE id=?").run(nowISO(), tp.id);
  return db.prepare('SELECT * FROM tax_periods WHERE id=?').get(tp.id);
}

export { accountByCode };
