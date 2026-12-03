/**
 * Order delivery and photo evidence.
 *
 * Evidence files (photos of the delivered goods, the receiver's signature or a
 * scanned delivery note) are stored as BLOBs next to the order, so they stay
 * inside the same database transaction as the delivery status and its history.
 * Images are compressed in the browser before upload (see
 * `src/components/app/order-delivery.tsx`).
 */
import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '@/lib/core/errors';

export const DELIVERY_STATUSES = ['pending', 'assigned', 'in_transit', 'delivered', 'failed', 'returned'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  pending: 'Kutilmoqda',
  assigned: 'Haydovchi tayinlangan',
  in_transit: 'Yo‘lda',
  delivered: 'Yetkazib berildi',
  failed: 'Yetkazilmadi',
  returned: 'Qaytarildi',
};

export const EVIDENCE_KINDS = ['photo', 'signature', 'document'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const EVIDENCE_KIND_LABELS: Record<EvidenceKind, string> = {
  photo: 'Foto',
  signature: 'Imzo',
  document: 'Hujjat',
};

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const MAX_EVIDENCE_PER_ORDER = 12;
export const ALLOWED_EVIDENCE_MIME = ['image/jpeg', 'image/png', 'image/webp'];

export interface EvidenceMeta {
  id: string;
  order_id: string;
  kind: string;
  title: string | null;
  filename: string;
  mime_type: string;
  size: number;
  note: string | null;
  lat: number | null;
  lng: number | null;
  taken_at: string | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  uploaded_at: string;
}

export interface DeliveryInput {
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryDate?: string | null;
  driverEmployeeId?: string | null;
  vehiclePlate?: string | null;
  receiverName?: string | null;
  deliveryNote?: string | null;
  deliveryStatus?: DeliveryStatus;
  lat?: number | null;
  lng?: number | null;
}

export interface EvidenceInput {
  filename: string;
  mimeType: string;
  dataBase64: string;
  kind?: EvidenceKind;
  title?: string | null;
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
  takenAt?: string | null;
}

type OrderRow = Row<'orders'>;

function loadOrder(db: DB, companyId: string, orderId: string): OrderRow {
  const order = db.prepare('SELECT * FROM orders WHERE company_id=? AND id=?').get(companyId, orderId) as OrderRow | undefined;
  if (!order) throw notFound('Buyurtma topilmadi');
  return order;
}

export function listEvidence(db: DB, companyId: string, orderId: string): EvidenceMeta[] {
  return db
    .prepare(
      `SELECT e.id, e.order_id, e.kind, e.title, e.filename, e.mime_type, e.size, e.note, e.lat, e.lng, e.taken_at,
              e.uploaded_by, u.full_name AS uploaded_by_name, e.uploaded_at
       FROM order_evidence e LEFT JOIN users u ON u.id = e.uploaded_by
       WHERE e.company_id=? AND e.order_id=? ORDER BY e.uploaded_at DESC`,
    )
    .all(companyId, orderId) as EvidenceMeta[];
}

export function listOrderHistory(db: DB, companyId: string, orderId: string) {
  return db
    .prepare(
      `SELECT h.id, h.order_id, h.from_status, h.to_status, h.note, h.changed_by, u.full_name AS changed_by_name, h.changed_at
       FROM order_status_history h LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.company_id=? AND h.order_id=? ORDER BY h.changed_at DESC, h.rowid DESC LIMIT 60`,
    )
    .all(companyId, orderId) as Array<{
    id: string; order_id: string; from_status: string | null; to_status: string; note: string | null;
    changed_by: string | null; changed_by_name: string | null; changed_at: string;
  }>;
}

/** Delivery details, evidence list (metadata only) and the status history of an order. */
export function getDelivery(db: DB, companyId: string, orderId: string) {
  const order = loadOrder(db, companyId, orderId);
  const driver = order.driver_employee_id
    ? (db.prepare('SELECT id, full_name, phone FROM employees WHERE company_id=? AND id=?').get(companyId, order.driver_employee_id) as
        | { id: string; full_name: string; phone: string | null }
        | undefined) ?? null
    : null;
  return {
    order: {
      id: order.id,
      number: order.number,
      type: order.type,
      date: order.date,
      delivery_date: order.delivery_date,
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      delivery_address: order.delivery_address,
      delivery_status: order.delivery_status,
      driver_employee_id: order.driver_employee_id,
      vehicle_plate: order.vehicle_plate,
      receiver_name: order.receiver_name,
      delivered_at: order.delivered_at,
      delivered_by: order.delivered_by,
      delivery_note: order.delivery_note,
      delivery_lat: order.delivery_lat,
      delivery_lng: order.delivery_lng,
    },
    driver,
    evidence: listEvidence(db, companyId, orderId),
    history: listOrderHistory(db, companyId, orderId),
  };
}

/** Appends one line to the order's status history. */
export function recordOrderEvent(
  db: DB,
  input: { companyId: string; orderId: string; fromStatus?: string | null; toStatus: string; note?: string | null; userId?: string | null },
): void {
  db.prepare(
    `INSERT INTO order_status_history (id, company_id, order_id, from_status, to_status, note, changed_by, changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(newId('osh'), input.companyId, input.orderId, input.fromStatus ?? null, input.toStatus, input.note ?? null, input.userId ?? null, nowISO());
}

function numberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function updateDelivery(db: DB, ctx: Ctx, orderId: string, input: DeliveryInput) {
  return tx(db, () => {
    const order = loadOrder(db, ctx.companyId, orderId);
    if (order.status === 'cancelled') throw conflict('Bekor qilingan buyurtmani o‘zgartirib bo‘lmaydi', 'ORDER_CANCELLED');

    const sets: string[] = [];
    const params: unknown[] = [];
    const put = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      params.push(value);
    };

    if (input.customerName !== undefined) put('customer_name', input.customerName?.trim() || null);
    if (input.customerPhone !== undefined) put('customer_phone', input.customerPhone?.trim() || null);
    if (input.deliveryAddress !== undefined) put('delivery_address', input.deliveryAddress?.trim() || null);
    if (input.deliveryDate !== undefined) {
      const d = input.deliveryDate?.trim() || null;
      if (d && !isValidDate(d)) throw unprocessable('Yetkazish sanasi noto‘g‘ri', 'INVALID_DATE');
      put('delivery_date', d);
    }
    if (input.vehiclePlate !== undefined) put('vehicle_plate', input.vehiclePlate?.trim().toUpperCase() || null);
    if (input.receiverName !== undefined) put('receiver_name', input.receiverName?.trim() || null);
    if (input.deliveryNote !== undefined) put('delivery_note', input.deliveryNote?.trim() || null);
    if (input.lat !== undefined) put('delivery_lat', numberOrNull(input.lat));
    if (input.lng !== undefined) put('delivery_lng', numberOrNull(input.lng));

    let driverChanged = false;
    if (input.driverEmployeeId !== undefined) {
      const id = input.driverEmployeeId?.trim() || null;
      if (id) {
        const driver = db.prepare('SELECT id FROM employees WHERE company_id=? AND id=?').get(ctx.companyId, id) as { id: string } | undefined;
        if (!driver) throw unprocessable('Haydovchi topilmadi', 'DRIVER_NOT_FOUND');
      }
      if (id !== order.driver_employee_id) driverChanged = true;
      put('driver_employee_id', id);
    }

    let nextStatus: DeliveryStatus | null = null;
    if (input.deliveryStatus !== undefined) {
      if (!DELIVERY_STATUSES.includes(input.deliveryStatus)) throw unprocessable('Yetkazish holati noto‘g‘ri', 'INVALID_STATUS');
      nextStatus = input.deliveryStatus;
    } else if (driverChanged && order.delivery_status === 'pending' && input.driverEmployeeId) {
      nextStatus = 'assigned';
    }

    if (nextStatus && nextStatus !== order.delivery_status) {
      if (order.delivery_status === 'delivered' && nextStatus !== 'returned') {
        throw conflict('Yetkazilgan buyurtmani faqat “Qaytarildi” deb belgilash mumkin', 'ALREADY_DELIVERED');
      }
      put('delivery_status', nextStatus);
      if (nextStatus === 'delivered') {
        put('delivered_at', nowISO());
        put('delivered_by', ctx.userId);
      } else if (order.delivery_status === 'delivered') {
        put('delivered_at', null);
        put('delivered_by', null);
      }
    }

    if (sets.length) {
      db.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE company_id=? AND id=?`).run(...params, ctx.companyId, orderId);
    }
    if (nextStatus && nextStatus !== order.delivery_status) {
      recordOrderEvent(db, {
        companyId: ctx.companyId,
        orderId,
        fromStatus: order.delivery_status,
        toStatus: nextStatus,
        note: input.deliveryNote ?? null,
        userId: ctx.userId,
      });
    } else if (driverChanged) {
      recordOrderEvent(db, {
        companyId: ctx.companyId,
        orderId,
        fromStatus: order.delivery_status,
        toStatus: order.delivery_status,
        note: 'Haydovchi tayinlandi',
        userId: ctx.userId,
      });
    }
    return getDelivery(db, ctx.companyId, orderId);
  });
}

export function addEvidence(db: DB, ctx: Ctx, orderId: string, input: EvidenceInput) {
  return tx(db, () => {
    const order = loadOrder(db, ctx.companyId, orderId);
    const mime = input.mimeType.toLowerCase();
    if (!ALLOWED_EVIDENCE_MIME.includes(mime)) throw unprocessable('Faqat JPG, PNG yoki WebP rasm yuklash mumkin', 'UNSUPPORTED_MIME');
    const data = Buffer.from(input.dataBase64, 'base64');
    if (!data.length) throw badRequest('Fayl bo‘sh', 'EMPTY_FILE');
    if (data.length > MAX_EVIDENCE_BYTES) throw unprocessable('Fayl hajmi 5 MB dan oshmasligi kerak', 'FILE_TOO_LARGE');
    const count = (db.prepare('SELECT COUNT(*) AS c FROM order_evidence WHERE company_id=? AND order_id=?').get(ctx.companyId, orderId) as { c: number }).c;
    if (count >= MAX_EVIDENCE_PER_ORDER) throw conflict(`Bitta buyurtmaga ${MAX_EVIDENCE_PER_ORDER} tadan ko‘p dalil yuklab bo‘lmaydi`, 'TOO_MANY_FILES');
    const kind: EvidenceKind = input.kind && EVIDENCE_KINDS.includes(input.kind) ? input.kind : 'photo';
    const id = newId('oev');
    const now = nowISO();
    db.prepare(
      `INSERT INTO order_evidence (id, company_id, order_id, kind, title, filename, mime_type, size, data, note, lat, lng, taken_at, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, orderId, kind, input.title?.trim() || null, input.filename.trim() || 'evidence.jpg', mime, data.length, data,
      input.note?.trim() || null, numberOrNull(input.lat), numberOrNull(input.lng), input.takenAt ?? now, ctx.userId, now,
    );
    recordOrderEvent(db, {
      companyId: ctx.companyId,
      orderId,
      fromStatus: order.delivery_status,
      toStatus: order.delivery_status,
      note: `${EVIDENCE_KIND_LABELS[kind]} dalil yuklandi: ${input.filename.trim() || 'evidence.jpg'}`,
      userId: ctx.userId,
    });
    return listEvidence(db, ctx.companyId, orderId).find((e) => e.id === id)!;
  });
}

/** Full row including the binary payload. */
export function getEvidenceFile(db: DB, companyId: string, id: string): Row<'order_evidence'> & { order_type: string } {
  const row = db
    .prepare(
      `SELECT e.*, o.type AS order_type FROM order_evidence e JOIN orders o ON o.id = e.order_id
       WHERE e.company_id=? AND e.id=?`,
    )
    .get(companyId, id) as (Row<'order_evidence'> & { order_type: string }) | undefined;
  if (!row) throw notFound('Dalil topilmadi');
  return row;
}

export function deleteEvidence(db: DB, ctx: Ctx, id: string): { ok: true } {
  return tx(db, () => {
    const row = getEvidenceFile(db, ctx.companyId, id);
    const isOwner = row.uploaded_by === ctx.userId;
    const isSupervisor = ['super_admin', 'director', 'sales_manager', 'warehouse_manager'].includes(ctx.role);
    if (!isOwner && !isSupervisor) throw forbidden('Faqat yuklagan foydalanuvchi yoki rahbar o‘chira oladi', 'FORBIDDEN');
    db.prepare('DELETE FROM order_evidence WHERE company_id=? AND id=?').run(ctx.companyId, id);
    recordOrderEvent(db, {
      companyId: ctx.companyId,
      orderId: row.order_id,
      fromStatus: null,
      toStatus: 'evidence_removed',
      note: `Dalil o‘chirildi: ${row.filename}`,
      userId: ctx.userId,
    });
    return { ok: true as const };
  });
}
