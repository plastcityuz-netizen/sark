import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Ctx, ProductRow } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountByCode, nextNumber, postEntry } from '@/lib/accounting/engine';
import { ACCOUNT_CODES as C } from '@/lib/accounting/chart';
import { MOVEMENT_LABELS } from '@/lib/labels';
export { MOVEMENT_LABELS };

export type MovementType =
  | 'opening'
  | 'receipt'
  | 'issue'
  | 'sale'
  | 'purchase'
  | 'return_in'
  | 'return_out'
  | 'transfer_out'
  | 'transfer_in'
  | 'adjustment'
  | 'production_issue'
  | 'production_receipt';

const IN_TYPES = new Set<MovementType>(['opening', 'receipt', 'purchase', 'return_in', 'transfer_in', 'production_receipt']);

/** Maps a movement type to the stock formula term: Opening + Receipts − Issues ± Adjustments. */
export function movementFlow(type: MovementType): 'opening' | 'receipt' | 'issue' | 'adjustment' {
  if (type === 'opening') return 'opening';
  if (type === 'adjustment') return 'adjustment';
  return IN_TYPES.has(type) ? 'receipt' : 'issue';
}

export function inventoryAccountCode(type: ProductRow['type']): string | null {
  switch (type) {
    case 'raw':
    case 'semi':
      return C.materials;
    case 'finished':
      return C.finishedGoods;
    case 'goods':
      return C.goods;
    default:
      return null;
  }
}

export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 3 });

export interface MovementInput {
  date: string;
  productId: string;
  warehouseId: string;
  type: MovementType;
  qty: number;
  direction?: 1 | -1;
  unitCost?: number;
  refType?: string;
  refId?: string;
  description?: string;
  createdBy?: string;
  toWarehouseId?: string;
  /** Storage location the goods were put into / taken from. */
  locationId?: string | null;
}

export interface MovementResult {
  id: string;
  productId: string;
  warehouseId: string;
  type: MovementType;
  direction: 1 | -1;
  qty: number;
  unitCost: number;
  amount: number;
  balanceAfter: number;
}

/**
 * Single entry point for every stock change.
 * Stock balance = Σ signed movements; the balance row is updated in the same
 * transaction and negative balances are rejected.
 */
export function recordMovement(db: DB, companyId: string, m: MovementInput): MovementResult {
  if (!isValidDate(m.date)) throw unprocessable('Sana noto‘g‘ri formatda', 'INVALID_DATE');
  const qty = Number(m.qty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw unprocessable('Miqdor 0 dan katta bo‘lishi kerak', 'INVALID_QTY');
  }
  const product = db
    .prepare('SELECT * FROM products WHERE company_id=? AND id=?')
    .get(companyId, m.productId) as ProductRow | undefined;
  if (!product) throw notFound('Mahsulot topilmadi');
  if (product.type === 'service') {
    throw unprocessable(`“${product.name}” — xizmat, omborda hisoblanmaydi`, 'SERVICE_NO_STOCK');
  }
  const wh = db
    .prepare('SELECT id, name FROM warehouses WHERE company_id=? AND id=?')
    .get(companyId, m.warehouseId) as { id: string; name: string } | undefined;
  if (!wh) throw notFound('Ombor topilmadi');

  const direction: 1 | -1 = m.direction ?? (IN_TYPES.has(m.type) ? 1 : -1);
  if (m.type === 'adjustment' && m.direction !== 1 && m.direction !== -1) {
    throw unprocessable('Tuzatish yo‘nalishi (kirim/chiqim) ko‘rsatilishi kerak', 'ADJUSTMENT_DIRECTION');
  }

  const balRow = db
    .prepare('SELECT qty FROM stock_balances WHERE company_id=? AND warehouse_id=? AND product_id=?')
    .get(companyId, m.warehouseId, m.productId) as { qty: number } | undefined;
  const current = balRow?.qty ?? 0;

  let unitCost: number;
  if (direction === 1) {
    unitCost = round4(m.unitCost ?? product.cost_price);
    if (!Number.isFinite(unitCost) || unitCost < 0) throw unprocessable('Tannarx manfiy bo‘lishi mumkin emas', 'INVALID_COST');
    // Weighted average cost across all warehouses of the company
    const totalRow = db
      .prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_balances WHERE company_id=? AND product_id=?')
      .get(companyId, m.productId) as { q: number };
    const totalQty = totalRow.q;
    const newAvg = totalQty + qty > 0 ? (totalQty * product.cost_price + qty * unitCost) / (totalQty + qty) : unitCost;
    db.prepare('UPDATE products SET cost_price=?, updated_at=? WHERE id=?').run(round4(newAvg), nowISO(), product.id);
  } else {
    if (current + 1e-9 < qty) {
      throw conflict(
        `Omborda yetarli qoldiq yo‘q: “${product.name}” — mavjud ${fmt(current)} ${product.unit}, so‘raldi ${fmt(qty)} ${product.unit} (${wh.name})`,
        'INSUFFICIENT_STOCK',
        { productId: product.id, warehouseId: wh.id, available: current, requested: qty },
      );
    }
    unitCost = round4(m.unitCost ?? product.cost_price);
  }

  const amount = round2(qty * unitCost);
  const balanceAfter = round4(current + direction * qty);

  db.prepare(
    `INSERT INTO stock_balances (company_id, warehouse_id, product_id, qty) VALUES (?, ?, ?, ?)
     ON CONFLICT(company_id, warehouse_id, product_id) DO UPDATE SET qty = excluded.qty`,
  ).run(companyId, m.warehouseId, m.productId, balanceAfter);

  const id = newId('mov');
  db.prepare(
    `INSERT INTO stock_movements
      (id, company_id, date, product_id, warehouse_id, to_warehouse_id, type, direction, qty, unit_cost, amount,
       balance_after, ref_type, ref_id, description, created_by, created_at, location_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    companyId,
    m.date,
    m.productId,
    m.warehouseId,
    m.toWarehouseId ?? null,
    m.type,
    direction,
    qty,
    unitCost,
    amount,
    balanceAfter,
    m.refType ?? null,
    m.refId ?? null,
    m.description ?? null,
    m.createdBy ?? null,
    nowISO(),
    m.locationId ?? null,
  );
  // the product sits in this location from now on (a receipt moves it, an issue leaves it there)
  if (m.locationId) {
    db.prepare('UPDATE stock_balances SET location_id=? WHERE company_id=? AND warehouse_id=? AND product_id=?').run(
      m.locationId,
      companyId,
      m.warehouseId,
      m.productId,
    );
  }

  return { id, productId: m.productId, warehouseId: m.warehouseId, type: m.type, direction, qty, unitCost, amount, balanceAfter };
}

export function stockBalance(db: DB, companyId: string, productId: string, warehouseId?: string): number {
  const row = warehouseId
    ? (db
        .prepare('SELECT COALESCE(qty, 0) AS q FROM stock_balances WHERE company_id=? AND product_id=? AND warehouse_id=?')
        .get(companyId, productId, warehouseId) as { q: number })
    : (db
        .prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_balances WHERE company_id=? AND product_id=?')
        .get(companyId, productId) as { q: number });
  return round4(row.q);
}

export interface TransferInput {
  date: string;
  productId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  qty: number;
  description?: string;
}

export function transferStock(db: DB, ctx: Ctx, input: TransferInput) {
  return tx(db, () => {
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw unprocessable('Yuboruvchi va qabul qiluvchi ombor bir xil bo‘lmasligi kerak', 'SAME_WAREHOUSE');
    }
    const refId = newId('trf');
    const out = recordMovement(db, ctx.companyId, {
      date: input.date,
      productId: input.productId,
      warehouseId: input.fromWarehouseId,
      toWarehouseId: input.toWarehouseId,
      type: 'transfer_out',
      qty: input.qty,
      refType: 'transfer',
      refId,
      description: input.description ?? 'Omborlararo ko‘chirish',
      createdBy: ctx.userId,
    });
    const inn = recordMovement(db, ctx.companyId, {
      date: input.date,
      productId: input.productId,
      warehouseId: input.toWarehouseId,
      type: 'transfer_in',
      qty: input.qty,
      unitCost: out.unitCost,
      refType: 'transfer',
      refId,
      description: input.description ?? 'Omborlararo ko‘chirish',
      createdBy: ctx.userId,
    });
    return { refId, out, in: inn, amount: out.amount };
  });
}

export interface ManualMovementInput {
  date: string;
  productId: string;
  warehouseId: string;
  type: 'opening' | 'receipt' | 'issue' | 'adjustment';
  qty: number;
  direction?: 1 | -1;
  unitCost?: number;
  description?: string;
  /**
   * Counter account: for issues the expense account to debit (default 2910),
   * for receipts the offset account (default 5010), for opening balances the
   * equity account (default 8010).
   */
  offsetAccountCode?: string;
}

/** Manual stock receipt / issue / adjustment with its accounting entry. */
export function createManualMovement(db: DB, ctx: Ctx, input: ManualMovementInput) {
  return tx(db, () => {
    const product = db
      .prepare('SELECT * FROM products WHERE company_id=? AND id=?')
      .get(ctx.companyId, input.productId) as ProductRow | undefined;
    if (!product) throw notFound('Mahsulot topilmadi');
    const invCode = inventoryAccountCode(product.type);
    if (!invCode) throw unprocessable('Xizmatlar uchun ombor harakati kiritib bo‘lmaydi');

    const direction: 1 | -1 =
      input.type === 'receipt' ? 1 : input.type === 'issue' ? -1 : (input.direction ?? 1);

    const mov = recordMovement(db, ctx.companyId, {
      date: input.date,
      productId: input.productId,
      warehouseId: input.warehouseId,
      type: input.type,
      direction,
      qty: input.qty,
      unitCost: input.unitCost,
      refType: 'manual',
      description: input.description,
      createdBy: ctx.userId,
    });

    const inv = accountByCode(db, ctx.companyId, invCode);
    const typeLabel = MOVEMENT_LABELS[input.type];
    const defaultOffset = input.type === 'opening' ? C.charterCapital : C.payable;
    const lines =
      direction === 1
        ? [
            { accountId: inv.id, debit: mov.amount, credit: 0, memo: typeLabel },
            { accountCode: input.offsetAccountCode ?? defaultOffset, debit: 0, credit: mov.amount, memo: typeLabel },
          ]
        : [
            { accountCode: input.offsetAccountCode ?? C.otherExpense, debit: mov.amount, credit: 0, memo: typeLabel },
            { accountId: inv.id, debit: 0, credit: mov.amount, memo: typeLabel },
          ];

    const entry = postEntry(db, ctx.companyId, {
      date: input.date,
      description: `${typeLabel}: ${product.name} — ${fmt(mov.qty)} ${product.unit}`,
      sourceType: 'stock',
      sourceId: mov.id,
      createdBy: ctx.userId,
      lines,
    });
    db.prepare('UPDATE stock_movements SET ref_id=? WHERE id=?').run(entry.id, mov.id);
    return { movement: mov, entry };
  });
}

export interface StockCountInput {
  warehouseId: string;
  date: string;
  notes?: string;
  lines: Array<{ productId: string; countedQty: number }>;
}

/** Inventory counting: differences are booked as adjustments with a GL entry. */
export function createStockCount(db: DB, ctx: Ctx, input: StockCountInput) {
  return tx(db, () => {
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri');
    if (!input.lines?.length) throw unprocessable('Kamida bitta mahsulot kiritilishi kerak');
    const wh = db
      .prepare('SELECT id, name FROM warehouses WHERE company_id=? AND id=?')
      .get(ctx.companyId, input.warehouseId) as { id: string; name: string } | undefined;
    if (!wh) throw notFound('Ombor topilmadi');

    const countId = newId('cnt');
    const number = nextNumber(db, ctx.companyId, 'stock_count', input.date.slice(0, 4));
    db.prepare(
      `INSERT INTO stock_counts (id, company_id, number, warehouse_id, date, status, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 'posted', ?, ?, ?)`,
    ).run(countId, ctx.companyId, number, wh.id, input.date, input.notes ?? null, ctx.userId, nowISO());

    let surplus = 0;
    let shortage = 0;
    const lineStmt = db.prepare(
      `INSERT INTO stock_count_lines (id, count_id, product_id, system_qty, counted_qty, difference, unit_cost, amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const l of input.lines) {
      const counted = Number(l.countedQty);
      if (!Number.isFinite(counted) || counted < 0) throw unprocessable('Sanab chiqilgan miqdor manfiy bo‘lmasligi kerak');
      const product = db
        .prepare('SELECT * FROM products WHERE company_id=? AND id=?')
        .get(ctx.companyId, l.productId) as ProductRow | undefined;
      if (!product) throw notFound('Mahsulot topilmadi');
      const system = stockBalance(db, ctx.companyId, product.id, wh.id);
      const diff = round4(counted - system);
      let amount = 0;
      let unitCost = product.cost_price;
      if (Math.abs(diff) > 1e-6) {
        const mov = recordMovement(db, ctx.companyId, {
          date: input.date,
          productId: product.id,
          warehouseId: wh.id,
          type: 'adjustment',
          direction: diff > 0 ? 1 : -1,
          qty: Math.abs(diff),
          unitCost: product.cost_price,
          refType: 'count',
          refId: countId,
          description: `Inventarizatsiya ${number}: ${diff > 0 ? 'ortiqcha' : 'kamomad'}`,
          createdBy: ctx.userId,
        });
        amount = mov.amount;
        unitCost = mov.unitCost;
        if (diff > 0) surplus = round2(surplus + amount);
        else shortage = round2(shortage + amount);
      }
      lineStmt.run(newId('scl'), countId, product.id, system, counted, diff, unitCost, amount);
    }

    if (surplus > 0 || shortage > 0) {
      const lines: Array<{ accountCode: string; debit: number; credit: number; memo: string }> = [];
      // Net effect per inventory account is not tracked here; use the product-level movements to build lines.
      const agg = db
        .prepare(
          `SELECT p.type AS ptype, COALESCE(SUM(scl.amount * (CASE WHEN scl.difference > 0 THEN 1 ELSE -1 END)), 0) AS net
           FROM stock_count_lines scl JOIN products p ON p.id = scl.product_id
           WHERE scl.count_id=? GROUP BY p.type`,
        )
        .all(countId) as Array<{ ptype: ProductRow['type']; net: number }>;
      for (const a of agg) {
        const code = inventoryAccountCode(a.ptype);
        if (!code || Math.abs(a.net) < 0.005) continue;
        if (a.net > 0) lines.push({ accountCode: code, debit: a.net, credit: 0, memo: 'Inventarizatsiya: ortiqcha' });
        else lines.push({ accountCode: code, debit: 0, credit: round2(-a.net), memo: 'Inventarizatsiya: kamomad' });
      }
      if (surplus > 0) lines.push({ accountCode: C.otherIncome, debit: 0, credit: surplus, memo: 'Inventarizatsiya: ortiqcha' });
      if (shortage > 0) lines.push({ accountCode: C.otherExpense, debit: shortage, credit: 0, memo: 'Inventarizatsiya: kamomad' });
      if (lines.length >= 2) {
        postEntry(db, ctx.companyId, {
          date: input.date,
          description: `Inventarizatsiya ${number} (${wh.name}): ortiqcha ${fmt(surplus)}, kamomad ${fmt(shortage)} so‘m`,
          sourceType: 'stock',
          sourceId: countId,
          createdBy: ctx.userId,
          lines,
        });
      }
    }
    return { id: countId, number, surplus, shortage, warehouse: wh.name };
  });
}

/** Opening + Receipts − Issues ± Adjustments = Balance, per product (optionally per warehouse). */
export function stockFormula(db: DB, companyId: string, productId?: string, warehouseId?: string) {
  const where = ['company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (productId) {
    where.push('product_id = @productId');
    params.productId = productId;
  }
  if (warehouseId) {
    where.push('warehouse_id = @warehouseId');
    params.warehouseId = warehouseId;
  }
  return db
    .prepare(
      `SELECT product_id, warehouse_id,
        ROUND(COALESCE(SUM(CASE WHEN type='opening' THEN qty * direction ELSE 0 END), 0), 4) AS opening,
        ROUND(COALESCE(SUM(CASE WHEN type NOT IN ('opening','adjustment') AND direction = 1 THEN qty ELSE 0 END), 0), 4) AS receipts,
        ROUND(COALESCE(SUM(CASE WHEN type NOT IN ('opening','adjustment') AND direction = -1 THEN qty ELSE 0 END), 0), 4) AS issues,
        ROUND(COALESCE(SUM(CASE WHEN type='adjustment' THEN qty * direction ELSE 0 END), 0), 4) AS adjustments,
        ROUND(COALESCE(SUM(qty * direction), 0), 4) AS balance,
        ROUND(COALESCE(SUM(amount * direction), 0), 2) AS value
       FROM stock_movements WHERE ${where.join(' AND ')}
       GROUP BY product_id, warehouse_id`,
    )
    .all(params) as Array<{
    product_id: string; warehouse_id: string; opening: number; receipts: number; issues: number; adjustments: number; balance: number; value: number;
  }>;
}

/** Inventory value straight from the general ledger (authoritative). */
export function inventoryValueFromLedger(db: DB, companyId: string, asOf?: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM accounts a
       CROSS JOIN journal_lines jl ON jl.account_id = a.id AND jl.company_id = a.company_id
       JOIN journal_entries j ON j.id = jl.entry_id
       WHERE a.company_id=? AND j.status='posted' ${asOf ? 'AND j.date <= ?' : ''}
         AND a.type='asset' AND a.subtype IN ('inventory','wip')`,
    )
    .get(...(asOf ? [companyId, asOf] : [companyId])) as { bal: number };
  return round2(row.bal);
}

export function lowStockProducts(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT p.id, p.sku, p.name, p.unit, p.min_stock, p.cost_price,
              COALESCE(SUM(sb.qty), 0) AS qty
       FROM products p
       LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.company_id = p.company_id
       WHERE p.company_id=? AND p.is_active=1 AND p.type != 'service' AND p.min_stock > 0
       GROUP BY p.id
       HAVING COALESCE(SUM(sb.qty), 0) <= p.min_stock
       ORDER BY (COALESCE(SUM(sb.qty), 0) / p.min_stock) ASC`,
    )
    .all(companyId) as Array<{ id: string; sku: string; name: string; unit: string; min_stock: number; cost_price: number; qty: number }>;
}

export function sumAmounts(values: number[]): number {
  return sum2(values);
}


/* ───────────────────────── Storage locations ───────────────────────── */

export interface LocationRow {
  id: string;
  company_id: string;
  warehouse_id: string;
  code: string;
  name: string | null;
  is_active: number;
  created_at: string;
  warehouse_name: string;
  warehouse_code: string;
  /** Products with a non-zero balance in this location. */
  product_count: number;
}

export function listWarehouseLocations(db: DB, companyId: string, warehouseId?: string): LocationRow[] {
  const where = ['l.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (warehouseId) {
    where.push('l.warehouse_id = @warehouseId');
    params.warehouseId = warehouseId;
  }
  return db
    .prepare(
      `SELECT l.*, w.name AS warehouse_name, w.code AS warehouse_code,
              (SELECT COUNT(*) FROM stock_balances sb WHERE sb.company_id = l.company_id AND sb.location_id = l.id AND sb.qty != 0) AS product_count
       FROM warehouse_locations l JOIN warehouses w ON w.id = l.warehouse_id
       WHERE ${where.join(' AND ')} ORDER BY w.code, l.code`,
    )
    .all(params) as LocationRow[];
}

const LOCATION_CODE = /^[A-Za-z0-9][A-Za-z0-9 .\-/]{0,15}$/;

export function createWarehouseLocation(db: DB, ctx: Ctx, warehouseId: string, input: { code: string; name?: string | null }) {
  return tx(db, () => {
    const wh = db.prepare('SELECT id FROM warehouses WHERE company_id=? AND id=?').get(ctx.companyId, warehouseId);
    if (!wh) throw notFound('Ombor topilmadi');
    const code = String(input.code ?? '').trim().toUpperCase();
    if (!LOCATION_CODE.test(code)) throw unprocessable('Joy kodi 1–16 ta harf, raqam yoki chiziqchadan iborat bo‘lishi kerak', 'INVALID_CODE');
    const dup = db.prepare('SELECT id FROM warehouse_locations WHERE company_id=? AND warehouse_id=? AND code=?').get(ctx.companyId, warehouseId, code);
    if (dup) throw conflict(`“${code}” kodi bu omborda allaqachon mavjud`, 'DUPLICATE_CODE');
    const id = newId('loc');
    db.prepare(
      'INSERT INTO warehouse_locations (id, company_id, warehouse_id, code, name, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
    ).run(id, ctx.companyId, warehouseId, code, input.name?.trim() || null, nowISO());
    return { id, code };
  });
}

export function updateWarehouseLocation(db: DB, ctx: Ctx, id: string, input: { code?: string; name?: string | null; isActive?: boolean }) {
  return tx(db, () => {
    const row = db.prepare('SELECT * FROM warehouse_locations WHERE company_id=? AND id=?').get(ctx.companyId, id) as LocationRow | undefined;
    if (!row) throw notFound('Joy topilmadi');
    const code = input.code === undefined ? row.code : String(input.code).trim().toUpperCase();
    if (!LOCATION_CODE.test(code)) throw unprocessable('Joy kodi 1–16 ta harf, raqam yoki chiziqchadan iborat bo‘lishi kerak', 'INVALID_CODE');
    if (code !== row.code) {
      const dup = db.prepare('SELECT id FROM warehouse_locations WHERE company_id=? AND warehouse_id=? AND code=? AND id != ?').get(ctx.companyId, row.warehouse_id, code, id);
      if (dup) throw conflict(`“${code}” kodi bu omborda allaqachon mavjud`, 'DUPLICATE_CODE');
    }
    db.prepare('UPDATE warehouse_locations SET code=?, name=?, is_active=? WHERE id=? AND company_id=?').run(
      code,
      input.name === undefined ? row.name : input.name?.trim() || null,
      input.isActive === undefined ? row.is_active : input.isActive ? 1 : 0,
      id,
      ctx.companyId,
    );
    return { id, code };
  });
}

/** Removes an empty location; stock has to be moved first. */
export function deleteWarehouseLocation(db: DB, ctx: Ctx, id: string) {
  return tx(db, () => {
    const row = db.prepare('SELECT * FROM warehouse_locations WHERE company_id=? AND id=?').get(ctx.companyId, id) as LocationRow | undefined;
    if (!row) throw notFound('Joy topilmadi');
    const used = (db.prepare('SELECT COUNT(*) AS c FROM stock_balances WHERE company_id=? AND location_id=? AND qty != 0').get(ctx.companyId, id) as { c: number }).c;
    if (used > 0) throw conflict(`“${row.code}” joyida ${used} ta mahsulot bor. Avval ularni boshqa joyga ko‘chiring.`, 'LOCATION_IN_USE');
    db.prepare('DELETE FROM warehouse_locations WHERE id=? AND company_id=?').run(id, ctx.companyId);
    return { id, deleted: true };
  });
}

/** Puts the stock of one product in a warehouse into a location (or clears it). */
export function setBalanceLocation(db: DB, ctx: Ctx, input: { warehouseId: string; productId: string; locationId: string | null }) {
  return tx(db, () => {
    const bal = db
      .prepare('SELECT qty FROM stock_balances WHERE company_id=? AND warehouse_id=? AND product_id=?')
      .get(ctx.companyId, input.warehouseId, input.productId) as { qty: number } | undefined;
    if (!bal) throw notFound('Bu omborda mahsulot qoldig‘i yo‘q');
    if (input.locationId) {
      const loc = db
        .prepare('SELECT id FROM warehouse_locations WHERE company_id=? AND id=? AND warehouse_id=? AND is_active=1')
        .get(ctx.companyId, input.locationId, input.warehouseId);
      if (!loc) throw unprocessable('Joy bu omborga tegishli emas', 'LOCATION_MISMATCH');
    }
    db.prepare('UPDATE stock_balances SET location_id=? WHERE company_id=? AND warehouse_id=? AND product_id=?').run(
      input.locationId,
      ctx.companyId,
      input.warehouseId,
      input.productId,
    );
    return { warehouseId: input.warehouseId, productId: input.productId, locationId: input.locationId };
  });
}

/* ───────────────────────── Numbered warehouse documents ───────────────────────── */

export type StockOperationKind = 'receipt' | 'dispatch' | 'transfer';

export interface StockOperationLine {
  productId: string;
  qty: number;
  unitCost?: number;
  /** Where the goods are put (receipt / transfer) or taken from (dispatch). */
  locationId?: string | null;
}

export interface StockOperationInput {
  kind: 'receipt' | 'dispatch';
  date: string;
  warehouseId: string;
  counterpartyId?: string | null;
  /** Receipts credit this account (default 5010), dispatches debit it (default 2910). */
  offsetAccountCode?: string;
  description?: string;
  lines: StockOperationLine[];
}

const OPERATION_LABELS: Record<StockOperationKind, string> = {
  receipt: 'Qabul qilish',
  dispatch: 'Jo‘natish',
  transfer: 'O‘tkazma',
};

function locationOf(db: DB, companyId: string, warehouseId: string, locationId: string | null | undefined): string | null {
  if (!locationId) return null;
  const loc = db.prepare('SELECT id FROM warehouse_locations WHERE company_id=? AND id=? AND warehouse_id=? AND is_active=1').get(companyId, locationId, warehouseId);
  if (!loc) throw unprocessable('Tanlangan joy bu omborga tegishli emas', 'LOCATION_MISMATCH');
  return locationId;
}

/**
 * Goods receipt (kirim) or dispatch (chiqim) as one numbered document:
 * one header, one row per product, one balanced journal entry.
 */
export function createStockOperation(db: DB, ctx: Ctx, input: StockOperationInput) {
  return tx(db, () => {
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    if (!Array.isArray(input.lines) || input.lines.length === 0) throw unprocessable('Kamida bitta mahsulot kiritilishi kerak', 'NO_LINES');
    const isReceipt = input.kind === 'receipt';
    const wh = db.prepare('SELECT id, name, is_active FROM warehouses WHERE company_id=? AND id=?').get(ctx.companyId, input.warehouseId) as
      | { id: string; name: string; is_active: number }
      | undefined;
    if (!wh) throw notFound('Ombor topilmadi');
    if (wh.is_active !== 1) throw unprocessable(`“${wh.name}” ombori faol emas`, 'WAREHOUSE_INACTIVE');

    const counterpartyType = isReceipt ? 'supplier' : 'customer';
    const counterpartyId = input.counterpartyId || null;
    if (counterpartyId) {
      const table = isReceipt ? 'suppliers' : 'customers';
      const found = db.prepare(`SELECT id FROM ${table} WHERE company_id=? AND id=?`).get(ctx.companyId, counterpartyId);
      if (!found) throw unprocessable(isReceipt ? 'Ta’minotchi topilmadi' : 'Mijoz topilmadi', 'COUNTERPARTY_NOT_FOUND');
    }

    const opId = newId('sop');
    const number = nextNumber(db, ctx.companyId, isReceipt ? 'stock_receipt' : 'stock_dispatch', input.date.slice(0, 4));
    const description = input.description?.trim() || null;
    db.prepare(
      `INSERT INTO stock_operations (id, company_id, number, kind, date, warehouse_id, to_warehouse_id, counterparty_type, counterparty_id,
        description, total_amount, journal_entry_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, NULL, ?, ?)`,
    ).run(opId, ctx.companyId, number, input.kind, input.date, wh.id, counterpartyType, counterpartyId, description, ctx.userId, nowISO());

    const movements: MovementResult[] = [];
    const byAccount = new Map<string, number>();
    for (const line of input.lines) {
      const product = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, line.productId) as ProductRow | undefined;
      if (!product) throw notFound('Mahsulot topilmadi');
      const code = inventoryAccountCode(product.type);
      if (!code) throw unprocessable(`“${product.name}” — xizmat, omborda hisoblanmaydi`, 'SERVICE_NO_STOCK');
      const locationId = locationOf(db, ctx.companyId, wh.id, line.locationId);
      const mov = recordMovement(db, ctx.companyId, {
        date: input.date,
        productId: product.id,
        warehouseId: wh.id,
        type: isReceipt ? 'receipt' : 'issue',
        qty: line.qty,
        unitCost: line.unitCost,
        refType: 'operation',
        refId: opId,
        description: description ?? `${OPERATION_LABELS[input.kind]} ${number}`,
        createdBy: ctx.userId,
        locationId,
      });
      db.prepare('UPDATE stock_movements SET operation_id=? WHERE id=?').run(opId, mov.id);
      byAccount.set(code, round2((byAccount.get(code) ?? 0) + mov.amount));
      movements.push(mov);
    }

    const total = sum2(movements.map((m) => m.amount));
    const offset = input.offsetAccountCode || (isReceipt ? C.payable : C.otherExpense);
    const entryLines: Array<{ accountCode: string; debit: number; credit: number; memo: string; counterpartyType?: string | null; counterpartyId?: string | null }> = [];
    for (const [code, amount] of byAccount) {
      if (amount <= 0.005) continue;
      entryLines.push({ accountCode: code, debit: isReceipt ? amount : 0, credit: isReceipt ? 0 : amount, memo: isReceipt ? 'Omborga kirim' : 'Ombordan chiqim' });
    }
    entryLines.push({
      accountCode: offset,
      debit: isReceipt ? 0 : total,
      credit: isReceipt ? total : 0,
      memo: isReceipt ? 'Kirim bo‘yicha majburiyat' : 'Chiqim bo‘yicha xarajat',
      counterpartyType,
      counterpartyId,
    });
    const entry = postEntry(db, ctx.companyId, {
      date: input.date,
      description: `${OPERATION_LABELS[input.kind]} ${number} (${wh.name}): ${movements.length} ta pozitsiya`,
      sourceType: 'stock',
      sourceId: opId,
      createdBy: ctx.userId,
      lines: entryLines,
    });
    db.prepare('UPDATE stock_operations SET total_amount=?, journal_entry_id=? WHERE id=?').run(total, entry.id, opId);
    return { id: opId, number, kind: input.kind, total, movements, entryId: entry.id };
  });
}

/** Movement between two warehouses as one numbered document (no ledger entry: the asset only changes place). */
export function createStockTransfer(db: DB, ctx: Ctx, input: { date: string; fromWarehouseId: string; toWarehouseId: string; description?: string; lines: Array<{ productId: string; qty: number; toLocationId?: string | null }> }) {
  return tx(db, () => {
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    if (!Array.isArray(input.lines) || input.lines.length === 0) throw unprocessable('Kamida bitta mahsulot kiritilishi kerak', 'NO_LINES');
    if (input.fromWarehouseId === input.toWarehouseId) throw unprocessable('Yuboruvchi va qabul qiluvchi ombor bir xil bo‘lmasligi kerak', 'SAME_WAREHOUSE');
    const from = db.prepare('SELECT id, name, is_active FROM warehouses WHERE company_id=? AND id=?').get(ctx.companyId, input.fromWarehouseId) as { id: string; name: string; is_active: number } | undefined;
    const to = db.prepare('SELECT id, name, is_active FROM warehouses WHERE company_id=? AND id=?').get(ctx.companyId, input.toWarehouseId) as { id: string; name: string; is_active: number } | undefined;
    if (!from || !to) throw notFound('Ombor topilmadi');
    if (from.is_active !== 1 || to.is_active !== 1) throw unprocessable('Faqat faol omborlar o‘rtasida o‘tkazma qilish mumkin', 'WAREHOUSE_INACTIVE');

    const opId = newId('sop');
    const number = nextNumber(db, ctx.companyId, 'stock_transfer', input.date.slice(0, 4));
    const description = input.description?.trim() || null;
    db.prepare(
      `INSERT INTO stock_operations (id, company_id, number, kind, date, warehouse_id, to_warehouse_id, counterparty_type, counterparty_id,
        description, total_amount, journal_entry_id, created_by, created_at)
       VALUES (?, ?, ?, 'transfer', ?, ?, ?, NULL, NULL, ?, 0, NULL, ?, ?)`,
    ).run(opId, ctx.companyId, number, input.date, from.id, to.id, description, ctx.userId, nowISO());

    const movements: MovementResult[] = [];
    for (const line of input.lines) {
      const product = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, line.productId) as ProductRow | undefined;
      if (!product) throw notFound('Mahsulot topilmadi');
      if (!inventoryAccountCode(product.type)) throw unprocessable(`“${product.name}” — xizmat, omborda hisoblanmaydi`, 'SERVICE_NO_STOCK');
      const toLocationId = locationOf(db, ctx.companyId, to.id, line.toLocationId);
      // the goods leave from wherever they are stored now
      const current = db
        .prepare('SELECT location_id FROM stock_balances WHERE company_id=? AND warehouse_id=? AND product_id=?')
        .get(ctx.companyId, from.id, product.id) as { location_id: string | null } | undefined;
      const out = recordMovement(db, ctx.companyId, {
        date: input.date,
        productId: product.id,
        warehouseId: from.id,
        toWarehouseId: to.id,
        type: 'transfer_out',
        qty: line.qty,
        refType: 'operation',
        refId: opId,
        description: description ?? `O‘tkazma ${number}: ${from.name} dan ${to.name} ga`,
        createdBy: ctx.userId,
        locationId: current?.location_id ?? null,
      });
      const inn = recordMovement(db, ctx.companyId, {
        date: input.date,
        productId: product.id,
        warehouseId: to.id,
        type: 'transfer_in',
        qty: line.qty,
        unitCost: out.unitCost,
        refType: 'operation',
        refId: opId,
        description: description ?? `O‘tkazma ${number}: ${from.name} dan ${to.name} ga`,
        createdBy: ctx.userId,
        locationId: toLocationId,
      });
      db.prepare('UPDATE stock_movements SET operation_id=? WHERE id IN (?, ?)').run(opId, out.id, inn.id);
      movements.push(out, inn);
    }
    const total = sum2(movements.filter((m) => m.type === 'transfer_out').map((m) => m.amount));
    db.prepare('UPDATE stock_operations SET total_amount=? WHERE id=?').run(total, opId);
    return { id: opId, number, kind: 'transfer' as const, total, movements };
  });
}

/* ───────────────────────── Files of a warehouse document ───────────────────────── */

export const MAX_STOCK_DOCUMENT_BYTES = 8 * 1024 * 1024;
const ALLOWED_DOCUMENT_MIME = /^(image\/(jpeg|png|webp|gif|heic)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.[a-z.]+|application\/msword|application\/vnd\.ms-excel|text\/plain)$/;

export function addStockDocument(db: DB, ctx: Ctx, input: { operationId?: string | null; countId?: string | null; kind?: string; title?: string | null; filename: string; mimeType: string; dataBase64: string }) {
  return tx(db, () => {
    if (!input.filename) throw unprocessable('Fayl nomi kerak', 'FILENAME_REQUIRED');
    if (!input.operationId && !input.countId) throw unprocessable('Hujjat yoki inventarizatsiya ko‘rsatilishi kerak', 'NO_PARENT');
    if (input.operationId) {
      const op = db.prepare('SELECT id FROM stock_operations WHERE company_id=? AND id=?').get(ctx.companyId, input.operationId);
      if (!op) throw notFound('Ombor hujjati topilmadi');
    }
    if (input.countId) {
      const count = db.prepare('SELECT id FROM stock_counts WHERE company_id=? AND id=?').get(ctx.companyId, input.countId);
      if (!count) throw notFound('Inventarizatsiya topilmadi');
    }
    const mimeType = input.mimeType || 'application/octet-stream';
    if (!ALLOWED_DOCUMENT_MIME.test(mimeType)) throw unprocessable('Faqat rasm, PDF, Word, Excel yoki matn faylini yuklash mumkin', 'UNSUPPORTED_TYPE');
    const buffer = Buffer.from(input.dataBase64, 'base64');
    if (buffer.length === 0) throw unprocessable('Fayl bo‘sh', 'EMPTY_FILE');
    if (buffer.length > MAX_STOCK_DOCUMENT_BYTES) throw unprocessable('Fayl hajmi 8 MB dan oshmasligi kerak', 'FILE_TOO_LARGE');
    const id = newId('sdc');
    db.prepare(
      `INSERT INTO stock_documents (id, company_id, operation_id, count_id, kind, title, filename, mime_type, size, data, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, input.operationId ?? null, input.countId ?? null, input.kind === 'photo' ? 'photo' : 'document',
      input.title?.trim() || null, input.filename, mimeType, buffer.length, buffer, ctx.userId, nowISO(),
    );
    return { id, filename: input.filename, size: buffer.length };
  });
}

export function getStockDocument(db: DB, companyId: string, id: string) {
  const row = db
    .prepare('SELECT id, filename, mime_type, size, data, kind, title, operation_id, count_id, uploaded_at FROM stock_documents WHERE company_id=? AND id=?')
    .get(companyId, id) as { id: string; filename: string; mime_type: string; size: number; data: Buffer; kind: string; title: string | null; operation_id: string | null; count_id: string | null; uploaded_at: string } | undefined;
  if (!row) throw notFound('Fayl topilmadi');
  return row;
}

export function deleteStockDocument(db: DB, ctx: Ctx, id: string) {
  const info = db.prepare('DELETE FROM stock_documents WHERE company_id=? AND id=?').run(ctx.companyId, id);
  if (info.changes === 0) throw notFound('Fayl topilmadi');
  return { id, deleted: true };
}
