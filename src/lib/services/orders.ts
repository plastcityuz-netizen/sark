import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, InvoiceType, ProductRow } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { nextNumber } from '@/lib/accounting/engine';
import { getCounterparty } from './invoices';
import { getTaxRate } from './tax-settings';
import { getNumberSetting } from './settings';
import { insertApproval } from './approval-core';
import { recordOrderEvent } from './delivery';
import { ORDER_STATUS_LABELS } from '@/lib/labels';
export { ORDER_STATUS_LABELS };

export interface OrderInput {
  type: InvoiceType;
  counterpartyId: string;
  date: string;
  deliveryDate?: string;
  lines: Array<{ productId: string; qty: number; price?: number; discountPct?: number; description?: string }>;
  notes?: string;
  projectId?: string;
  status?: 'draft' | 'confirmed';
  /** Vehicle the goods are loaded onto (shown on the loading photo). */
  vehiclePlate?: string | null;
}

export function createOrder(db: DB, ctx: Ctx, input: OrderInput) {
  return tx(db, () => {
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri formatda', 'INVALID_DATE');
    if (!input.lines?.length) throw unprocessable('Kamida bitta mahsulot qatori kerak', 'NO_LINES');
    const cp = getCounterparty(db, ctx.companyId, input.type, input.counterpartyId);
    const company = db.prepare('SELECT vat_payer FROM companies WHERE id=?').get(ctx.companyId) as { vat_payer: number };
    const vatRate = company.vat_payer ? getTaxRate(db, ctx.companyId, 'qqs', input.date) : 0;

    const lines = input.lines.map((l, idx) => {
      const product = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, l.productId) as ProductRow | undefined;
      if (!product) throw unprocessable(`${idx + 1}-qator: mahsulot topilmadi`, 'PRODUCT_NOT_FOUND');
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0) throw unprocessable(`${idx + 1}-qator: miqdor noto‘g‘ri`, 'INVALID_QTY');
      const price = round2(Number(l.price ?? (input.type === 'sales' ? product.sale_price : product.cost_price)));
      const discountPct = Number(l.discountPct ?? 0);
      if (price < 0 || discountPct < 0 || discountPct > 100) throw unprocessable(`${idx + 1}-qator: narx yoki chegirma noto‘g‘ri`, 'INVALID_PRICE');
      const gross = round2(qty * price);
      const lineTotal = round2(gross * (1 - discountPct / 100));
      const taxRate = product.vat_exempt ? 0 : vatRate;
      const taxAmount = round2((lineTotal * taxRate) / 100);
      return { product, qty, price, discountPct, gross, lineTotal, taxRate, taxAmount, total: round2(lineTotal + taxAmount), description: l.description ?? null };
    });

    const subtotal = sum2(lines.map((l) => l.gross));
    const net = sum2(lines.map((l) => l.lineTotal));
    const taxTotal = sum2(lines.map((l) => l.taxAmount));
    const total = round2(net + taxTotal);

    const threshold = getNumberSetting(db, ctx.companyId, 'approval_threshold_purchase', 200_000_000);
    const requestedStatus = input.status ?? 'confirmed';
    const needsApproval = input.type === 'purchase' && requestedStatus === 'confirmed' && total > threshold;

    const id = newId('ord');
    const number = nextNumber(db, ctx.companyId, input.type === 'sales' ? 'sales_order' : 'purchase_order', input.date.slice(0, 4));
    const plate = input.vehiclePlate?.trim().toUpperCase().replace(/\s+/g, ' ') || null;
    db.prepare(
      `INSERT INTO orders (id, company_id, type, number, counterparty_id, date, delivery_date, status, subtotal,
        discount_total, tax_total, total, notes, project_id, created_by, created_at, vehicle_plate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, input.type, number, input.counterpartyId, input.date, input.deliveryDate ?? null,
      needsApproval ? 'pending_approval' : requestedStatus, subtotal, round2(subtotal - net), taxTotal, total,
      input.notes ?? null, input.projectId ?? null, ctx.userId, nowISO(), plate,
    );
    const stmt = db.prepare(
      `INSERT INTO order_lines (id, order_id, product_id, description, qty, price, discount_pct, tax_rate, tax_amount, total, qty_invoiced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    );
    for (const l of lines) {
      stmt.run(newId('odl'), id, l.product.id, l.description, l.qty, l.price, l.discountPct, l.taxRate, l.taxAmount, l.total);
    }

    recordOrderEvent(db, { companyId: ctx.companyId, orderId: id, toStatus: needsApproval ? 'pending_approval' : requestedStatus, note: 'Buyurtma yaratildi', userId: ctx.userId });

    let approval: { id: string; number: string } | null = null;
    if (needsApproval) {
      approval = insertApproval(db, ctx.companyId, {
        type: 'purchase_order',
        title: `Xarid buyurtmasi ${number} — ${cp.name}`,
        description: `Summasi ${total.toLocaleString('ru-RU')} so‘m, tasdiqlash chegarasidan (${threshold.toLocaleString('ru-RU')}) yuqori`,
        amount: total,
        priority: 'high',
        requestedBy: ctx.userId,
        relatedType: 'order',
        relatedId: id,
        payload: { orderId: id },
      });
    }
    return { order: getOrder(db, ctx.companyId, id), approval };
  });
}

export function updateOrderStatus(db: DB, ctx: Ctx, orderId: string, status: string) {
  return tx(db, () => {
    const order = db.prepare('SELECT * FROM orders WHERE company_id=? AND id=?').get(ctx.companyId, orderId) as
      | { id: string; type: InvoiceType; number: string; status: string; total: number; counterparty_id: string }
      | undefined;
    if (!order) throw notFound('Buyurtma topilmadi');
    if (!['draft', 'confirmed', 'cancelled'].includes(status)) throw unprocessable('Holat noto‘g‘ri', 'INVALID_STATUS');
    if (order.status === 'cancelled') throw conflict('Bekor qilingan buyurtmani o‘zgartirib bo‘lmaydi', 'ORDER_CANCELLED');

    if (status === 'cancelled') {
      const invCount = db.prepare('SELECT COUNT(*) AS c FROM invoices WHERE company_id=? AND order_id=?').get(ctx.companyId, orderId) as { c: number };
      if (invCount.c > 0) throw conflict('Buyurtma bo‘yicha hisob-fakturalar mavjud — bekor qilib bo‘lmaydi', 'ORDER_HAS_INVOICES');
    }

    let approval: { id: string; number: string } | null = null;
    if (status === 'confirmed' && order.type === 'purchase') {
      const threshold = getNumberSetting(db, ctx.companyId, 'approval_threshold_purchase', 200_000_000);
      if (order.total > threshold && order.status !== 'pending_approval') {
        const cp = getCounterparty(db, ctx.companyId, order.type, order.counterparty_id);
        approval = insertApproval(db, ctx.companyId, {
          type: 'purchase_order',
          title: `Xarid buyurtmasi ${order.number} — ${cp.name}`,
          description: `Summasi ${order.total.toLocaleString('ru-RU')} so‘m, tasdiqlash chegarasidan yuqori`,
          amount: order.total,
          priority: 'high',
          requestedBy: ctx.userId,
          relatedType: 'order',
          relatedId: order.id,
          payload: { orderId: order.id },
        });
        db.prepare("UPDATE orders SET status='pending_approval' WHERE id=?").run(order.id);
        recordOrderEvent(db, { companyId: ctx.companyId, orderId: order.id, fromStatus: order.status, toStatus: 'pending_approval', note: 'Tasdiqlash so‘rovi yuborildi', userId: ctx.userId });
        return { order: getOrder(db, ctx.companyId, order.id), approval };
      }
    }
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, order.id);
    recordOrderEvent(db, { companyId: ctx.companyId, orderId: order.id, fromStatus: order.status, toStatus: status, userId: ctx.userId });
    return { order: getOrder(db, ctx.companyId, order.id), approval: null };
  });
}

export function getOrder(db: DB, companyId: string, id: string) {
  const order = db
    .prepare(
      `SELECT o.*,
        CASE WHEN o.type='sales' THEN c.name ELSE s.name END AS counterparty_name
       FROM orders o
       LEFT JOIN customers c ON c.id = o.counterparty_id AND o.type='sales'
       LEFT JOIN suppliers s ON s.id = o.counterparty_id AND o.type='purchase'
       WHERE o.company_id=? AND o.id=?`,
    )
    .get(companyId, id) as (Row<'orders'> & { counterparty_name: string | null }) | undefined;
  if (!order) throw notFound('Buyurtma topilmadi');
  const lines = db
    .prepare(
      `SELECT ol.*, p.name AS product_name, p.sku, p.unit FROM order_lines ol
       JOIN products p ON p.id = ol.product_id WHERE ol.order_id=? ORDER BY ol.id`,
    )
    .all(id);
  const invoices = db
    .prepare('SELECT id, number, date, total, status FROM invoices WHERE company_id=? AND order_id=? ORDER BY date')
    .all(companyId, id);
  return { ...order, lines, invoices };
}
