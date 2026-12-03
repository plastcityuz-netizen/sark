import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA } from './schema';
import { ensureSeeded } from '@/lib/seed/demo';

export type DB = Database.Database;

declare global {
  // eslint-disable-next-line no-var
  var __balansDb: Database.Database | undefined;
}

function openDatabase(): DB {
  const file = process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'balans.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 8000');
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA);
  return db;
}

/** Process-wide singleton connection. Creates the schema and demo data on first use. */
export function getDb(): DB {
  if (globalThis.__balansDb) return globalThis.__balansDb;
  const db = openDatabase();
  globalThis.__balansDb = db;
  ensureSeeded(db);
  return db;
}

/** Runs fn inside an atomic write transaction (nested calls use savepoints). */
export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).immediate();
}

export function getMeta(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM app_meta WHERE key=?').get(key) as { value: string | null } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(
    key,
    value,
  );
}
