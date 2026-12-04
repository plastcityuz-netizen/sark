/**
 * Lookup lists (select options) for the UI forms. Read-only.
 */
import type { DB } from '@/lib/db';
import type { Option, ProductOption } from '@/components/app/line-form';
import { listBranches, listCustomers, listProducts, listSuppliers, listWarehouses } from '@/lib/services/catalog';
import { cashAccountsWithBalance } from '@/lib/services/finance';
import { moneyShort } from '@/lib/format';

export function customerOptions(db: DB, companyId: string): Option[] {
  return listCustomers(db, companyId, { activeOnly: true }).map((c) => ({ value: String(c.id), label: String(c.name) }));
}

export function supplierOptions(db: DB, companyId: string): Option[] {
  return listSuppliers(db, companyId, { activeOnly: true }).map((s) => ({ value: String(s.id), label: String(s.name) }));
}

export function warehouseOptions(db: DB, companyId: string): Option[] {
  return listWarehouses(db, companyId).map((w) => ({ value: String(w.id), label: String(w.name) }));
}

export function productOptions(db: DB, companyId: string, priceField: 'sale_price' | 'cost_price' = 'sale_price'): ProductOption[] {
  return listProducts(db, companyId, { activeOnly: true }).map((p) => ({
    value: String(p.id),
    label: `${String(p.name)} (${String(p.sku)})`,
    price: Number(priceField === 'sale_price' ? p.sale_price : p.cost_price),
    unit: String(p.unit),
  }));
}

export function branchOptions(db: DB, companyId: string): Option[] {
  return listBranches(db, companyId).filter((b) => b.is_active === 1).map((b) => ({ value: String(b.id), label: String(b.name) }));
}

export function cashAccountOptions(db: DB, companyId: string): Option[] {
  return cashAccountsWithBalance(db, companyId).map((c) => ({ value: c.id, label: `${c.name} — ${moneyShort(c.balance)}` }));
}

export function expenseAccountOptions(db: DB, companyId: string): Option[] {
  return db
    .prepare("SELECT id, code, name FROM accounts WHERE company_id=? AND type='expense' AND is_active=1 ORDER BY code")
    .all(companyId)
    .map((a) => {
      const row = a as { id: string; code: string; name: string };
      return { value: row.id, label: `${row.code} — ${row.name}` };
    });
}

/** Open (unpaid) invoices used for payment allocation. */
export function openInvoices(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT id, number, type, counterparty_id, due_date, total - paid_amount AS outstanding
       FROM invoices WHERE company_id=? AND status IN ('posted','partial') AND total - paid_amount > 0.01
       ORDER BY due_date`,
    )
    .all(companyId)
    .map((r) => {
      const row = r as { id: string; number: string; type: string; counterparty_id: string; due_date: string; outstanding: number };
      return { id: row.id, number: row.number, type: row.type, counterpartyId: row.counterparty_id, dueDate: row.due_date, outstanding: row.outstanding };
    });
}
