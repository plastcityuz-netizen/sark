import type { AccountType } from '@/lib/types';
import type { DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import {
  ACCOUNT_CODES,
  CHART_OF_ACCOUNTS,
  CASH_CODES,
  LEGACY_ACCOUNT_CODES,
  TAX_CODES,
  TAX_LIABILITY_CODES,
  type ChartAccount,
  type ChartKind,
} from './chart-of-accounts';

/**
 * Hisobvaraqlar rejasi. Kodlar, nomlar va tasnif `chart-of-accounts.ts`
 * faylida (21-son BHMS) saqlanadi; bu modul uni bazaga va hisobotlarga
 * ulaydi.
 */
export interface AccountDef {
  code: string;
  name: string;
  type: AccountType;
  subtype: string;
  normal: 'debit' | 'credit';
  cf: string;
  /** 21-son BHMS bo‘yicha turi (A/P/KA/KP/T). */
  standard: ChartAccount['standard'];
  group: string;
}

export const DEFAULT_ACCOUNTS: AccountDef[] = CHART_OF_ACCOUNTS.map((a) => ({
  code: a.code,
  name: a.name,
  type: a.kind as AccountType,
  subtype: a.subtype,
  normal: a.normal,
  cf: a.cf,
  standard: a.standard,
  group: a.group,
}));

export { ACCOUNT_CODES, CHART_OF_ACCOUNTS, CASH_CODES, LEGACY_ACCOUNT_CODES, TAX_CODES, TAX_LIABILITY_CODES };
export type { ChartAccount, ChartKind };

export function seedChartOfAccounts(db: DB, companyId: string): void {
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO accounts (id, company_id, code, name, type, subtype, cf_category, normal_side, is_active, is_system, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
  `);
  const now = nowISO();
  for (const a of DEFAULT_ACCOUNTS) {
    stmt.run(newId('acc'), companyId, a.code, a.name, a.type, a.subtype, a.cf, a.normal, now);
  }
}

/** Yangi rejada yo‘q qolgan eski hisobvaraqlar (masalan 1500) faol emas deb belgilanadi. */
export function deactivateLegacyAccounts(db: DB, companyId: string): void {
  const codes = new Set(DEFAULT_ACCOUNTS.map((a) => a.code));
  const rows = db.prepare('SELECT id, code FROM accounts WHERE company_id=?').all(companyId) as Array<{ id: string; code: string }>;
  const stmt = db.prepare('UPDATE accounts SET is_active=0 WHERE id=?');
  for (const r of rows) if (!codes.has(r.code)) stmt.run(r.id);
}

/**
 * Moves a company that still uses the pre-2025 codes onto the 21-son BHMS
 * chart. Account ids never change, so every journal line, tax setting and
 * cash account keeps pointing at the same account. The update runs in two
 * passes (old → temporary → new) because `code` is unique per company and
 * some codes swap places.
 */
export function migrateChartOfAccounts(db: DB, companyId: string): boolean {
  const legacy = db.prepare("SELECT 1 FROM accounts WHERE company_id=? AND code IN ('3000','8090','2610') LIMIT 1").get(companyId);
  if (!legacy) return false;
  const pairs = Object.entries(LEGACY_ACCOUNT_CODES);
  for (const [old] of pairs) {
    db.prepare("UPDATE accounts SET code = '~' || code WHERE company_id=? AND code=?").run(companyId, old);
  }
  for (const [old, next] of pairs) {
    db.prepare('UPDATE accounts SET code=? WHERE company_id=? AND code=?').run(next, companyId, `~${old}`);
  }
  const update = db.prepare('UPDATE accounts SET name=?, type=?, subtype=?, cf_category=?, normal_side=? WHERE company_id=? AND code=?');
  for (const a of DEFAULT_ACCOUNTS) {
    update.run(a.name, a.type, a.subtype, a.cf, a.normal, companyId, a.code);
  }
  seedChartOfAccounts(db, companyId);
  deactivateLegacyAccounts(db, companyId);
  return true;
}
