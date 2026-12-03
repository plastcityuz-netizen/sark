import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Ctx, JournalLineInput } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { addDays, eachDay, isValidDate, lastDayOfMonth, nowISO, todayISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountByCode, assertPeriodOpen, nextNumber, postEntry } from '@/lib/accounting/engine';
import { getTaxRate } from './tax-settings';
import { createPayment } from './finance';
import { insertApproval } from './approval-core';

export const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  present: 'Ishda',
  late: 'Kechikdi',
  absent: 'Kelmadi',
  leave: 'Ta’tilda',
  remote: 'Masofadan',
};

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  annual: 'Yillik ta’til',
  sick: 'Kasallik varaqasi',
  unpaid: 'Haqsiz ta’til',
  maternity: 'Dekret ta’tili',
  other: 'Boshqa',
};

export const PAYROLL_ITEM_LABELS: Record<string, string> = {
  bonus: 'Bonus',
  allowance: 'Ustama haq',
  advance: 'Avans',
  deduction: 'Jarima / ushlov',
};

export function workingDays(month: string): number {
  const start = `${month}-01`;
  const end = lastDayOfMonth(month);
  let count = 0;
  for (const d of eachDay(start, end)) {
    const [y, m, day] = d.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    if (dow !== 0 && dow !== 6) count++;
  }
  return count;
}

export function createPayrollRun(db: DB, ctx: Ctx, month: string) {
  return tx(db, () => {
    if (!/^\d{4}-\d{2}$/.test(month)) throw unprocessable('Oy formati noto‘g‘ri (YYYY-MM bo‘lishi kerak)', 'INVALID_MONTH');
    const exists = db.prepare('SELECT id, number FROM payroll_runs WHERE company_id=? AND month=?').get(ctx.companyId, month) as { id: string; number: string } | undefined;
    if (exists) throw conflict(`${month} oyi uchun ish haqi allaqachon hisoblangan (${exists.number})`, 'PAYROLL_EXISTS');

    const periodStart = `${month}-01`;
    const periodEnd = lastDayOfMonth(month);
    assertPeriodOpen(db, ctx.companyId, periodEnd);

    const employees = db
      .prepare(
        `SELECT e.*, d.cost_account_id, d.name AS department_name
         FROM employees e LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.company_id=? AND e.status='active' AND e.hire_date <= ? AND (e.fire_date IS NULL OR e.fire_date >= ?)
         ORDER BY e.full_name`,
      )
      .all(ctx.companyId, periodEnd, periodStart) as Array<{ id: string; full_name: string; salary: number; cost_account_id: string | null }>;
    if (!employees.length) throw unprocessable('Faol xodimlar topilmadi', 'NO_EMPLOYEES');

    const standardDays = workingDays(month);
    const jshdsRate = getTaxRate(db, ctx.companyId, 'jshds', periodEnd);
    const socialRate = getTaxRate(db, ctx.companyId, 'social', periodEnd);

    const runId = newId('pay');
    const number = nextNumber(db, ctx.companyId, 'payroll', month.slice(0, 4));
    const now = nowISO();

    db.prepare(
      `INSERT INTO payroll_runs (id, company_id, number, month, period_start, period_end, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    ).run(runId, ctx.companyId, number, month, periodStart, periodEnd, ctx.userId, now);

    const costByAcc = new Map<string, number>();
    const adminAcc = accountByCode(db, ctx.companyId, '2610');
    const slipStmt = db.prepare(
      `INSERT INTO payslips (id, run_id, company_id, employee_id, base_salary, standard_days, worked_days, overtime_hours,
        overtime_pay, bonus, allowance, gross, advance, deductions, taxable_income, income_tax_rate, income_tax,
        social_tax_rate, social_tax, net_pay)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    let totalGross = 0, totalBonus = 0, totalDeductions = 0, totalAdvance = 0, totalIncomeTax = 0, totalSocialTax = 0, totalNet = 0;

    for (const e of employees) {
      const attRows = db
        .prepare('SELECT COUNT(*) AS c FROM attendance WHERE company_id=? AND employee_id=? AND date BETWEEN ? AND ?')
        .get(ctx.companyId, e.id, periodStart, periodEnd) as { c: number };
      const att = db
        .prepare(
          `SELECT COUNT(*) AS days, COALESCE(SUM(overtime_hours), 0) AS ot FROM attendance
           WHERE company_id=? AND employee_id=? AND date BETWEEN ? AND ? AND status IN ('present','late','remote')`,
        )
        .get(ctx.companyId, e.id, periodStart, periodEnd) as { days: number; ot: number };

      const workedDays = attRows.c > 0 ? Math.min(att.days, standardDays) : standardDays;
      const base = round2((e.salary * workedDays) / standardDays);
      const overtimePay = round2(att.ot * (e.salary / (standardDays * 8)) * 1.5);

      const items = db
        .prepare(
          `SELECT type, COALESCE(SUM(amount), 0) AS amount FROM payroll_items
           WHERE company_id=? AND employee_id=? AND month=? AND run_id IS NULL GROUP BY type`,
        )
        .all(ctx.companyId, e.id, month) as Array<{ type: string; amount: number }>;
      const sumOf = (t: string) => round2(items.find((i) => i.type === t)?.amount ?? 0);
      const bonus = sumOf('bonus');
      const allowance = sumOf('allowance');
      const advance = sumOf('advance');
      const deduction = sumOf('deduction');

      const gross = round2(base + overtimePay + bonus + allowance);
      const taxable = Math.max(round2(gross - deduction), 0);
      const incomeTax = round2((taxable * jshdsRate) / 100);
      const socialTax = round2((gross * socialRate) / 100);
      const net = round2(gross - incomeTax - advance - deduction);
      if (net < 0) {
        throw unprocessable(`${e.full_name}: avans va ushlovlar ish haqidan oshib ketgan (${net.toLocaleString('ru-RU')} so‘m)`, 'NEGATIVE_NET');
      }

      slipStmt.run(
        newId('slip'), runId, ctx.companyId, e.id, base, standardDays, workedDays, att.ot, overtimePay, bonus, allowance,
        gross, advance, deduction, taxable, jshdsRate, incomeTax, socialRate, socialTax, net,
      );

      const costAcc = e.cost_account_id ?? adminAcc.id;
      costByAcc.set(costAcc, round2((costByAcc.get(costAcc) ?? 0) + gross + socialTax));
      totalGross = round2(totalGross + gross);
      totalBonus = round2(totalBonus + bonus + allowance);
      totalDeductions = round2(totalDeductions + deduction);
      totalAdvance = round2(totalAdvance + advance);
      totalIncomeTax = round2(totalIncomeTax + incomeTax);
      totalSocialTax = round2(totalSocialTax + socialTax);
      totalNet = round2(totalNet + net);
    }

    const lines: JournalLineInput[] = [];
    for (const [accId, amount] of costByAcc) {
      if (amount > 0.005) lines.push({ accountId: accId, debit: amount, credit: 0, memo: `Ish haqi ${month}` });
    }
    if (totalGross > 0.005) lines.push({ accountCode: '5210', debit: 0, credit: totalGross, memo: `Ish haqi hisoblandi ${month}` });
    if (totalSocialTax > 0.005) lines.push({ accountCode: '5130', debit: 0, credit: totalSocialTax, memo: `Ijtimoiy soliq ${month}` });
    if (totalIncomeTax > 0.005) {
      lines.push({ accountCode: '5210', debit: totalIncomeTax, credit: 0, memo: `JShDS ushlindi ${month}` });
      lines.push({ accountCode: '5120', debit: 0, credit: totalIncomeTax, memo: `JShDS ${month}` });
    }
    if (totalDeductions > 0.005) {
      lines.push({ accountCode: '5210', debit: totalDeductions, credit: 0, memo: `Ushlovlar ${month}` });
      lines.push({ accountCode: '5300', debit: 0, credit: totalDeductions, memo: `Ushlovlar ${month}` });
    }

    const entry = postEntry(db, ctx.companyId, {
      date: periodEnd,
      description: `Ish haqi hisoblandi — ${month} (${employees.length} xodim)`,
      sourceType: 'payroll',
      sourceId: runId,
      createdBy: ctx.userId,
      lines,
    });

    db.prepare('UPDATE payroll_items SET run_id=? WHERE company_id=? AND month=? AND run_id IS NULL').run(runId, ctx.companyId, month);
    db.prepare(
      `UPDATE payroll_runs SET status='posted', employee_count=?, total_gross=?, total_bonus=?, total_deductions=?,
        total_advance=?, total_income_tax=?, total_social_tax=?, total_net=?, journal_entry_id=? WHERE id=?`,
    ).run(employees.length, totalGross, totalBonus, totalDeductions, totalAdvance, totalIncomeTax, totalSocialTax, totalNet, entry.id, runId);

    return getPayrollRun(db, ctx.companyId, runId);
  });
}

export function getPayrollRun(db: DB, companyId: string, id: string) {
  const run = db.prepare('SELECT * FROM payroll_runs WHERE company_id=? AND id=?').get(companyId, id) as Record<string, unknown> | undefined;
  if (!run) throw notFound('Ish haqi hisoboti topilmadi');
  const payslips = db
    .prepare(
      `SELECT ps.*, e.full_name, e.code AS employee_code, d.name AS department_name, p.title AS position_title
       FROM payslips ps
       JOIN employees e ON e.id = ps.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
       WHERE ps.run_id=? ORDER BY e.full_name`,
    )
    .all(id);
  return { ...run, payslips };
}

export function payPayroll(db: DB, ctx: Ctx, runId: string, input: { cashAccountId: string; date: string }) {
  return tx(db, () => {
    const run = db.prepare('SELECT * FROM payroll_runs WHERE company_id=? AND id=?').get(ctx.companyId, runId) as
      | { id: string; month: string; status: string; total_net: number; number: string }
      | undefined;
    if (!run) throw notFound('Ish haqi hisoboti topilmadi');
    if (run.status === 'paid') throw conflict('Ish haqi allaqachon to‘langan', 'ALREADY_PAID');
    if (run.status !== 'posted') throw conflict('Avval ish haqini hisoblang', 'NOT_POSTED');
    if (run.total_net <= 0) throw unprocessable('To‘lanadigan summa 0', 'ZERO_AMOUNT');

    const result = createPayment(db, ctx, {
      date: input.date,
      direction: 'out',
      kind: 'payroll',
      counterpartyType: 'employee',
      cashAccountId: input.cashAccountId,
      amount: run.total_net,
      description: `Ish haqi to‘lovi — ${run.month}`,
      skipApproval: true,
    });
    db.prepare("UPDATE payroll_runs SET status='paid', paid_at=?, payment_journal_entry_id=? WHERE id=?").run(
      input.date, (result.payment as { journal_entry_id: string | null }).journal_entry_id, run.id,
    );
    return getPayrollRun(db, ctx.companyId, run.id);
  });
}

export interface PayrollItemInput {
  employeeId: string;
  type: 'bonus' | 'allowance' | 'advance' | 'deduction';
  amount: number;
  month: string;
  date?: string;
  description?: string;
  cashAccountId?: string;
}

export function createPayrollItem(db: DB, ctx: Ctx, input: PayrollItemInput) {
  return tx(db, () => {
    const emp = db.prepare('SELECT id, full_name FROM employees WHERE company_id=? AND id=?').get(ctx.companyId, input.employeeId) as { id: string; full_name: string } | undefined;
    if (!emp) throw notFound('Xodim topilmadi');
    if (!['bonus', 'allowance', 'advance', 'deduction'].includes(input.type)) throw unprocessable('Tur noto‘g‘ri', 'INVALID_TYPE');
    const amount = round2(Number(input.amount));
    if (!(amount > 0)) throw unprocessable('Summa 0 dan katta bo‘lishi kerak', 'INVALID_AMOUNT');
    if (!/^\d{4}-\d{2}$/.test(input.month)) throw unprocessable('Oy formati noto‘g‘ri', 'INVALID_MONTH');
    const run = db.prepare('SELECT id FROM payroll_runs WHERE company_id=? AND month=?').get(ctx.companyId, input.month);
    if (run) throw conflict(`${input.month} oyi ish haqi allaqachon hisoblangan — o‘zgartirib bo‘lmaydi`, 'PAYROLL_CLOSED');

    const date = input.date ?? todayISO();
    let paymentId: string | null = null;
    if (input.type === 'advance' && input.cashAccountId) {
      const res = createPayment(db, ctx, {
        date,
        direction: 'out',
        kind: 'payroll',
        counterpartyType: 'employee',
        counterpartyId: emp.id,
        cashAccountId: input.cashAccountId,
        amount,
        description: `Avans — ${emp.full_name} (${input.month})`,
        skipApproval: true,
      });
      paymentId = (res.payment as { id: string }).id;
    }

    const id = newId('pit');
    db.prepare(
      `INSERT INTO payroll_items (id, company_id, employee_id, type, amount, month, date, description, payment_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, ctx.companyId, emp.id, input.type, amount, input.month, date, input.description ?? null, paymentId, ctx.userId, nowISO());
    return { id, paymentId };
  });
}

export interface AttendanceRow {
  employeeId: string;
  date: string;
  status: string;
  checkIn?: string | null;
  checkOut?: string | null;
  hours?: number;
  overtimeHours?: number;
  notes?: string;
}

export function upsertAttendance(db: DB, ctx: Ctx, rows: AttendanceRow[]) {
  return tx(db, () => {
    let count = 0;
    for (const r of rows) {
      if (!isValidDate(r.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
      if (!ATTENDANCE_STATUS_LABELS[r.status]) throw unprocessable('Davomat holati noto‘g‘ri', 'INVALID_STATUS');
      const emp = db.prepare('SELECT id FROM employees WHERE company_id=? AND id=?').get(ctx.companyId, r.employeeId);
      if (!emp) throw notFound('Xodim topilmadi');
      const worked = r.status === 'present' || r.status === 'late' || r.status === 'remote';
      const hours = r.hours !== undefined ? Number(r.hours) : worked ? 8 : 0;
      const overtime = r.overtimeHours !== undefined ? Number(r.overtimeHours) : 0;
      if (hours < 0 || hours > 24 || overtime < 0) throw unprocessable('Ish soatlari noto‘g‘ri', 'INVALID_HOURS');
      db.prepare(
        `INSERT INTO attendance (id, company_id, employee_id, date, status, check_in, check_out, hours, overtime_hours, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(company_id, employee_id, date) DO UPDATE SET
           status=excluded.status, check_in=excluded.check_in, check_out=excluded.check_out,
           hours=excluded.hours, overtime_hours=excluded.overtime_hours, notes=excluded.notes`,
      ).run(newId('att'), ctx.companyId, r.employeeId, r.date, r.status, r.checkIn ?? null, r.checkOut ?? null, hours, overtime, r.notes ?? null);
      count++;
    }
    return { count };
  });
}

export function createLeave(db: DB, ctx: Ctx, input: { employeeId: string; type: string; startDate: string; endDate: string; reason?: string }) {
  return tx(db, () => {
    const emp = db.prepare('SELECT id, full_name FROM employees WHERE company_id=? AND id=?').get(ctx.companyId, input.employeeId) as { id: string; full_name: string } | undefined;
    if (!emp) throw notFound('Xodim topilmadi');
    if (!LEAVE_TYPE_LABELS[input.type]) throw unprocessable('Ta’til turi noto‘g‘ri', 'INVALID_TYPE');
    if (!isValidDate(input.startDate) || !isValidDate(input.endDate) || input.endDate < input.startDate) {
      throw unprocessable('Sanalar noto‘g‘ri', 'INVALID_DATES');
    }
    const days = eachDay(input.startDate, input.endDate).length;
    const overlap = db
      .prepare(
        `SELECT COUNT(*) AS c FROM leaves WHERE company_id=? AND employee_id=? AND status IN ('pending','approved')
         AND start_date <= ? AND end_date >= ?`,
      )
      .get(ctx.companyId, emp.id, input.endDate, input.startDate) as { c: number };
    if (overlap.c > 0) throw conflict('Ushbu sanalar uchun ta’til so‘rovi allaqachon mavjud', 'LEAVE_OVERLAP');

    const id = newId('lve');
    db.prepare(
      `INSERT INTO leaves (id, company_id, employee_id, type, start_date, end_date, days, status, reason, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).run(id, ctx.companyId, emp.id, input.type, input.startDate, input.endDate, days, input.reason ?? null, ctx.userId, nowISO());

    const approval = insertApproval(db, ctx.companyId, {
      type: 'leave',
      title: `Ta’til so‘rovi — ${emp.full_name}`,
      description: `${LEAVE_TYPE_LABELS[input.type]}: ${input.startDate} — ${input.endDate} (${days} kun)`,
      requestedBy: ctx.userId,
      relatedType: 'leave',
      relatedId: id,
      payload: { leaveId: id },
    });
    return { id, approval };
  });
}

export function decideLeave(db: DB, ctx: Ctx, leaveId: string, decision: 'approved' | 'rejected', note?: string) {
  return tx(db, () => {
    const leave = db.prepare('SELECT * FROM leaves WHERE company_id=? AND id=?').get(ctx.companyId, leaveId) as
      | { id: string; employee_id: string; status: string; start_date: string; end_date: string }
      | undefined;
    if (!leave) throw notFound('Ta’til so‘rovi topilmadi');
    if (leave.status !== 'pending') throw conflict('So‘rov allaqachon ko‘rib chiqilgan', 'ALREADY_DECIDED');
    db.prepare('UPDATE leaves SET status=?, approved_by=?, approved_at=? WHERE id=?').run(decision, ctx.userId, nowISO(), leave.id);
    if (decision === 'approved') {
      for (const d of eachDay(leave.start_date, leave.end_date)) {
        db.prepare(
          `INSERT INTO attendance (id, company_id, employee_id, date, status, hours, overtime_hours, notes)
           VALUES (?, ?, ?, ?, 'leave', 0, 0, ?)
           ON CONFLICT(company_id, employee_id, date) DO UPDATE SET status='leave', hours=0, overtime_hours=0, notes=excluded.notes`,
        ).run(newId('att'), ctx.companyId, leave.employee_id, d, note ?? 'Ta’til');
      }
    }
    return { id: leave.id, status: decision };
  });
}

export function employeeProfile(db: DB, companyId: string, employeeId: string) {
  const emp = db
    .prepare(
      `SELECT e.*, d.name AS department_name, p.title AS position_title
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
       WHERE e.company_id=? AND e.id=?`,
    )
    .get(companyId, employeeId) as Record<string, unknown> | undefined;
  if (!emp) throw notFound('Xodim topilmadi');
  const today = todayISO();
  const month = today.slice(0, 7);
  const attendanceMonth = db
    .prepare(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN status IN ('present','late','remote') THEN 1 ELSE 0 END) AS worked,
        SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) AS late,
        SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) AS absent,
        COALESCE(SUM(overtime_hours), 0) AS overtime
       FROM attendance WHERE company_id=? AND employee_id=? AND date BETWEEN ? AND ?`,
    )
    .get(companyId, employeeId, `${month}-01`, lastDayOfMonth(month)) as Record<string, number>;
  const payslips = db
    .prepare(
      `SELECT ps.*, pr.month, pr.status AS run_status, pr.number AS run_number
       FROM payslips ps JOIN payroll_runs pr ON pr.id = ps.run_id
       WHERE ps.company_id=? AND ps.employee_id=? ORDER BY pr.month DESC LIMIT 12`,
    )
    .all(companyId, employeeId);
  const leaves = db.prepare('SELECT * FROM leaves WHERE company_id=? AND employee_id=? ORDER BY start_date DESC LIMIT 20').all(companyId, employeeId);
  const items = db
    .prepare('SELECT * FROM payroll_items WHERE company_id=? AND employee_id=? ORDER BY date DESC LIMIT 30')
    .all(companyId, employeeId);
  const documents = db
    .prepare('SELECT id, filename, mime_type, size, uploaded_at FROM attachments WHERE company_id=? AND employee_id=? ORDER BY uploaded_at DESC')
    .all(companyId, employeeId);
  return { ...emp, attendanceMonth, payslips, leaves, items, documents };
}

export function payrollSummary(db: DB, companyId: string, from: string, to: string) {
  const runs = db
    .prepare('SELECT * FROM payroll_runs WHERE company_id=? AND period_end BETWEEN ? AND ? ORDER BY month')
    .all(companyId, from, to) as Array<Record<string, unknown>>;
  const byDepartment = db
    .prepare(
      `SELECT d.name AS department, COALESCE(SUM(ps.gross), 0) AS gross, COALESCE(SUM(ps.net_pay), 0) AS net,
              COALESCE(SUM(ps.income_tax), 0) AS income_tax, COALESCE(SUM(ps.social_tax), 0) AS social_tax,
              COUNT(ps.id) AS employees
       FROM payslips ps
       JOIN payroll_runs pr ON pr.id = ps.run_id
       JOIN employees e ON e.id = ps.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       WHERE ps.company_id=? AND pr.period_end BETWEEN ? AND ?
       GROUP BY d.id ORDER BY gross DESC`,
    )
    .all(companyId, from, to);
  return {
    runs,
    byDepartment,
    totals: {
      gross: sum2(runs.map((r) => Number(r.total_gross))),
      net: sum2(runs.map((r) => Number(r.total_net))),
      incomeTax: sum2(runs.map((r) => Number(r.total_income_tax))),
      socialTax: sum2(runs.map((r) => Number(r.total_social_tax))),
      advance: sum2(runs.map((r) => Number(r.total_advance))),
    },
  };
}

export { addDays };
