/**
 * Read models of the warehouse page: warehouse cards, the movement history and
 * the files attached to warehouse documents. Everything is aggregated in SQL.
 */
import type { DB } from '@/lib/db';
import { addDays, todayISO } from '@/lib/core/dates';
import { listWarehouses } from '@/lib/services/catalog';
import { listWarehouseLocations } from '@/lib/services/inventory';

export interface WarehouseCardData {
  id: string;
  code: string;
  name: string;
  type: string;
  address: string | null;
  branchName: string | null;
  managerName: string | null;
  managerId: string | null;
  branchId: string | null;
  isActive: boolean;
  /** Stock at cost price. */
  value: number;
  skuCount: number;
  lowCount: number;
  locations: Array<{ id: string; code: string; name: string | null; productCount: number }>;
  occupiedLocations: number;
  /** Share of locations that hold stock; `null` when the warehouse has no locations. */
  occupancyPct: number | null;
  movements7d: number;
  lastMovementDate: string | null;
}

export function warehouseCards(db: DB, companyId: string): WarehouseCardData[] {
  const warehouses = listWarehouses(db, companyId);
  const locations = listWarehouseLocations(db, companyId);
  const since = addDays(todayISO(), -6);

  const stats = new Map<string, { value: number; skuCount: number; lowCount: number }>();
  const statRows = db
    .prepare(
      `SELECT sb.warehouse_id AS warehouse_id,
              ROUND(COALESCE(SUM(sb.qty * p.cost_price), 0), 2) AS value,
              COUNT(DISTINCT CASE WHEN sb.qty != 0 THEN sb.product_id END) AS sku_count,
              COUNT(DISTINCT CASE WHEN p.min_stock > 0 AND sb.qty < p.min_stock THEN sb.product_id END) AS low_count
       FROM stock_balances sb JOIN products p ON p.id = sb.product_id
       WHERE sb.company_id = ? GROUP BY sb.warehouse_id`,
    )
    .all(companyId) as Array<{ warehouse_id: string; value: number; sku_count: number; low_count: number }>;
  for (const r of statRows) stats.set(r.warehouse_id, { value: r.value, skuCount: r.sku_count, lowCount: r.low_count });

  const activity = new Map<string, { movements7d: number; lastDate: string | null }>();
  const activityRows = db
    .prepare(
      `SELECT w.id AS warehouse_id,
              (SELECT COUNT(*) FROM stock_movements m
                WHERE m.company_id = w.company_id AND (m.warehouse_id = w.id OR m.to_warehouse_id = w.id) AND m.date BETWEEN ? AND ?) AS movements_7d,
              (SELECT MAX(m.date) FROM stock_movements m
                WHERE m.company_id = w.company_id AND (m.warehouse_id = w.id OR m.to_warehouse_id = w.id)) AS last_date
       FROM warehouses w WHERE w.company_id = ?`,
    )
    .all(since, todayISO(), companyId) as Array<{ warehouse_id: string; movements_7d: number; last_date: string | null }>;
  for (const r of activityRows) activity.set(r.warehouse_id, { movements7d: r.movements_7d, lastDate: r.last_date });

  return warehouses.map((w) => {
    const own = locations.filter((l) => l.warehouse_id === w.id && l.is_active === 1);
    const occupied = own.filter((l) => l.product_count > 0).length;
    const stat = stats.get(w.id) ?? { value: 0, skuCount: 0, lowCount: 0 };
    const act = activity.get(w.id) ?? { movements7d: 0, lastDate: null };
    return {
      id: w.id,
      code: w.code,
      name: w.name,
      type: w.type,
      address: w.address,
      branchName: w.branch_name,
      managerName: w.manager_name,
      managerId: w.manager_employee_id,
      branchId: w.branch_id,
      isActive: w.is_active === 1,
      value: stat.value,
      skuCount: stat.skuCount,
      lowCount: stat.lowCount,
      locations: own.map((l) => ({ id: l.id, code: l.code, name: l.name, productCount: l.product_count })),
      occupiedLocations: occupied,
      occupancyPct: own.length > 0 ? Math.round((occupied / own.length) * 100) : null,
      movements7d: act.movements7d,
      lastMovementDate: act.lastDate,
    };
  });
}

export type HistoryKind = 'all' | 'in' | 'out' | 'transfer';

export interface StockHistoryRow {
  id: string;
  date: string;
  type: string;
  direction: number;
  qty: number;
  unit_cost: number;
  amount: number;
  balance_after: number | null;
  description: string | null;
  ref_type: string | null;
  ref_id: string | null;
  product_id: string;
  product_name: string;
  sku: string;
  unit: string;
  warehouse_id: string;
  warehouse_name: string;
  to_warehouse_name: string | null;
  location_code: string | null;
  operation_id: string | null;
  operation_number: string | null;
  operation_kind: string | null;
  counterparty_name: string | null;
  journal_number: string | null;
  created_by_name: string | null;
  created_at: string;
  document_count: number;
}

/** Movement history with filters and pagination. `total` is the number of matching rows. */
export function listStockHistory(
  db: DB,
  companyId: string,
  opts: { warehouseId?: string; kind?: HistoryKind; type?: string; from?: string; to?: string; search?: string; page?: number; pageSize?: number } = {},
): { rows: StockHistoryRow[]; total: number; page: number; pageSize: number } {
  const where = ['m.company_id = @companyId'];
  const params: Record<string, unknown> = { companyId };
  if (opts.warehouseId) {
    where.push('(m.warehouse_id = @warehouseId OR m.to_warehouse_id = @warehouseId)');
    params.warehouseId = opts.warehouseId;
  }
  if (opts.type) {
    where.push('m.type = @type');
    params.type = opts.type;
  }
  // a transfer is one document: only its outgoing leg is listed
  if (opts.kind === 'in') where.push("m.direction = 1 AND m.type != 'transfer_in'");
  else if (opts.kind === 'out') where.push("m.direction = -1 AND m.type != 'transfer_out'");
  else if (opts.kind === 'transfer') where.push("m.type = 'transfer_out'");
  if (opts.from) {
    where.push('m.date >= @from');
    params.from = opts.from;
  }
  if (opts.to) {
    where.push('m.date <= @to');
    params.to = opts.to;
  }
  if (opts.search) {
    where.push('(p.name LIKE @q OR p.sku LIKE @q OR m.description LIKE @q OR o.number LIKE @q)');
    params.q = `%${opts.search.trim()}%`;
  }
  const pageSize = Math.min(200, Math.max(1, opts.pageSize ?? 25));
  const page = Math.max(1, opts.page ?? 1);
  params.limit = pageSize;
  params.offset = (page - 1) * pageSize;

  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM stock_movements m
         JOIN products p ON p.id = m.product_id
         LEFT JOIN stock_operations o ON o.id = m.operation_id
         WHERE ${where.join(' AND ')}`,
      )
      .get(params) as { c: number }
  ).c;

  const rows = db
    .prepare(
      `SELECT m.id, m.date, m.type, m.direction, m.qty, m.unit_cost, m.amount, m.balance_after, m.description, m.ref_type, m.ref_id,
              m.product_id, p.name AS product_name, p.sku, p.unit,
              m.warehouse_id, w.name AS warehouse_name, tw.name AS to_warehouse_name, l.code AS location_code,
              m.operation_id, o.number AS operation_number, o.kind AS operation_kind,
              CASE WHEN o.counterparty_type = 'supplier' THEN s.name WHEN o.counterparty_type = 'customer' THEN c.name ELSE NULL END AS counterparty_name,
              j.number AS journal_number, u.full_name AS created_by_name, m.created_at,
              (SELECT COUNT(*) FROM stock_documents d WHERE d.company_id = m.company_id AND d.operation_id = m.operation_id) AS document_count
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN warehouses w ON w.id = m.warehouse_id
       LEFT JOIN warehouses tw ON tw.id = m.to_warehouse_id
       LEFT JOIN warehouse_locations l ON l.id = m.location_id
       LEFT JOIN stock_operations o ON o.id = m.operation_id
       LEFT JOIN suppliers s ON s.id = o.counterparty_id AND o.counterparty_type = 'supplier'
       LEFT JOIN customers c ON c.id = o.counterparty_id AND o.counterparty_type = 'customer'
       LEFT JOIN journal_entries j ON j.id = o.journal_entry_id
       LEFT JOIN users u ON u.id = m.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY m.date DESC, m.created_at DESC, m.id DESC
       LIMIT @limit OFFSET @offset`,
    )
    .all(params) as StockHistoryRow[];

  return { rows, total, page, pageSize };
}

export interface StockDocumentMeta {
  id: string;
  operation_id: string | null;
  count_id: string | null;
  kind: string;
  title: string | null;
  filename: string;
  mime_type: string;
  size: number;
  uploaded_at: string;
  uploaded_by_name: string | null;
}

/** File metadata (no blob) for the documents of the given operations. */
export function stockDocumentsFor(db: DB, companyId: string, operationIds: string[]): StockDocumentMeta[] {
  const ids = [...new Set(operationIds.filter(Boolean))];
  if (!ids.length) return [];
  return db
    .prepare(
      `SELECT d.id, d.operation_id, d.count_id, d.kind, d.title, d.filename, d.mime_type, d.size, d.uploaded_at, u.full_name AS uploaded_by_name
       FROM stock_documents d LEFT JOIN users u ON u.id = d.uploaded_by
       WHERE d.company_id = ? AND d.operation_id IN (${ids.map(() => '?').join(',')})
       ORDER BY d.uploaded_at`,
    )
    .all(companyId, ...ids) as StockDocumentMeta[];
}

export function stockDocumentsForCount(db: DB, companyId: string, countId: string): StockDocumentMeta[] {
  return db
    .prepare(
      `SELECT d.id, d.operation_id, d.count_id, d.kind, d.title, d.filename, d.mime_type, d.size, d.uploaded_at, u.full_name AS uploaded_by_name
       FROM stock_documents d LEFT JOIN users u ON u.id = d.uploaded_by
       WHERE d.company_id = ? AND d.count_id = ? ORDER BY d.uploaded_at`,
    )
    .all(companyId, countId) as StockDocumentMeta[];
}
