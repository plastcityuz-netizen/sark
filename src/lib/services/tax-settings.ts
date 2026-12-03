import type { DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { accountByCode } from '@/lib/accounting/engine';

export interface TaxSettingRow {
  id: string;
  company_id: string;
  tax_type: string;
  name: string;
  rate: number;
  effective_from: string;
  effective_to: string | null;
  base: string | null;
  deadline_day: number;
  frequency: string;
  account_id: string | null;
  expense_account_id: string | null;
  is_active: number;
  is_verified: number;
  source_note: string | null;
  updated_at: string;
}

export const TAX_TYPE_LABELS: Record<string, string> = {
  qqs: 'QQS (qo‘shilgan qiymat solig‘i)',
  profit: 'Foyda solig‘i',
  jshds: 'JShDS (daromad solig‘i)',
  social: 'Ijtimoiy soliq',
  property: 'Mol-mulk solig‘i',
  other: 'Boshqa soliq',
};

/**
 * Rates are never hardcoded in business logic: every calculation looks up the
 * setting that is in force on the transaction date. Seeded values are DEMO
 * values (is_verified = 0) and must be confirmed by the user.
 */
export function getTaxSetting(db: DB, companyId: string, taxType: string, date: string): TaxSettingRow | null {
  const row = db
    .prepare(
      `SELECT * FROM tax_settings
       WHERE company_id=? AND tax_type=? AND is_active=1 AND effective_from <= ?
         AND (effective_to IS NULL OR effective_to >= ?)
       ORDER BY effective_from DESC LIMIT 1`,
    )
    .get(companyId, taxType, date, date) as TaxSettingRow | undefined;
  return row ?? null;
}

export function getTaxRate(db: DB, companyId: string, taxType: string, date: string): number {
  return getTaxSetting(db, companyId, taxType, date)?.rate ?? 0;
}

export const DEMO_TAX_NOTE =
  'DEMO qiymat — rasmiy manba bilan tekshirilmagan. Soliq stavkalari va muddatlar foydalanuvchi tomonidan Sozlamalar bo‘limida yangilanishi kerak.';

export function seedDefaultTaxSettings(db: DB, companyId: string): void {
  const now = nowISO();
  const defaults: Array<{
    tax_type: string; name: string; rate: number; base: string; deadline_day: number;
    account: string; expense?: string; frequency: string;
  }> = [
    {
      tax_type: 'qqs', name: 'QQS', rate: 12,
      base: 'Soliqqa tortiladigan aylanma: sotuv QQS − xarid QQS',
      deadline_day: 20, account: '4410', frequency: 'monthly',
    },
    {
      tax_type: 'profit', name: 'Foyda solig‘i', rate: 15,
      base: 'Soliqgacha foyda (daromad − xarajat)',
      deadline_day: 15, account: '5110', expense: '9810', frequency: 'monthly',
    },
    {
      tax_type: 'jshds', name: 'JShDS', rate: 12,
      base: 'Xodimlarning soliqqa tortiladigan daromadi (ish haqi fondi)',
      deadline_day: 15, account: '5120', frequency: 'monthly',
    },
    {
      tax_type: 'social', name: 'Ijtimoiy soliq', rate: 12,
      base: 'Ish haqi fondi (ish beruvchi ulushi)',
      deadline_day: 15, account: '5130', frequency: 'monthly',
    },
  ];
  const stmt = db.prepare(
    `INSERT INTO tax_settings
      (id, company_id, tax_type, name, rate, effective_from, effective_to, base, deadline_day, frequency,
       account_id, expense_account_id, is_active, is_verified, source_note, updated_at)
     VALUES (?, ?, ?, ?, ?, '2023-01-01', NULL, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
  );
  for (const d of defaults) {
    const acc = accountByCode(db, companyId, d.account);
    const exp = d.expense ? accountByCode(db, companyId, d.expense).id : null;
    stmt.run(newId('tax'), companyId, d.tax_type, d.name, d.rate, d.base, d.deadline_day, d.frequency, acc.id, exp, DEMO_TAX_NOTE, now);
  }
}
