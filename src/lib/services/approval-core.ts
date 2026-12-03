import type { DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { nextNumber } from '@/lib/accounting/engine';
import { APPROVAL_TYPE_LABELS } from '@/lib/labels';
export { APPROVAL_TYPE_LABELS };

export interface ApprovalInput {
  type: string;
  title: string;
  description?: string;
  amount?: number;
  payload?: unknown;
  priority?: 'low' | 'normal' | 'high';
  requestedBy: string;
  relatedType?: string;
  relatedId?: string;
}

/** Creates a pending approval request and its first history record. */
export function insertApproval(db: DB, companyId: string, input: ApprovalInput) {
  const id = newId('apr');
  const now = nowISO();
  const number = nextNumber(db, companyId, 'approval', now.slice(0, 4));
  db.prepare(
    `INSERT INTO approvals
      (id, company_id, number, type, title, description, amount, payload, status, priority, requested_by,
       requested_at, related_type, related_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
  ).run(
    id,
    companyId,
    number,
    input.type,
    input.title,
    input.description ?? null,
    input.amount ?? 0,
    input.payload === undefined ? null : JSON.stringify(input.payload),
    input.priority ?? 'normal',
    input.requestedBy,
    now,
    input.relatedType ?? null,
    input.relatedId ?? null,
  );
  db.prepare(
    'INSERT INTO approval_history (id, approval_id, action, actor_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(newId('aph'), id, 'created', input.requestedBy, null, now);
  return { id, number };
}
