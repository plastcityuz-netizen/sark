import type { DB } from '@/lib/db';
import type { AccountRow, JournalLineInput, PostEntryInput, PostedEntry } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { nowISO, isValidDate, startOfMonth, endOfMonth, monthNameUz, todayISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { ACCOUNT_CODES } from './chart';

export interface PeriodRow {
  id: string;
  company_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: 'open' | 'closed';
  closed_at: string | null;
  closed_by: string | null;
  closing_entry_id: string | null;
}

const DEFAULT_PREFIX: Record<string, string> = {
  journal: 'PR',
  sales_invoice: 'SF',
  purchase_invoice: 'PF',
  sales_order: 'SB',
  purchase_order: 'XB',
  payment_in: 'KIR',
  payment_out: 'CHQ',
  production_order: 'IB',
  payroll: 'IH',
  asset: 'AV',
  document: 'HJ',
  approval: 'TS',
  customer: 'M',
  supplier: 'T',
  product: 'MH',
  employee: 'X',
  project: 'L',
  return: 'QN',
  stock_count: 'INV',
  stock_receipt: 'QK',
  stock_dispatch: 'JN',
  stock_transfer: 'OT',
};

/** Atomically reserves the next document number for a company. */
export function nextNumber(db: DB, companyId: string, docType: string, year?: string): string {
  let row = db
    .prepare('SELECT prefix, next_number, padding FROM numbering WHERE company_id=? AND doc_type=?')
    .get(companyId, docType) as { prefix: string; next_number: number; padding: number } | undefined;
  if (!row) {
    db.prepare(
      'INSERT INTO numbering (company_id, doc_type, prefix, next_number, padding) VALUES (?, ?, ?, 1, 5)',
    ).run(companyId, docType, DEFAULT_PREFIX[docType] ?? 'DOC');
    row = { prefix: DEFAULT_PREFIX[docType] ?? 'DOC', next_number: 1, padding: 5 };
  }
  db.prepare('UPDATE numbering SET next_number = next_number + 1 WHERE company_id=? AND doc_type=?').run(
    companyId,
    docType,
  );
  const num = String(row.next_number).padStart(row.padding, '0');
  return year ? `${row.prefix}-${year}-${num}` : `${row.prefix}-${num}`;
}

export function accountByCode(db: DB, companyId: string, code: string): AccountRow {
  const row = db
    .prepare('SELECT * FROM accounts WHERE company_id=? AND code=?')
    .get(companyId, code) as AccountRow | undefined;
  if (!row) throw notFound(`Hisob topilmadi: ${code}`);
  return row;
}

export function accountById(db: DB, companyId: string, id: string): AccountRow {
  const row = db
    .prepare('SELECT * FROM accounts WHERE company_id=? AND id=?')
    .get(companyId, id) as AccountRow | undefined;
  if (!row) throw notFound('Hisob topilmadi');
  return row;
}

/** Monthly accounting periods are created on demand. */
export function ensurePeriod(db: DB, companyId: string, date: string): PeriodRow {
  const start = startOfMonth(date);
  let period = db
    .prepare('SELECT * FROM accounting_periods WHERE company_id=? AND start_date=?')
    .get(companyId, start) as PeriodRow | undefined;
  if (!period) {
    const id = newId('per');
    db.prepare(
      `INSERT INTO accounting_periods (id, company_id, name, start_date, end_date, status)
       VALUES (?, ?, ?, ?, ?, 'open')`,
    ).run(id, companyId, monthNameUz(start), start, endOfMonth(date));
    period = db.prepare('SELECT * FROM accounting_periods WHERE id=?').get(id) as PeriodRow;
  }
  return period;
}

export function assertPeriodOpen(db: DB, companyId: string, date: string): PeriodRow {
  const period = ensurePeriod(db, companyId, date);
  if (period.status === 'closed') {
    throw conflict(
      `${period.name} davri yopilgan. Bu sanaga yozuv kiritib bo‘lmaydi — davrni qayta oching yoki boshqa sana tanlang.`,
      'PERIOD_CLOSED',
      { period: period.name },
    );
  }
  return period;
}

function resolveAccount(db: DB, companyId: string, line: JournalLineInput, idx: number): AccountRow {
  const row = line.accountId
    ? (db.prepare('SELECT * FROM accounts WHERE company_id=? AND id=?').get(companyId, line.accountId) as
        | AccountRow
        | undefined)
    : line.accountCode
      ? (db.prepare('SELECT * FROM accounts WHERE company_id=? AND code=?').get(companyId, line.accountCode) as
          | AccountRow
          | undefined)
      : undefined;
  if (!row) {
    throw unprocessable(`${idx + 1}-qator: hisob topilmadi`, 'ACCOUNT_NOT_FOUND', { line: idx + 1 });
  }
  if (!row.is_active) {
    throw unprocessable(`${row.code} — ${row.name} hisobi faol emas`, 'ACCOUNT_INACTIVE', { line: idx + 1 });
  }
  return row;
}

/**
 * Posts a balanced double-entry journal entry.
 * Hard rules enforced here (never bypassed by the API):
 *  - every line has exactly one of debit / credit, both >= 0
 *  - total debit === total credit (to the tiyin)
 *  - at least two lines, total > 0
 *  - the accounting period must be open
 */
export function postEntry(db: DB, companyId: string, input: PostEntryInput): PostedEntry {
  if (!isValidDate(input.date)) {
    throw unprocessable('Sana noto‘g‘ri formatda (YYYY-MM-DD bo‘lishi kerak)', 'INVALID_DATE');
  }
  if (input.idempotencyKey) {
    const existing = db
      .prepare(
        "SELECT id, number, date, total_debit FROM journal_entries WHERE company_id=? AND idempotency_key=? AND status='posted'",
      )
      .get(companyId, input.idempotencyKey) as
      | { id: string; number: string; date: string; total_debit: number }
      | undefined;
    if (existing) {
      return {
        id: existing.id,
        number: existing.number,
        date: existing.date,
        total: existing.total_debit,
        duplicate: true,
      };
    }
  }

  if (!input.allowClosedPeriod) assertPeriodOpen(db, companyId, input.date);
  else ensurePeriod(db, companyId, input.date);

  const lines = input.lines;
  if (!Array.isArray(lines) || lines.length < 2) {
    throw unprocessable('Provodkada kamida 2 ta qator bo‘lishi kerak', 'TOO_FEW_LINES');
  }

  const resolved: Array<{ account: AccountRow; debit: number; credit: number; memo: string | null; counterpartyType: string | null; counterpartyId: string | null; projectId: string | null; costCenter: string | null }> = [];
  const debits: number[] = [];
  const credits: number[] = [];

  lines.forEach((line, i) => {
    const debit = round2(Number(line.debit ?? 0));
    const credit = round2(Number(line.credit ?? 0));
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0) {
      throw unprocessable(`${i + 1}-qator: summa manfiy bo‘lishi mumkin emas`, 'NEGATIVE_AMOUNT', { line: i + 1 });
    }
    if (debit > 0 && credit > 0) {
      throw unprocessable(`${i + 1}-qator: debet va kredit bir vaqtda kiritilishi mumkin emas`, 'BOTH_SIDES', { line: i + 1 });
    }
    if (debit === 0 && credit === 0) {
      throw unprocessable(`${i + 1}-qator: summa kiritilmagan`, 'ZERO_AMOUNT', { line: i + 1 });
    }
    const account = resolveAccount(db, companyId, line, i);
    debits.push(debit);
    credits.push(credit);
    resolved.push({
      account,
      debit,
      credit,
      memo: line.memo ?? null,
      counterpartyType: line.counterpartyType ?? null,
      counterpartyId: line.counterpartyId ?? null,
      projectId: line.projectId ?? null,
      costCenter: line.costCenter ?? null,
    });
  });

  const totalDebit = sum2(debits);
  const totalCredit = sum2(credits);
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw unprocessable(
      `Provodka balanslanmagan: debet ${totalDebit.toLocaleString('ru-RU')} ≠ kredit ${totalCredit.toLocaleString('ru-RU')} so‘m (farq ${Math.abs(totalDebit - totalCredit).toLocaleString('ru-RU')} so‘m). Saqlash rad etildi.`,
      'UNBALANCED_ENTRY',
      { totalDebit, totalCredit, difference: round2(totalDebit - totalCredit) },
    );
  }
  if (totalDebit <= 0) {
    throw unprocessable('Provodka summasi 0 dan katta bo‘lishi kerak', 'ZERO_ENTRY');
  }

  const id = newId('je');
  const number = input.number ?? nextNumber(db, companyId, 'journal', input.date.slice(0, 4));
  const now = nowISO();

  db.prepare(
    `INSERT INTO journal_entries
      (id, company_id, number, date, description, source_type, source_id, status, is_opening, is_closing, is_adjusting,
       total_debit, total_credit, created_by, created_at, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    companyId,
    number,
    input.date,
    input.description,
    input.sourceType ?? 'manual',
    input.sourceId ?? null,
    input.isOpening ? 1 : 0,
    input.isClosing ? 1 : 0,
    input.isAdjusting ? 1 : 0,
    totalDebit,
    totalCredit,
    input.createdBy ?? null,
    now,
    input.idempotencyKey ?? null,
  );

  const lineStmt = db.prepare(
    `INSERT INTO journal_lines
      (id, entry_id, company_id, account_id, debit, credit, memo, counterparty_type, counterparty_id, project_id, cost_center, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of resolved) {
    lineStmt.run(
      newId('jl'),
      id,
      companyId,
      l.account.id,
      l.debit,
      l.credit,
      l.memo,
      l.counterpartyType,
      l.counterpartyId,
      l.projectId,
      l.costCenter,
      now,
    );
  }

  return { id, number, date: input.date, total: totalDebit, duplicate: false };
}

/** Signed balance (debit − credit) of an account, optionally as of a date. */
export function accountBalance(db: DB, companyId: string, accountId: string, asOf?: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id
       WHERE jl.company_id=? AND jl.account_id=? AND j.status='posted' ${asOf ? 'AND j.date <= ?' : ''}`,
    )
    .get(...(asOf ? [companyId, accountId, asOf] : [companyId, accountId])) as { bal: number };
  return round2(row.bal);
}

export function accountBalanceByCode(db: DB, companyId: string, code: string, asOf?: string): number {
  const acc = accountByCode(db, companyId, code);
  return accountBalance(db, companyId, acc.id, asOf);
}

export interface ReverseOptions {
  date?: string;
  reason?: string;
  createdBy?: string;
  isClosing?: boolean;
  allowClosedPeriod?: boolean;
  voidOriginal?: boolean;
}

/** Creates a mirror (storno) entry and marks the original as void. */
export function reverseEntry(db: DB, companyId: string, entryId: string, opts: ReverseOptions = {}): PostedEntry {
  const entry = db
    .prepare('SELECT * FROM journal_entries WHERE company_id=? AND id=?')
    .get(companyId, entryId) as
    | { id: string; number: string; date: string; description: string; status: string; is_closing: number }
    | undefined;
  if (!entry) throw notFound('Provodka topilmadi');
  if (entry.status === 'void') throw conflict('Bu provodka allaqachon bekor qilingan', 'ALREADY_VOID');

  const lines = db
    .prepare('SELECT * FROM journal_lines WHERE entry_id=?')
    .all(entryId) as Array<{ account_id: string; debit: number; credit: number; memo: string | null; counterparty_type: string | null; counterparty_id: string | null; project_id: string | null; cost_center: string | null }>;

  let date = opts.date ?? entry.date;
  if (!opts.allowClosedPeriod) {
    const period = db
      .prepare('SELECT status FROM accounting_periods WHERE company_id=? AND start_date=?')
      .get(companyId, startOfMonth(date)) as { status: string } | undefined;
    if (period?.status === 'closed') date = todayISO();
  }

  const reversal = postEntry(db, companyId, {
    date,
    description: `STORNO ${entry.number}: ${entry.description}${opts.reason ? ` (${opts.reason})` : ''}`,
    sourceType: 'reversal',
    sourceId: entry.id,
    isClosing: opts.isClosing ?? entry.is_closing === 1,
    allowClosedPeriod: opts.allowClosedPeriod,
    createdBy: opts.createdBy,
    lines: lines.map((l) => ({
      accountId: l.account_id,
      debit: l.credit,
      credit: l.debit,
      memo: l.memo ?? undefined,
      counterpartyType: l.counterparty_type,
      counterpartyId: l.counterparty_id,
      projectId: l.project_id,
      costCenter: l.cost_center,
    })),
  });

  if (opts.voidOriginal !== false) {
    db.prepare(
      "UPDATE journal_entries SET status='void', voided_at=?, void_reason=? WHERE id=?",
    ).run(nowISO(), opts.reason ?? 'Bekor qilindi', entryId);
  }
  return reversal;
}

/**
 * Closing entry: zeroes every revenue / expense account into retained
 * earnings (8090) at the end of the period and locks the period.
 */
export function closePeriod(db: DB, companyId: string, periodId: string, userId?: string): { entryId: string | null } {
  const period = db
    .prepare('SELECT * FROM accounting_periods WHERE company_id=? AND id=?')
    .get(companyId, periodId) as PeriodRow | undefined;
  if (!period) throw notFound('Davr topilmadi');
  if (period.status === 'closed') throw conflict('Davr allaqachon yopilgan', 'PERIOD_ALREADY_CLOSED');

  const earlier = db
    .prepare(
      "SELECT name FROM accounting_periods WHERE company_id=? AND status='open' AND end_date < ? ORDER BY end_date LIMIT 1",
    )
    .get(companyId, period.start_date) as { name: string } | undefined;
  if (earlier) {
    throw conflict(`Avval ${earlier.name} davrini yopish kerak`, 'EARLIER_PERIOD_OPEN', { period: earlier.name });
  }

  const balances = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.type, SUM(jl.debit - jl.credit) AS raw
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.date <= ? AND a.type IN ('revenue','expense')
       GROUP BY a.id
       HAVING ABS(SUM(jl.debit - jl.credit)) > 0.005
       ORDER BY a.code`,
    )
    .all(companyId, period.end_date) as Array<{ id: string; code: string; name: string; type: string; raw: number }>;

  let entryId: string | null = null;
  if (balances.length > 0) {
    const lines: JournalLineInput[] = [];
    let net = 0; // credit-positive = profit
    for (const b of balances) {
      const raw = round2(b.raw);
      if (b.type === 'revenue') {
        // credit balance → debit it to zero
        lines.push({ accountId: b.id, debit: raw < 0 ? -raw : raw, credit: 0, memo: 'Davrni yopish' });
        net += -raw;
      } else {
        // debit balance → credit it to zero
        lines.push({ accountId: b.id, debit: 0, credit: raw > 0 ? raw : -raw, memo: 'Davrni yopish' });
        net -= raw;
      }
    }
    const retained = accountByCode(db, companyId, ACCOUNT_CODES.retainedEarnings);
    const netR = round2(net);
    if (netR > 0) lines.push({ accountId: retained.id, debit: 0, credit: netR, memo: `${period.name} sof foydasi` });
    else if (netR < 0) lines.push({ accountId: retained.id, debit: -netR, credit: 0, memo: `${period.name} zarari` });

    if (lines.length >= 2) {
      const entry = postEntry(db, companyId, {
        date: period.end_date,
        description: `${period.name} davrini yopish — daromad va xarajatlar 8090 hisobiga o‘tkazildi`,
        sourceType: 'closing',
        sourceId: period.id,
        isClosing: true,
        allowClosedPeriod: true,
        createdBy: userId,
        lines,
      });
      entryId = entry.id;
    }
  }

  db.prepare(
    "UPDATE accounting_periods SET status='closed', closed_at=?, closed_by=?, closing_entry_id=? WHERE id=?",
  ).run(nowISO(), userId ?? null, entryId, periodId);
  return { entryId };
}

export function reopenPeriod(db: DB, companyId: string, periodId: string, userId?: string): void {
  const period = db
    .prepare('SELECT * FROM accounting_periods WHERE company_id=? AND id=?')
    .get(companyId, periodId) as PeriodRow | undefined;
  if (!period) throw notFound('Davr topilmadi');
  if (period.status !== 'closed') throw conflict('Davr ochiq holatda', 'PERIOD_NOT_CLOSED');

  const later = db
    .prepare(
      "SELECT name FROM accounting_periods WHERE company_id=? AND status='closed' AND start_date > ? ORDER BY start_date LIMIT 1",
    )
    .get(companyId, period.start_date) as { name: string } | undefined;
  if (later) {
    throw conflict(`Avval keyingi ${later.name} davrini qayta ochish kerak`, 'LATER_PERIOD_CLOSED', { period: later.name });
  }

  if (period.closing_entry_id) {
    reverseEntry(db, companyId, period.closing_entry_id, {
      reason: 'Davr qayta ochildi',
      createdBy: userId,
      isClosing: true,
      allowClosedPeriod: true,
      voidOriginal: true,
    });
  }
  db.prepare(
    "UPDATE accounting_periods SET status='open', closed_at=NULL, closed_by=NULL, closing_entry_id=NULL WHERE id=?",
  ).run(periodId);
}

/** Net income of the open (not yet closed) periods — shown in the balance sheet equity. */
export function unclosedProfit(db: DB, companyId: string, asOf: string): number {
  const lastClosed = db
    .prepare(
      "SELECT MAX(end_date) AS d FROM accounting_periods WHERE company_id=? AND status='closed' AND end_date <= ?",
    )
    .get(companyId, asOf) as { d: string | null };
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN a.type='revenue' THEN jl.credit - jl.debit ELSE 0 END), 0)
            - COALESCE(SUM(CASE WHEN a.type='expense' THEN jl.debit - jl.credit ELSE 0 END), 0) AS profit
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date <= ?
         AND j.date > ?`,
    )
    .get(companyId, asOf, lastClosed.d ?? '') as { profit: number };
  return round2(row.profit);
}
