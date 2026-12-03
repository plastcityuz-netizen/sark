import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Ctx, ProductRow } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountByCode, nextNumber, postEntry } from '@/lib/accounting/engine';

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

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  opening: 'Boshlang‘ich qoldiq',
  receipt: 'Kirim',
  issue: 'Chiqim',
  sale: 'Sotuv',
  purchase: 'Xarid',
  return_in: 'Qaytarish (kirim)',
  return_out: 'Qaytarish (chiqim)',
  transfer_out: 'Ko‘chirish (chiqim)',
  transfer_in: 'Ko‘chirish (kirim)',
  adjustment: 'Tuzatish',
  production_issue: 'Ishlab chiqarishga sarf',
  production_receipt: 'Ishlab chiqarishdan kirim',
};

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
      return '1000';
    case 'finished':
      return '1600';
    case 'goods':
      return '1700';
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
       balance_after, ref_type, ref_id, description, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
  );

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
    const defaultOffset = input.type === 'opening' ? '8010' : '5010';
    const lines =
      direction === 1
        ? [
            { accountId: inv.id, debit: mov.amount, credit: 0, memo: typeLabel },
            { accountCode: input.offsetAccountCode ?? defaultOffset, debit: 0, credit: mov.amount, memo: typeLabel },
          ]
        : [
            { accountCode: input.offsetAccountCode ?? '2910', debit: mov.amount, credit: 0, memo: typeLabel },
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
      if (surplus > 0) lines.push({ accountCode: '9040', debit: 0, credit: surplus, memo: 'Inventarizatsiya: ortiqcha' });
      if (shortage > 0) lines.push({ accountCode: '2910', debit: shortage, credit: 0, memo: 'Inventarizatsiya: kamomad' });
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
       FROM journal_lines jl
       JOIN journal_entries j ON j.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE jl.company_id=? AND j.status='posted' ${asOf ? 'AND j.date <= ?' : ''}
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
