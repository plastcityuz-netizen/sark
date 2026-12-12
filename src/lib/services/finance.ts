import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, Direction, JournalLineInput } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { addDays, diffDays, eachDay, isValidDate, nowISO, todayISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountByCode, assertPeriodOpen, nextNumber, postEntry, reverseEntry } from '@/lib/accounting/engine';
import { ACCOUNT_CODES as C } from '@/lib/accounting/chart';
import { cashBalance, cashFlow } from '@/lib/accounting/reports';
import { recalcInvoiceStatus } from './invoices';
import { getNumberSetting } from './settings';
import { insertApproval } from './approval-core';
import { PAYMENT_KIND_LABELS } from '@/lib/labels';
export { PAYMENT_KIND_LABELS };

export interface CashAccountRow {
  id: string;
  company_id: string;
  name: string;
  type: string;
  account_id: string;
  bank_name: string | null;
  account_number: string | null;
  card_number: string | null;
  currency: string;
  is_active: number;
}

export interface PaymentInput {
  date: string;
  direction: Direction;
  kind?: 'customer_payment' | 'supplier_payment' | 'expense' | 'tax' | 'payroll' | 'advance' | 'transfer' | 'other';
  counterpartyType?: string | null;
  counterpartyId?: string | null;
  cashAccountId: string;
  toCashAccountId?: string | null;
  amount: number;
  method?: string;
  reference?: string;
  description?: string;
  allocations?: Array<{ invoiceId: string; amount: number }>;
  projectId?: string | null;
  expenseAccountId?: string | null;
  taxPeriodId?: string | null;
  idempotencyKey?: string;
  skipApproval?: boolean;
}

function loadCashAccount(db: DB, companyId: string, id: string): CashAccountRow {
  const row = db.prepare('SELECT * FROM cash_accounts WHERE company_id=? AND id=?').get(companyId, id) as CashAccountRow | undefined;
  if (!row) throw notFound('Kassa yoki bank hisobi topilmadi');
  if (!row.is_active) throw unprocessable('Hisob faol emas', 'CASH_ACCOUNT_INACTIVE');
  return row;
}

function resolveAccountCode(db: DB, companyId: string, accountId: string | null | undefined, fallback: string): string {
  if (!accountId) return fallback;
  const row = db.prepare('SELECT code FROM accounts WHERE company_id=? AND id=?').get(companyId, accountId) as { code: string } | undefined;
  if (!row) throw notFound('Hisob topilmadi');
  return row.code;
}

export function createPayment(db: DB, ctx: Ctx, input: PaymentInput) {
  return tx(db, () => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare('SELECT id FROM payments WHERE company_id=? AND idempotency_key=?')
        .get(ctx.companyId, input.idempotencyKey) as { id: string } | undefined;
      if (existing) return { payment: getPayment(db, ctx.companyId, existing.id), duplicate: true, pendingApproval: false };
    }
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri formatda', 'INVALID_DATE');
    if (input.direction !== 'in' && input.direction !== 'out') throw unprocessable('Yo‘nalish noto‘g‘ri', 'INVALID_DIRECTION');
    const amount = round2(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw unprocessable('To‘lov summasi 0 dan katta bo‘lishi kerak', 'INVALID_AMOUNT');

    const from = loadCashAccount(db, ctx.companyId, input.cashAccountId);
    const kind = input.kind ?? (input.direction === 'in' ? 'customer_payment' : 'supplier_payment');
    let to: CashAccountRow | null = null;
    if (kind === 'transfer') {
      if (!input.toCashAccountId) throw unprocessable('Qabul qiluvchi hisob ko‘rsatilmagan', 'NO_TARGET_ACCOUNT');
      to = loadCashAccount(db, ctx.companyId, input.toCashAccountId);
      if (to.id === from.id) throw unprocessable('Yuboruvchi va qabul qiluvchi hisob bir xil bo‘lmasligi kerak', 'SAME_ACCOUNT');
    }

    if (input.counterpartyId && (kind === 'customer_payment' || kind === 'advance')) {
      const c = db.prepare('SELECT id FROM customers WHERE company_id=? AND id=?').get(ctx.companyId, input.counterpartyId);
      if (!c) throw notFound('Mijoz topilmadi');
    }
    if (input.counterpartyId && kind === 'supplier_payment') {
      const s = db.prepare('SELECT id FROM suppliers WHERE company_id=? AND id=?').get(ctx.companyId, input.counterpartyId);
      if (!s) throw notFound('Ta’minotchi topilmadi');
    }

    if (input.reference) {
      const dup = db
        .prepare("SELECT number FROM payments WHERE company_id=? AND reference=? AND status != 'void'")
        .get(ctx.companyId, input.reference) as { number: string } | undefined;
      if (dup) {
        throw conflict(
          `“${input.reference}” referensiyali to‘lov allaqachon mavjud (${dup.number}). Takroriy to‘lovga yo‘l qo‘yilmadi.`,
          'DUPLICATE_REFERENCE',
        );
      }
    }

    const allocations = (input.allocations ?? []).filter((a) => Number(a.amount) > 0);
    const allocTotal = sum2(allocations.map((a) => round2(Number(a.amount))));
    if (allocTotal > amount + 0.01) {
      throw unprocessable(`Hisob-fakturalarga biriktirilgan summa (${allocTotal}) to‘lov summasidan (${amount}) oshmasligi kerak`, 'ALLOCATION_EXCEEDS');
    }
    for (const a of allocations) {
      const inv = db
        .prepare('SELECT id, type, number, status, counterparty_id FROM invoices WHERE company_id=? AND id=?')
        .get(ctx.companyId, a.invoiceId) as { id: string; type: string; number: string; status: string; counterparty_id: string } | undefined;
      if (!inv) throw notFound('Hisob-faktura topilmadi');
      const expectedType = input.direction === 'in' ? 'sales' : 'purchase';
      if (inv.type !== expectedType) throw unprocessable(`Hisob-faktura ${inv.number} turi mos emas`, 'ALLOCATION_TYPE_MISMATCH');
      if (inv.status === 'void' || inv.status === 'draft') throw unprocessable(`Hisob-faktura ${inv.number} qayd etilmagan`, 'ALLOCATION_NOT_POSTED');
      if (input.counterpartyId && inv.counterparty_id !== input.counterpartyId) {
        throw unprocessable(`Hisob-faktura ${inv.number} boshqa kontragentga tegishli`, 'ALLOCATION_COUNTERPARTY_MISMATCH');
      }
    }

    const threshold = getNumberSetting(db, ctx.companyId, 'approval_threshold_payment', 150_000_000);
    const needsApproval =
      !input.skipApproval &&
      input.direction === 'out' &&
      kind !== 'transfer' &&
      kind !== 'tax' &&
      kind !== 'payroll' &&
      amount > threshold;

    const id = newId('pay');
    const number = nextNumber(db, ctx.companyId, input.direction === 'in' ? 'payment_in' : 'payment_out', input.date.slice(0, 4));
    db.prepare(
      `INSERT INTO payments
        (id, company_id, number, date, direction, kind, counterparty_type, counterparty_id, cash_account_id,
         to_cash_account_id, amount, currency, exchange_rate, method, reference, description, status, project_id,
         tax_period_id, expense_account_id, created_by, created_at, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UZS', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, number, input.date, input.direction, kind,
      input.counterpartyType ?? (kind === 'customer_payment' || kind === 'advance' ? 'customer' : kind === 'supplier_payment' ? 'supplier' : kind === 'tax' ? 'tax' : null),
      input.counterpartyId ?? null, from.id, to?.id ?? null, amount,
      input.method ?? (from.type === 'cash' ? 'cash' : 'bank_transfer'), input.reference ?? null, input.description ?? null,
      needsApproval ? 'pending_approval' : 'draft', input.projectId ?? null, input.taxPeriodId ?? null,
      input.expenseAccountId ?? null, ctx.userId, nowISO(), input.idempotencyKey ?? null,
    );

    const allocStmt = db.prepare('INSERT INTO payment_allocations (id, payment_id, invoice_id, amount) VALUES (?, ?, ?, ?)');
    for (const a of allocations) {
      allocStmt.run(newId('pal'), id, a.invoiceId, round2(Number(a.amount)));
    }

    if (needsApproval) {
      const approval = insertApproval(db, ctx.companyId, {
        type: 'payment',
        title: `${PAYMENT_KIND_LABELS[kind] ?? 'To‘lov'} — ${number}`,
        description: `${input.description ?? ''} (${from.name})`.trim(),
        amount,
        priority: amount > threshold * 3 ? 'high' : 'normal',
        requestedBy: ctx.userId,
        relatedType: 'payment',
        relatedId: id,
        payload: { paymentId: id },
      });
      db.prepare('UPDATE payments SET approval_id=? WHERE id=?').run(approval.id, id);
      return { payment: getPayment(db, ctx.companyId, id), pendingApproval: true, approval };
    }

    postPaymentRecord(db, ctx, id);
    return { payment: getPayment(db, ctx.companyId, id), pendingApproval: false };
  });
}

/** Posts a (draft / approved) payment: allocations, balanced entry, invoice statuses. */
export function postPaymentRecord(db: DB, ctx: Ctx, paymentId: string): void {
  const pay = db.prepare('SELECT * FROM payments WHERE company_id=? AND id=?').get(ctx.companyId, paymentId) as
    | {
        id: string; number: string; date: string; direction: Direction; kind: string; amount: number; status: string;
        cash_account_id: string; to_cash_account_id: string | null; counterparty_id: string | null;
        description: string | null; project_id: string | null; tax_period_id: string | null; expense_account_id: string | null;
      }
    | undefined;
  if (!pay) throw notFound('To‘lov topilmadi');
  if (pay.status !== 'draft' && pay.status !== 'pending_approval') {
    throw conflict('To‘lov allaqachon qayd etilgan', 'ALREADY_POSTED');
  }
  assertPeriodOpen(db, ctx.companyId, pay.date);

  const from = loadCashAccount(db, ctx.companyId, pay.cash_account_id);
  const allocs = db
    .prepare('SELECT * FROM payment_allocations WHERE payment_id=?')
    .all(pay.id) as Array<{ invoice_id: string; amount: number }>;

  let allocated = 0;
  for (const a of allocs) {
    const inv = db
      .prepare('SELECT id, number, total, paid_amount, status FROM invoices WHERE company_id=? AND id=?')
      .get(ctx.companyId, a.invoice_id) as { id: string; number: string; total: number; paid_amount: number; status: string } | undefined;
    if (!inv) throw notFound('Hisob-faktura topilmadi');
    const outstanding = round2(inv.total - inv.paid_amount);
    if (a.amount > outstanding + 0.01) {
      throw unprocessable(
        `Hisob-faktura ${inv.number} qoldig‘i (${outstanding.toLocaleString('ru-RU')}) dan ko‘p to‘lov biriktirib bo‘lmaydi`,
        'OVER_ALLOCATION',
      );
    }
    db.prepare('UPDATE invoices SET paid_amount = ROUND(paid_amount + ?, 2) WHERE id=?').run(a.amount, inv.id);
    recalcInvoiceStatus(db, inv.id);
    allocated = round2(allocated + a.amount);
  }
  if (allocated > pay.amount + 0.01) throw unprocessable('Biriktirilgan summa to‘lovdan oshib ketdi', 'ALLOCATION_EXCEEDS');
  const remainder = round2(pay.amount - allocated);

  const lines: JournalLineInput[] = [];
  const cpType = pay.direction === 'in' ? 'customer' : 'supplier';
  const cp = { counterpartyType: cpType, counterpartyId: pay.counterparty_id };
  const cashLine = (debit: number, credit: number): JournalLineInput => ({
    accountId: from.account_id, debit, credit, memo: pay.description ?? pay.number, ...cp,
  });

  switch (pay.kind) {
    case 'customer_payment':
      lines.push(cashLine(pay.amount, 0));
      if (allocated > 0.005) lines.push({ accountCode: C.receivable, debit: 0, credit: allocated, memo: `To‘lov ${pay.number}`, ...cp });
      if (remainder > 0.005) lines.push({ accountCode: C.advanceReceived, debit: 0, credit: remainder, memo: `Avans ${pay.number}`, ...cp });
      break;
    case 'advance':
      lines.push(cashLine(pay.amount, 0));
      lines.push({ accountCode: C.advanceReceived, debit: 0, credit: pay.amount, memo: `Avans ${pay.number}`, ...cp });
      break;
    case 'supplier_payment':
      if (allocated > 0.005) lines.push({ accountCode: C.payable, debit: allocated, credit: 0, memo: `To‘lov ${pay.number}`, ...cp });
      if (remainder > 0.005) lines.push({ accountCode: C.advanceGiven, debit: remainder, credit: 0, memo: `Avans ${pay.number}`, ...cp });
      lines.push(cashLine(0, pay.amount));
      break;
    case 'expense':
      lines.push({ accountCode: resolveAccountCode(db, ctx.companyId, pay.expense_account_id, C.admin), debit: pay.amount, credit: 0, memo: pay.description ?? pay.number, projectId: pay.project_id });
      lines.push(cashLine(0, pay.amount));
      break;
    case 'tax': {
      let code = resolveAccountCode(db, ctx.companyId, pay.expense_account_id, C.vat);
      if (pay.tax_period_id) {
        const tp = db.prepare('SELECT tax_type FROM tax_periods WHERE company_id=? AND id=?').get(ctx.companyId, pay.tax_period_id) as { tax_type: string } | undefined;
        if (tp && !pay.expense_account_id) {
          const setting = db.prepare('SELECT account_id FROM tax_settings WHERE company_id=? AND tax_type=? ORDER BY effective_from DESC LIMIT 1').get(ctx.companyId, tp.tax_type) as { account_id: string | null } | undefined;
          if (setting?.account_id) code = resolveAccountCode(db, ctx.companyId, setting.account_id, code);
        }
      }
      lines.push({ accountCode: code, debit: pay.amount, credit: 0, memo: pay.description ?? `Soliq to‘lovi ${pay.number}` });
      lines.push(cashLine(0, pay.amount));
      break;
    }
    case 'payroll':
      lines.push({ accountCode: C.payroll, debit: pay.amount, credit: 0, memo: pay.description ?? `Ish haqi ${pay.number}` });
      lines.push(cashLine(0, pay.amount));
      break;
    case 'transfer': {
      const target = loadCashAccount(db, ctx.companyId, pay.to_cash_account_id!);
      lines.push({ accountId: target.account_id, debit: pay.amount, credit: 0, memo: `O‘tkazma ${pay.number}` });
      lines.push({ accountId: from.account_id, debit: 0, credit: pay.amount, memo: `O‘tkazma ${pay.number}` });
      break;
    }
    default:
      if (pay.direction === 'in') {
        lines.push(cashLine(pay.amount, 0));
        lines.push({ accountCode: resolveAccountCode(db, ctx.companyId, pay.expense_account_id, C.otherIncome), debit: 0, credit: pay.amount, memo: pay.description ?? pay.number });
      } else {
        lines.push({ accountCode: resolveAccountCode(db, ctx.companyId, pay.expense_account_id, C.otherExpense), debit: pay.amount, credit: 0, memo: pay.description ?? pay.number, projectId: pay.project_id });
        lines.push(cashLine(0, pay.amount));
      }
  }

  const entry = postEntry(db, ctx.companyId, {
    date: pay.date,
    description: `${PAYMENT_KIND_LABELS[pay.kind] ?? 'To‘lov'} ${pay.number}${pay.description ? ` — ${pay.description}` : ''}`,
    sourceType: 'payment',
    sourceId: pay.id,
    createdBy: ctx.userId,
    lines,
  });
  db.prepare("UPDATE payments SET status='posted', journal_entry_id=? WHERE id=?").run(entry.id, pay.id);

  if (pay.tax_period_id) {
    const tp = db.prepare('SELECT id, tax_amount, paid_amount FROM tax_periods WHERE company_id=? AND id=?').get(ctx.companyId, pay.tax_period_id) as
      | { id: string; tax_amount: number; paid_amount: number }
      | undefined;
    if (tp) {
      const paid = round2(tp.paid_amount + pay.amount);
      db.prepare('UPDATE tax_periods SET paid_amount=?, status=?, paid_at=? WHERE id=?').run(
        paid, paid >= tp.tax_amount - 0.01 ? 'paid' : 'calculated', pay.date, tp.id,
      );
    }
  }
}

export function voidPayment(db: DB, ctx: Ctx, paymentId: string, reason: string) {
  return tx(db, () => {
    const pay = db.prepare('SELECT * FROM payments WHERE company_id=? AND id=?').get(ctx.companyId, paymentId) as
      | { id: string; status: string; journal_entry_id: string | null; number: string; tax_period_id: string | null; approval_id: string | null }
      | undefined;
    if (!pay) throw notFound('To‘lov topilmadi');
    if (pay.status === 'void') throw conflict('To‘lov allaqachon bekor qilingan', 'ALREADY_VOID');

    if (pay.status === 'pending_approval' || pay.status === 'draft') {
      db.prepare('DELETE FROM payment_allocations WHERE payment_id=?').run(pay.id);
      db.prepare("UPDATE payments SET status='void' WHERE id=?").run(pay.id);
      if (pay.approval_id) {
        db.prepare("UPDATE approvals SET status='cancelled', decided_at=?, decision_note=? WHERE id=? AND status='pending'").run(nowISO(), reason, pay.approval_id);
      }
      return { voided: true, wasPending: true };
    }

    const allocs = db.prepare('SELECT * FROM payment_allocations WHERE payment_id=?').all(pay.id) as Array<{ invoice_id: string; amount: number }>;
    for (const a of allocs) {
      db.prepare('UPDATE invoices SET paid_amount = ROUND(MAX(paid_amount - ?, 0), 2) WHERE id=?').run(a.amount, a.invoice_id);
      recalcInvoiceStatus(db, a.invoice_id);
    }
    if (pay.tax_period_id) {
      db.prepare("UPDATE tax_periods SET paid_amount = ROUND(MAX(paid_amount - ?, 0), 2), status='calculated' WHERE id=?").run(
        (db.prepare('SELECT amount FROM payments WHERE id=?').get(pay.id) as { amount: number }).amount,
        pay.tax_period_id,
      );
    }
    if (pay.journal_entry_id) reverseEntry(db, ctx.companyId, pay.journal_entry_id, { reason, createdBy: ctx.userId });
    db.prepare('DELETE FROM payment_allocations WHERE payment_id=?').run(pay.id);
    db.prepare("UPDATE payments SET status='void' WHERE id=?").run(pay.id);
    return { voided: true };
  });
}

export function getPayment(db: DB, companyId: string, id: string) {
  const row = db
    .prepare(
      `SELECT p.*, ca.name AS cash_account_name, ca.type AS cash_account_type, tca.name AS to_cash_account_name,
              c.name AS customer_name, s.name AS supplier_name, a.code AS expense_account_code, a.name AS expense_account_name
       FROM payments p
       JOIN cash_accounts ca ON ca.id = p.cash_account_id
       LEFT JOIN cash_accounts tca ON tca.id = p.to_cash_account_id
       LEFT JOIN customers c ON c.id = p.counterparty_id AND p.counterparty_type='customer'
       LEFT JOIN suppliers s ON s.id = p.counterparty_id AND p.counterparty_type='supplier'
       LEFT JOIN accounts a ON a.id = p.expense_account_id
       WHERE p.company_id=? AND p.id=?`,
    )
    .get(companyId, id) as
    | (Row<'payments'> & {
        cash_account_name: string;
        cash_account_type: string;
        to_cash_account_name: string | null;
        customer_name: string | null;
        supplier_name: string | null;
        expense_account_code: string | null;
        expense_account_name: string | null;
      })
    | undefined;
  if (!row) throw notFound('To‘lov topilmadi');
  const allocations = db
    .prepare(
      `SELECT pa.amount, i.id AS invoice_id, i.number, i.date, i.total, i.paid_amount, i.type
       FROM payment_allocations pa JOIN invoices i ON i.id = pa.invoice_id WHERE pa.payment_id=?`,
    )
    .all(id) as Array<{ amount: number; invoice_id: string; number: string; date: string; total: number; paid_amount: number; type: string }>;
  return { ...row, allocations };
}

export function cashAccountsWithBalance(db: DB, companyId: string, asOf?: string) {
  return db
    .prepare(
      `SELECT ca.*, a.code AS account_code, a.name AS account_name,
        ROUND(COALESCE((
          SELECT SUM(jl.debit - jl.credit) FROM journal_lines jl
          JOIN journal_entries j ON j.id = jl.entry_id
          WHERE jl.account_id = ca.account_id AND j.status='posted' ${asOf ? 'AND j.date <= @asOf' : ''}
        ), 0), 2) AS balance
       FROM cash_accounts ca JOIN accounts a ON a.id = ca.account_id
       WHERE ca.company_id = @companyId
       ORDER BY ca.type, ca.name`,
    )
    .all(asOf ? { companyId, asOf } : { companyId }) as Array<CashAccountRow & { account_code: string; account_name: string; balance: number }>;
}

export interface CashAccountInput {
  name: string;
  type: 'cash' | 'bank' | 'card' | 'wallet';
  accountCode?: string;
  bankName?: string;
  accountNumber?: string;
  cardNumber?: string;
  currency?: string;
}

export function createCashAccount(db: DB, ctx: Ctx, input: CashAccountInput) {
  return tx(db, () => {
    if (!input.name?.trim()) throw unprocessable('Hisob nomi kiritilishi kerak', 'NAME_REQUIRED');
    const defaultCode = input.type === 'cash' ? C.cash : input.type === 'bank' ? C.bank : C.otherCash;
    const acc = accountByCode(db, ctx.companyId, input.accountCode || defaultCode);
    if (acc.type !== 'asset' || !['cash', 'bank'].includes(acc.subtype ?? '')) {
      throw unprocessable('Tanlangan hisob pul mablag‘lari hisobi emas', 'NOT_CASH_ACCOUNT');
    }
    const id = newId('csh');
    db.prepare(
      `INSERT INTO cash_accounts (id, company_id, name, type, account_id, bank_name, account_number, card_number, currency, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(id, ctx.companyId, input.name.trim(), input.type, acc.id, input.bankName ?? null, input.accountNumber ?? null, input.cardNumber ?? null, input.currency ?? 'UZS', nowISO());
    return { id };
  });
}

/* ───────────────────────── Budgets ───────────────────────── */

export function budgetVsActual(db: DB, companyId: string, from: string, to: string) {
  const budgets = db
    .prepare(
      `SELECT b.*, a.code AS account_code, a.name AS account_name, a.type AS account_type
       FROM budgets b LEFT JOIN accounts a ON a.id = b.account_id
       WHERE b.company_id=? AND b.period_start <= ? AND b.period_end >= ?
       ORDER BY b.period_start DESC, b.category`,
    )
    .all(companyId, to, from) as Array<{
    id: string; name: string; category: string; account_id: string | null; account_code: string | null; account_name: string | null;
    account_type: string | null; cost_center: string | null; period_start: string; period_end: string; planned_amount: number; notes: string | null;
  }>;

  // posted movement per account and day, fetched once for every budget account
  const accountIds = [...new Set(budgets.map((b) => b.account_id).filter((id): id is string => !!id))];
  const daily = new Map<string, Array<{ date: string; raw: number }>>();
  if (accountIds.length) {
    const rows = db
      .prepare(
        `SELECT jl.account_id, j.date, SUM(jl.debit - jl.credit) AS raw
         FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id
         WHERE jl.company_id=? AND jl.account_id IN (${accountIds.map(() => '?').join(',')})
           AND j.status='posted' AND j.date BETWEEN ? AND ?
         GROUP BY jl.account_id, j.date`,
      )
      .all(companyId, ...accountIds, from, to) as Array<{ account_id: string; date: string; raw: number }>;
    for (const r of rows) {
      const list = daily.get(r.account_id);
      if (list) list.push(r);
      else daily.set(r.account_id, [r]);
    }
  }

  return budgets.map((b) => {
    const overlapStart = b.period_start > from ? b.period_start : from;
    const overlapEnd = b.period_end < to ? b.period_end : to;
    const totalDays = Math.max(1, diffDays(b.period_start, b.period_end) + 1);
    const overlapDays = Math.max(0, diffDays(overlapStart, overlapEnd) + 1);
    const planned = round2((b.planned_amount * overlapDays) / totalDays);
    let actual = 0;
    if (b.account_id) {
      const raw = sum2((daily.get(b.account_id) ?? []).filter((d) => d.date >= overlapStart && d.date <= overlapEnd).map((d) => d.raw));
      actual = b.account_type === 'revenue' ? round2(-raw) : round2(raw);
    }
    const variance = round2(planned - actual);
    return {
      ...b,
      planned,
      actual,
      variance,
      used_pct: planned > 0 ? round2((actual / planned) * 100) : 0,
      status: planned > 0 && actual > planned ? 'over' : planned > 0 && actual >= planned * 0.9 ? 'warning' : 'ok',
    };
  });
}

/* ───────────────────────── Payment calendar ───────────────────────── */

export interface CalendarItem {
  id: string;
  type: 'supplier' | 'customer' | 'tax' | 'payroll';
  title: string;
  date: string;
  amount: number;
  status: 'overdue' | 'due_soon' | 'upcoming';
  days: number;
  link: string;
}

export function paymentCalendar(db: DB, companyId: string, from: string, to: string, includeOverdue = true): CalendarItem[] {
  const today = todayISO();
  const items: CalendarItem[] = [];
  const status = (date: string): CalendarItem['status'] =>
    date < today ? 'overdue' : diffDays(today, date) <= 7 ? 'due_soon' : 'upcoming';

  const invoices = db
    .prepare(
      `SELECT i.id, i.type, i.number, i.due_date, i.total - i.paid_amount AS outstanding,
              CASE WHEN i.type='sales' THEN c.name ELSE s.name END AS cp_name
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.counterparty_id AND i.type='sales'
       LEFT JOIN suppliers s ON s.id = i.counterparty_id AND i.type='purchase'
       WHERE i.company_id=? AND i.status IN ('posted','partial') AND i.total - i.paid_amount > 0.01
         AND i.due_date <= ? ${includeOverdue ? '' : 'AND i.due_date >= ?'}`,
    )
    .all(...(includeOverdue ? [companyId, to] : [companyId, to, from])) as Array<{
    id: string; type: string; number: string; due_date: string; outstanding: number; cp_name: string;
  }>;
  for (const inv of invoices) {
    items.push({
      id: inv.id,
      type: inv.type === 'sales' ? 'customer' : 'supplier',
      title: `${inv.number} — ${inv.cp_name}`,
      date: inv.due_date,
      amount: round2(inv.outstanding),
      status: status(inv.due_date),
      days: diffDays(today, inv.due_date),
      link: `/invoices?type=${inv.type}`,
    });
  }

  const taxes = db
    .prepare(
      `SELECT id, tax_type, due_date, tax_amount - paid_amount AS outstanding
       FROM tax_periods WHERE company_id=? AND tax_amount - paid_amount > 0.01 AND due_date <= ?`,
    )
    .all(companyId, to) as Array<{ id: string; tax_type: string; due_date: string; outstanding: number }>;
  for (const t of taxes) {
    items.push({
      id: t.id,
      type: 'tax',
      title: `Soliq to‘lovi (${t.tax_type.toUpperCase()})`,
      date: t.due_date,
      amount: round2(t.outstanding),
      status: status(t.due_date),
      days: diffDays(today, t.due_date),
      link: `/taxes?tab=calendar`,
    });
  }

  const runs = db
    .prepare("SELECT id, number, month, total_net FROM payroll_runs WHERE company_id=? AND status != 'paid' ORDER BY month")
    .all(companyId) as Array<{ id: string; number: string; month: string; total_net: number }>;
  for (const r of runs) {
    const payDate = `${addDays(`${r.month}-01`, 35).slice(0, 7)}-05`;
    if (payDate > to) continue;
    items.push({
      id: r.id,
      type: 'payroll',
      title: `Ish haqi to‘lovi — ${r.month}`,
      date: payDate,
      amount: round2(r.total_net),
      status: status(payDate),
      days: diffDays(today, payDate),
      link: `/hr?tab=payroll`,
    });
  }

  return items.sort((a, b) => a.date.localeCompare(b.date));
}

/* ───────────────────────── Cash forecast (estimate) ───────────────────────── */

export const COLLECTION_PROBABILITY = { current: 0.9, d30: 0.7, d60: 0.5, d90: 0.25 };

export function cashForecast(db: DB, companyId: string, days = 90) {
  const today = todayISO();
  const end = addDays(today, days);
  const opening = cashBalance(db, companyId, today);

  interface Flow { date: string; amount: number; label: string; kind: string }
  const inflows: Flow[] = [];
  const outflows: Flow[] = [];

  const ar = db
    .prepare(
      `SELECT i.id, i.number, i.due_date, i.total - i.paid_amount AS outstanding, c.name AS cp_name
       FROM invoices i JOIN customers c ON c.id = i.counterparty_id
       WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial')
         AND i.total - i.paid_amount > 0.01 AND i.due_date <= ?`,
    )
    .all(companyId, end) as Array<{ id: string; number: string; due_date: string; outstanding: number; cp_name: string }>;
  for (const inv of ar) {
    const overdue = diffDays(inv.due_date, today);
    const prob = overdue <= 0 ? COLLECTION_PROBABILITY.current : overdue <= 30 ? COLLECTION_PROBABILITY.d30 : overdue <= 60 ? COLLECTION_PROBABILITY.d60 : COLLECTION_PROBABILITY.d90;
    const date = overdue > 0 ? addDays(today, 7) : inv.due_date;
    inflows.push({ date, amount: round2(inv.outstanding * prob), label: `${inv.number} — ${inv.cp_name}`, kind: 'receivable' });
  }

  const ap = db
    .prepare(
      `SELECT i.id, i.number, i.due_date, i.total - i.paid_amount AS outstanding, s.name AS cp_name
       FROM invoices i JOIN suppliers s ON s.id = i.counterparty_id
       WHERE i.company_id=? AND i.type='purchase' AND i.status IN ('posted','partial')
         AND i.total - i.paid_amount > 0.01 AND i.due_date <= ?`,
    )
    .all(companyId, end) as Array<{ id: string; number: string; due_date: string; outstanding: number; cp_name: string }>;
  for (const inv of ap) {
    outflows.push({ date: inv.due_date < today ? today : inv.due_date, amount: round2(inv.outstanding), label: `${inv.number} — ${inv.cp_name}`, kind: 'payable' });
  }

  const taxes = db
    .prepare('SELECT id, tax_type, due_date, tax_amount - paid_amount AS outstanding FROM tax_periods WHERE company_id=? AND tax_amount - paid_amount > 0.01 AND due_date <= ?')
    .all(companyId, end) as Array<{ id: string; tax_type: string; due_date: string; outstanding: number }>;
  for (const t of taxes) {
    outflows.push({ date: t.due_date < today ? today : t.due_date, amount: round2(t.outstanding), label: `Soliq (${t.tax_type.toUpperCase()})`, kind: 'tax' });
  }

  const runs = db
    .prepare('SELECT month, total_net, total_gross, status FROM payroll_runs WHERE company_id=? ORDER BY month DESC LIMIT 1')
    .get(companyId) as { month: string; total_net: number; total_gross: number; status: string } | undefined;
  if (runs) {
    if (runs.status !== 'paid') {
      const payDate = `${addDays(`${runs.month}-01`, 35).slice(0, 7)}-05`;
      if (payDate >= today && payDate <= end) outflows.push({ date: payDate, amount: round2(runs.total_net), label: `Ish haqi — ${runs.month}`, kind: 'payroll' });
    }
    // Advance for the current month (40% of the last payroll), if not yet past the 20th
    const advDate = `${today.slice(0, 7)}-20`;
    if (advDate >= today && advDate <= end) {
      outflows.push({ date: advDate, amount: round2(runs.total_gross * 0.4), label: `Ish haqi avansi — ${today.slice(0, 7)}`, kind: 'payroll' });
    }
  }

  // Recurring operating expenses: average daily cash outflow of the last 90 days
  // (only operating_expense / operating_other categories; payables, taxes and payroll are listed separately)
  const hist = cashFlow(db, companyId, addDays(today, -90), today);
  const opexOut = hist.outflows
    .filter((o) => o.category === 'operating_expense' || o.category === 'operating_other')
    .reduce((acc, o) => acc + o.amount, 0);
  const dailyOpex = round2(opexOut / 90);
  if (dailyOpex > 0) {
    for (let d = 1; d <= days; d += 7) {
      outflows.push({ date: addDays(today, d), amount: round2(dailyOpex * 7), label: 'Kundalik operatsion xarajatlar (o‘rtacha)', kind: 'opex' });
    }
  }

  const byDate = new Map<string, { inflow: number; outflow: number }>();
  for (const f of inflows) {
    const cur = byDate.get(f.date) ?? { inflow: 0, outflow: 0 };
    cur.inflow = round2(cur.inflow + f.amount);
    byDate.set(f.date, cur);
  }
  for (const f of outflows) {
    const cur = byDate.get(f.date) ?? { inflow: 0, outflow: 0 };
    cur.outflow = round2(cur.outflow + f.amount);
    byDate.set(f.date, cur);
  }

  let balance = opening;
  let min = { date: today, balance: opening };
  const series = eachDay(today, end).map((date) => {
    const f = byDate.get(date);
    if (f) balance = round2(balance + f.inflow - f.outflow);
    if (balance < min.balance) min = { date, balance };
    return { date, inflow: f?.inflow ?? 0, outflow: f?.outflow ?? 0, balance };
  });

  return {
    today,
    days,
    opening,
    endBalance: balance,
    min,
    totalIn: sum2(inflows.map((f) => f.amount)),
    totalOut: sum2(outflows.map((f) => f.amount)),
    series,
    inflows: inflows.sort((a, b) => a.date.localeCompare(b.date)),
    outflows: outflows.sort((a, b) => a.date.localeCompare(b.date)),
    assumptions: [
      `Muddati kelmagan debitorlik 90% ehtimol bilan o‘z muddatida tushadi`,
      `1–30 kun kechikkan qarzlar 70%, 31–60 kun 50%, 60+ kun 25% ehtimol bilan 7 kun ichida`,
      `Kreditorlik va soliqlar to‘lov muddatida to‘lanadi`,
      `Operatsion xarajatlar so‘nggi 90 kunlik o‘rtachaga teng`,
    ],
  };
}

/* ───────────────────────── Reconciliation ───────────────────────── */

export function createReconciliation(db: DB, ctx: Ctx, input: {
  cashAccountId: string; periodStart: string; periodEnd: string; statementBalance: number; notes?: string;
}) {
  return tx(db, () => {
    const acc = loadCashAccount(db, ctx.companyId, input.cashAccountId);
    if (!isValidDate(input.periodStart) || !isValidDate(input.periodEnd) || input.periodEnd < input.periodStart) {
      throw unprocessable('Davr noto‘g‘ri', 'INVALID_PERIOD');
    }
    const bookBalance = round2(
      (db
        .prepare(
          `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal FROM journal_lines jl
           JOIN journal_entries j ON j.id = jl.entry_id
           WHERE jl.company_id=? AND jl.account_id=? AND j.status='posted' AND j.date <= ?`,
        )
        .get(ctx.companyId, acc.account_id, input.periodEnd) as { bal: number }).bal,
    );
    const id = newId('rec');
    db.prepare(
      `INSERT INTO reconciliations (id, company_id, cash_account_id, period_start, period_end, statement_balance, book_balance, status, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    ).run(id, ctx.companyId, acc.id, input.periodStart, input.periodEnd, round2(Number(input.statementBalance)), bookBalance, input.notes ?? null, ctx.userId, nowISO());

    const lines = db
      .prepare(
        `SELECT jl.id, jl.debit - jl.credit AS amount FROM journal_lines jl
         JOIN journal_entries j ON j.id = jl.entry_id
         WHERE jl.company_id=? AND jl.account_id=? AND j.status='posted' AND j.date BETWEEN ? AND ?
         ORDER BY j.date`,
      )
      .all(ctx.companyId, acc.account_id, input.periodStart, input.periodEnd) as Array<{ id: string; amount: number }>;
    const stmt = db.prepare(
      'INSERT INTO reconciliation_lines (id, reconciliation_id, journal_line_id, amount, is_cleared) VALUES (?, ?, ?, ?, 0)',
    );
    for (const l of lines) stmt.run(newId('rcl'), id, l.id, round2(l.amount));
    return getReconciliation(db, ctx.companyId, id);
  });
}

export function getReconciliation(db: DB, companyId: string, id: string) {
  const rec = db
    .prepare(
      `SELECT r.*, ca.name AS cash_account_name FROM reconciliations r
       JOIN cash_accounts ca ON ca.id = r.cash_account_id WHERE r.company_id=? AND r.id=?`,
    )
    .get(companyId, id) as (Row<'reconciliations'> & { cash_account_name: string }) | undefined;
  if (!rec) throw notFound('Solishtirish topilmadi');
  const lines = db
    .prepare(
      `SELECT rl.*, j.date, j.number, j.description, j.source_type
       FROM reconciliation_lines rl JOIN journal_lines jl ON jl.id = rl.journal_line_id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE rl.reconciliation_id=? ORDER BY j.date, j.number`,
    )
    .all(id) as Array<Row<'reconciliation_lines'> & { date: string; number: string; description: string; source_type: string | null }>;

  const opening = round2(
    (db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal FROM journal_lines jl
         JOIN journal_entries j ON j.id = jl.entry_id
         JOIN cash_accounts ca ON ca.id = ?
         WHERE jl.company_id=? AND jl.account_id = ca.account_id AND j.status='posted' AND j.date < ?`,
      )
      .get(rec.cash_account_id, companyId, rec.period_start) as { bal: number }).bal,
  );
  const clearedTotal = sum2(lines.filter((l) => l.is_cleared).map((l) => l.amount));
  const clearedBalance = round2(opening + clearedTotal);
  const statement = rec.statement_balance;
  return {
    ...rec,
    lines,
    opening,
    clearedTotal,
    clearedBalance,
    difference: round2(statement - clearedBalance),
    unclearedCount: lines.filter((l) => !l.is_cleared).length,
  };
}

export function setReconciliationLine(db: DB, ctx: Ctx, reconciliationId: string, lineId: string, cleared: boolean) {
  const rec = db.prepare('SELECT id, status FROM reconciliations WHERE company_id=? AND id=?').get(ctx.companyId, reconciliationId) as
    | { id: string; status: string }
    | undefined;
  if (!rec) throw notFound('Solishtirish topilmadi');
  if (rec.status === 'completed') throw conflict('Solishtirish yakunlangan', 'RECONCILIATION_CLOSED');
  db.prepare('UPDATE reconciliation_lines SET is_cleared=?, cleared_at=? WHERE id=? AND reconciliation_id=?').run(
    cleared ? 1 : 0, cleared ? nowISO() : null, lineId, reconciliationId,
  );
  return getReconciliation(db, ctx.companyId, reconciliationId);
}

export function completeReconciliation(db: DB, ctx: Ctx, reconciliationId: string) {
  const rec = getReconciliation(db, ctx.companyId, reconciliationId);
  if (Math.abs(rec.difference) > 0.01) {
    throw conflict(
      `Solishtirish farqi 0 bo‘lishi kerak (hozir ${rec.difference.toLocaleString('ru-RU')} so‘m). Farqni to‘g‘rilang yoki qatorlarni belgilang.`,
      'RECONCILIATION_DIFFERENCE',
    );
  }
  db.prepare("UPDATE reconciliations SET status='completed', completed_at=? WHERE id=? AND company_id=?").run(nowISO(), reconciliationId, ctx.companyId);
  return getReconciliation(db, ctx.companyId, reconciliationId);
}
