/**
 * Order delivery and photo evidence.
 *
 * Evidence files (photos of the delivered goods, the receiver's signature or a
 * scanned delivery note) are stored as BLOBs next to the order, so they stay
 * inside the same database transaction as the delivery status and its history.
 * Images are compressed in the browser before upload (see
 * `src/lib/evidence-client.ts`).
 *
 * The "loading photo" (kind = `loading`) is the proof that the goods were put
 * onto the vehicle. It carries its own metadata (products, employee, branch,
 * vehicle, timestamps) and a review state, and an order cannot be marked as
 * loaded or dispatched without an active one. Replacing a photo never destroys
 * the previous file: the old row is marked as superseded and stays in the
 * audit trail.
 */
import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '@/lib/core/errors';
import { LOADING_PHOTO_REQUIRED_MESSAGE, LOADED_STATUSES, SUPERVISOR_ROLES, canModifyLoadingPhoto } from '@/lib/loading-photo';

export { LOADING_PHOTO_REQUIRED_MESSAGE };

export const DELIVERY_STATUSES = ['pending', 'assigned', 'loaded', 'dispatched', 'in_transit', 'delivered', 'failed', 'returned'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  pending: 'Kutilmoqda',
  assigned: 'Haydovchi tayinlangan',
  loaded: 'Yuklangan',
  dispatched: 'Jo‘natildi',
  in_transit: 'Yo‘lda',
  delivered: 'Yetkazib berildi',
  failed: 'Yetkazilmadi',
  returned: 'Qaytarildi',
};

/** Statuses that mean the goods are on the vehicle — they all require a loading photo. */
export { LOADED_STATUSES };

export const EVIDENCE_KINDS = ['photo', 'signature', 'document', 'loading'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const EVIDENCE_KIND_LABELS: Record<EvidenceKind, string> = {
  photo: 'Foto',
  signature: 'Imzo',
  document: 'Hujjat',
  loading: 'Yuklangan rasm',
};

export const VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];


export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const MAX_EVIDENCE_PER_ORDER = 12;
/** Hard ceiling including superseded loading photos that are kept for the audit trail. */
export const MAX_EVIDENCE_ROWS_PER_ORDER = 40;
export const ALLOWED_EVIDENCE_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PRODUCT_SUMMARY = 600;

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
  vehicle_plate: string | null;
  branch_id: string | null;
  branch_name: string | null;
  employee_id: string | null;
  employee_name: string | null;
  product_summary: string | null;
  verification_status: string;
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  verification_note: string | null;
  superseded_at: string | null;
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
  /** Loading photo only: vehicle the goods were loaded onto. */
  vehiclePlate?: string | null;
  /** Loading photo only: branch the goods were loaded at (falls back to the uploader's branch). */
  branchId?: string | null;
  /** Loading photo only: employee who loaded the goods (falls back to the uploader's employee record). */
  employeeId?: string | null;
}

type OrderRow = Row<'orders'>;

function loadOrder(db: DB, companyId: string, orderId: string): OrderRow {
  const order = db.prepare('SELECT * FROM orders WHERE company_id=? AND id=?').get(companyId, orderId) as OrderRow | undefined;
  if (!order) throw notFound('Buyurtma topilmadi');
  return order;
}

const EVIDENCE_SELECT = `
  SELECT e.id, e.order_id, e.kind, e.title, e.filename, e.mime_type, e.size, e.note, e.lat, e.lng, e.taken_at,
         e.uploaded_by, u.full_name AS uploaded_by_name, e.uploaded_at,
         e.vehicle_plate, e.branch_id, br.name AS branch_name, e.employee_id, emp.full_name AS employee_name,
         e.product_summary, e.verification_status, e.verified_by, vu.full_name AS verified_by_name, e.verified_at,
         e.verification_note, e.superseded_at
  FROM order_evidence e
  LEFT JOIN users u ON u.id = e.uploaded_by
  LEFT JOIN users vu ON vu.id = e.verified_by
  LEFT JOIN branches br ON br.id = e.branch_id
  LEFT JOIN employees emp ON emp.id = e.employee_id`;

export function listEvidence(db: DB, companyId: string, orderId: string): EvidenceMeta[] {
  return db
    .prepare(`${EVIDENCE_SELECT} WHERE e.company_id=? AND e.order_id=? AND e.superseded_at IS NULL ORDER BY e.uploaded_at DESC, e.rowid DESC`)
    .all(companyId, orderId) as EvidenceMeta[];
}

/** Every loading photo of the order, newest first, including the replaced ones. */
export function listLoadingPhotos(db: DB, companyId: string, orderId: string): EvidenceMeta[] {
  return db
    .prepare(`${EVIDENCE_SELECT} WHERE e.company_id=? AND e.order_id=? AND e.kind='loading' ORDER BY e.uploaded_at DESC, e.rowid DESC`)
    .all(companyId, orderId) as EvidenceMeta[];
}

/** The loading photo that currently counts as proof (null when there is none or it was rejected). */
export function activeLoadingPhoto(db: DB, companyId: string, orderId: string): EvidenceMeta | null {
  const row = db
    .prepare(`${EVIDENCE_SELECT} WHERE e.company_id=? AND e.order_id=? AND e.kind='loading' AND e.superseded_at IS NULL ORDER BY e.uploaded_at DESC LIMIT 1`)
    .get(companyId, orderId) as EvidenceMeta | undefined;
  return row ?? null;
}

/** True when the order may be marked as loaded / dispatched. */
export function hasLoadingPhoto(db: DB, companyId: string, orderId: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM order_evidence
       WHERE company_id=? AND order_id=? AND kind='loading' AND superseded_at IS NULL AND verification_status != 'rejected' LIMIT 1`,
    )
    .get(companyId, orderId);
  return !!row;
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
  const loadingPhotos = listLoadingPhotos(db, companyId, orderId);
  const loadingPhoto = loadingPhotos.find((p) => !p.superseded_at) ?? null;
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
    loading_photo: loadingPhoto,
    loading_photos: loadingPhotos,
    can_dispatch: !!loadingPhoto && loadingPhoto.verification_status !== 'rejected',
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

const normalizePlate = (v: string | null | undefined): string | null => v?.trim().toUpperCase().replace(/\s+/g, ' ') || null;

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
    if (input.vehiclePlate !== undefined) put('vehicle_plate', normalizePlate(input.vehiclePlate));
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
      // The goods may only be on the vehicle when a loading photo proves it.
      if ((LOADED_STATUSES as readonly string[]).includes(nextStatus) && !hasLoadingPhoto(db, ctx.companyId, orderId)) {
        throw conflict(LOADING_PHOTO_REQUIRED_MESSAGE, 'LOADING_PHOTO_REQUIRED');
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

/** "Mahsulot A × 10 dona; Mahsulot B × 5 kg" — what the order contains at the time of loading. */
function productSummary(db: DB, orderId: string): string | null {
  const lines = db
    .prepare(
      `SELECT p.name, ol.qty, p.unit FROM order_lines ol JOIN products p ON p.id = ol.product_id
       WHERE ol.order_id=? ORDER BY ol.id`,
    )
    .all(orderId) as Array<{ name: string; qty: number; unit: string }>;
  if (!lines.length) return null;
  const parts = lines.map((l) => `${l.name} × ${l.qty} ${l.unit}`);
  const text = parts.join('; ');
  return text.length > MAX_PRODUCT_SUMMARY ? `${text.slice(0, MAX_PRODUCT_SUMMARY - 1)}…` : text;
}

/**
 * Who may delete or replace a piece of evidence. Ordinary evidence keeps the
 * original rule (uploader or supervisor). A loading photo is stricter: once it
 * has been reviewed or the goods are already on the vehicle, only a supervisor
 * can touch it, so the proof cannot be swapped out after the fact.
 */
export function canModifyEvidence(row: { kind: string; uploaded_by: string | null; verification_status: string }, deliveryStatus: string, ctx: Ctx): boolean {
  const isSupervisor = (SUPERVISOR_ROLES as readonly string[]).includes(ctx.role) || ctx.permissions.includes('evidence.verify');
  if (row.kind !== 'loading') return isSupervisor || row.uploaded_by === ctx.userId;
  return canModifyLoadingPhoto(row, deliveryStatus, { userId: ctx.userId, role: ctx.role, permissions: ctx.permissions });
}

export function addEvidence(db: DB, ctx: Ctx, orderId: string, input: EvidenceInput) {
  return tx(db, () => {
    const order = loadOrder(db, ctx.companyId, orderId);
    const mime = input.mimeType.toLowerCase();
    if (!ALLOWED_EVIDENCE_MIME.includes(mime)) throw unprocessable('Faqat JPG, PNG yoki WebP rasm yuklash mumkin', 'UNSUPPORTED_MIME');
    const data = Buffer.from(input.dataBase64, 'base64');
    if (!data.length) throw badRequest('Fayl bo‘sh', 'EMPTY_FILE');
    if (data.length > MAX_EVIDENCE_BYTES) throw unprocessable('Fayl hajmi 5 MB dan oshmasligi kerak', 'FILE_TOO_LARGE');
    const active = (db.prepare('SELECT COUNT(*) AS c FROM order_evidence WHERE company_id=? AND order_id=? AND superseded_at IS NULL').get(ctx.companyId, orderId) as { c: number }).c;
    if (active >= MAX_EVIDENCE_PER_ORDER) throw conflict(`Bitta buyurtmaga ${MAX_EVIDENCE_PER_ORDER} tadan ko‘p dalil yuklab bo‘lmaydi`, 'TOO_MANY_FILES');
    const total = (db.prepare('SELECT COUNT(*) AS c FROM order_evidence WHERE company_id=? AND order_id=?').get(ctx.companyId, orderId) as { c: number }).c;
    if (total >= MAX_EVIDENCE_ROWS_PER_ORDER) throw conflict('Bu buyurtmada dalillar soni eng ko‘p miqdorga yetdi — eski rasmlarni o‘chiring', 'TOO_MANY_FILES');

    const kind: EvidenceKind = input.kind && EVIDENCE_KINDS.includes(input.kind) ? input.kind : 'photo';
    const id = newId('oev');
    const now = nowISO();
    const filename = input.filename.trim() || 'evidence.jpg';
    let plate: string | null = null;
    let branchId: string | null = null;
    let employeeId: string | null = null;
    let summary: string | null = null;
    let replaced: { id: string; filename: string } | null = null;

    if (kind === 'loading') {
      plate = normalizePlate(input.vehiclePlate) ?? order.vehicle_plate;
      if (!plate) throw unprocessable('Avtomobil raqamini kiriting', 'VEHICLE_PLATE_REQUIRED');
      branchId = input.branchId?.trim() || null;
      if (branchId) {
        const branch = db.prepare('SELECT id FROM branches WHERE company_id=? AND id=?').get(ctx.companyId, branchId) as { id: string } | undefined;
        if (!branch) throw unprocessable('Filial topilmadi', 'BRANCH_NOT_FOUND');
      }
      employeeId = input.employeeId?.trim() || null;
      if (employeeId) {
        const employee = db.prepare('SELECT id FROM employees WHERE company_id=? AND id=?').get(ctx.companyId, employeeId) as { id: string } | undefined;
        if (!employee) throw unprocessable('Xodim topilmadi', 'EMPLOYEE_NOT_FOUND');
      }
      summary = productSummary(db, orderId);

      const current = db
        .prepare("SELECT id, filename, uploaded_by, verification_status, kind FROM order_evidence WHERE company_id=? AND order_id=? AND kind='loading' AND superseded_at IS NULL ORDER BY uploaded_at DESC LIMIT 1")
        .get(ctx.companyId, orderId) as { id: string; filename: string; uploaded_by: string | null; verification_status: string; kind: string } | undefined;
      if (current) {
        if (!canModifyEvidence(current, order.delivery_status, ctx)) {
          throw forbidden('Mavjud rasmni faqat uni yuklagan xodim (hali tekshirilmagan bo‘lsa) yoki rahbar almashtira oladi', 'FORBIDDEN');
        }
        db.prepare('UPDATE order_evidence SET superseded_at=? WHERE company_id=? AND id=?').run(now, ctx.companyId, current.id);
        replaced = { id: current.id, filename: current.filename };
      }
      if (plate !== order.vehicle_plate) db.prepare('UPDATE orders SET vehicle_plate=? WHERE company_id=? AND id=?').run(plate, ctx.companyId, orderId);
    }

    db.prepare(
      `INSERT INTO order_evidence (id, company_id, order_id, kind, title, filename, mime_type, size, data, note, lat, lng, taken_at, uploaded_by, uploaded_at,
        vehicle_plate, branch_id, employee_id, product_summary, verification_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    ).run(
      id, ctx.companyId, orderId, kind, input.title?.trim() || null, filename, mime, data.length, data,
      input.note?.trim() || null, numberOrNull(input.lat), numberOrNull(input.lng), input.takenAt ?? now, ctx.userId, now,
      plate, branchId, employeeId, summary,
    );
    recordOrderEvent(db, {
      companyId: ctx.companyId,
      orderId,
      fromStatus: order.delivery_status,
      toStatus: order.delivery_status,
      note:
        kind === 'loading'
          ? `Yuk avtomobilga ortilganini tasdiqlovchi rasm yuklandi: ${filename}${plate ? ` (${plate})` : ''}${replaced ? ` — oldingi rasm almashtirildi: ${replaced.filename}` : ''}`
          : `${EVIDENCE_KIND_LABELS[kind]} dalil yuklandi: ${filename}`,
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
    const order = loadOrder(db, ctx.companyId, row.order_id);
    if (!canModifyEvidence(row, order.delivery_status, ctx)) {
      throw forbidden('Faqat yuklagan foydalanuvchi yoki rahbar o‘chira oladi', 'FORBIDDEN');
    }
    db.prepare('DELETE FROM order_evidence WHERE company_id=? AND id=?').run(ctx.companyId, id);
    recordOrderEvent(db, {
      companyId: ctx.companyId,
      orderId: row.order_id,
      fromStatus: null,
      toStatus: 'evidence_removed',
      note: `${row.kind === 'loading' ? 'Yuk avtomobilga ortilganini tasdiqlovchi rasm' : 'Dalil'} o‘chirildi: ${row.filename}`,
      userId: ctx.userId,
    });
    return { ok: true as const };
  });
}

/** Manager review of a loading photo: verified (accepted) or rejected (must be replaced). */
export function verifyEvidence(db: DB, ctx: Ctx, id: string, input: { status: string; note?: string | null }) {
  return tx(db, () => {
    if (!ctx.permissions.includes('evidence.verify')) throw forbidden('Ruxsat etilmagan: evidence.verify', 'FORBIDDEN');
    const row = getEvidenceFile(db, ctx.companyId, id);
    if (row.kind !== 'loading') throw unprocessable('Faqat yuklangan rasmni tasdiqlash yoki rad etish mumkin', 'NOT_LOADING_PHOTO');
    if (row.superseded_at) throw conflict('Almashtirilgan rasmni tekshirib bo‘lmaydi', 'ALREADY_SUPERSEDED');
    if (input.status !== 'verified' && input.status !== 'rejected') throw unprocessable('Tekshiruv natijasi noto‘g‘ri', 'INVALID_STATUS');
    const note = input.note?.trim() || null;
    if (input.status === 'rejected' && !note) throw unprocessable('Rad etish sababini yozing', 'NOTE_REQUIRED');
    const now = nowISO();
    db.prepare('UPDATE order_evidence SET verification_status=?, verified_by=?, verified_at=?, verification_note=? WHERE company_id=? AND id=?').run(
      input.status, ctx.userId, now, note, ctx.companyId, id,
    );
    recordOrderEvent(db, {
      companyId: ctx.companyId,
      orderId: row.order_id,
      fromStatus: row.verification_status,
      toStatus: input.status === 'verified' ? 'evidence_verified' : 'evidence_rejected',
      note: `${row.filename}${note ? ` — ${note}` : ''}`,
      userId: ctx.userId,
    });
    return activeLoadingPhoto(db, ctx.companyId, row.order_id)!;
  });
}
