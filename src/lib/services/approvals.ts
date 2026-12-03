import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, Role } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { conflict, forbidden, notFound, unprocessable } from '@/lib/core/errors';
import { APPROVAL_TYPE_LABELS, insertApproval } from './approval-core';
import { postPaymentRecord } from './finance';
import { decideLeave } from './hr';
import { disposeAsset } from './assets';
import { APPROVAL_STATUS_LABELS } from '@/lib/labels';
export { APPROVAL_STATUS_LABELS };

/** Who may decide which request type. */
export function canDecideApproval(role: Role, type: string): boolean {
  if (role === 'director') return true;
  if (type === 'leave') return role === 'hr_manager';
  return false;
}

export function createApprovalRequest(db: DB, ctx: Ctx, input: {
  type: string; title: string; description?: string; amount?: number; priority?: 'low' | 'normal' | 'high';
  payload?: unknown; relatedType?: string; relatedId?: string;
}) {
  return tx(db, () => {
    if (!APPROVAL_TYPE_LABELS[input.type]) throw unprocessable('So‘rov turi noto‘g‘ri', 'INVALID_TYPE');
    if (!input.title?.trim()) throw unprocessable('Sarlavha kerak', 'TITLE_REQUIRED');
    if (input.type === 'asset_disposal') {
      const p = input.payload as { assetId?: string } | undefined;
      if (!p?.assetId) throw unprocessable('Asosiy vosita ko‘rsatilmagan', 'NO_ASSET');
      const asset = db.prepare('SELECT id, status FROM assets WHERE company_id=? AND id=?').get(ctx.companyId, p.assetId) as { id: string; status: string } | undefined;
      if (!asset) throw notFound('Asosiy vosita topilmadi');
      if (asset.status === 'disposed') throw conflict('Allaqachon hisobdan chiqarilgan', 'ALREADY_DISPOSED');
    }
    return insertApproval(db, ctx.companyId, { ...input, title: input.title.trim(), requestedBy: ctx.userId });
  });
}

export function decideApproval(db: DB, ctx: Ctx, id: string, decision: 'approved' | 'rejected', note?: string) {
  return tx(db, () => {
    const a = db.prepare('SELECT * FROM approvals WHERE company_id=? AND id=?').get(ctx.companyId, id) as
      | { id: string; type: string; status: string; payload: string | null; title: string; requested_by: string | null }
      | undefined;
    if (!a) throw notFound('So‘rov topilmadi');
    if (a.status !== 'pending') throw conflict('So‘rov allaqachon ko‘rib chiqilgan', 'ALREADY_DECIDED');
    if (!ctx.permissions.includes('approvals.decide') || !canDecideApproval(ctx.role, a.type)) {
      throw forbidden('Ushbu turdagi so‘rovni tasdiqlash huquqiga ega emassiz', 'CANNOT_DECIDE');
    }

    const payload = a.payload ? (JSON.parse(a.payload) as Record<string, unknown>) : {};
    const now = nowISO();

    if (decision === 'approved') {
      switch (a.type) {
        case 'payment': {
          const paymentId = String(payload.paymentId ?? '');
          const pay = db.prepare('SELECT id, status FROM payments WHERE company_id=? AND id=?').get(ctx.companyId, paymentId) as { id: string; status: string } | undefined;
          if (!pay) throw notFound('To‘lov topilmadi');
          if (pay.status !== 'pending_approval') throw conflict('To‘lov allaqachon ko‘rib chiqilgan', 'PAYMENT_NOT_PENDING');
          postPaymentRecord(db, ctx, paymentId);
          break;
        }
        case 'purchase_order': {
          const orderId = String(payload.orderId ?? '');
          db.prepare("UPDATE orders SET status='confirmed' WHERE company_id=? AND id=? AND status='pending_approval'").run(ctx.companyId, orderId);
          break;
        }
        case 'leave': {
          const leaveId = String(payload.leaveId ?? '');
          const leave = db.prepare('SELECT id, status FROM leaves WHERE company_id=? AND id=?').get(ctx.companyId, leaveId) as { id: string; status: string } | undefined;
          if (leave && leave.status === 'pending') decideLeave(db, ctx, leaveId, 'approved', note);
          break;
        }
        case 'asset_disposal': {
          const assetId = String(payload.assetId ?? '');
          const asset = db.prepare('SELECT id, status FROM assets WHERE company_id=? AND id=?').get(ctx.companyId, assetId) as { id: string; status: string } | undefined;
          if (!asset) throw notFound('Asosiy vosita topilmadi');
          if (asset.status === 'disposed') throw conflict('Allaqachon hisobdan chiqarilgan', 'ALREADY_DISPOSED');
          disposeAsset(db, ctx, assetId, {
            date: String(payload.date ?? now.slice(0, 10)),
            amount: Number(payload.amount ?? 0),
            reason: String(payload.reason ?? note ?? 'Tasdiqlangan'),
            cashAccountId: payload.cashAccountId ? String(payload.cashAccountId) : undefined,
          });
          break;
        }
        default:
          break;
      }
    } else {
      switch (a.type) {
        case 'payment': {
          const paymentId = String(payload.paymentId ?? '');
          db.prepare('DELETE FROM payment_allocations WHERE payment_id=?').run(paymentId);
          db.prepare("UPDATE payments SET status='void' WHERE company_id=? AND id=? AND status='pending_approval'").run(ctx.companyId, paymentId);
          break;
        }
        case 'purchase_order':
          db.prepare("UPDATE orders SET status='cancelled' WHERE company_id=? AND id=? AND status='pending_approval'").run(ctx.companyId, String(payload.orderId ?? ''));
          break;
        case 'leave': {
          const leaveId = String(payload.leaveId ?? '');
          const leave = db.prepare('SELECT id, status FROM leaves WHERE company_id=? AND id=?').get(ctx.companyId, leaveId) as { id: string; status: string } | undefined;
          if (leave && leave.status === 'pending') decideLeave(db, ctx, leaveId, 'rejected', note);
          break;
        }
        default:
          break;
      }
    }

    db.prepare('UPDATE approvals SET status=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?').run(decision, ctx.userId, now, note ?? null, a.id);
    db.prepare('INSERT INTO approval_history (id, approval_id, action, actor_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      newId('aph'), a.id, decision, ctx.userId, note ?? null, now,
    );
    return getApproval(db, ctx.companyId, a.id);
  });
}

export function cancelApproval(db: DB, ctx: Ctx, id: string, note?: string) {
  return tx(db, () => {
    const a = db.prepare('SELECT * FROM approvals WHERE company_id=? AND id=?').get(ctx.companyId, id) as
      | { id: string; status: string; requested_by: string | null; type: string; payload: string | null }
      | undefined;
    if (!a) throw notFound('So‘rov topilmadi');
    if (a.status !== 'pending') throw conflict('Faqat kutilayotgan so‘rovni bekor qilish mumkin', 'NOT_PENDING');
    if (a.requested_by !== ctx.userId && ctx.role !== 'director') {
      throw forbidden('Faqat so‘rov muallifi yoki direktor bekor qila oladi', 'CANNOT_CANCEL');
    }
    const payload = a.payload ? (JSON.parse(a.payload) as Record<string, unknown>) : {};
    if (a.type === 'payment') {
      db.prepare('DELETE FROM payment_allocations WHERE payment_id=?').run(String(payload.paymentId ?? ''));
      db.prepare("UPDATE payments SET status='void' WHERE company_id=? AND id=? AND status='pending_approval'").run(ctx.companyId, String(payload.paymentId ?? ''));
    }
    if (a.type === 'purchase_order') {
      db.prepare("UPDATE orders SET status='cancelled' WHERE company_id=? AND id=? AND status='pending_approval'").run(ctx.companyId, String(payload.orderId ?? ''));
    }
    const now = nowISO();
    db.prepare("UPDATE approvals SET status='cancelled', decided_by=?, decided_at=?, decision_note=? WHERE id=?").run(ctx.userId, now, note ?? null, a.id);
    db.prepare('INSERT INTO approval_history (id, approval_id, action, actor_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      newId('aph'), a.id, 'cancelled', ctx.userId, note ?? null, now,
    );
    return getApproval(db, ctx.companyId, a.id);
  });
}

export function getApproval(db: DB, companyId: string, id: string) {
  const a = db
    .prepare(
      `SELECT a.*, ru.full_name AS requested_by_name, du.full_name AS decided_by_name
       FROM approvals a
       LEFT JOIN users ru ON ru.id = a.requested_by
       LEFT JOIN users du ON du.id = a.decided_by
       WHERE a.company_id=? AND a.id=?`,
    )
    .get(companyId, id) as (Row<'approvals'> & { requested_by_name: string | null; decided_by_name: string | null }) | undefined;
  if (!a) throw notFound('So‘rov topilmadi');
  const history = db
    .prepare(
      `SELECT h.*, u.full_name AS actor_name FROM approval_history h
       LEFT JOIN users u ON u.id = h.actor_id WHERE h.approval_id=? ORDER BY h.created_at`,
    )
    .all(id);
  return { ...a, history, type_label: APPROVAL_TYPE_LABELS[a.type] ?? a.type };
}
