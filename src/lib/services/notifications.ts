import type { DB } from '@/lib/db';
import { getMeta, setMeta } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { addDays, diffDays, nowISO, todayISO } from '@/lib/core/dates';
import { round2 } from '@/lib/core/money';
import { notFound } from '@/lib/core/errors';
import { getNumberSetting } from './settings';

export const NOTIFICATION_TYPES: Record<string, { label: string; description: string }> = {
  overdue_invoice: { label: 'Muddati o‘tgan qarzlar', description: 'Mijoz to‘lov muddati o‘tib ketganda' },
  upcoming_payment: { label: 'Yaqinlashayotgan to‘lovlar', description: 'Ta’minotchiga to‘lov muddati yaqinlashganda' },
  low_stock: { label: 'Kam qoldiq', description: 'Mahsulot minimal qoldiqdan kamaysa' },
  pending_approval: { label: 'Tasdiqlashlar', description: 'Tasdiqlashni kutayotgan so‘rovlar' },
  tax_deadline: { label: 'Soliq muddatlari', description: 'Soliq to‘lov muddati yaqinlashsa yoki o‘tsa' },
  production_delay: { label: 'Ishlab chiqarish kechikishi', description: 'Ish buyurtmasi reja muddatidan kechiksa' },
  financial_change: { label: 'Moliyaviy o‘zgarishlar', description: 'G‘ayrioddiy yirik xarajatlar aniqlansa' },
  payroll: { label: 'Ish haqi', description: 'Ish haqi to‘lov muddati yaqinlashsa' },
};

/** Condition-based notifications are removed automatically once the condition clears. */
const CONDITION_TYPES = ['overdue_invoice', 'upcoming_payment', 'low_stock', 'pending_approval', 'tax_deadline', 'production_delay', 'payroll'];

const SCAN_INTERVAL_MS = 5 * 60 * 1000;

interface Draft {
  type: string;
  severity: 'info' | 'warning' | 'error' | 'success';
  title: string;
  message: string;
  link: string;
  dedupe: string;
  refType?: string;
  refId?: string;
}

const money = (n: number) => `${round2(n).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} so‘m`;

/**
 * Rule engine: evaluates the current records and keeps the notification
 * centre in sync. Deterministic and idempotent (dedupe keys).
 */
export function scanNotifications(db: DB, companyId: string, opts: { force?: boolean } = {}): { created: number; removed: number; skipped: boolean } {
  const key = `notif_scan:${companyId}`;
  const last = getMeta(db, key);
  if (!opts.force && last && Date.now() - new Date(last).getTime() < SCAN_INTERVAL_MS) {
    return { created: 0, removed: 0, skipped: true };
  }

  const today = todayISO();
  const upcomingDays = getNumberSetting(db, companyId, 'upcoming_payment_days', 7);
  const taxDays = getNumberSetting(db, companyId, 'tax_deadline_alert_days', 10);
  const lowStockEnabled = getNumberSetting(db, companyId, 'low_stock_alert', 1) === 1;
  const drafts = new Map<string, Draft>();
  const add = (d: Draft) => drafts.set(d.dedupe, d);

  // 1. Overdue customer invoices
  const overdue = db
    .prepare(
      `SELECT i.id, i.number, i.due_date, i.total - i.paid_amount AS outstanding, c.name AS cp_name
       FROM invoices i JOIN customers c ON c.id = i.counterparty_id
       WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial')
         AND i.total - i.paid_amount > 0.01 AND i.due_date < ?`,
    )
    .all(companyId, today) as Array<{ id: string; number: string; due_date: string; outstanding: number; cp_name: string }>;
  for (const inv of overdue) {
    const days = diffDays(inv.due_date, today);
    add({
      type: 'overdue_invoice', severity: days > 30 ? 'error' : 'warning',
      title: `Muddati o‘tgan qarz: ${inv.cp_name}`,
      message: `${inv.number} — ${money(inv.outstanding)}, ${days} kun kechikdi`,
      link: '/invoices?type=sales', dedupe: `overdue:${inv.id}`, refType: 'invoice', refId: inv.id,
    });
  }

  // 2. Upcoming supplier payments
  const upcoming = db
    .prepare(
      `SELECT i.id, i.number, i.due_date, i.total - i.paid_amount AS outstanding, s.name AS cp_name
       FROM invoices i JOIN suppliers s ON s.id = i.counterparty_id
       WHERE i.company_id=? AND i.type='purchase' AND i.status IN ('posted','partial')
         AND i.total - i.paid_amount > 0.01 AND i.due_date BETWEEN ? AND ?`,
    )
    .all(companyId, today, addDays(today, upcomingDays)) as Array<{ id: string; number: string; due_date: string; outstanding: number; cp_name: string }>;
  for (const inv of upcoming) {
    add({
      type: 'upcoming_payment', severity: 'info',
      title: `To‘lov muddati yaqin: ${inv.cp_name}`,
      message: `${inv.number} — ${money(inv.outstanding)}, ${diffDays(today, inv.due_date)} kun qoldi`,
      link: '/invoices?type=purchase', dedupe: `upcoming:${inv.id}`, refType: 'invoice', refId: inv.id,
    });
  }

  // 3. Low stock
  if (lowStockEnabled) {
    const low = db
      .prepare(
        `SELECT p.id, p.name, p.unit, p.min_stock, COALESCE(SUM(sb.qty), 0) AS qty
         FROM products p LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.company_id = p.company_id
         WHERE p.company_id=? AND p.is_active=1 AND p.type != 'service' AND p.min_stock > 0
         GROUP BY p.id HAVING COALESCE(SUM(sb.qty), 0) <= p.min_stock`,
      )
      .all(companyId) as Array<{ id: string; name: string; unit: string; min_stock: number; qty: number }>;
    for (const p of low) {
      add({
        type: 'low_stock', severity: p.qty <= 0 ? 'error' : 'warning',
        title: `Kam qoldiq: ${p.name}`,
        message: `Mavjud ${p.qty.toLocaleString('ru-RU')} ${p.unit}, minimal ${p.min_stock.toLocaleString('ru-RU')} ${p.unit}`,
        link: '/inventory?tab=stock&low=1', dedupe: `lowstock:${p.id}`, refType: 'product', refId: p.id,
      });
    }
  }

  // 4. Pending approvals
  const approvals = db.prepare("SELECT id, number, title, amount, type FROM approvals WHERE company_id=? AND status='pending'").all(companyId) as Array<{ id: string; number: string; title: string; amount: number; type: string }>;
  for (const a of approvals) {
    add({
      type: 'pending_approval', severity: 'info',
      title: `Tasdiqlash kutilmoqda: ${a.title}`,
      message: `${a.number}${a.amount > 0 ? ` — ${money(a.amount)}` : ''}`,
      link: '/approvals', dedupe: `approval:${a.id}`, refType: 'approval', refId: a.id,
    });
  }

  // 5. Tax deadlines
  const taxes = db
    .prepare('SELECT id, tax_type, due_date, tax_amount - paid_amount AS outstanding FROM tax_periods WHERE company_id=? AND tax_amount - paid_amount > 0.01 AND due_date <= ?')
    .all(companyId, addDays(today, taxDays)) as Array<{ id: string; tax_type: string; due_date: string; outstanding: number }>;
  for (const t of taxes) {
    const days = diffDays(today, t.due_date);
    add({
      type: 'tax_deadline', severity: days < 0 ? 'error' : 'warning',
      title: `Soliq to‘lovi: ${t.tax_type.toUpperCase()}`,
      message: `${money(t.outstanding)} — ${days < 0 ? `${-days} kun muddati o‘tgan` : `${days} kun qoldi`}`,
      link: '/taxes', dedupe: `tax:${t.id}`, refType: 'tax_period', refId: t.id,
    });
  }

  // 6. Production delays
  const delayed = db
    .prepare("SELECT id, number, planned_end FROM production_orders WHERE company_id=? AND status IN ('planned','in_progress') AND planned_end < ?")
    .all(companyId, today) as Array<{ id: string; number: string; planned_end: string }>;
  for (const o of delayed) {
    add({
      type: 'production_delay', severity: 'warning',
      title: `Ishlab chiqarish kechikmoqda: ${o.number}`,
      message: `Reja muddati ${o.planned_end} — ${diffDays(o.planned_end, today)} kun kechikdi`,
      link: '/manufacturing?tab=orders', dedupe: `prod:${o.id}`, refType: 'production_order', refId: o.id,
    });
  }

  // 7. Payroll due
  const runs = db.prepare("SELECT id, month, total_net, period_end FROM payroll_runs WHERE company_id=? AND status='posted'").all(companyId) as Array<{ id: string; month: string; total_net: number; period_end: string }>;
  for (const r of runs) {
    const payDate = `${addDays(`${r.month}-01`, 35).slice(0, 7)}-05`;
    const days = diffDays(today, payDate);
    if (days <= 5) {
      add({
        type: 'payroll', severity: days < 0 ? 'error' : 'info',
        title: `Ish haqi to‘lovi — ${r.month}`,
        message: `${money(r.total_net)} — ${days < 0 ? `${-days} kun muddati o‘tgan` : `${days} kun qoldi`}`,
        link: '/hr?tab=payroll', dedupe: `payroll:${r.id}`, refType: 'payroll_run', refId: r.id,
      });
    }
  }

  // 8. Unusual expenses (event — kept in history)
  const stats = db
    .prepare(
      `SELECT COUNT(*) AS c, COALESCE(AVG(amount), 0) AS avg_amount FROM payments
       WHERE company_id=? AND kind='expense' AND status='posted' AND date BETWEEN ? AND ?`,
    )
    .get(companyId, addDays(today, -120), addDays(today, -30)) as { c: number; avg_amount: number };
  if (stats.c >= 3) {
    const threshold = Math.max(stats.avg_amount * 2.5, 10_000_000);
    const big = db
      .prepare(
        `SELECT id, number, date, amount, description FROM payments
         WHERE company_id=? AND kind='expense' AND status='posted' AND date BETWEEN ? AND ? AND amount > ?`,
      )
      .all(companyId, addDays(today, -30), today, threshold) as Array<{ id: string; number: string; date: string; amount: number; description: string | null }>;
    for (const p of big) {
      add({
        type: 'financial_change', severity: 'warning',
        title: 'G‘ayrioddiy xarajat',
        message: `${p.description ?? p.number} — ${money(p.amount)} (o‘rtachadan ${(p.amount / stats.avg_amount).toFixed(1)}× katta)`,
        link: '/payments', dedupe: `bigexp:${p.id}`, refType: 'payment', refId: p.id,
      });
    }
  }

  let created = 0;
  const insert = db.prepare(
    `INSERT INTO notifications (id, company_id, type, severity, title, message, link, ref_type, ref_id, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const exists = db.prepare('SELECT id FROM notifications WHERE company_id=? AND dedupe_key=?');
  for (const d of drafts.values()) {
    if (!exists.get(companyId, d.dedupe)) {
      insert.run(newId('ntf'), companyId, d.type, d.severity, d.title, d.message, d.link, d.refType ?? null, d.refId ?? null, d.dedupe, nowISO());
      created++;
    }
  }

  let removed = 0;
  const current = db
    .prepare(`SELECT id, dedupe_key FROM notifications WHERE company_id=? AND type IN (${CONDITION_TYPES.map(() => '?').join(',')})`)
    .all(companyId, ...CONDITION_TYPES) as Array<{ id: string; dedupe_key: string }>;
  for (const n of current) {
    if (!drafts.has(n.dedupe_key)) {
      db.prepare('DELETE FROM notifications WHERE id=?').run(n.id);
      removed++;
    }
  }

  setMeta(db, key, nowISO());
  return { created, removed, skipped: false };
}

export function listNotifications(db: DB, companyId: string, userId: string, opts: { filter?: 'all' | 'unread'; type?: string; limit?: number } = {}) {
  const settings = db
    .prepare('SELECT type, enabled FROM notification_settings WHERE user_id=? AND company_id=?')
    .all(userId, companyId) as Array<{ type: string; enabled: number }>;
  const disabled = new Set(settings.filter((s) => !s.enabled).map((s) => s.type));

  const rows = db
    .prepare(
      `SELECT n.*, CASE WHEN nr.user_id IS NULL THEN 0 ELSE 1 END AS is_read, nr.read_at
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
       WHERE n.company_id = ?
       ORDER BY n.created_at DESC LIMIT ?`,
    )
    .all(userId, companyId, opts.limit ?? 200) as Array<Record<string, unknown>>;

  return rows
    .filter((r) => !disabled.has(String(r.type)))
    .filter((r) => (opts.type ? r.type === opts.type : true))
    .filter((r) => (opts.filter === 'unread' ? !r.is_read : true))
    .map((r) => ({ ...r, type_label: NOTIFICATION_TYPES[String(r.type)]?.label ?? r.type }));
}

export function unreadCount(db: DB, companyId: string, userId: string): number {
  // counted in SQL; reading up to 500 rows just to count them was wasteful on every page
  const disabled = db
    .prepare('SELECT type FROM notification_settings WHERE user_id=? AND company_id=? AND enabled=0')
    .all(userId, companyId) as Array<{ type: string }>;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
       WHERE n.company_id = ? AND nr.user_id IS NULL
         ${disabled.length ? `AND n.type NOT IN (${disabled.map(() => '?').join(',')})` : ''}`,
    )
    .get(userId, companyId, ...disabled.map((d) => d.type)) as { c: number };
  return row.c;
}

export function markRead(db: DB, companyId: string, userId: string, id: string) {
  const n = db.prepare('SELECT id FROM notifications WHERE company_id=? AND id=?').get(companyId, id);
  if (!n) throw notFound('Bildirishnoma topilmadi');
  db.prepare('INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)').run(id, userId, nowISO());
  return { ok: true };
}

export function markAllRead(db: DB, companyId: string, userId: string) {
  const rows = db.prepare('SELECT id FROM notifications WHERE company_id=?').all(companyId) as Array<{ id: string }>;
  const stmt = db.prepare('INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)');
  const now = nowISO();
  for (const r of rows) stmt.run(r.id, userId, now);
  return { count: rows.length };
}

export function getNotificationSettings(db: DB, companyId: string, userId: string) {
  const rows = db
    .prepare('SELECT type, enabled FROM notification_settings WHERE user_id=? AND company_id=?')
    .all(userId, companyId) as Array<{ type: string; enabled: number }>;
  const map = new Map(rows.map((r) => [r.type, r.enabled === 1]));
  return Object.entries(NOTIFICATION_TYPES).map(([type, meta]) => ({
    type,
    label: meta.label,
    description: meta.description,
    enabled: map.get(type) ?? true,
  }));
}

export function updateNotificationSettings(db: DB, companyId: string, userId: string, settings: Array<{ type: string; enabled: boolean }>) {
  const stmt = db.prepare(
    `INSERT INTO notification_settings (user_id, company_id, type, enabled) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, company_id, type) DO UPDATE SET enabled = excluded.enabled`,
  );
  for (const s of settings) {
    if (!NOTIFICATION_TYPES[s.type]) continue;
    stmt.run(userId, companyId, s.type, s.enabled ? 1 : 0);
  }
  return getNotificationSettings(db, companyId, userId);
}
