import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Row } from '@/lib/db/rows';
import type { Ctx, JournalLineInput, ProductRow } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { addDays, diffDays, isValidDate, nowISO, todayISO } from '@/lib/core/dates';
import { round2, sum2 } from '@/lib/core/money';
import { conflict, notFound, unprocessable } from '@/lib/core/errors';
import { accountBalance, accountByCode, assertPeriodOpen, nextNumber, postEntry } from '@/lib/accounting/engine';
import { ACCOUNT_CODES as C } from '@/lib/accounting/chart';
import { inventoryAccountCode, recordMovement, round4 } from './inventory';
import { getNumberSetting } from './settings';
import { PRODUCTION_STATUS_LABELS, STAGE_TEMPLATE } from '@/lib/labels';
export { PRODUCTION_STATUS_LABELS, STAGE_TEMPLATE };

export const STANDARD_MONTHLY_HOURS = 176;

export interface BomInput {
  productId: string;
  name: string;
  version?: string;
  outputQty?: number;
  standardLaborHours?: number;
  standardOverheadPerUnit?: number;
  lines: Array<{ materialId: string; qty: number; scrapPct?: number }>;
  notes?: string;
}

/**
 * Hourly cost of production labour derived from the latest payroll run
 * (gross salary + social tax of production departments). Falls back to the
 * configured standard rate when no payroll has been run yet.
 */
export function actualLaborRate(db: DB, companyId: string, asOf: string): { rate: number; source: 'payroll' | 'standard'; month: string | null } {
  const run = db
    .prepare("SELECT id, month FROM payroll_runs WHERE company_id=? AND period_end <= ? AND status IN ('posted','paid') ORDER BY period_end DESC LIMIT 1")
    .get(companyId, asOf) as { id: string; month: string } | undefined;
  if (run) {
    const pool = db
      .prepare(
        `SELECT COALESCE(SUM(ps.gross + ps.social_tax), 0) AS pool, COUNT(DISTINCT ps.employee_id) AS cnt
         FROM payslips ps
         JOIN employees e ON e.id = ps.employee_id
         JOIN departments d ON d.id = e.department_id
         JOIN accounts a ON a.id = d.cost_account_id
         WHERE ps.run_id=? AND ps.company_id=? AND a.code=?`,
      )
      .get(run.id, companyId, C.productionCost) as { pool: number; cnt: number };
    if (pool.pool > 0 && pool.cnt > 0) {
      return { rate: round2(pool.pool / (pool.cnt * STANDARD_MONTHLY_HOURS)), source: 'payroll', month: run.month };
    }
  }
  return { rate: getNumberSetting(db, companyId, 'labor_hour_rate', 30000), source: 'standard', month: null };
}

export function createBom(db: DB, ctx: Ctx, input: BomInput) {
  return tx(db, () => {
    const product = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, input.productId) as ProductRow | undefined;
    if (!product) throw notFound('Mahsulot topilmadi');
    if (product.type === 'service') throw unprocessable('Xizmat uchun retseptura tuzilmaydi', 'SERVICE_NO_BOM');
    if (!input.name?.trim()) throw unprocessable('Retseptura nomi kerak', 'NAME_REQUIRED');
    if (!input.lines?.length) throw unprocessable('Kamida bitta material kiritilishi kerak', 'NO_LINES');
    const outputQty = Number(input.outputQty ?? 1);
    if (!(outputQty > 0)) throw unprocessable('Chiqish miqdori 0 dan katta bo‘lishi kerak', 'INVALID_OUTPUT');

    const id = newId('bom');
    db.prepare(
      `INSERT INTO boms (id, company_id, product_id, name, version, output_qty, standard_labor_hours, standard_overhead_per_unit, is_active, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id, ctx.companyId, product.id, input.name.trim(), input.version ?? '1.0', outputQty,
      Number(input.standardLaborHours ?? 0), round2(Number(input.standardOverheadPerUnit ?? 0)), input.notes ?? null, nowISO(),
    );
    const stmt = db.prepare('INSERT INTO bom_lines (id, bom_id, material_id, qty, scrap_pct, unit) VALUES (?, ?, ?, ?, ?, ?)');
    for (const l of input.lines) {
      const mat = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, l.materialId) as ProductRow | undefined;
      if (!mat) throw unprocessable('Material topilmadi', 'MATERIAL_NOT_FOUND');
      if (mat.id === product.id) throw unprocessable('Mahsulot o‘ziga material bo‘la olmaydi', 'SELF_REFERENCE');
      if (!(Number(l.qty) > 0)) throw unprocessable('Material miqdori 0 dan katta bo‘lishi kerak', 'INVALID_QTY');
      stmt.run(newId('bml'), id, mat.id, Number(l.qty), Number(l.scrapPct ?? 0), mat.unit);
    }
    return getBom(db, ctx.companyId, id);
  });
}

export function getBom(db: DB, companyId: string, id: string) {
  const bom = db
    .prepare(
      `SELECT b.*, p.name AS product_name, p.sku, p.unit AS product_unit, p.cost_price AS product_cost
       FROM boms b JOIN products p ON p.id = b.product_id WHERE b.company_id=? AND b.id=?`,
    )
    .get(companyId, id) as
    | (Row<'boms'> & { product_name: string; sku: string; product_unit: string | null; product_cost: number })
    | undefined;
  if (!bom) throw notFound('Retseptura topilmadi');
  const lines = db
    .prepare(
      `SELECT bl.*, p.name AS material_name, p.sku AS material_sku, p.cost_price, p.type AS material_type
       FROM bom_lines bl JOIN products p ON p.id = bl.material_id WHERE bl.bom_id=? ORDER BY p.name`,
    )
    .all(id) as Array<Row<'bom_lines'> & { cost_price: number; material_name: string; material_sku: string }>;

  const outputQty = Number(bom.output_qty) || 1;
  const materialCostPerUnit = sum2(lines.map((l) => round2((l.qty * l.cost_price * (1 + l.scrap_pct / 100)) / outputQty)));
  const laborRate = getNumberSetting(db, companyId, 'labor_hour_rate', 30000);
  const laborCostPerUnit = round2((Number(bom.standard_labor_hours) * laborRate) / outputQty);
  const overheadPerUnit = round2(Number(bom.standard_overhead_per_unit));
  return {
    ...bom,
    lines,
    standard_cost: {
      material: materialCostPerUnit,
      labor: laborCostPerUnit,
      overhead: overheadPerUnit,
      total: round2(materialCostPerUnit + laborCostPerUnit + overheadPerUnit),
    },
  };
}

export interface ProductionOrderInput {
  productId: string;
  bomId?: string;
  qty: number;
  warehouseId: string;
  materialWarehouseId?: string;
  plannedStart: string;
  plannedEnd: string;
  shiftId?: string;
  priority?: string;
  notes?: string;
  projectId?: string;
}

export function createProductionOrder(db: DB, ctx: Ctx, input: ProductionOrderInput) {
  return tx(db, () => {
    const product = db.prepare('SELECT * FROM products WHERE company_id=? AND id=?').get(ctx.companyId, input.productId) as ProductRow | undefined;
    if (!product) throw notFound('Mahsulot topilmadi');
    if (product.type === 'service') throw unprocessable('Xizmat ishlab chiqarilmaydi', 'SERVICE_NO_PRODUCTION');
    const qty = Number(input.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw unprocessable('Miqdor 0 dan katta bo‘lishi kerak', 'INVALID_QTY');
    if (!isValidDate(input.plannedStart) || !isValidDate(input.plannedEnd) || input.plannedEnd < input.plannedStart) {
      throw unprocessable('Rejalashtirilgan sanalar noto‘g‘ri', 'INVALID_DATES');
    }
    const wh = db.prepare('SELECT id FROM warehouses WHERE company_id=? AND id=?').get(ctx.companyId, input.warehouseId);
    if (!wh) throw notFound('Ombor topilmadi');
    const matWh = input.materialWarehouseId
      ? input.materialWarehouseId
      : ((db.prepare("SELECT id FROM warehouses WHERE company_id=? AND is_active=1 AND type='raw' ORDER BY code LIMIT 1").get(ctx.companyId) as { id: string } | undefined)?.id ?? input.warehouseId);

    let bom: ReturnType<typeof getBom> | null = null;
    const bomId = input.bomId ?? (db.prepare('SELECT id FROM boms WHERE company_id=? AND product_id=? AND is_active=1 ORDER BY created_at DESC LIMIT 1').get(ctx.companyId, product.id) as { id: string } | undefined)?.id;
    if (bomId) bom = getBom(db, ctx.companyId, bomId);

    const stdMaterial = bom ? round2(bom.standard_cost.material * qty) : 0;
    const stdLabor = bom ? round2(bom.standard_cost.labor * qty) : 0;
    const stdOverhead = bom ? round2(bom.standard_cost.overhead * qty) : 0;

    const id = newId('prd');
    const number = nextNumber(db, ctx.companyId, 'production_order', input.plannedStart.slice(0, 4));
    db.prepare(
      `INSERT INTO production_orders
        (id, company_id, number, product_id, bom_id, warehouse_id, material_warehouse_id, qty, status, priority,
         planned_start, planned_end, shift_id, labor_hours, standard_material_cost, standard_labor_cost,
         standard_overhead_cost, standard_cost, notes, project_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, number, product.id, bomId ?? null, input.warehouseId, matWh, qty, input.priority ?? 'normal',
      input.plannedStart, input.plannedEnd, input.shiftId ?? null, stdMaterial, stdLabor, stdOverhead,
      round2(stdMaterial + stdLabor + stdOverhead), input.notes ?? null, input.projectId ?? null, ctx.userId, nowISO(),
    );

    if (bom) {
      const stmt = db.prepare(
        'INSERT INTO production_materials (id, order_id, material_id, warehouse_id, qty_required, qty_issued, unit_cost, amount) VALUES (?, ?, ?, ?, ?, 0, 0, 0)',
      );
      for (const l of bom.lines) {
        const required = round4(((l.qty * (1 + l.scrap_pct / 100)) / Number(bom.output_qty)) * qty);
        stmt.run(newId('pmt'), id, l.material_id, matWh, required);
      }
    }

    const days = Math.max(1, diffDays(input.plannedStart, input.plannedEnd) + 1);
    const stageStmt = db.prepare(
      'INSERT INTO production_stages (id, order_id, name, sequence, status, planned_start, planned_end) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    STAGE_TEMPLATE.forEach((name, i) => {
      const s = addDays(input.plannedStart, Math.floor((days - 1) * (i / STAGE_TEMPLATE.length)));
      const e = i === STAGE_TEMPLATE.length - 1 ? input.plannedEnd : addDays(input.plannedStart, Math.floor((days - 1) * ((i + 1) / STAGE_TEMPLATE.length)));
      stageStmt.run(newId('stg'), id, name, i + 1, 'pending', s, e);
    });

    return getProductionOrder(db, ctx.companyId, id);
  });
}

export function getProductionOrder(db: DB, companyId: string, id: string) {
  const order = db
    .prepare(
      `SELECT po.*, p.name AS product_name, p.sku, p.unit, w.name AS warehouse_name, mw.name AS material_warehouse_name,
              b.name AS bom_name, s.name AS shift_name, pr.name AS project_name
       FROM production_orders po
       JOIN products p ON p.id = po.product_id
       JOIN warehouses w ON w.id = po.warehouse_id
       LEFT JOIN warehouses mw ON mw.id = po.material_warehouse_id
       LEFT JOIN boms b ON b.id = po.bom_id
       LEFT JOIN shifts s ON s.id = po.shift_id
       LEFT JOIN projects pr ON pr.id = po.project_id
       WHERE po.company_id=? AND po.id=?`,
    )
    .get(companyId, id) as
    | (Row<'production_orders'> & {
        product_name: string;
        sku: string;
        unit: string | null;
        warehouse_name: string;
        material_warehouse_name: string | null;
        bom_name: string | null;
        shift_name: string | null;
        project_name: string | null;
      })
    | undefined;
  if (!order) throw notFound('Ish buyurtmasi topilmadi');
  const stages = db.prepare('SELECT * FROM production_stages WHERE order_id=? ORDER BY sequence').all(id);
  const materials = db
    .prepare(
      `SELECT pm.*, p.name AS material_name, p.sku, p.unit, p.type AS material_type
       FROM production_materials pm JOIN products p ON p.id = pm.material_id WHERE pm.order_id=? ORDER BY p.name`,
    )
    .all(id);
  const std = Number(order.standard_cost);
  const act = Number(order.actual_total_cost);
  return {
    ...order,
    stages,
    materials,
    cost_variance: round2(act - std),
    cost_variance_pct: std > 0 && act > 0 ? round2(((act - std) / std) * 100) : 0,
    progress: (stages as Array<{ status: string }>).filter((s) => s.status === 'done').length / Math.max(1, stages.length),
    is_delayed:
      order.status !== 'completed' && order.status !== 'cancelled' && String(order.planned_end) < todayISO(),
  };
}

export function startProductionOrder(db: DB, ctx: Ctx, orderId: string) {
  return tx(db, () => {
    const o = db.prepare('SELECT id, status, number FROM production_orders WHERE company_id=? AND id=?').get(ctx.companyId, orderId) as
      | { id: string; status: string; number: string }
      | undefined;
    if (!o) throw notFound('Ish buyurtmasi topilmadi');
    if (o.status !== 'planned') throw conflict('Faqat rejalashtirilgan buyurtmani boshlash mumkin', 'INVALID_STATUS');
    db.prepare("UPDATE production_orders SET status='in_progress', actual_start=?, updated_at=? WHERE id=?").run(todayISO(), nowISO(), o.id);
    db.prepare("UPDATE production_stages SET status='in_progress', started_at=? WHERE order_id=? AND sequence=1").run(nowISO(), o.id);
    return getProductionOrder(db, ctx.companyId, o.id);
  });
}

export function updateStage(db: DB, ctx: Ctx, orderId: string, stageId: string, status: string) {
  return tx(db, () => {
    if (!['pending', 'in_progress', 'done'].includes(status)) throw unprocessable('Holat noto‘g‘ri', 'INVALID_STATUS');
    const stage = db
      .prepare(
        `SELECT ps.* FROM production_stages ps JOIN production_orders po ON po.id = ps.order_id
         WHERE po.company_id=? AND ps.order_id=? AND ps.id=?`,
      )
      .get(ctx.companyId, orderId, stageId) as { id: string; sequence: number; status: string } | undefined;
    if (!stage) throw notFound('Bosqich topilmadi');
    db.prepare('UPDATE production_stages SET status=?, started_at=COALESCE(started_at, ?), completed_at=? WHERE id=?').run(
      status,
      status !== 'pending' ? nowISO() : null,
      status === 'done' ? nowISO() : null,
      stage.id,
    );
    if (status === 'done') {
      const next = db.prepare("SELECT id FROM production_stages WHERE order_id=? AND sequence=? AND status='pending'").get(orderId, stage.sequence + 1) as { id: string } | undefined;
      if (next) db.prepare("UPDATE production_stages SET status='in_progress', started_at=? WHERE id=?").run(nowISO(), next.id);
    }
    const o = db.prepare('SELECT status FROM production_orders WHERE id=?').get(orderId) as { status: string };
    if (o.status === 'planned') {
      db.prepare("UPDATE production_orders SET status='in_progress', actual_start=?, updated_at=? WHERE id=?").run(todayISO(), nowISO(), orderId);
    }
    return getProductionOrder(db, ctx.companyId, orderId);
  });
}

export function updateProductionOrder(db: DB, ctx: Ctx, orderId: string, input: { laborHours?: number; notes?: string; priority?: string; plannedStart?: string; plannedEnd?: string; shiftId?: string | null }) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(ctx.companyId, orderId) as Record<string, unknown> | undefined;
    if (!o) throw notFound('Ish buyurtmasi topilmadi');
    if (o.status === 'completed' || o.status === 'cancelled') throw conflict('Yakunlangan buyurtmani o‘zgartirib bo‘lmaydi', 'ORDER_LOCKED');
    const hours = input.laborHours !== undefined ? Number(input.laborHours) : Number(o.labor_hours);
    if (!Number.isFinite(hours) || hours < 0) throw unprocessable('Ish soatlari manfiy bo‘lmasligi kerak', 'INVALID_HOURS');
    const plannedStart = input.plannedStart ?? String(o.planned_start);
    const plannedEnd = input.plannedEnd ?? String(o.planned_end);
    if (!isValidDate(plannedStart) || !isValidDate(plannedEnd) || plannedEnd < plannedStart) {
      throw unprocessable('Rejalashtirilgan sanalar noto‘g‘ri', 'INVALID_DATES');
    }
    db.prepare(
      'UPDATE production_orders SET labor_hours=?, notes=?, priority=?, planned_start=?, planned_end=?, shift_id=?, updated_at=? WHERE id=?',
    ).run(
      hours, input.notes !== undefined ? input.notes : o.notes, input.priority ?? o.priority, plannedStart, plannedEnd,
      input.shiftId !== undefined ? input.shiftId : o.shift_id, nowISO(), orderId,
    );
    return getProductionOrder(db, ctx.companyId, orderId);
  });
}

export function issueMaterials(db: DB, ctx: Ctx, orderId: string, input?: { warehouseId?: string; lines?: Array<{ materialId: string; qty: number }>; date?: string }) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(ctx.companyId, orderId) as
      | { id: string; number: string; status: string; warehouse_id: string; material_warehouse_id: string | null }
      | undefined;
    if (!o) throw notFound('Ish buyurtmasi topilmadi');
    if (o.status === 'completed' || o.status === 'cancelled') throw conflict('Buyurtma yopilgan', 'ORDER_LOCKED');
    const date = input?.date ?? todayISO();
    if (!isValidDate(date)) throw unprocessable('Sana noto‘g‘ri formatda', 'INVALID_DATE');
    if (o.status === 'planned') {
      db.prepare("UPDATE production_orders SET status='in_progress', actual_start=?, updated_at=? WHERE id=?").run(date, nowISO(), o.id);
      db.prepare("UPDATE production_stages SET status='in_progress', started_at=? WHERE order_id=? AND sequence=1").run(nowISO(), o.id);
    }

    const mats = db.prepare('SELECT * FROM production_materials WHERE order_id=?').all(o.id) as Array<{
      id: string; material_id: string; qty_required: number; qty_issued: number; amount: number;
    }>;
    const toIssue = input?.lines?.length
      ? input.lines
      : mats.map((m) => ({ materialId: m.material_id, qty: round4(m.qty_required - m.qty_issued) })).filter((x) => x.qty > 1e-6);
    if (!toIssue.length) throw unprocessable('Chiqim qilinadigan xom ashyo qolmagan', 'NOTHING_TO_ISSUE');

    const warehouseId = input?.warehouseId ?? o.material_warehouse_id ?? o.warehouse_id;
    assertPeriodOpen(db, ctx.companyId, date);
    const byAcc = new Map<string, number>();
    let total = 0;

    for (const item of toIssue) {
      const mat = mats.find((m) => m.material_id === item.materialId);
      if (!mat) throw unprocessable('Retsepturadagi material topilmadi', 'MATERIAL_NOT_FOUND');
      const qty = Number(item.qty);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const product = db.prepare('SELECT * FROM products WHERE id=?').get(mat.material_id) as ProductRow;
      const mov = recordMovement(db, ctx.companyId, {
        date,
        productId: mat.material_id,
        warehouseId,
        type: 'production_issue',
        qty,
        refType: 'production',
        refId: o.id,
        description: `Ish buyurtmasi ${o.number}: xom ashyo sarfi`,
        createdBy: ctx.userId,
      });
      db.prepare(
        'UPDATE production_materials SET qty_issued = ROUND(qty_issued + ?, 4), unit_cost=?, amount = ROUND(amount + ?, 2), issued_at=?, movement_id=? WHERE id=?',
      ).run(qty, mov.unitCost, mov.amount, date, mov.id, mat.id);
      const code = inventoryAccountCode(product.type)!;
      byAcc.set(code, round2((byAcc.get(code) ?? 0) + mov.amount));
      total = round2(total + mov.amount);
    }
    if (total <= 0) throw unprocessable('Chiqim summasi 0', 'ZERO_ISSUE');

    const lines: JournalLineInput[] = [{ accountCode: C.productionCost, debit: total, credit: 0, memo: `Xom ashyo sarfi ${o.number}` }];
    for (const [code, amt] of byAcc) lines.push({ accountCode: code, debit: 0, credit: amt, memo: `Ishlab chiqarishga chiqim ${o.number}` });
    postEntry(db, ctx.companyId, {
      date,
      description: `Ish buyurtmasi ${o.number}: xom ashyo ishlab chiqarishga sarflandi`,
      sourceType: 'production',
      sourceId: o.id,
      createdBy: ctx.userId,
      lines,
    });

    const sum = db.prepare('SELECT COALESCE(SUM(amount), 0) AS a FROM production_materials WHERE order_id=?').get(o.id) as { a: number };
    db.prepare('UPDATE production_orders SET actual_material_cost=?, updated_at=? WHERE id=?').run(round2(sum.a), nowISO(), o.id);
    return getProductionOrder(db, ctx.companyId, o.id);
  });
}

export interface CompleteProductionInput {
  defectiveQty?: number;
  wasteQty?: number;
  warehouseId?: string;
  laborHours?: number;
  /** Completion date (defaults to today) — used for back-dated entries. */
  date?: string;
}

/**
 * Completes a production order.
 * Actual cost = issued materials + labour (hours × actual payroll rate) +
 * overhead (allocated from the real overhead pool 2510). The finished goods
 * are received into stock at the actual unit cost; defective units are
 * expensed to 2910.
 */
export function completeProductionOrder(db: DB, ctx: Ctx, orderId: string, input: CompleteProductionInput = {}) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(ctx.companyId, orderId) as
      | {
          id: string; number: string; status: string; qty: number; warehouse_id: string; product_id: string;
          labor_hours: number; standard_overhead_cost: number; project_id: string | null;
        }
      | undefined;
    if (!o) throw notFound('Ish buyurtmasi topilmadi');
    if (o.status !== 'in_progress') throw conflict('Ish buyurtmasi jarayonda bo‘lishi kerak', 'INVALID_STATUS');

    const mats = db.prepare('SELECT * FROM production_materials WHERE order_id=?').all(o.id) as Array<{ qty_required: number; qty_issued: number; amount: number }>;
    const notIssued = mats.filter((m) => m.qty_issued + 1e-6 < m.qty_required);
    if (notIssued.length) {
      throw unprocessable('Barcha xom ashyo to‘liq chiqim qilinmagan — avval “Xom ashyo chiqimi” amalini bajaring', 'MATERIALS_NOT_ISSUED');
    }

    const defective = Math.min(Math.max(Number(input.defectiveQty ?? 0), 0), o.qty);
    const waste = Math.max(Number(input.wasteQty ?? 0), 0);
    if (!Number.isFinite(defective) || !Number.isFinite(waste)) throw unprocessable('Miqdor noto‘g‘ri', 'INVALID_QTY');
    const good = round4(o.qty - defective);
    if (good <= 0) throw unprocessable('Yaroqli mahsulot miqdori 0 dan katta bo‘lishi kerak', 'NO_GOOD_OUTPUT');

    const hours = input.laborHours !== undefined ? Number(input.laborHours) : o.labor_hours;
    if (!Number.isFinite(hours) || hours < 0) throw unprocessable('Ish soatlari noto‘g‘ri', 'INVALID_HOURS');

    const date = input.date ?? todayISO();
    if (!isValidDate(date)) throw unprocessable('Sana noto‘g‘ri formatda', 'INVALID_DATE');
    assertPeriodOpen(db, ctx.companyId, date);

    const prodAcc = accountByCode(db, ctx.companyId, C.productionCost);
    const ohAcc = accountByCode(db, ctx.companyId, C.overhead);
    const fgAcc = accountByCode(db, ctx.companyId, C.finishedGoods);

    const materialCost = round2(sum2(mats.map((m) => m.amount)));
    const { rate } = actualLaborRate(db, ctx.companyId, date);
    let laborCost = round2(hours * rate);
    const ohPool = accountBalance(db, ctx.companyId, ohAcc.id, date);
    const overhead = round2(Math.min(o.standard_overhead_cost, Math.max(ohPool, 0)));
    const wip = round2(accountBalance(db, ctx.companyId, prodAcc.id, date) + overhead);
    const availableForLabor = round2(wip - materialCost);
    if (availableForLabor < -0.01) {
      throw unprocessable(
        `2010 hisobida yetarli mablag‘ yo‘q: xom ashyo tannarxi ${materialCost.toLocaleString('ru-RU')} so‘m, mavjud ${wip.toLocaleString('ru-RU')} so‘m`,
        'WIP_INSUFFICIENT',
      );
    }
    if (laborCost > availableForLabor) laborCost = Math.max(availableForLabor, 0);

    const total = round2(materialCost + laborCost + overhead);
    const unitCost = o.qty > 0 ? total / o.qty : 0;
    const defectiveCost = round2(unitCost * defective);
    const goodCost = round2(total - defectiveCost);

    const lines: Array<{ accountId?: string; accountCode?: string; debit: number; credit: number; memo: string }> = [];
    if (overhead > 0.005) {
      lines.push({ accountId: prodAcc.id, debit: overhead, credit: 0, memo: 'Umumiy ishlab chiqarish xarajatlarini taqsimlash' });
      lines.push({ accountId: ohAcc.id, debit: 0, credit: overhead, memo: `Ish buyurtmasi ${o.number}` });
    }
    lines.push({ accountId: fgAcc.id, debit: goodCost, credit: 0, memo: `Tayyor mahsulot ${o.number}` });
    if (defectiveCost > 0.005) lines.push({ accountCode: C.otherExpense, debit: defectiveCost, credit: 0, memo: `Brak ${o.number}` });
    lines.push({ accountId: prodAcc.id, debit: 0, credit: total, memo: `Ishlab chiqarish tannarxi ${o.number}` });

    postEntry(db, ctx.companyId, {
      date,
      description: `Ish buyurtmasi ${o.number} yakunlandi: ${good} dona tayyor mahsulot, tannarx ${total.toLocaleString('ru-RU')} so‘m`,
      sourceType: 'production',
      sourceId: o.id,
      createdBy: ctx.userId,
      lines,
    });

    if (good > 0) {
      recordMovement(db, ctx.companyId, {
        date,
        productId: o.product_id,
        warehouseId: input.warehouseId ?? o.warehouse_id,
        type: 'production_receipt',
        qty: good,
        unitCost: goodCost / good,
        refType: 'production',
        refId: o.id,
        description: `Ish buyurtmasi ${o.number} mahsuloti`,
        createdBy: ctx.userId,
      });
    }

    // When no other order is in progress, unallocated production costs are expensed
    allocateUnabsorbedProductionCosts(db, ctx, date, o.id);

    db.prepare(
      `UPDATE production_orders SET status='completed', actual_end=?, labor_hours=?, actual_material_cost=?, actual_labor_cost=?,
        actual_overhead_cost=?, actual_total_cost=?, good_qty=?, defective_qty=?, waste_qty=?, updated_at=? WHERE id=?`,
    ).run(date, hours, materialCost, laborCost, overhead, total, good, defective, waste, nowISO(), o.id);
    db.prepare("UPDATE production_stages SET status='done', completed_at=COALESCE(completed_at, ?) WHERE order_id=?").run(nowISO(), o.id);

    return getProductionOrder(db, ctx.companyId, o.id);
  });
}

/**
 * Period-end allocation: when no production order is in progress, the balances
 * left on 2010 (wip) and 2510 (overhead pool) are production costs that no
 * order absorbed — they are moved to the cost of goods sold (9110).
 * Returns the journal entry id, or null when nothing was allocated.
 */
export function allocateUnabsorbedProductionCosts(db: DB, ctx: Ctx, date: string, excludeOrderId?: string) {
  const others = excludeOrderId
    ? (db
        .prepare("SELECT COUNT(*) AS c FROM production_orders WHERE company_id=? AND status='in_progress' AND id != ?")
        .get(ctx.companyId, excludeOrderId) as { c: number })
    : (db
        .prepare("SELECT COUNT(*) AS c FROM production_orders WHERE company_id=? AND status='in_progress'")
        .get(ctx.companyId) as { c: number });
  if (others.c > 0) return null;

  const prodAcc = accountByCode(db, ctx.companyId, C.productionCost);
  const ohAcc = accountByCode(db, ctx.companyId, C.overhead);
  const remWip = round2(accountBalance(db, ctx.companyId, prodAcc.id, date));
  const remOh = round2(accountBalance(db, ctx.companyId, ohAcc.id, date));
  if (remWip <= 0.01 && remOh <= 0.01) return null;

  const lines: JournalLineInput[] = [
    { accountCode: C.cogsFinished, debit: round2(remWip + remOh), credit: 0, memo: 'Taqsimlanmagan ishlab chiqarish xarajatlari' },
  ];
  if (remWip > 0.01) lines.push({ accountId: prodAcc.id, debit: 0, credit: remWip, memo: 'Taqsimlanmagan mehnat va material xarajatlari' });
  if (remOh > 0.01) lines.push({ accountId: ohAcc.id, debit: 0, credit: remOh, memo: 'Taqsimlanmagan umumiy xarajatlar' });
  const entry = postEntry(db, ctx.companyId, {
    date,
    description: 'Taqsimlanmagan ishlab chiqarish xarajatlari tannarxga o‘tkazildi',
    sourceType: 'production',
    createdBy: ctx.userId,
    lines,
  });
  return entry.id;
}

export function cancelProductionOrder(db: DB, ctx: Ctx, orderId: string, reason: string) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(ctx.companyId, orderId) as
      | { id: string; status: string; number: string }
      | undefined;
    if (!o) throw notFound('Ish buyurtmasi topilmadi');
    if (o.status === 'completed' || o.status === 'cancelled') throw conflict('Buyurtma yopilgan', 'ORDER_LOCKED');
    const issued = db.prepare('SELECT COALESCE(SUM(qty_issued), 0) AS q FROM production_materials WHERE order_id=?').get(o.id) as { q: number };
    if (issued.q > 0) throw conflict('Xom ashyo chiqim qilingan — bekor qilib bo‘lmaydi. Buyurtmani yakunlang.', 'MATERIALS_ISSUED');
    db.prepare("UPDATE production_orders SET status='cancelled', notes=COALESCE(notes,'') || ?, updated_at=? WHERE id=?").run(` | Bekor qilindi: ${reason}`, nowISO(), o.id);
    return getProductionOrder(db, ctx.companyId, o.id);
  });
}

export function productionAnalytics(db: DB, companyId: string, from: string, to: string) {
  const orders = db
    .prepare(
      `SELECT po.*, p.name AS product_name, p.unit
       FROM production_orders po JOIN products p ON p.id = po.product_id
       WHERE po.company_id=? AND po.planned_start BETWEEN ? AND ?`,
    )
    .all(companyId, from, to) as Array<Record<string, unknown>>;

  const completed = orders.filter((o) => o.status === 'completed');
  const totalQty = completed.reduce((a, o) => a + Number(o.good_qty), 0);
  const totalDefective = completed.reduce((a, o) => a + Number(o.defective_qty), 0);
  const totalWaste = completed.reduce((a, o) => a + Number(o.waste_qty), 0);
  const stdTotal = completed.reduce((a, o) => a + Number(o.standard_cost), 0);
  const actTotal = completed.reduce((a, o) => a + Number(o.actual_total_cost), 0);
  const onTime = completed.filter((o) => String(o.actual_end) <= String(o.planned_end)).length;

  const byProduct = new Map<string, { name: string; qty: number; cost: number; std: number; defective: number }>();
  for (const o of completed) {
    const key = String(o.product_id);
    const cur = byProduct.get(key) ?? { name: String(o.product_name), qty: 0, cost: 0, std: 0, defective: 0 };
    cur.qty += Number(o.good_qty);
    cur.cost += Number(o.actual_total_cost);
    cur.std += Number(o.standard_cost);
    cur.defective += Number(o.defective_qty);
    byProduct.set(key, cur);
  }

  const byStatus = ['planned', 'in_progress', 'completed', 'cancelled'].map((status) => ({
    status,
    label: PRODUCTION_STATUS_LABELS[status],
    count: orders.filter((o) => o.status === status).length,
  }));

  return {
    from,
    to,
    orders: orders.length,
    completed: completed.length,
    inProgress: orders.filter((o) => o.status === 'in_progress').length,
    delayed: orders.filter((o) => o.status !== 'completed' && o.status !== 'cancelled' && String(o.planned_end) < todayISO()).length,
    totalQty: round2(totalQty),
    totalDefective: round2(totalDefective),
    totalWaste: round2(totalWaste),
    defectRate: totalQty + totalDefective > 0 ? round2((totalDefective / (totalQty + totalDefective)) * 100) : 0,
    onTimeRate: completed.length ? round2((onTime / completed.length) * 100) : 0,
    standardCost: round2(stdTotal),
    actualCost: round2(actTotal),
    costVariance: round2(actTotal - stdTotal),
    costVariancePct: stdTotal > 0 ? round2(((actTotal - stdTotal) / stdTotal) * 100) : 0,
    unitCost: totalQty > 0 ? round2(actTotal / totalQty) : 0,
    byProduct: [...byProduct.values()].map((p) => ({
      ...p,
      qty: round2(p.qty),
      cost: round2(p.cost),
      std: round2(p.std),
      defective: round2(p.defective),
      variance: round2(p.cost - p.std),
      unitCost: p.qty > 0 ? round2(p.cost / p.qty) : 0,
    })),
    byStatus,
  };
}
