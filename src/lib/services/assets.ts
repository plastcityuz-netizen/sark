import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, JournalLineInput } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, lastDayOfMonth, nowISO, todayISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountBalance, accountByCode, assertPeriodOpen, nextNumber, postEntry } from '@/lib/accounting/engine';
import { ACCOUNT_CODES as C } from '@/lib/accounting/chart';
import { ASSET_CATEGORY_LABELS } from '@/lib/labels';
export { ASSET_CATEGORY_LABELS };

const CATEGORY_EXPENSE: Record<string, string> = {
  building: '9420',
  equipment: '2510',
  vehicle: '9420',
  furniture: '9420',
  it: '9420',
  other: '9420',
};

export interface AssetInput {
  name: string;
  category: string;
  acquisitionDate: string;
  purchaseValue: number;
  salvageValue?: number;
  usefulLifeMonths: number;
  expenseAccountCode?: string;
  location?: string;
  responsibleEmployeeId?: string;
  warehouseId?: string;
  supplierId?: string;
  notes?: string;
  /** GL account credited on acquisition: 5010 (payable) by default, or a cash account when paid immediately. */
  offsetAccountCode?: string;
}

export function createAsset(db: DB, ctx: Ctx, input: AssetInput) {
  return tx(db, () => {
    if (!input.name?.trim()) throw unprocessable('Nomi kiritilishi kerak', 'NAME_REQUIRED');
    if (!ASSET_CATEGORY_LABELS[input.category]) throw unprocessable('Toifa noto‘g‘ri', 'INVALID_CATEGORY');
    if (!isValidDate(input.acquisitionDate)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    const value = round2(Number(input.purchaseValue));
    const salvage = round2(Number(input.salvageValue ?? 0));
    const life = Number(input.usefulLifeMonths);
    if (!(value > 0)) throw unprocessable('Xarid qiymati 0 dan katta bo‘lishi kerak', 'INVALID_VALUE');
    if (salvage < 0 || salvage >= value) throw unprocessable('Qoldiq qiymati xarid qiymatidan kichik bo‘lishi kerak', 'INVALID_SALVAGE');
    if (!Number.isInteger(life) || life <= 0) throw unprocessable('Foydalanish muddati (oy) noto‘g‘ri', 'INVALID_LIFE');
    assertPeriodOpen(db, ctx.companyId, input.acquisitionDate);

    const expenseCode = input.expenseAccountCode || CATEGORY_EXPENSE[input.category] || C.admin;
    const expenseAcc = accountByCode(db, ctx.companyId, expenseCode);
    const id = newId('ast');
    const number = nextNumber(db, ctx.companyId, 'asset', input.acquisitionDate.slice(0, 4));

    const entry = postEntry(db, ctx.companyId, {
      date: input.acquisitionDate,
      description: `Asosiy vosita qabul qilindi: ${input.name}`,
      sourceType: 'asset',
      sourceId: id,
      createdBy: ctx.userId,
      lines: [
        { accountCode: C.fixedAssets, debit: value, credit: 0, memo: input.name },
        { accountCode: input.offsetAccountCode || C.payable, debit: 0, credit: value, memo: input.name },
      ],
    });

    db.prepare(
      `INSERT INTO assets (id, company_id, code, name, category, acquisition_date, purchase_value, salvage_value,
        useful_life_months, depreciation_method, accumulated_depreciation, expense_account_id, location,
        responsible_employee_id, warehouse_id, supplier_id, status, notes, journal_entry_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'straight_line', 0, ?, ?, ?, ?, ?, 'in_use', ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, number, input.name.trim(), input.category, input.acquisitionDate, value, salvage, life,
      expenseAcc.id, input.location ?? null, input.responsibleEmployeeId ?? null, input.warehouseId ?? null,
      input.supplierId ?? null, input.notes ?? null, entry.id, ctx.userId, nowISO(),
    );
    return getAsset(db, ctx.companyId, id);
  });
}

export function getAsset(db: DB, companyId: string, id: string) {
  const asset = db
    .prepare(
      `SELECT a.*, e.full_name AS responsible_name, acc.code AS expense_account_code, acc.name AS expense_account_name,
              w.name AS warehouse_name, s.name AS supplier_name
       FROM assets a
       LEFT JOIN employees e ON e.id = a.responsible_employee_id
       LEFT JOIN accounts acc ON acc.id = a.expense_account_id
       LEFT JOIN warehouses w ON w.id = a.warehouse_id
       LEFT JOIN suppliers s ON s.id = a.supplier_id
       WHERE a.company_id=? AND a.id=?`,
    )
    .get(companyId, id) as
    | (Row<'assets'> & {
        responsible_name: string | null;
        expense_account_code: string | null;
        expense_account_name: string | null;
        warehouse_name: string | null;
        supplier_name: string | null;
      })
    | undefined;
  if (!asset) throw notFound('Asosiy vosita topilmadi');
  const depreciations = db.prepare('SELECT * FROM asset_depreciations WHERE asset_id=? ORDER BY month DESC').all(id);
  const maintenance = db.prepare('SELECT * FROM asset_maintenance WHERE asset_id=? ORDER BY date DESC').all(id);
  const transfers = db.prepare('SELECT * FROM asset_transfers WHERE asset_id=? ORDER BY date DESC').all(id);
  const bookValue = round2(asset.purchase_value - asset.accumulated_depreciation);
  const monthly = round2((asset.purchase_value - asset.salvage_value) / asset.useful_life_months);
  return { ...asset, book_value: bookValue, monthly_depreciation: monthly, depreciations, maintenance, transfers };
}

/** Straight-line depreciation for every in-use asset for the given month (idempotent per asset/month). */
export function runDepreciation(db: DB, ctx: Ctx, month: string) {
  return tx(db, () => {
    if (!/^\d{4}-\d{2}$/.test(month)) throw unprocessable('Oy formati noto‘g‘ri (YYYY-MM)', 'INVALID_MONTH');
    const today = todayISO();
    const periodEnd = lastDayOfMonth(month);
    const date = periodEnd > today ? today : periodEnd;
    assertPeriodOpen(db, ctx.companyId, date);

    const assets = db
      .prepare("SELECT * FROM assets WHERE company_id=? AND status='in_use' AND acquisition_date <= ?")
      .all(ctx.companyId, date) as Array<{
      id: string; name: string; purchase_value: number; salvage_value: number; useful_life_months: number;
      accumulated_depreciation: number; expense_account_id: string | null;
    }>;

    const depAcc = accountByCode(db, ctx.companyId, C.accumulatedDepreciation);
    const adminAcc = accountByCode(db, ctx.companyId, C.admin);
    let count = 0;
    let total = 0;

    for (const a of assets) {
      const already = db.prepare('SELECT id FROM asset_depreciations WHERE asset_id=? AND month=?').get(a.id, month);
      if (already) continue;
      const depreciable = round2(a.purchase_value - a.salvage_value);
      const monthly = round2(depreciable / a.useful_life_months);
      const remaining = round2(a.purchase_value - a.accumulated_depreciation - a.salvage_value);
      if (remaining <= 0.01 || monthly <= 0) continue;
      const amount = round2(Math.min(monthly, remaining));

      const entry = postEntry(db, ctx.companyId, {
        date,
        description: `Amortizatsiya — ${a.name} (${month})`,
        sourceType: 'depreciation',
        sourceId: a.id,
        createdBy: ctx.userId,
        lines: [
          { accountId: a.expense_account_id ?? adminAcc.id, debit: amount, credit: 0, memo: `Amortizatsiya ${month}` },
          { accountId: depAcc.id, debit: 0, credit: amount, memo: a.name },
        ],
      });
      const accumulated = round2(a.accumulated_depreciation + amount);
      db.prepare(
        'INSERT INTO asset_depreciations (id, company_id, asset_id, month, amount, accumulated_after, book_value_after, journal_entry_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(newId('dep'), ctx.companyId, a.id, month, amount, accumulated, round2(a.purchase_value - accumulated), entry.id, nowISO());
      db.prepare('UPDATE assets SET accumulated_depreciation=?, updated_at=? WHERE id=?').run(accumulated, nowISO(), a.id);
      count++;
      total = round2(total + amount);
    }
    return { month, date, count, total };
  });
}

export function disposeAsset(db: DB, ctx: Ctx, assetId: string, input: { date: string; amount?: number; reason?: string; cashAccountId?: string }) {
  return tx(db, () => {
    const a = db.prepare('SELECT * FROM assets WHERE company_id=? AND id=?').get(ctx.companyId, assetId) as
      | { id: string; name: string; status: string; purchase_value: number; accumulated_depreciation: number }
      | undefined;
    if (!a) throw notFound('Asosiy vosita topilmadi');
    if (a.status === 'disposed') throw conflict('Allaqachon hisobdan chiqarilgan', 'ALREADY_DISPOSED');
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    assertPeriodOpen(db, ctx.companyId, input.date);

    const proceeds = round2(Number(input.amount ?? 0));
    if (proceeds < 0) throw unprocessable('Sotish summasi manfiy bo‘lmasligi kerak', 'INVALID_AMOUNT');
    const bookValue = round2(a.purchase_value - a.accumulated_depreciation);
    const lines: JournalLineInput[] = [];
    if (a.accumulated_depreciation > 0.005) lines.push({ accountCode: C.accumulatedDepreciation, debit: a.accumulated_depreciation, credit: 0, memo: 'To‘plangan amortizatsiya' });
    if (proceeds > 0.005) {
      if (input.cashAccountId) {
        const ca = db.prepare('SELECT account_id FROM cash_accounts WHERE company_id=? AND id=?').get(ctx.companyId, input.cashAccountId) as { account_id: string } | undefined;
        if (!ca) throw notFound('Kassa hisobi topilmadi');
        lines.push({ accountId: ca.account_id, debit: proceeds, credit: 0, memo: 'Sotishdan tushum' });
      } else {
        lines.push({ accountCode: C.receivable, debit: proceeds, credit: 0, memo: 'Sotishdan tushum (debitorlik)' });
      }
    }
    const diff = round2(bookValue - proceeds);
    if (diff > 0.005) lines.push({ accountCode: C.otherExpense, debit: diff, credit: 0, memo: 'Hisobdan chiqarish zarari' });
    else if (diff < -0.005) lines.push({ accountCode: C.otherIncome, debit: 0, credit: -diff, memo: 'Hisobdan chiqarish foydasi' });
    lines.push({ accountCode: C.fixedAssets, debit: 0, credit: a.purchase_value, memo: a.name });

    const entry = postEntry(db, ctx.companyId, {
      date: input.date,
      description: `Asosiy vosita hisobdan chiqarildi: ${a.name}`,
      sourceType: 'asset',
      sourceId: a.id,
      createdBy: ctx.userId,
      lines,
    });
    db.prepare(
      "UPDATE assets SET status='disposed', disposal_date=?, disposal_amount=?, disposal_reason=?, updated_at=? WHERE id=?",
    ).run(input.date, proceeds, input.reason ?? null, nowISO(), a.id);
    return { id: a.id, entryId: entry.id, bookValue, proceeds, result: round2(proceeds - bookValue) };
  });
}

export function transferAsset(db: DB, ctx: Ctx, assetId: string, input: { date: string; toLocation?: string; toEmployeeId?: string; note?: string }) {
  return tx(db, () => {
    const a = db.prepare('SELECT * FROM assets WHERE company_id=? AND id=?').get(ctx.companyId, assetId) as
      | { id: string; location: string | null; responsible_employee_id: string | null; status: string }
      | undefined;
    if (!a) throw notFound('Asosiy vosita topilmadi');
    if (a.status === 'disposed') throw conflict('Hisobdan chiqarilgan vositani ko‘chirib bo‘lmaydi', 'ASSET_DISPOSED');
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    db.prepare(
      `INSERT INTO asset_transfers (id, company_id, asset_id, date, from_location, to_location, from_employee_id, to_employee_id, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(newId('atr'), ctx.companyId, a.id, input.date, a.location, input.toLocation ?? a.location, a.responsible_employee_id, input.toEmployeeId ?? a.responsible_employee_id, input.note ?? null, ctx.userId, nowISO());
    db.prepare('UPDATE assets SET location=?, responsible_employee_id=?, updated_at=? WHERE id=?').run(
      input.toLocation ?? a.location, input.toEmployeeId ?? a.responsible_employee_id, nowISO(), a.id,
    );
    return getAsset(db, ctx.companyId, a.id);
  });
}

export function addMaintenance(db: DB, ctx: Ctx, assetId: string, input: { date: string; type: string; description?: string; cost?: number; vendor?: string; nextDate?: string; offsetAccountCode?: string }) {
  return tx(db, () => {
    const a = db.prepare('SELECT * FROM assets WHERE company_id=? AND id=?').get(ctx.companyId, assetId) as
      | { id: string; name: string; expense_account_id: string | null; status: string }
      | undefined;
    if (!a) throw notFound('Asosiy vosita topilmadi');
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    const cost = round2(Number(input.cost ?? 0));
    if (cost < 0) throw unprocessable('Xarajat manfiy bo‘lmasligi kerak', 'INVALID_COST');
    const id = newId('amt');
    let entryId: string | null = null;
    if (cost > 0.005) {
      assertPeriodOpen(db, ctx.companyId, input.date);
      const adminAcc = accountByCode(db, ctx.companyId, C.admin);
      const entry = postEntry(db, ctx.companyId, {
        date: input.date,
        description: `Texnik xizmat: ${a.name}`,
        sourceType: 'asset',
        sourceId: id,
        createdBy: ctx.userId,
        lines: [
          { accountId: a.expense_account_id ?? adminAcc.id, debit: cost, credit: 0, memo: input.description ?? 'Texnik xizmat' },
          { accountCode: input.offsetAccountCode || C.payable, debit: 0, credit: cost, memo: a.name },
        ],
      });
      entryId = entry.id;
    }
    db.prepare(
      `INSERT INTO asset_maintenance (id, company_id, asset_id, date, type, description, cost, vendor, next_date, journal_entry_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, ctx.companyId, a.id, input.date, input.type, input.description ?? null, cost, input.vendor ?? null, input.nextDate ?? null, entryId, nowISO());
    return getAsset(db, ctx.companyId, a.id);
  });
}

export function assetReport(db: DB, companyId: string) {
  const assets = db.prepare('SELECT * FROM assets WHERE company_id=? ORDER BY acquisition_date').all(companyId) as Array<{
    id: string; code: string; name: string; category: string; status: string; purchase_value: number; accumulated_depreciation: number;
    salvage_value: number; acquisition_date: string; useful_life_months: number;
  }>;
  const byCategory = new Map<string, { category: string; label: string; count: number; purchase: number; accumulated: number; book: number }>();
  for (const a of assets) {
    const cur = byCategory.get(a.category) ?? { category: a.category, label: ASSET_CATEGORY_LABELS[a.category] ?? a.category, count: 0, purchase: 0, accumulated: 0, book: 0 };
    if (a.status !== 'disposed') {
      cur.count++;
      cur.purchase = round2(cur.purchase + a.purchase_value);
      cur.accumulated = round2(cur.accumulated + a.accumulated_depreciation);
      cur.book = round2(cur.book + a.purchase_value - a.accumulated_depreciation);
    }
    byCategory.set(a.category, cur);
  }
  const active = assets.filter((a) => a.status !== 'disposed');
  const glFixed = accountBalance(db, companyId, accountByCode(db, companyId, C.fixedAssets).id);
  const glAccum = accountBalance(db, companyId, accountByCode(db, companyId, C.accumulatedDepreciation).id);
  const totalPurchase = sum2(active.map((a) => a.purchase_value));
  const totalAccum = sum2(active.map((a) => a.accumulated_depreciation));
  return {
    totalPurchase,
    totalAccumulated: totalAccum,
    bookValue: round2(totalPurchase - totalAccum),
    count: active.length,
    disposed: assets.filter((a) => a.status === 'disposed').length,
    byCategory: [...byCategory.values()],
    ledger: { fixedAssets: glFixed, accumulatedDepreciation: round2(-glAccum) },
    reconciles: Math.abs(glFixed - totalPurchase) < 1 && Math.abs(glAccum + totalAccum) < 1,
  };
}
