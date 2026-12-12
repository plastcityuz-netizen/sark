import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, InvoiceType, JournalLineInput, ProductRow } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { addDays, isValidDate, nowISO, todayISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountByCode, assertPeriodOpen, nextNumber, postEntry, reverseEntry } from '@/lib/accounting/engine';
import { ACCOUNT_CODES as C } from '@/lib/accounting/chart';
import { inventoryAccountCode, recordMovement } from './inventory';
import { getTaxRate } from './tax-settings';

export interface InvoiceLineInput {
  productId: string;
  qty: number;
  price?: number;
  discountPct?: number;
  description?: string;
  expenseAccountId?: string;
}

export interface InvoiceInput {
  type: InvoiceType;
  counterpartyId: string;
  date: string;
  dueDate?: string;
  orderId?: string;
  projectId?: string;
  warehouseId?: string;
  notes?: string;
  lines: InvoiceLineInput[];
  status?: 'draft' | 'posted';
  idempotencyKey?: string;
  number?: string;
}

interface ResolvedLine {
  product: ProductRow;
  qty: number;
  price: number;
  discountPct: number;
  gross: number;
  lineTotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  description: string | null;
  expenseAccountId: string | null;
}

const revenueAccountCode = (t: ProductRow['type']) =>
  t === 'finished' ? C.salesFinished : t === 'service' ? C.salesServices : C.salesGoods;
const cogsAccountCode = (t: ProductRow['type']) =>
  t === 'finished' ? C.cogsFinished : t === 'service' ? C.cogsServices : C.cogsGoods;

const counterpartyTable = (type: InvoiceType) => (type === 'sales' ? 'customers' : 'suppliers');
const counterpartyLabel = (type: InvoiceType) => (type === 'sales' ? 'Mijoz' : 'Ta’minotchi');

export function getCounterparty(db: DB, companyId: string, type: InvoiceType, id: string) {
  const row = db
    .prepare(`SELECT * FROM ${counterpartyTable(type)} WHERE company_id=? AND id=?`)
    .get(companyId, id) as { id: string; name: string; payment_terms_days: number; is_active: number } | undefined;
  if (!row) throw notFound(`${counterpartyLabel(type)} topilmadi`);
  return row;
}

function resolveLines(db: DB, companyId: string, input: InvoiceInput, vatPayer: boolean): ResolvedLine[] {
  const vatRate = vatPayer ? getTaxRate(db, companyId, 'qqs', input.date) : 0;
  return input.lines.map((l, idx) => {
    const product = db
      .prepare('SELECT * FROM products WHERE company_id=? AND id=?')
      .get(companyId, l.productId) as ProductRow | undefined;
    if (!product) throw unprocessable(`${idx + 1}-qator: mahsulot topilmadi`, 'PRODUCT_NOT_FOUND');
    const qty = Number(l.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw unprocessable(`${idx + 1}-qator: miqdor 0 dan katta bo‘lishi kerak`, 'INVALID_QTY');
    }
    const price = round2(Number(l.price ?? (input.type === 'sales' ? product.sale_price : product.cost_price)));
    if (!Number.isFinite(price) || price < 0) {
      throw unprocessable(`${idx + 1}-qator: narx manfiy bo‘lishi mumkin emas`, 'INVALID_PRICE');
    }
    const discountPct = Number(l.discountPct ?? 0);
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) {
      throw unprocessable(`${idx + 1}-qator: chegirma 0–100% oralig‘ida bo‘lishi kerak`, 'INVALID_DISCOUNT');
    }
    const gross = round2(qty * price);
    const lineTotal = round2(gross * (1 - discountPct / 100));
    const taxRate = product.vat_exempt ? 0 : vatRate;
    const taxAmount = round2((lineTotal * taxRate) / 100);
    return {
      product,
      qty,
      price,
      discountPct,
      gross,
      lineTotal,
      taxRate,
      taxAmount,
      total: round2(lineTotal + taxAmount),
      description: l.description ?? null,
      expenseAccountId: l.expenseAccountId ?? null,
    };
  });
}

function defaultWarehouseId(db: DB, companyId: string): string | null {
  const row = db
    .prepare('SELECT id FROM warehouses WHERE company_id=? AND is_active=1 ORDER BY code LIMIT 1')
    .get(companyId) as { id: string } | undefined;
  return row?.id ?? null;
}

export function createInvoice(db: DB, ctx: Ctx, input: InvoiceInput) {
  return tx(db, () => {
    if (input.idempotencyKey) {
      const existing = db
        .prepare('SELECT id FROM invoices WHERE company_id=? AND idempotency_key=?')
        .get(ctx.companyId, input.idempotencyKey) as { id: string } | undefined;
      if (existing) return { invoice: getInvoice(db, ctx.companyId, existing.id), duplicate: true };
    }
    if (input.type !== 'sales' && input.type !== 'purchase') {
      throw unprocessable('Hisob-faktura turi noto‘g‘ri', 'INVALID_TYPE');
    }
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri formatda', 'INVALID_DATE');
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw unprocessable('Kamida bitta mahsulot qatori kiritilishi kerak', 'NO_LINES');
    }
    const cp = getCounterparty(db, ctx.companyId, input.type, input.counterpartyId);
    if (!cp.is_active) throw unprocessable(`${counterpartyLabel(input.type)} faol emas`, 'COUNTERPARTY_INACTIVE');

    const company = db.prepare('SELECT vat_payer FROM companies WHERE id=?').get(ctx.companyId) as { vat_payer: number };
    const lines = resolveLines(db, ctx.companyId, input, company.vat_payer === 1);

    const dueDate = input.dueDate ?? addDays(input.date, cp.payment_terms_days || 15);
    if (!isValidDate(dueDate) || dueDate < input.date) {
      throw unprocessable('To‘lov muddati hisob-faktura sanasidan oldin bo‘lishi mumkin emas', 'INVALID_DUE_DATE');
    }

    const subtotal = sum2(lines.map((l) => l.gross));
    const netTotal = sum2(lines.map((l) => l.lineTotal));
    const discountTotal = round2(subtotal - netTotal);
    const taxTotal = sum2(lines.map((l) => l.taxAmount));
    const total = round2(netTotal + taxTotal);

    const needsStock = lines.some((l) => l.product.type !== 'service' && (input.type === 'sales' || !l.expenseAccountId));
    const warehouseId = input.warehouseId ?? (needsStock ? defaultWarehouseId(db, ctx.companyId) : null);
    if (needsStock && !warehouseId) {
      throw unprocessable('Ombor topilmadi — avval ombor yarating', 'NO_WAREHOUSE');
    }

    const docType = input.type === 'sales' ? 'sales_invoice' : 'purchase_invoice';
    const number = input.number ?? nextNumber(db, ctx.companyId, docType, input.date.slice(0, 4));
    const dup = db
      .prepare('SELECT id FROM invoices WHERE company_id=? AND type=? AND number=?')
      .get(ctx.companyId, input.type, number) as { id: string } | undefined;
    if (dup) throw conflict(`${number} raqamli hisob-faktura allaqachon mavjud`, 'DUPLICATE_NUMBER');

    const id = newId('inv');
    const status = input.status ?? 'posted';
    const now = nowISO();
    db.prepare(
      `INSERT INTO invoices
        (id, company_id, type, number, counterparty_id, order_id, date, due_date, status, subtotal, discount_total,
         tax_total, total, paid_amount, cogs_total, is_return, warehouse_id, notes, project_id, created_by, created_at, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, input.type, number, input.counterpartyId, input.orderId ?? null, input.date, dueDate,
      subtotal, discountTotal, taxTotal, total, warehouseId, input.notes ?? null, input.projectId ?? null,
      ctx.userId, now, input.idempotencyKey ?? null,
    );

    const lineStmt = db.prepare(
      `INSERT INTO invoice_lines
        (id, invoice_id, product_id, description, qty, unit, price, discount_pct, line_total, tax_rate, tax_amount,
         total, cost_amount, qty_returned, expense_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    );
    for (const l of lines) {
      lineStmt.run(
        newId('inl'), id, l.product.id, l.description, l.qty, l.product.unit, l.price, l.discountPct,
        l.lineTotal, l.taxRate, l.taxAmount, l.total, l.expenseAccountId,
      );
    }

    if (status === 'posted') postInvoiceRecord(db, ctx, id);
    return { invoice: getInvoice(db, ctx.companyId, id), duplicate: false };
  });
}

/** Posts a draft invoice: stock movements + balanced journal entry. Must run inside a transaction. */
function postInvoiceRecord(db: DB, ctx: Ctx, invoiceId: string): void {
  const inv = db.prepare('SELECT * FROM invoices WHERE company_id=? AND id=?').get(ctx.companyId, invoiceId) as {
    id: string; type: InvoiceType; number: string; date: string; status: string; counterparty_id: string;
    tax_total: number; total: number; warehouse_id: string | null; project_id: string | null; order_id: string | null;
  };
  if (!inv) throw notFound('Hisob-faktura topilmadi');
  if (inv.status !== 'draft') throw conflict('Hisob-faktura allaqachon qayd etilgan', 'ALREADY_POSTED');
  assertPeriodOpen(db, ctx.companyId, inv.date);

  const lines = db
    .prepare(
      `SELECT il.*, p.name AS product_name, p.type AS product_type, p.unit AS product_unit
       FROM invoice_lines il JOIN products p ON p.id = il.product_id WHERE il.invoice_id=?`,
    )
    .all(invoiceId) as Array<{
    id: string; product_id: string; qty: number; price: number; line_total: number; tax_amount: number;
    cost_amount: number; expense_account_id: string | null; product_name: string; product_type: ProductRow['type']; product_unit: string;
  }>;

  const cp = getCounterparty(db, ctx.companyId, inv.type, inv.counterparty_id);
  const jl: JournalLineInput[] = [];
  let cogsTotal = 0;

  if (inv.type === 'sales') {
    const revMap = new Map<string, number>();
    const cogsMap = new Map<string, number>();
    const invMap = new Map<string, number>();
    for (const l of lines) {
      const stockItem = l.product_type !== 'service';
      if (stockItem) {
        if (!inv.warehouse_id) throw unprocessable('Ombor ko‘rsatilmagan', 'NO_WAREHOUSE');
        const mov = recordMovement(db, ctx.companyId, {
          date: inv.date,
          productId: l.product_id,
          warehouseId: inv.warehouse_id,
          type: 'sale',
          qty: l.qty,
          refType: 'invoice',
          refId: inv.id,
          description: `Sotuv ${inv.number}: ${cp.name}`,
          createdBy: ctx.userId,
        });
        db.prepare('UPDATE invoice_lines SET cost_amount=? WHERE id=?').run(mov.amount, l.id);
        cogsTotal = round2(cogsTotal + mov.amount);
        const cogsCode = cogsAccountCode(l.product_type);
        const invCode = inventoryAccountCode(l.product_type)!;
        cogsMap.set(cogsCode, round2((cogsMap.get(cogsCode) ?? 0) + mov.amount));
        invMap.set(invCode, round2((invMap.get(invCode) ?? 0) + mov.amount));
      }
      const revCode = revenueAccountCode(l.product_type);
      revMap.set(revCode, round2((revMap.get(revCode) ?? 0) + l.line_total));
    }
    jl.push({
      accountCode: C.receivable, debit: inv.total, credit: 0,
      memo: `Hisob-faktura ${inv.number}`, counterpartyType: 'customer', counterpartyId: inv.counterparty_id,
    });
    for (const [code, amt] of revMap) if (amt > 0.005) jl.push({ accountCode: code, debit: 0, credit: amt, memo: `Sotuv ${inv.number}`, projectId: inv.project_id });
    if (inv.tax_total > 0.005) jl.push({ accountCode: C.vat, debit: 0, credit: inv.tax_total, memo: `QQS ${inv.number}` });
    for (const [code, amt] of cogsMap) if (amt > 0.005) jl.push({ accountCode: code, debit: amt, credit: 0, memo: `Tannarx ${inv.number}`, projectId: inv.project_id });
    for (const [code, amt] of invMap) if (amt > 0.005) jl.push({ accountCode: code, debit: 0, credit: amt, memo: `Ombordan chiqim ${inv.number}` });
  } else {
    const debitMap = new Map<string, number>();
    for (const l of lines) {
      const toStock = l.product_type !== 'service' && !l.expense_account_id;
      let code: string;
      if (toStock) {
        if (!inv.warehouse_id) throw unprocessable('Ombor ko‘rsatilmagan', 'NO_WAREHOUSE');
        const unitCost = l.qty > 0 ? l.line_total / l.qty : 0;
        const mov = recordMovement(db, ctx.companyId, {
          date: inv.date,
          productId: l.product_id,
          warehouseId: inv.warehouse_id,
          type: 'purchase',
          qty: l.qty,
          unitCost,
          refType: 'invoice',
          refId: inv.id,
          description: `Xarid ${inv.number}: ${cp.name}`,
          createdBy: ctx.userId,
        });
        db.prepare('UPDATE invoice_lines SET cost_amount=? WHERE id=?').run(mov.amount, l.id);
        code = inventoryAccountCode(l.product_type)!;
      } else {
        code = l.expense_account_id ? (db.prepare('SELECT code FROM accounts WHERE id=? AND company_id=?').get(l.expense_account_id, ctx.companyId) as { code: string } | undefined)?.code ?? C.admin : C.admin;
      }
      debitMap.set(code, round2((debitMap.get(code) ?? 0) + l.line_total));
    }
    for (const [code, amt] of debitMap) if (amt > 0.005) jl.push({ accountCode: code, debit: amt, credit: 0, memo: `Xarid ${inv.number}`, projectId: inv.project_id });
    if (inv.tax_total > 0.005) jl.push({ accountCode: C.vat, debit: inv.tax_total, credit: 0, memo: `QQS ${inv.number}` });
    jl.push({
      accountCode: C.payable, debit: 0, credit: inv.total,
      memo: `Hisob-faktura ${inv.number}`, counterpartyType: 'supplier', counterpartyId: inv.counterparty_id,
    });
  }

  const entry = postEntry(db, ctx.companyId, {
    date: inv.date,
    description: `${inv.type === 'sales' ? 'Sotuv' : 'Xarid'} hisob-fakturasi ${inv.number} — ${cp.name}`,
    sourceType: 'invoice',
    sourceId: inv.id,
    createdBy: ctx.userId,
    lines: jl,
  });

  db.prepare("UPDATE invoices SET status='posted', cogs_total=?, journal_entry_id=? WHERE id=?").run(cogsTotal, entry.id, inv.id);

  if (inv.order_id) {
    for (const l of lines) {
      db.prepare(
        'UPDATE order_lines SET qty_invoiced = qty_invoiced + ? WHERE order_id=? AND product_id=?',
      ).run(l.qty, inv.order_id, l.product_id);
    }
    const remaining = db
      .prepare('SELECT COALESCE(SUM(qty - qty_invoiced), 0) AS r FROM order_lines WHERE order_id=?')
      .get(inv.order_id) as { r: number };
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(remaining.r > 0.005 ? 'partially_invoiced' : 'invoiced', inv.order_id);
  }
}

export function postInvoice(db: DB, ctx: Ctx, invoiceId: string) {
  return tx(db, () => {
    postInvoiceRecord(db, ctx, invoiceId);
    return getInvoice(db, ctx.companyId, invoiceId);
  });
}

export function recalcInvoiceStatus(db: DB, invoiceId: string): void {
  const inv = db.prepare('SELECT total, paid_amount, status FROM invoices WHERE id=?').get(invoiceId) as
    | { total: number; paid_amount: number; status: string }
    | undefined;
  if (!inv || inv.status === 'void' || inv.status === 'draft') return;
  const outstanding = round2(inv.total - inv.paid_amount);
  let status = 'posted';
  if (Math.abs(outstanding) < 0.01) status = 'paid';
  else if (inv.paid_amount > 0.01) status = 'partial';
  db.prepare('UPDATE invoices SET status=? WHERE id=?').run(status, invoiceId);
}

export function voidInvoice(db: DB, ctx: Ctx, invoiceId: string, reason: string) {
  return tx(db, () => {
    const inv = db.prepare('SELECT * FROM invoices WHERE company_id=? AND id=?').get(ctx.companyId, invoiceId) as
      | { id: string; status: string; paid_amount: number; journal_entry_id: string | null; number: string; type: InvoiceType }
      | undefined;
    if (!inv) throw notFound('Hisob-faktura topilmadi');
    if (inv.status === 'void') throw conflict('Hisob-faktura allaqachon bekor qilingan', 'ALREADY_VOID');
    if (inv.status === 'draft') {
      db.prepare('DELETE FROM invoices WHERE id=?').run(inv.id);
      return { deleted: true };
    }
    if (inv.paid_amount > 0.005) {
      throw conflict('Hisob-fakturaga to‘lov biriktirilgan — avval to‘lovlarni bekor qiling', 'HAS_PAYMENTS');
    }
    const movements = db
      .prepare("SELECT * FROM stock_movements WHERE company_id=? AND ref_type='invoice' AND ref_id=?")
      .all(ctx.companyId, inv.id) as Array<{ product_id: string; warehouse_id: string; direction: number; qty: number; unit_cost: number }>;
    for (const m of movements) {
      recordMovement(db, ctx.companyId, {
        date: todayISO(),
        productId: m.product_id,
        warehouseId: m.warehouse_id,
        type: m.direction === 1 ? 'return_out' : 'return_in',
        qty: m.qty,
        unitCost: m.unit_cost,
        refType: 'invoice_void',
        refId: inv.id,
        description: `Bekor qilish ${inv.number}: ${reason}`,
        createdBy: ctx.userId,
      });
    }
    if (inv.journal_entry_id) {
      reverseEntry(db, ctx.companyId, inv.journal_entry_id, { reason, createdBy: ctx.userId });
    }
    db.prepare("UPDATE invoices SET status='void' WHERE id=?").run(inv.id);
    return { voided: true };
  });
}

export interface ReturnInput {
  invoiceId: string;
  date: string;
  warehouseId?: string;
  notes?: string;
  lines: Array<{ invoiceLineId: string; qty: number }>;
}

/** Sales / purchase return: a negative invoice that reverses revenue, VAT, debt and stock. */
export function createReturn(db: DB, ctx: Ctx, input: ReturnInput) {
  return tx(db, () => {
    const src = db.prepare('SELECT * FROM invoices WHERE company_id=? AND id=?').get(ctx.companyId, input.invoiceId) as
      | { id: string; type: InvoiceType; number: string; counterparty_id: string; status: string; is_return: number; warehouse_id: string | null; project_id: string | null }
      | undefined;
    if (!src) throw notFound('Hisob-faktura topilmadi');
    if (src.is_return) throw unprocessable('Qaytarish hujjatidan qaytarish yaratib bo‘lmaydi', 'RETURN_OF_RETURN');
    if (src.status === 'void' || src.status === 'draft') {
      throw unprocessable('Faqat qayd etilgan hisob-faktura bo‘yicha qaytarish mumkin', 'SOURCE_NOT_POSTED');
    }
    if (!isValidDate(input.date)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    assertPeriodOpen(db, ctx.companyId, input.date);

    const srcLines = db
      .prepare(
        `SELECT il.*, p.type AS product_type, p.name AS product_name
         FROM invoice_lines il JOIN products p ON p.id = il.product_id WHERE il.invoice_id=?`,
      )
      .all(src.id) as Array<{
      id: string; product_id: string; qty: number; unit: string | null; price: number; discount_pct: number;
      line_total: number; tax_rate: number; cost_amount: number; qty_returned: number; product_type: ProductRow['type']; product_name: string;
    }>;

    const warehouseId = input.warehouseId ?? src.warehouse_id ?? defaultWarehouseId(db, ctx.companyId);
    const cp = getCounterparty(db, ctx.companyId, src.type, src.counterparty_id);

    const retId = newId('inv');
    const number = nextNumber(db, ctx.companyId, 'return', input.date.slice(0, 4));
    const now = nowISO();

    interface RetLine {
      src: (typeof srcLines)[number]; qty: number; gross: number; lineTotal: number; taxAmount: number; total: number; cost: number;
    }
    const retLines: RetLine[] = [];
    for (const rl of input.lines) {
      const s = srcLines.find((x) => x.id === rl.invoiceLineId);
      if (!s) throw unprocessable('Qaytariladigan qator topilmadi', 'LINE_NOT_FOUND');
      const qty = Number(rl.qty);
      const remaining = round2(s.qty - s.qty_returned);
      if (!Number.isFinite(qty) || qty <= 0) throw unprocessable('Qaytariladigan miqdor 0 dan katta bo‘lishi kerak', 'INVALID_QTY');
      if (qty > remaining + 1e-6) {
        throw unprocessable(`“${s.product_name}”: qaytariladigan miqdor qolgan miqdordan (${remaining}) oshmasligi kerak`, 'QTY_EXCEEDS');
      }
      const gross = round2(qty * s.price);
      const lineTotal = round2(gross * (1 - s.discount_pct / 100));
      const taxAmount = round2((lineTotal * s.tax_rate) / 100);
      const unitCost = s.qty > 0 ? s.cost_amount / s.qty : 0;
      const cost = round2(unitCost * qty);
      retLines.push({ src: s, qty, gross, lineTotal, taxAmount, total: round2(lineTotal + taxAmount), cost });
    }
    if (!retLines.length) throw unprocessable('Kamida bitta qator tanlanishi kerak', 'NO_LINES');

    const subtotal = round2(-sum2(retLines.map((l) => l.gross)));
    const netTotal = round2(-sum2(retLines.map((l) => l.lineTotal)));
    const taxTotal = round2(-sum2(retLines.map((l) => l.taxAmount)));
    const total = round2(-sum2(retLines.map((l) => l.total)));

    db.prepare(
      `INSERT INTO invoices
        (id, company_id, type, number, counterparty_id, order_id, date, due_date, status, subtotal, discount_total,
         tax_total, total, paid_amount, cogs_total, is_return, source_invoice_id, warehouse_id, notes, project_id,
         created_by, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'draft', ?, ?, ?, ?, 0, 0, 1, ?, ?, ?, ?, ?, ?)`,
    ).run(
      retId, ctx.companyId, src.type, number, src.counterparty_id, input.date, input.date,
      subtotal, round2(subtotal - netTotal), taxTotal, total, src.id, warehouseId,
      input.notes ?? `Qaytarish: ${src.number}`, src.project_id, ctx.userId, now,
    );

    const lineStmt = db.prepare(
      `INSERT INTO invoice_lines
        (id, invoice_id, product_id, description, qty, unit, price, discount_pct, line_total, tax_rate, tax_amount,
         total, cost_amount, qty_returned, expense_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`,
    );
    for (const l of retLines) {
      lineStmt.run(
        newId('inl'), retId, l.src.product_id, `Qaytarish: ${src.number}`, l.qty, l.src.unit, l.src.price,
        l.src.discount_pct, round2(-l.lineTotal), l.src.tax_rate, round2(-l.taxAmount), round2(-l.total), l.cost,
      );
    }

    // Stock
    const costMap = new Map<string, number>();
    const invMap = new Map<string, number>();
    let cogsTotal = 0;
    for (const l of retLines) {
      const isStock = l.src.product_type !== 'service' && (src.type === 'sales' || l.cost > 0);
      if (!isStock || l.cost <= 0) continue;
      if (!warehouseId) throw unprocessable('Ombor ko‘rsatilmagan', 'NO_WAREHOUSE');
      recordMovement(db, ctx.companyId, {
        date: input.date,
        productId: l.src.product_id,
        warehouseId,
        type: src.type === 'sales' ? 'return_in' : 'return_out',
        qty: l.qty,
        unitCost: l.src.qty > 0 ? l.src.cost_amount / l.src.qty : 0,
        refType: 'invoice',
        refId: retId,
        description: `Qaytarish ${number} (${src.number})`,
        createdBy: ctx.userId,
      });
      cogsTotal = round2(cogsTotal + l.cost);
      const code = inventoryAccountCode(l.src.product_type)!;
      const cogsCode = cogsAccountCode(l.src.product_type);
      invMap.set(code, round2((invMap.get(code) ?? 0) + l.cost));
      costMap.set(cogsCode, round2((costMap.get(cogsCode) ?? 0) + l.cost));
    }

    const absTotal = round2(-total);
    const absTax = round2(-taxTotal);
    const jl: JournalLineInput[] = [];
    if (src.type === 'sales') {
      const revMap = new Map<string, number>();
      for (const l of retLines) {
        const code = revenueAccountCode(l.src.product_type);
        revMap.set(code, round2((revMap.get(code) ?? 0) + l.lineTotal));
      }
      for (const [code, amt] of revMap) jl.push({ accountCode: code, debit: amt, credit: 0, memo: `Qaytarish ${number}`, projectId: src.project_id });
      if (absTax > 0.005) jl.push({ accountCode: C.vat, debit: absTax, credit: 0, memo: `QQS qaytarish ${number}` });
      jl.push({ accountCode: C.receivable, debit: 0, credit: absTotal, memo: `Qaytarish ${number}`, counterpartyType: 'customer', counterpartyId: src.counterparty_id });
      for (const [code, amt] of invMap) jl.push({ accountCode: code, debit: amt, credit: 0, memo: `Omborga qaytarish ${number}` });
      for (const [code, amt] of costMap) jl.push({ accountCode: code, debit: 0, credit: amt, memo: `Tannarx qaytarish ${number}`, projectId: src.project_id });
    } else {
      jl.push({ accountCode: C.payable, debit: absTotal, credit: 0, memo: `Qaytarish ${number}`, counterpartyType: 'supplier', counterpartyId: src.counterparty_id });
      for (const [code, amt] of invMap) jl.push({ accountCode: code, debit: 0, credit: amt, memo: `Ta’minotchiga qaytarish ${number}` });
      if (absTax > 0.005) jl.push({ accountCode: C.vat, debit: 0, credit: absTax, memo: `QQS qaytarish ${number}` });
    }

    const entry = postEntry(db, ctx.companyId, {
      date: input.date,
      description: `${src.type === 'sales' ? 'Sotuv' : 'Xarid'} qaytarishi ${number} (${src.number}) — ${cp.name}`,
      sourceType: 'invoice',
      sourceId: retId,
      createdBy: ctx.userId,
      lines: jl,
    });
    db.prepare("UPDATE invoices SET status='posted', cogs_total=?, journal_entry_id=? WHERE id=?").run(cogsTotal, entry.id, retId);

    for (const l of retLines) {
      db.prepare('UPDATE invoice_lines SET qty_returned = qty_returned + ? WHERE id=?').run(l.qty, l.src.id);
    }

    return getInvoice(db, ctx.companyId, retId);
  });
}

export function getInvoice(db: DB, companyId: string, id: string) {
  const inv = db
    .prepare(
      `SELECT i.*, c.name AS counterparty_name, c.stir AS counterparty_stir, c.phone AS counterparty_phone,
              c.address AS counterparty_address, w.name AS warehouse_name, p.name AS project_name
       FROM invoices i
       JOIN customers c ON c.id = i.counterparty_id AND i.type='sales'
       LEFT JOIN warehouses w ON w.id = i.warehouse_id
       LEFT JOIN projects p ON p.id = i.project_id
       WHERE i.company_id=? AND i.id=?
       UNION ALL
       SELECT i.*, s.name AS counterparty_name, s.stir AS counterparty_stir, s.phone AS counterparty_phone,
              s.address AS counterparty_address, w.name AS warehouse_name, p.name AS project_name
       FROM invoices i
       JOIN suppliers s ON s.id = i.counterparty_id AND i.type='purchase'
       LEFT JOIN warehouses w ON w.id = i.warehouse_id
       LEFT JOIN projects p ON p.id = i.project_id
       WHERE i.company_id=? AND i.id=?`,
    )
    .get(companyId, id, companyId, id) as
    | (Row<'invoices'> & {
        counterparty_name: string;
        counterparty_stir: string | null;
        counterparty_phone: string | null;
        counterparty_address: string | null;
        warehouse_name: string | null;
        project_name: string | null;
      })
    | undefined;
  if (!inv) throw notFound('Hisob-faktura topilmadi');

  const lines = db
    .prepare(
      `SELECT il.*, p.name AS product_name, p.sku, p.type AS product_type
       FROM invoice_lines il JOIN products p ON p.id = il.product_id WHERE il.invoice_id=? ORDER BY il.rowid`,
    )
    .all(id) as Array<Row<'invoice_lines'> & { product_name: string; sku: string; product_type: string }>;

  const payments = db
    .prepare(
      `SELECT pa.amount, pay.id, pay.number, pay.date, pay.method, pay.reference, pay.status, ca.name AS cash_account_name
       FROM payment_allocations pa
       JOIN payments pay ON pay.id = pa.payment_id
       JOIN cash_accounts ca ON ca.id = pay.cash_account_id
       WHERE pa.invoice_id=? ORDER BY pay.date`,
    )
    .all(id) as Array<{
      amount: number;
      id: string;
      number: string;
      date: string;
      method: string | null;
      reference: string | null;
      status: string;
      cash_account_name: string;
    }>;

  const total = inv.total;
  const paid = inv.paid_amount;
  return {
    ...inv,
    outstanding: round2(total - paid),
    is_overdue:
      (inv.status === 'posted' || inv.status === 'partial') && inv.due_date < todayISO() && total - paid > 0.01,
    lines,
    payments,
  };
}

/** Outstanding balance of a customer / supplier from posted invoices. */
export function counterpartyBalance(db: DB, companyId: string, type: InvoiceType, counterpartyId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(total - paid_amount), 0) AS bal FROM invoices
       WHERE company_id=? AND type=? AND counterparty_id=? AND status IN ('posted','partial','paid')`,
    )
    .get(companyId, type, counterpartyId) as { bal: number };
  return round2(row.bal);
}

export { accountByCode };
