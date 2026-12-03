/**
 * Versioned schema migrations.
 *
 * `SCHEMA` (src/lib/db/schema.ts) creates every table with
 * `CREATE TABLE IF NOT EXISTS`, which is enough for a fresh database but can
 * never add a column to a table that already exists. This runner applies the
 * ordered, idempotent steps below exactly once per database and records them in
 * `schema_migrations`, so an existing deployment upgrades in place.
 */
import type { DB } from './index';
import { nowISO } from '@/lib/core/dates';
import { ensureSubscription, ensureSubscriptionPlans } from '@/lib/services/subscription';

export interface Migration {
  version: number;
  name: string;
  up: (db: DB) => void;
}

export function columnExists(db: DB, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

/** Adds a column only when it is missing (SQLite has no `ADD COLUMN IF NOT EXISTS`). */
export function addColumn(db: DB, table: string, column: string, definition: string): void {
  if (columnExists(db, table, column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function index(db: DB, name: string, table: string, columns: string): void {
  db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}(${columns})`);
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'auth_email_verification_and_membership_scope',
    up: (db) => {
      addColumn(db, 'users', 'email_verified_at', 'TEXT');
      addColumn(db, 'memberships', 'branch_id', 'TEXT REFERENCES branches(id) ON DELETE SET NULL');
      addColumn(db, 'memberships', 'department_id', 'TEXT REFERENCES departments(id) ON DELETE SET NULL');
      addColumn(db, 'memberships', 'job_title', 'TEXT');
      // accounts that existed before verification was introduced count as verified
      db.exec('UPDATE users SET email_verified_at = COALESCE(email_verified_at, created_at)');
      index(db, 'idx_memberships_company_role', 'memberships', 'company_id, role');
    },
  },
  {
    version: 2,
    name: 'order_delivery_and_evidence',
    up: (db) => {
      addColumn(db, 'orders', 'customer_name', 'TEXT');
      addColumn(db, 'orders', 'customer_phone', 'TEXT');
      addColumn(db, 'orders', 'delivery_address', 'TEXT');
      addColumn(db, 'orders', 'delivery_status', "TEXT NOT NULL DEFAULT 'pending'");
      addColumn(db, 'orders', 'driver_employee_id', 'TEXT REFERENCES employees(id) ON DELETE SET NULL');
      addColumn(db, 'orders', 'vehicle_plate', 'TEXT');
      addColumn(db, 'orders', 'receiver_name', 'TEXT');
      addColumn(db, 'orders', 'delivered_at', 'TEXT');
      addColumn(db, 'orders', 'delivered_by', 'TEXT');
      addColumn(db, 'orders', 'delivery_note', 'TEXT');
      addColumn(db, 'orders', 'delivery_lat', 'REAL');
      addColumn(db, 'orders', 'delivery_lng', 'REAL');
      db.exec("UPDATE orders SET delivery_status = 'pending' WHERE delivery_status IS NULL");
      index(db, 'idx_orders_company_date', 'orders', 'company_id, date');
      index(db, 'idx_orders_delivery', 'orders', 'company_id, delivery_status');
    },
  },
  {
    version: 3,
    name: 'subscriptions_plans_and_demo_access',
    up: (db) => {
      ensureSubscriptionPlans(db);
      const companies = db.prepare('SELECT id, is_demo FROM companies').all() as Array<{ id: string; is_demo: number }>;
      for (const c of companies) ensureSubscription(db, c.id, { isDemo: c.is_demo === 1 });
    },
  },
  {
    version: 4,
    name: 'performance_indexes',
    up: (db) => {
      index(db, 'idx_invoices_order', 'invoices', 'company_id, order_id');
      index(db, 'idx_ai_messages_conv', 'ai_messages', 'conversation_id, created_at');
      index(db, 'idx_sessions_user_company', 'sessions', 'user_id, company_id');
      index(db, 'idx_payments_company_kind', 'payments', 'company_id, kind, status, date');
      index(db, 'idx_stock_balances_warehouse', 'stock_balances', 'company_id, warehouse_id');
      index(db, 'idx_audit_entity', 'audit_logs', 'company_id, entity_type, entity_id');
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** Applies every migration that has not been recorded yet. Safe to call on every open. */
export function runMigrations(db: DB): { applied: number[]; version: number } {
  const done = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version),
  );
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      m.up(db);
      db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, nowISO());
    })();
    applied.push(m.version);
  }
  return { applied, version: SCHEMA_VERSION };
}
