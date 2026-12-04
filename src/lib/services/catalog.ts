import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, ProductRow } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO } from '@/lib/core/dates';
import { round2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountByCode, nextNumber } from '@/lib/accounting/engine';
import { PRODUCT_TYPES, WAREHOUSE_TYPES } from '@/lib/labels';
export { PRODUCT_TYPES, WAREHOUSE_TYPES };

/**
 * Master data (catalog): customers, suppliers, products, categories,
 * warehouses, branches, departments, positions and employees.
 * Pure reference data — nothing here posts to the general ledger.
 */

/* ───────────────────────── Shared helpers ───────────────────────── */

const str = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const requireName = (v: unknown, label: string): string => {
  const s = str(v);
  if (!s) throw unprocessable(`${label} kiritilishi kerak`, 'NAME_REQUIRED');
  return s;
};
const assertTerms = (days: unknown): number => {
  const n = num(days, 15);
  if (!Number.isInteger(n) || n < 0 || n > 365) throw unprocessable('To‘lov muddati 0–365 kun oralig‘ida bo‘lishi kerak', 'INVALID_TERMS');
  return n;
};

/** Rejects a duplicate `code` (customers, suppliers) or `sku` (products) within a company. */
function uniqueCode(
  db: DB,
  table: 'customers' | 'suppliers' | 'products',
  column: 'code' | 'sku',
  companyId: string,
  code: string,
  label: string,
  exceptId?: string,
) {
  const row = db.prepare(`SELECT id FROM ${table} WHERE company_id=? AND ${column}=?`).get(companyId, code) as { id: string } | undefined;
  if (row && row.id !== exceptId) throw conflict(`${label} “${code}” allaqachon mavjud`, 'DUPLICATE_CODE');
}

/* ───────────────────────── Customers ───────────────────────── */

export interface CustomerInput {
  code?: string;
  name: string;
  stir?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  contactPerson?: string | null;
  category?: string | null;
  region?: string | null;
  creditLimit?: number;
  paymentTermsDays?: number;
  notes?: string | null;
  isActive?: boolean;
}

export function createCustomer(db: DB, ctx: Ctx, input: CustomerInput) {
  return tx(db, () => {
    const name = requireName(input.name, 'Mijoz nomi');
    const code = str(input.code) ?? nextNumber(db, ctx.companyId, 'customer');
    uniqueCode(db, 'customers', 'code', ctx.companyId, code, 'Mijoz kodi');
    const id = newId('cus');
    const now = nowISO();
    db.prepare(
      `INSERT INTO customers (id, company_id, code, name, stir, phone, email, address, contact_person, category, region,
        credit_limit, payment_terms_days, notes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, code, name, str(input.stir), str(input.phone), str(input.email), str(input.address),
      str(input.contactPerson), str(input.category), str(input.region), round2(num(input.creditLimit)), assertTerms(input.paymentTermsDays),
      str(input.notes), input.isActive === false ? 0 : 1, now, now,
    );
    return getCustomer(db, ctx.companyId, id);
  });
}

export function updateCustomer(db: DB, ctx: Ctx, id: string, input: Partial<CustomerInput>) {
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM customers WHERE company_id=? AND id=?').get(ctx.companyId, id) as Record<string, unknown> | undefined;
    if (!cur) throw notFound('Mijoz topilmadi');
    const code = input.code !== undefined ? requireName(input.code, 'Mijoz kodi') : String(cur.code);
    uniqueCode(db, 'customers', 'code', ctx.companyId, code, 'Mijoz kodi', id);
    db.prepare(
      `UPDATE customers SET code=?, name=?, stir=?, phone=?, email=?, address=?, contact_person=?, category=?, region=?,
        credit_limit=?, payment_terms_days=?, notes=?, is_active=?, updated_at=? WHERE company_id=? AND id=?`,
    ).run(
      code,
      input.name !== undefined ? requireName(input.name, 'Mijoz nomi') : cur.name,
      input.stir !== undefined ? str(input.stir) : cur.stir,
      input.phone !== undefined ? str(input.phone) : cur.phone,
      input.email !== undefined ? str(input.email) : cur.email,
      input.address !== undefined ? str(input.address) : cur.address,
      input.contactPerson !== undefined ? str(input.contactPerson) : cur.contact_person,
      input.category !== undefined ? str(input.category) : cur.category,
      input.region !== undefined ? str(input.region) : cur.region,
      input.creditLimit !== undefined ? round2(num(input.creditLimit)) : cur.credit_limit,
      input.paymentTermsDays !== undefined ? assertTerms(input.paymentTermsDays) : cur.payment_terms_days,
      input.notes !== undefined ? str(input.notes) : cur.notes,
      input.isActive !== undefined ? (input.isActive ? 1 : 0) : cur.is_active,
      nowISO(), ctx.companyId, id,
    );
    return getCustomer(db, ctx.companyId, id);
  });
}

const CP_BALANCE_SQL = (type: 'sales' | 'purchase') => `
  COALESCE((SELECT SUM(i.total - i.paid_amount) FROM invoices i
            WHERE i.company_id = c.company_id AND i.type='${type}' AND i.counterparty_id = c.id
              AND i.status IN ('posted','partial','paid')), 0)`;

export function listCustomers(db: DB, companyId: string, opts: { search?: string; activeOnly?: boolean } = {}) {
  const where = ['c.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.activeOnly) where.push('c.is_active = 1');
  if (opts.search?.trim()) {
    where.push('(c.name LIKE @q OR c.code LIKE @q OR c.stir LIKE @q OR c.phone LIKE @q)');
    params.q = `%${opts.search.trim()}%`;
  }
  return db
    .prepare(
      `SELECT c.*,
        ${CP_BALANCE_SQL('sales')} AS balance,
        (SELECT COUNT(*) FROM invoices i WHERE i.company_id=c.company_id AND i.type='sales' AND i.counterparty_id=c.id AND i.status != 'void') AS invoice_count,
        (SELECT COALESCE(SUM(i.total - i.paid_amount), 0) FROM invoices i
          WHERE i.company_id=c.company_id AND i.type='sales' AND i.counterparty_id=c.id
            AND i.status IN ('posted','partial','paid') AND i.due_date < date('now')) AS overdue
       FROM customers c WHERE ${where.join(' AND ')} ORDER BY c.name`,
    )
    .all(params) as Array<Row<'customers'> & { balance: number; invoice_count: number; overdue: number }>;
}

export function getCustomer(db: DB, companyId: string, id: string) {
  const row = db
    .prepare(
      `SELECT c.*, ${CP_BALANCE_SQL('sales')} AS balance
       FROM customers c WHERE c.company_id=? AND c.id=?`,
    )
    .get(companyId, id) as (Row<'customers'> & { balance: number }) | undefined;
  if (!row) throw notFound('Mijoz topilmadi');
  const invoices = db
    .prepare(
      `SELECT id, number, date, due_date, status, total, paid_amount, total - paid_amount AS outstanding, is_return
       FROM invoices WHERE company_id=? AND type='sales' AND counterparty_id=? ORDER BY date DESC, number DESC LIMIT 200`,
    )
    .all(companyId, id);
  const payments = db
    .prepare(
      `SELECT id, number, date, amount, method, description, status FROM payments
       WHERE company_id=? AND counterparty_type='customer' AND counterparty_id=? ORDER BY date DESC LIMIT 100`,
    )
    .all(companyId, id);
  const orders = db
    .prepare(`SELECT id, number, date, status, total FROM orders WHERE company_id=? AND type='sales' AND counterparty_id=? ORDER BY date DESC LIMIT 100`)
    .all(companyId, id);
  return { ...row, invoices, payments, orders };
}

/* ───────────────────────── Suppliers ───────────────────────── */

export interface SupplierInput {
  code?: string;
  name: string;
  stir?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  contactPerson?: string | null;
  category?: string | null;
  country?: string | null;
  paymentTermsDays?: number;
  notes?: string | null;
  isActive?: boolean;
}

export function createSupplier(db: DB, ctx: Ctx, input: SupplierInput) {
  return tx(db, () => {
    const name = requireName(input.name, 'Ta’minotchi nomi');
    const code = str(input.code) ?? nextNumber(db, ctx.companyId, 'supplier');
    uniqueCode(db, 'suppliers', 'code', ctx.companyId, code, 'Ta’minotchi kodi');
    const id = newId('sup');
    const now = nowISO();
    db.prepare(
      `INSERT INTO suppliers (id, company_id, code, name, stir, phone, email, address, contact_person, category, country,
        payment_terms_days, notes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, code, name, str(input.stir), str(input.phone), str(input.email), str(input.address),
      str(input.contactPerson), str(input.category), str(input.country), assertTerms(input.paymentTermsDays),
      str(input.notes), input.isActive === false ? 0 : 1, now, now,
    );
    return getSupplier(db, ctx.companyId, id);
  });
}

export function updateSupplier(db: DB, ctx: Ctx, id: string, input: Partial<SupplierInput>) {
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM suppliers WHERE company_id=? AND id=?').get(ctx.companyId, id) as Record<string, unknown> | undefined;
    if (!cur) throw notFound('Ta’minotchi topilmadi');
    const code = input.code !== undefined ? requireName(input.code, 'Ta’minotchi kodi') : String(cur.code);
    uniqueCode(db, 'suppliers', 'code', ctx.companyId, code, 'Ta’minotchi kodi', id);
    db.prepare(
      `UPDATE suppliers SET code=?, name=?, stir=?, phone=?, email=?, address=?, contact_person=?, category=?, country=?,
        payment_terms_days=?, notes=?, is_active=?, updated_at=? WHERE company_id=? AND id=?`,
    ).run(
      code,
      input.name !== undefined ? requireName(input.name, 'Ta’minotchi nomi') : cur.name,
      input.stir !== undefined ? str(input.stir) : cur.stir,
      input.phone !== undefined ? str(input.phone) : cur.phone,
      input.email !== undefined ? str(input.email) : cur.email,
      input.address !== undefined ? str(input.address) : cur.address,
      input.contactPerson !== undefined ? str(input.contactPerson) : cur.contact_person,
      input.category !== undefined ? str(input.category) : cur.category,
      input.country !== undefined ? str(input.country) : cur.country,
      input.paymentTermsDays !== undefined ? assertTerms(input.paymentTermsDays) : cur.payment_terms_days,
      input.notes !== undefined ? str(input.notes) : cur.notes,
      input.isActive !== undefined ? (input.isActive ? 1 : 0) : cur.is_active,
      nowISO(), ctx.companyId, id,
    );
    return getSupplier(db, ctx.companyId, id);
  });
}

export function listSuppliers(db: DB, companyId: string, opts: { search?: string; activeOnly?: boolean } = {}) {
  const where = ['c.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.activeOnly) where.push('c.is_active = 1');
  if (opts.search?.trim()) {
    where.push('(c.name LIKE @q OR c.code LIKE @q OR c.stir LIKE @q OR c.phone LIKE @q)');
    params.q = `%${opts.search.trim()}%`;
  }
  return db
    .prepare(
      `SELECT c.*,
        ${CP_BALANCE_SQL('purchase')} AS balance,
        (SELECT COUNT(*) FROM invoices i WHERE i.company_id=c.company_id AND i.type='purchase' AND i.counterparty_id=c.id AND i.status != 'void') AS invoice_count,
        (SELECT COALESCE(SUM(i.total - i.paid_amount), 0) FROM invoices i
          WHERE i.company_id=c.company_id AND i.type='purchase' AND i.counterparty_id=c.id
            AND i.status IN ('posted','partial','paid') AND i.due_date < date('now')) AS overdue
       FROM suppliers c WHERE ${where.join(' AND ')} ORDER BY c.name`,
    )
    .all(params) as Array<Row<'suppliers'> & { balance: number; invoice_count: number; overdue: number }>;
}

export function getSupplier(db: DB, companyId: string, id: string) {
  const row = db
    .prepare(`SELECT c.*, ${CP_BALANCE_SQL('purchase')} AS balance FROM suppliers c WHERE c.company_id=? AND c.id=?`)
    .get(companyId, id) as (Row<'suppliers'> & { balance: number }) | undefined;
  if (!row) throw notFound('Ta’minotchi topilmadi');
  const invoices = db
    .prepare(
      `SELECT id, number, date, due_date, status, total, paid_amount, total - paid_amount AS outstanding, is_return
       FROM invoices WHERE company_id=? AND type='purchase' AND counterparty_id=? ORDER BY date DESC, number DESC LIMIT 200`,
    )
    .all(companyId, id);
  const payments = db
    .prepare(
      `SELECT id, number, date, amount, method, description, status FROM payments
       WHERE company_id=? AND counterparty_type='supplier' AND counterparty_id=? ORDER BY date DESC LIMIT 100`,
    )
    .all(companyId, id);
  const priceHistory = db
    .prepare(
      `SELECT il.product_id, p.name AS product_name, p.sku, il.qty, il.price, il.discount_pct, i.date, i.number, i.id AS invoice_id
       FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id JOIN products p ON p.id = il.product_id
       WHERE i.company_id=? AND i.type='purchase' AND i.counterparty_id=? AND i.status IN ('posted','partial','paid') AND i.is_return=0
       ORDER BY i.date DESC LIMIT 200`,
    )
    .all(companyId, id);
  return { ...row, invoices, payments, priceHistory };
}

/* ───────────────────────── Categories & products ───────────────────────── */

export interface CategoryInput {
  name: string;
  description?: string | null;
}

export function createCategory(db: DB, ctx: Ctx, input: CategoryInput) {
  return tx(db, () => {
    const name = requireName(input.name, 'Toifa nomi');
    const id = newId('cat');
    db.prepare('INSERT INTO product_categories (id, company_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id, ctx.companyId, name, str(input.description), nowISO(),
    );
    return { id, name };
  });
}

export function listCategories(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT pc.*, (SELECT COUNT(*) FROM products p WHERE p.company_id=pc.company_id AND p.category_id=pc.id) AS product_count
       FROM product_categories pc WHERE pc.company_id=? ORDER BY pc.name`,
    )
    .all(companyId) as Array<Row<'product_categories'> & { product_count: number }>;
}

export interface ProductInput {
  sku?: string;
  barcode?: string | null;
  name: string;
  categoryId?: string | null;
  type?: ProductRow['type'];
  unit?: string;
  costPrice?: number;
  salePrice?: number;
  minStock?: number;
  vatExempt?: boolean;
  shelfLifeDays?: number | null;
  description?: string | null;
  isActive?: boolean;
}

export function createProduct(db: DB, ctx: Ctx, input: ProductInput) {
  return tx(db, () => {
    const name = requireName(input.name, 'Mahsulot nomi');
    const type = input.type ?? 'finished';
    if (!PRODUCT_TYPES[type]) throw unprocessable('Mahsulot turi noto‘g‘ri', 'INVALID_TYPE');
    const sku = str(input.sku) ?? nextNumber(db, ctx.companyId, 'product');
    uniqueCode(db, 'products', 'sku', ctx.companyId, sku, 'SKU');
    if (input.categoryId) {
      const cat = db.prepare('SELECT id FROM product_categories WHERE company_id=? AND id=?').get(ctx.companyId, input.categoryId);
      if (!cat) throw unprocessable('Toifa topilmadi', 'CATEGORY_NOT_FOUND');
    }
    const cost = round2(num(input.costPrice));
    const sale = round2(num(input.salePrice));
    const minStock = num(input.minStock);
    if (cost < 0 || sale < 0 || minStock < 0) throw unprocessable('Narx va qoldiq manfiy bo‘lishi mumkin emas', 'NEGATIVE_VALUE');
    const shelf = input.shelfLifeDays === null || input.shelfLifeDays === undefined ? null : Math.round(num(input.shelfLifeDays));
    if (shelf !== null && shelf < 0) throw unprocessable('Yaroqlilik muddati manfiy bo‘lishi mumkin emas', 'INVALID_SHELF_LIFE');
    const id = newId('prd');
    const now = nowISO();
    db.prepare(
      `INSERT INTO products (id, company_id, sku, barcode, name, category_id, type, unit, cost_price, sale_price, min_stock,
        vat_exempt, shelf_life_days, description, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, sku, str(input.barcode), name, input.categoryId ?? null, type, str(input.unit) ?? 'dona',
      cost, sale, minStock, input.vatExempt ? 1 : 0, shelf, str(input.description), input.isActive === false ? 0 : 1, now, now,
    );
    return getProduct(db, ctx.companyId, id);
  });
}

export function updateProduct(db: DB, ctx: Ctx, id: string, input: Partial<ProductInput>) {
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, id) as Record<string, unknown> | undefined;
    if (!cur) throw notFound('Mahsulot topilmadi');
    const sku = input.sku !== undefined ? requireName(input.sku, 'SKU') : String(cur.sku);
    uniqueCode(db, 'products', 'sku', ctx.companyId, sku, 'SKU', id);
    const type = (input.type ?? cur.type) as ProductRow['type'];
    if (!PRODUCT_TYPES[type]) throw unprocessable('Mahsulot turi noto‘g‘ri', 'INVALID_TYPE');
    const cost = input.costPrice !== undefined ? round2(num(input.costPrice)) : Number(cur.cost_price);
    const sale = input.salePrice !== undefined ? round2(num(input.salePrice)) : Number(cur.sale_price);
    const minStock = input.minStock !== undefined ? num(input.minStock) : Number(cur.min_stock);
    if (cost < 0 || sale < 0 || minStock < 0) throw unprocessable('Narx va qoldiq manfiy bo‘lishi mumkin emas', 'NEGATIVE_VALUE');
    db.prepare(
      `UPDATE products SET sku=?, barcode=?, name=?, category_id=?, type=?, unit=?, cost_price=?, sale_price=?, min_stock=?,
        vat_exempt=?, shelf_life_days=?, description=?, is_active=?, updated_at=? WHERE company_id=? AND id=?`,
    ).run(
      sku,
      input.barcode !== undefined ? str(input.barcode) : cur.barcode,
      input.name !== undefined ? requireName(input.name, 'Mahsulot nomi') : cur.name,
      input.categoryId !== undefined ? input.categoryId : cur.category_id,
      type,
      input.unit !== undefined ? str(input.unit) ?? 'dona' : cur.unit,
      cost, sale, minStock,
      input.vatExempt !== undefined ? (input.vatExempt ? 1 : 0) : cur.vat_exempt,
      input.shelfLifeDays !== undefined ? (input.shelfLifeDays === null ? null : Math.round(num(input.shelfLifeDays))) : cur.shelf_life_days,
      input.description !== undefined ? str(input.description) : cur.description,
      input.isActive !== undefined ? (input.isActive ? 1 : 0) : cur.is_active,
      nowISO(), ctx.companyId, id,
    );
    return getProduct(db, ctx.companyId, id);
  });
}

export function listProducts(db: DB, companyId: string, opts: { search?: string; type?: string; categoryId?: string; activeOnly?: boolean } = {}) {
  const where = ['p.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.activeOnly) where.push('p.is_active = 1');
  if (opts.type) {
    where.push('p.type = @type');
    params.type = opts.type;
  }
  if (opts.categoryId) {
    where.push('p.category_id = @categoryId');
    params.categoryId = opts.categoryId;
  }
  if (opts.search?.trim()) {
    where.push('(p.name LIKE @q OR p.sku LIKE @q OR p.barcode LIKE @q)');
    params.q = `%${opts.search.trim()}%`;
  }
  return db
    .prepare(
      `SELECT p.*, pc.name AS category_name,
        COALESCE((SELECT SUM(sb.qty) FROM stock_balances sb WHERE sb.company_id=p.company_id AND sb.product_id=p.id), 0) AS stock,
        COALESCE((SELECT SUM(sb.qty) FROM stock_balances sb WHERE sb.company_id=p.company_id AND sb.product_id=p.id), 0) * p.cost_price AS stock_value
       FROM products p LEFT JOIN product_categories pc ON pc.id = p.category_id
       WHERE ${where.join(' AND ')} ORDER BY p.name`,
    )
    .all(params) as Array<Row<'products'> & { category_name: string | null; stock: number; stock_value: number }>;
}

export function getProduct(db: DB, companyId: string, id: string) {
  const row = db
    .prepare(
      `SELECT p.*, pc.name AS category_name,
        COALESCE((SELECT SUM(sb.qty) FROM stock_balances sb WHERE sb.company_id=p.company_id AND sb.product_id=p.id), 0) AS stock
       FROM products p LEFT JOIN product_categories pc ON pc.id = p.category_id WHERE p.company_id=? AND p.id=?`,
    )
    .get(companyId, id) as (Row<'products'> & { category_name: string | null; stock: number }) | undefined;
  if (!row) throw notFound('Mahsulot topilmadi');
  const balances = db
    .prepare(
      `SELECT sb.warehouse_id, sb.qty, w.name AS warehouse_name, w.code AS warehouse_code
       FROM stock_balances sb JOIN warehouses w ON w.id = sb.warehouse_id
       WHERE sb.company_id=? AND sb.product_id=? ORDER BY w.name`,
    )
    .all(companyId, id);
  const movements = db
    .prepare(
      `SELECT m.*, w.name AS warehouse_name FROM stock_movements m JOIN warehouses w ON w.id = m.warehouse_id
       WHERE m.company_id=? AND m.product_id=? ORDER BY m.date DESC, m.created_at DESC LIMIT 100`,
    )
    .all(companyId, id);
  return { ...row, balances, movements };
}

/* ───────────────────────── Branches & warehouses ───────────────────────── */

export function createBranch(db: DB, ctx: Ctx, input: { name: string; code?: string; address?: string | null; phone?: string | null }) {
  return tx(db, () => {
    const name = requireName(input.name, 'Filial nomi');
    const code = str(input.code) ?? `BR-${String((db.prepare('SELECT COUNT(*) AS c FROM branches WHERE company_id=?').get(ctx.companyId) as { c: number }).c + 1).padStart(2, '0')}`;
    const dup = db.prepare('SELECT id FROM branches WHERE company_id=? AND code=?').get(ctx.companyId, code);
    if (dup) throw conflict(`Filial kodi “${code}” allaqachon mavjud`, 'DUPLICATE_CODE');
    const id = newId('br');
    db.prepare('INSERT INTO branches (id, company_id, name, code, address, phone, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(
      id, ctx.companyId, name, code, str(input.address), str(input.phone), nowISO(),
    );
    return { id, name, code };
  });
}

/**
 * Updates a branch. `code` is never changed, so existing references stay valid.
 * Deactivating is refused while active memberships or warehouses still point at it.
 */
export function updateBranch(db: DB, ctx: Ctx, id: string, input: { name?: string; address?: string | null; phone?: string | null; isActive?: boolean }) {
  return tx(db, () => {
    const row = db.prepare('SELECT * FROM branches WHERE id=? AND company_id=?').get(id, ctx.companyId) as Row<'branches'> | undefined;
    if (!row) throw notFound('Filial topilmadi', 'NOT_FOUND');
    const name = input.name === undefined ? row.name : requireName(input.name, 'Filial nomi');
    const isActive = input.isActive === undefined ? row.is_active === 1 : input.isActive;
    if (!isActive && row.is_active === 1) {
      const users = (db.prepare('SELECT COUNT(*) AS c FROM memberships WHERE company_id=? AND branch_id=? AND is_active=1').get(ctx.companyId, id) as { c: number }).c;
      const warehouses = (db.prepare('SELECT COUNT(*) AS c FROM warehouses WHERE company_id=? AND branch_id=? AND is_active=1').get(ctx.companyId, id) as { c: number }).c;
      if (users > 0 || warehouses > 0) {
        throw conflict(`Filialda ${users} ta xodim va ${warehouses} ta ombor biriktirilgan. Avval ularni boshqa filialga o‘tkazing.`, 'BRANCH_IN_USE');
      }
    }
    db.prepare('UPDATE branches SET name=?, address=?, phone=?, is_active=? WHERE id=? AND company_id=?').run(
      name,
      input.address === undefined ? row.address : str(input.address),
      input.phone === undefined ? row.phone : str(input.phone),
      isActive ? 1 : 0,
      id,
      ctx.companyId,
    );
    return { id, name, code: row.code, isActive };
  });
}

export function listBranches(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM warehouses w WHERE w.company_id=b.company_id AND w.branch_id=b.id) AS warehouse_count
       FROM branches b WHERE b.company_id=? ORDER BY b.code`,
    )
    .all(companyId) as Array<Row<'branches'> & { warehouse_count: number }>;
}

function assertWarehouseRefs(db: DB, companyId: string, branchId: string | null, managerEmployeeId: string | null): void {
  if (branchId) {
    const br = db.prepare('SELECT id FROM branches WHERE company_id=? AND id=?').get(companyId, branchId);
    if (!br) throw unprocessable('Filial topilmadi', 'BRANCH_NOT_FOUND');
  }
  if (managerEmployeeId) {
    const emp = db.prepare('SELECT id FROM employees WHERE company_id=? AND id=?').get(companyId, managerEmployeeId);
    if (!emp) throw unprocessable('Mudir topilmadi', 'MANAGER_NOT_FOUND');
  }
}

export function createWarehouse(db: DB, ctx: Ctx, input: { name: string; code?: string; type?: string; branchId?: string | null; address?: string | null; managerEmployeeId?: string | null; isActive?: boolean }) {
  return tx(db, () => {
    const name = requireName(input.name, 'Ombor nomi');
    const type = input.type ?? 'main';
    if (!WAREHOUSE_TYPES[type]) throw unprocessable('Ombor turi noto‘g‘ri', 'INVALID_TYPE');
    const code = str(input.code) ?? `WH-${String((db.prepare('SELECT COUNT(*) AS c FROM warehouses WHERE company_id=?').get(ctx.companyId) as { c: number }).c + 1).padStart(2, '0')}`;
    const dup = db.prepare('SELECT id FROM warehouses WHERE company_id=? AND code=?').get(ctx.companyId, code);
    if (dup) throw conflict(`Ombor kodi “${code}” allaqachon mavjud`, 'DUPLICATE_CODE');
    assertWarehouseRefs(db, ctx.companyId, input.branchId ?? null, input.managerEmployeeId ?? null);
    const id = newId('wh');
    db.prepare(
      'INSERT INTO warehouses (id, company_id, branch_id, name, code, type, address, manager_employee_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, ctx.companyId, input.branchId ?? null, name, code, type, str(input.address), input.managerEmployeeId ?? null, input.isActive === false ? 0 : 1, nowISO());
    return { id, name, code, type };
  });
}

/** Edits a warehouse. The code can change only while nothing refers to it by code. */
export function updateWarehouse(db: DB, ctx: Ctx, id: string, input: { name?: string; code?: string; type?: string; branchId?: string | null; address?: string | null; managerEmployeeId?: string | null; isActive?: boolean }) {
  return tx(db, () => {
    const row = db.prepare('SELECT * FROM warehouses WHERE company_id=? AND id=?').get(ctx.companyId, id) as Row<'warehouses'> | undefined;
    if (!row) throw notFound('Ombor topilmadi');
    const name = input.name === undefined ? row.name : requireName(input.name, 'Ombor nomi');
    const type = input.type ?? row.type;
    if (!WAREHOUSE_TYPES[type]) throw unprocessable('Ombor turi noto‘g‘ri', 'INVALID_TYPE');
    const code = input.code === undefined ? row.code : (str(input.code) ?? row.code).toUpperCase();
    if (code !== row.code) {
      const dup = db.prepare('SELECT id FROM warehouses WHERE company_id=? AND code=? AND id != ?').get(ctx.companyId, code, id);
      if (dup) throw conflict(`Ombor kodi “${code}” allaqachon mavjud`, 'DUPLICATE_CODE');
    }
    const branchId = input.branchId === undefined ? row.branch_id : input.branchId;
    const managerId = input.managerEmployeeId === undefined ? row.manager_employee_id : input.managerEmployeeId;
    assertWarehouseRefs(db, ctx.companyId, branchId, managerId);
    const isActive = input.isActive === undefined ? row.is_active === 1 : input.isActive;
    if (!isActive && row.is_active === 1) {
      const stock = (db.prepare('SELECT COUNT(*) AS c FROM stock_balances WHERE company_id=? AND warehouse_id=? AND qty != 0').get(ctx.companyId, id) as { c: number }).c;
      if (stock > 0) throw conflict(`Omborda ${stock} ta mahsulot qoldig‘i bor. Avval qoldiqlarni boshqa omborga o‘tkazing.`, 'WAREHOUSE_HAS_STOCK');
    }
    db.prepare(
      'UPDATE warehouses SET name=?, code=?, type=?, branch_id=?, address=?, manager_employee_id=?, is_active=? WHERE id=? AND company_id=?',
    ).run(name, code, type, branchId, input.address === undefined ? row.address : str(input.address), managerId, isActive ? 1 : 0, id, ctx.companyId);
    return { id, name, code, type, isActive };
  });
}

export function listWarehouses(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT w.*, b.name AS branch_name, e.full_name AS manager_name,
        COALESCE((SELECT SUM(sb.qty * p.cost_price) FROM stock_balances sb JOIN products p ON p.id = sb.product_id
                  WHERE sb.company_id=w.company_id AND sb.warehouse_id=w.id), 0) AS stock_value,
        (SELECT COUNT(DISTINCT sb.product_id) FROM stock_balances sb WHERE sb.company_id=w.company_id AND sb.warehouse_id=w.id AND sb.qty != 0) AS product_count
       FROM warehouses w LEFT JOIN branches b ON b.id = w.branch_id LEFT JOIN employees e ON e.id = w.manager_employee_id
       WHERE w.company_id=? ORDER BY w.code`,
    )
    .all(companyId) as Array<Row<'warehouses'> & { branch_name: string | null; manager_name: string | null; stock_value: number; product_count: number }>;
}

/* ───────────────────────── HR master data ───────────────────────── */

export function createDepartment(db: DB, ctx: Ctx, input: { name: string; code?: string; costAccountCode?: string | null; managerId?: string | null }) {
  return tx(db, () => {
    const name = requireName(input.name, 'Bo‘lim nomi');
    const code = str(input.code) ?? `B-${String((db.prepare('SELECT COUNT(*) AS c FROM departments WHERE company_id=?').get(ctx.companyId) as { c: number }).c + 1).padStart(2, '0')}`;
    const dup = db.prepare('SELECT id FROM departments WHERE company_id=? AND code=?').get(ctx.companyId, code);
    if (dup) throw conflict(`Bo‘lim kodi “${code}” allaqachon mavjud`, 'DUPLICATE_CODE');
    const costAccountId = input.costAccountCode ? accountByCode(db, ctx.companyId, input.costAccountCode).id : null;
    const id = newId('dep');
    db.prepare(
      'INSERT INTO departments (id, company_id, name, code, cost_account_id, manager_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
    ).run(id, ctx.companyId, name, code, costAccountId, input.managerId ?? null, nowISO());
    return { id, name, code };
  });
}

export function listDepartments(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT d.*, a.code AS cost_account_code, a.name AS cost_account_name,
        (SELECT COUNT(*) FROM employees e WHERE e.company_id=d.company_id AND e.department_id=d.id AND e.status='active') AS employee_count,
        (SELECT COALESCE(SUM(e.salary), 0) FROM employees e WHERE e.company_id=d.company_id AND e.department_id=d.id AND e.status='active') AS salary_fund
       FROM departments d LEFT JOIN accounts a ON a.id = d.cost_account_id WHERE d.company_id=? ORDER BY d.name`,
    )
    .all(companyId) as Array<Row<'departments'> & { cost_account_code: string | null; cost_account_name: string | null; employee_count: number; salary_fund: number }>;
}

export function createPosition(db: DB, ctx: Ctx, input: { title: string; departmentId?: string | null; baseSalary?: number }) {
  return tx(db, () => {
    const title = requireName(input.title, 'Lavozim nomi');
    if (input.departmentId) {
      const d = db.prepare('SELECT id FROM departments WHERE company_id=? AND id=?').get(ctx.companyId, input.departmentId);
      if (!d) throw unprocessable('Bo‘lim topilmadi', 'DEPARTMENT_NOT_FOUND');
    }
    const salary = round2(num(input.baseSalary));
    if (salary < 0) throw unprocessable('Lavozim maoshi manfiy bo‘lishi mumkin emas', 'NEGATIVE_VALUE');
    const id = newId('pos');
    db.prepare('INSERT INTO positions (id, company_id, title, department_id, base_salary, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').run(
      id, ctx.companyId, title, input.departmentId ?? null, salary, nowISO(),
    );
    return { id, title };
  });
}

export function listPositions(db: DB, companyId: string) {
  return db
    .prepare(
      `SELECT p.*, d.name AS department_name,
        (SELECT COUNT(*) FROM employees e WHERE e.company_id=p.company_id AND e.position_id=p.id AND e.status='active') AS employee_count
       FROM positions p LEFT JOIN departments d ON d.id = p.department_id WHERE p.company_id=? ORDER BY p.title`,
    )
    .all(companyId) as Array<Row<'positions'> & { department_name: string | null; employee_count: number }>;
}

export interface EmployeeInput {
  code?: string;
  fullName: string;
  departmentId?: string | null;
  positionId?: string | null;
  hireDate: string;
  fireDate?: string | null;
  salary: number;
  status?: 'active' | 'inactive' | 'dismissed';
  phone?: string | null;
  email?: string | null;
  passportSeries?: string | null;
  passportNumber?: string | null;
  pinfl?: string | null;
  bankAccount?: string | null;
  address?: string | null;
  birthDate?: string | null;
  gender?: string | null;
  notes?: string | null;
}

function validateEmployee(db: DB, companyId: string, input: EmployeeInput) {
  const fullName = requireName(input.fullName, 'Xodim F.I.Sh.');
  if (!isValidDate(input.hireDate)) throw unprocessable('Ishga qabul sanasi noto‘g‘ri', 'INVALID_DATE');
  if (input.fireDate && (!isValidDate(input.fireDate) || input.fireDate < input.hireDate)) {
    throw unprocessable('Ishdan bo‘shatish sanasi qabul sanasidan oldin bo‘lmasligi kerak', 'INVALID_DATES');
  }
  if (input.birthDate && !isValidDate(input.birthDate)) throw unprocessable('Tug‘ilgan sana noto‘g‘ri', 'INVALID_DATE');
  const salary = round2(num(input.salary));
  if (salary < 0) throw unprocessable('Maosh manfiy bo‘lishi mumkin emas', 'NEGATIVE_VALUE');
  if (input.departmentId) {
    const d = db.prepare('SELECT id FROM departments WHERE company_id=? AND id=?').get(companyId, input.departmentId);
    if (!d) throw unprocessable('Bo‘lim topilmadi', 'DEPARTMENT_NOT_FOUND');
  }
  if (input.positionId) {
    const p = db.prepare('SELECT id FROM positions WHERE company_id=? AND id=?').get(companyId, input.positionId);
    if (!p) throw unprocessable('Lavozim topilmadi', 'POSITION_NOT_FOUND');
  }
  return { fullName, salary };
}

export function createEmployee(db: DB, ctx: Ctx, input: EmployeeInput) {
  return tx(db, () => {
    const { fullName, salary } = validateEmployee(db, ctx.companyId, input);
    const code = str(input.code) ?? nextNumber(db, ctx.companyId, 'employee');
    const dup = db.prepare('SELECT id FROM employees WHERE company_id=? AND code=?').get(ctx.companyId, code);
    if (dup) throw conflict(`Xodim kodi “${code}” allaqachon mavjud`, 'DUPLICATE_CODE');
    const id = newId('emp');
    const now = nowISO();
    db.prepare(
      `INSERT INTO employees (id, company_id, code, full_name, department_id, position_id, hire_date, fire_date, salary, status,
        phone, email, passport_series, passport_number, pinfl, bank_account, address, birth_date, gender, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, code, fullName, input.departmentId ?? null, input.positionId ?? null, input.hireDate, input.fireDate ?? null,
      salary, input.status ?? 'active', str(input.phone), str(input.email), str(input.passportSeries), str(input.passportNumber),
      str(input.pinfl), str(input.bankAccount), str(input.address), input.birthDate ?? null, str(input.gender), str(input.notes), now, now,
    );
    return db.prepare('SELECT * FROM employees WHERE id=?').get(id) as Record<string, unknown>;
  });
}

export function updateEmployee(db: DB, ctx: Ctx, id: string, input: Partial<EmployeeInput>) {
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM employees WHERE company_id=? AND id=?').get(ctx.companyId, id) as Record<string, unknown> | undefined;
    if (!cur) throw notFound('Xodim topilmadi');
    const merged: EmployeeInput = {
      fullName: input.fullName ?? String(cur.full_name),
      departmentId: input.departmentId !== undefined ? input.departmentId : (cur.department_id as string | null),
      positionId: input.positionId !== undefined ? input.positionId : (cur.position_id as string | null),
      hireDate: input.hireDate ?? String(cur.hire_date),
      fireDate: input.fireDate !== undefined ? input.fireDate : (cur.fire_date as string | null),
      salary: input.salary !== undefined ? input.salary : Number(cur.salary),
      birthDate: input.birthDate !== undefined ? input.birthDate : (cur.birth_date as string | null),
    };
    const { fullName, salary } = validateEmployee(db, ctx.companyId, merged);
    db.prepare(
      `UPDATE employees SET full_name=?, department_id=?, position_id=?, hire_date=?, fire_date=?, salary=?, status=?, phone=?, email=?,
        passport_series=?, passport_number=?, pinfl=?, bank_account=?, address=?, birth_date=?, gender=?, notes=?, updated_at=?
       WHERE company_id=? AND id=?`,
    ).run(
      fullName, merged.departmentId ?? null, merged.positionId ?? null, merged.hireDate, merged.fireDate ?? null, salary,
      input.status ?? cur.status,
      input.phone !== undefined ? str(input.phone) : cur.phone,
      input.email !== undefined ? str(input.email) : cur.email,
      input.passportSeries !== undefined ? str(input.passportSeries) : cur.passport_series,
      input.passportNumber !== undefined ? str(input.passportNumber) : cur.passport_number,
      input.pinfl !== undefined ? str(input.pinfl) : cur.pinfl,
      input.bankAccount !== undefined ? str(input.bankAccount) : cur.bank_account,
      input.address !== undefined ? str(input.address) : cur.address,
      merged.birthDate ?? null,
      input.gender !== undefined ? str(input.gender) : cur.gender,
      input.notes !== undefined ? str(input.notes) : cur.notes,
      nowISO(), ctx.companyId, id,
    );
    return db.prepare('SELECT * FROM employees WHERE id=?').get(id) as Record<string, unknown>;
  });
}

export function listEmployees(db: DB, companyId: string, opts: { search?: string; departmentId?: string; status?: string } = {}) {
  const where = ['e.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.departmentId) {
    where.push('e.department_id = @departmentId');
    params.departmentId = opts.departmentId;
  }
  if (opts.status) {
    where.push('e.status = @status');
    params.status = opts.status;
  }
  if (opts.search?.trim()) {
    where.push('(e.full_name LIKE @q OR e.code LIKE @q OR e.phone LIKE @q)');
    params.q = `%${opts.search.trim()}%`;
  }
  return db
    .prepare(
      `SELECT e.*, d.name AS department_name, p.title AS position_title
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN positions p ON p.id = e.position_id
       WHERE ${where.join(' AND ')} ORDER BY e.full_name`,
    )
    .all(params) as Array<Row<'employees'> & { department_name: string | null; position_title: string | null }>;
}
