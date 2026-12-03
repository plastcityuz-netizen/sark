import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import { conflict, notFound } from '@/lib/core/errors';
import { seedChartOfAccounts } from '@/lib/accounting/chart';
import { nextNumber } from '@/lib/accounting/engine';
import { seedDefaultTaxSettings } from './tax-settings';
import { ensureSubscription } from './subscription';

export const SETTING_DEFAULTS: Record<string, string> = {
  approval_threshold_payment: '150000000',
  approval_threshold_purchase: '200000000',
  default_payment_terms_days: '15',
  low_stock_alert: '1',
  overdue_alert_days: '0',
  upcoming_payment_days: '7',
  tax_deadline_alert_days: '10',
  session_timeout_hours: '168',
  invoice_footer: 'To‘lovni kechiktirmang. Hisob-faktura bo‘yicha savollar uchun buxgalteriya bo‘limiga murojaat qiling.',
  date_format: 'dd.mm.yyyy',
  default_cash_account: '',
};

export function getSetting(db: DB, companyId: string, key: string, fallback?: string | null): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE company_id=? AND key=?').get(companyId, key) as
    | { value: string | null }
    | undefined;
  return row?.value ?? fallback ?? SETTING_DEFAULTS[key] ?? null;
}

export function getNumberSetting(db: DB, companyId: string, key: string, fallback = 0): number {
  const v = getSetting(db, companyId, key);
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function setSetting(db: DB, companyId: string, key: string, value: string | number | null): void {
  db.prepare(
    'INSERT INTO settings (company_id, key, value) VALUES (?, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET value=excluded.value',
  ).run(companyId, key, value === null ? null : String(value));
}

export function allSettings(db: DB, companyId: string): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings WHERE company_id=?').all(companyId) as Array<{ key: string; value: string | null }>;
  const out: Record<string, string> = { ...SETTING_DEFAULTS };
  for (const r of rows) out[r.key] = r.value ?? '';
  return out;
}

export interface AuditInput {
  companyId: string | null;
  userId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: unknown;
  ip?: string | null;
}

export function logAudit(db: DB, input: AuditInput): void {
  db.prepare(
    `INSERT INTO audit_logs (id, company_id, user_id, action, entity_type, entity_id, details, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('aud'),
    input.companyId,
    input.userId ?? null,
    input.action,
    input.entityType ?? null,
    input.entityId ?? null,
    input.details === undefined ? null : typeof input.details === 'string' ? input.details : JSON.stringify(input.details),
    input.ip ?? null,
    nowISO(),
  );
}

export interface CompanyInput {
  id?: string;
  name: string;
  legalForm?: string;
  stir?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  director?: string | null;
  chiefAccountant?: string | null;
  businessType?: string | null;
  currency?: string;
  vatPayer?: boolean;
  isDemo?: boolean;
  createdAt?: string;
}

/**
 * Creates a company with everything it needs to operate: chart of accounts,
 * tax settings, numbering, a default branch and warehouse.
 */
export function createCompany(db: DB, input: CompanyInput) {
  return tx(db, () => {
    const id = input.id ?? newId('cmp');
    const now = input.createdAt ?? nowISO();
    const exists = db.prepare('SELECT id FROM companies WHERE id=?').get(id);
    if (exists) throw conflict('Kompaniya allaqachon mavjud', 'COMPANY_EXISTS');

    db.prepare(
      `INSERT INTO companies
        (id, name, legal_form, stir, address, phone, email, director, chief_accountant, currency, business_type,
         is_demo, vat_payer, tax_regime, fiscal_year_start, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'general', '01-01', ?)`,
    ).run(
      id,
      input.name,
      input.legalForm ?? 'MChJ',
      input.stir ?? null,
      input.address ?? null,
      input.phone ?? null,
      input.email ?? null,
      input.director ?? null,
      input.chiefAccountant ?? null,
      input.currency ?? 'UZS',
      input.businessType ?? null,
      input.isDemo ? 1 : 0,
      input.vatPayer === false ? 0 : 1,
      now,
    );

    seedChartOfAccounts(db, id);
    seedDefaultTaxSettings(db, id);

    const branchId = newId('br');
    db.prepare(
      'INSERT INTO branches (id, company_id, name, code, address, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
    ).run(branchId, id, 'Bosh ofis', 'BR-01', input.address ?? null, now);
    const whId = newId('wh');
    db.prepare(
      'INSERT INTO warehouses (id, company_id, branch_id, name, code, type, address, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
    ).run(whId, id, branchId, 'Asosiy ombor', 'WH-01', 'main', input.address ?? null, now);

    // every company starts with a subscription: demo data gets full access,
    // real companies a 14-day trial
    ensureSubscription(db, id, { isDemo: Boolean(input.isDemo) });

    return { id, branchId, warehouseId: whId };
  });
}

export function nextDocNumber(db: DB, companyId: string, docType: string, date?: string): string {
  return nextNumber(db, companyId, docType, date ? date.slice(0, 4) : undefined);
}

export function getCompany(db: DB, companyId: string) {
  const row = db.prepare('SELECT * FROM companies WHERE id=?').get(companyId) as Row<'companies'> | undefined;
  if (!row) throw notFound('Kompaniya topilmadi');
  return row;
}
