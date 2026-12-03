/**
 * Creates the SQLite database and seeds the deterministic demo companies.
 *
 *   npm run db:seed          — create the database if missing, seed once
 *   npm run db:reset         — delete the database file and seed again
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SCHEMA } from '../src/lib/db/schema';
import { runMigrations } from '../src/lib/db/migrate';
import { ensureSubscriptionPlans } from '../src/lib/services/subscription';
import { ensureSeeded } from '../src/lib/seed/demo';

const reset = process.argv.includes('--reset');
const file = process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'balans.db');

if (reset) {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
  console.log(`O‘chirildi: ${file}`);
}

fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(SCHEMA);
const migrations = runMigrations(db);
ensureSubscriptionPlans(db);
if (migrations.applied.length) console.log(`Migratsiyalar qo‘llandi: ${migrations.applied.join(', ')}`);

const started = Date.now();
const created = ensureSeeded(db);
const elapsed = ((Date.now() - started) / 1000).toFixed(1);

const count = (table: string, where = '') =>
  (db.prepare(`SELECT COUNT(*) AS c FROM ${table} ${where}`).get() as { c: number }).c;

console.log(created ? `Demo ma’lumotlar yaratildi (${elapsed} s)` : 'Baza allaqachon to‘ldirilgan — o‘zgartirilmadi');
console.table({
  kompaniyalar: count('companies'),
  foydalanuvchilar: count('users'),
  xodimlar: count('employees'),
  mahsulotlar: count('products'),
  'hisob-fakturalar (ELEKTRO)': count('invoices', "WHERE company_id='cmp_elektro'"),
  'hisob-fakturalar (jami)': count('invoices'),
  provodkalar: count('journal_entries'),
  tolovlar: count('payments'),
  'ish buyurtmalari': count('production_orders'),
  'ombor harakatlari': count('stock_movements'),
  'ish haqi hisobotlari': count('payroll_runs'),
  'soliq davrlari': count('tax_periods'),
});
db.close();
