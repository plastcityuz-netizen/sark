import type { AccountType } from '@/lib/types';
import type { DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';

export interface AccountDef {
  code: string;
  name: string;
  type: AccountType;
  subtype: string;
  normal: 'debit' | 'credit';
  cf: string;
}

/**
 * Default chart of accounts (Uzbekistan national chart, simplified).
 * `cf` classifies the account for the direct-method cash flow statement.
 */
export const DEFAULT_ACCOUNTS: AccountDef[] = [
  // ── Assets ──
  { code: '0100', name: 'Asosiy vositalar', type: 'asset', subtype: 'fixed_assets', normal: 'debit', cf: 'investing' },
  { code: '0110', name: 'Asosiy vositalar amortizatsiyasi', type: 'asset', subtype: 'accumulated_depreciation', normal: 'credit', cf: 'investing' },
  { code: '0200', name: 'Nomoddiy aktivlar', type: 'asset', subtype: 'intangible', normal: 'debit', cf: 'investing' },
  { code: '0210', name: 'Nomoddiy aktivlar amortizatsiyasi', type: 'asset', subtype: 'accumulated_depreciation', normal: 'credit', cf: 'investing' },
  { code: '0400', name: 'Uzoq muddatli investitsiyalar', type: 'asset', subtype: 'long_term_investments', normal: 'debit', cf: 'investing' },
  { code: '1000', name: 'Materiallar', type: 'asset', subtype: 'inventory', normal: 'debit', cf: 'operating_supplier' },
  { code: '1500', name: 'Tugallanmagan ishlab chiqarish', type: 'asset', subtype: 'wip', normal: 'debit', cf: 'operating_supplier' },
  { code: '1600', name: 'Tayyor mahsulot', type: 'asset', subtype: 'inventory', normal: 'debit', cf: 'operating_supplier' },
  { code: '1700', name: 'Tovarlar', type: 'asset', subtype: 'inventory', normal: 'debit', cf: 'operating_supplier' },
  { code: '1800', name: 'Kelajak davr xarajatlari', type: 'asset', subtype: 'other_asset', normal: 'debit', cf: 'operating_expense' },
  { code: '2010', name: 'Asosiy ishlab chiqarish xarajatlari', type: 'asset', subtype: 'wip', normal: 'debit', cf: 'operating_expense' },
  { code: '3000', name: 'Kassa', type: 'asset', subtype: 'cash', normal: 'debit', cf: 'internal' },
  { code: '3100', name: 'Hisob-kitob schyoti', type: 'asset', subtype: 'bank', normal: 'debit', cf: 'internal' },
  { code: '3200', name: 'Valyuta schyoti', type: 'asset', subtype: 'bank', normal: 'debit', cf: 'internal' },
  { code: '3300', name: 'Boshqa pul mablag‘lari', type: 'asset', subtype: 'cash', normal: 'debit', cf: 'internal' },
  { code: '3500', name: 'Qisqa muddatli investitsiyalar', type: 'asset', subtype: 'other_asset', normal: 'debit', cf: 'investing' },
  { code: '4010', name: 'Olinadigan hisob-fakturalar (debitorlik)', type: 'asset', subtype: 'receivable', normal: 'debit', cf: 'operating_customer' },
  { code: '4020', name: 'Berilgan avanslar', type: 'asset', subtype: 'advance_given', normal: 'debit', cf: 'operating_supplier' },
  { code: '4410', name: 'QQS bo‘yicha hisob-kitoblar', type: 'asset', subtype: 'tax', normal: 'debit', cf: 'operating_tax' },
  // ── Liabilities ──
  { code: '5010', name: 'Kreditorlik qarzlari', type: 'liability', subtype: 'payable', normal: 'credit', cf: 'operating_supplier' },
  { code: '5020', name: 'Olingan avanslar', type: 'liability', subtype: 'advance_received', normal: 'credit', cf: 'operating_customer' },
  { code: '5110', name: 'Foyda solig‘i bo‘yicha majburiyat', type: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '5120', name: 'JShDS bo‘yicha majburiyat', type: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '5130', name: 'Ijtimoiy soliq bo‘yicha majburiyat', type: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '5140', name: 'Boshqa soliqlar bo‘yicha majburiyat', type: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '5210', name: 'Mehnat haqi bo‘yicha majburiyatlar', type: 'liability', subtype: 'payroll', normal: 'credit', cf: 'payroll' },
  { code: '5300', name: 'Boshqa kreditorlar', type: 'liability', subtype: 'other_liability', normal: 'credit', cf: 'operating_other' },
  { code: '6010', name: 'Uzoq muddatli bank kreditlari', type: 'liability', subtype: 'loan', normal: 'credit', cf: 'financing' },
  { code: '6020', name: 'Qisqa muddatli bank kreditlari', type: 'liability', subtype: 'loan', normal: 'credit', cf: 'financing' },
  // ── Equity ──
  { code: '8010', name: 'Ustav kapitali', type: 'equity', subtype: 'capital', normal: 'credit', cf: 'financing' },
  { code: '8030', name: 'Zaxira kapitali', type: 'equity', subtype: 'reserve', normal: 'credit', cf: 'financing' },
  { code: '8090', name: 'Taqsimlanmagan foyda (zarar)', type: 'equity', subtype: 'retained_earnings', normal: 'credit', cf: 'financing' },
  // ── Revenue ──
  { code: '9010', name: 'Mahsulot sotishdan tushum', type: 'revenue', subtype: 'sales', normal: 'credit', cf: 'operating_customer' },
  { code: '9020', name: 'Xizmat ko‘rsatishdan tushum', type: 'revenue', subtype: 'sales', normal: 'credit', cf: 'operating_customer' },
  { code: '9030', name: 'Tovarlar sotishdan tushum', type: 'revenue', subtype: 'sales', normal: 'credit', cf: 'operating_customer' },
  { code: '9040', name: 'Boshqa operatsion daromadlar', type: 'revenue', subtype: 'other_income', normal: 'credit', cf: 'operating_other' },
  { code: '9050', name: 'Moliyaviy faoliyat daromadlari', type: 'revenue', subtype: 'financial', normal: 'credit', cf: 'financing' },
  // ── Expenses ──
  { code: '2510', name: 'Umumiy ishlab chiqarish xarajatlari', type: 'expense', subtype: 'production_overhead', normal: 'debit', cf: 'operating_expense' },
  { code: '2610', name: 'Ma’muriy xarajatlar', type: 'expense', subtype: 'admin', normal: 'debit', cf: 'operating_expense' },
  { code: '2710', name: 'Sotuv xarajatlari', type: 'expense', subtype: 'selling', normal: 'debit', cf: 'operating_expense' },
  { code: '2810', name: 'Moliyaviy faoliyat xarajatlari', type: 'expense', subtype: 'financial', normal: 'debit', cf: 'operating_expense' },
  { code: '2910', name: 'Boshqa operatsion xarajatlar (brak va yo‘qotishlar)', type: 'expense', subtype: 'other_expense', normal: 'debit', cf: 'operating_expense' },
  { code: '9110', name: 'Sotilgan mahsulot tannarxi', type: 'expense', subtype: 'cogs', normal: 'debit', cf: 'operating_supplier' },
  { code: '9120', name: 'Sotilgan tovarlar tannarxi', type: 'expense', subtype: 'cogs', normal: 'debit', cf: 'operating_supplier' },
  { code: '9130', name: 'Xizmat ko‘rsatish tannarxi', type: 'expense', subtype: 'cogs', normal: 'debit', cf: 'operating_expense' },
  { code: '9810', name: 'Foyda solig‘i xarajatlari', type: 'expense', subtype: 'income_tax', normal: 'debit', cf: 'operating_tax' },
];

export const ACCOUNT_CODES = {
  fixedAssets: '0100',
  accumulatedDepreciation: '0110',
  materials: '1000',
  wip: '1500',
  finishedGoods: '1600',
  goods: '1700',
  productionCost: '2010',
  overhead: '2510',
  admin: '2610',
  selling: '2710',
  financialExpense: '2810',
  otherExpense: '2910',
  cash: '3000',
  bank: '3100',
  otherCash: '3300',
  receivable: '4010',
  advanceGiven: '4020',
  vat: '4410',
  payable: '5010',
  advanceReceived: '5020',
  profitTax: '5110',
  incomeTax: '5120',
  socialTax: '5130',
  otherTax: '5140',
  payroll: '5210',
  otherPayables: '5300',
  longTermLoan: '6010',
  shortTermLoan: '6020',
  charterCapital: '8010',
  reserveCapital: '8030',
  retainedEarnings: '8090',
  salesFinished: '9010',
  salesServices: '9020',
  salesGoods: '9030',
  otherIncome: '9040',
  financialIncome: '9050',
  cogsFinished: '9110',
  cogsGoods: '9120',
  cogsServices: '9130',
  profitTaxExpense: '9810',
} as const;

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
