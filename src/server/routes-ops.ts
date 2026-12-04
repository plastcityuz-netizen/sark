/**
 * Operations routes: inventory, production, HR, taxes, assets, projects,
 * documents and approvals.
 */
import { NextResponse } from 'next/server';
import { badRequest, notFound } from '@/lib/core/errors';
import { todayISO, addDays, lastDayOfMonth } from '@/lib/core/dates';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';
import {
  addStockDocument, createManualMovement, createStockCount, createStockOperation, createStockTransfer,
  deleteStockDocument, getStockDocument, listWarehouseLocations, lowStockProducts, setBalanceLocation, stockFormula,
  transferStock,
} from '@/lib/services/inventory';
import {
  cancelProductionOrder, completeProductionOrder, createBom, createProductionOrder, getBom, getProductionOrder,
  issueMaterials, productionAnalytics, startProductionOrder, updateProductionOrder, updateStage,
} from '@/lib/services/production';
import {
  createLeave, createPayrollItem, createPayrollRun, decideLeave, employeeProfile, getPayrollRun, payPayroll,
  payrollSummary, upsertAttendance,
} from '@/lib/services/hr';
import { calculateTaxPeriods, markTaxFiled, payTax, taxCalendar, taxOverview } from '@/lib/services/taxes';
import { DEMO_TAX_NOTE } from '@/lib/services/tax-settings';
import {
  addMaintenance, assetReport, createAsset, disposeAsset, getAsset, runDepreciation, transferAsset,
} from '@/lib/services/assets';
import { createProject, projectDetail, projectFinancials, updateProject } from '@/lib/services/projects';
import { addAttachment, createDocument, getAttachment, getDocument, updateDocument } from '@/lib/services/documents';
import { cancelApproval, createApprovalRequest, decideApproval, getApproval } from '@/lib/services/approvals';
import { b, type RouteTable } from '@/lib/api/http';
import {
  assetHistory, attendanceSummary, listApprovals, listAssets, listAttendance, listBoms, listDocuments, listLeaves,
  listPayrollItems, listPayrollRuns, listProductionOrders, listProjects, listStockBalances, listStockCounts,
  listStockMovements, listTasks, listTaxPeriods, listTaxSettings, stockCountDetail, approvalHistory,
} from './queries';

const monthOf = (date: string) => date.slice(0, 7);

/** Lines of a receipt / dispatch: product, quantity, optional unit cost and storage location. */
const operationLines = (raw: unknown) =>
  (Array.isArray(raw) ? raw : []).map((l: Record<string, unknown>) => ({
    productId: b.str(l.productId),
    qty: b.num(l.qty),
    unitCost: l.unitCost === undefined || l.unitCost === '' || l.unitCost === null ? undefined : b.num(l.unitCost),
    locationId: b.str(l.locationId) || null,
  }));

export const opsRoutes: RouteTable = {
  /* ───────────── Inventory ───────────── */
  'GET /stock': {
    permission: 'inventory.view',
    handler: ({ db, ctx, query }) => ({
      balances: listStockBalances(db, ctx.companyId, {
        warehouseId: query.get('warehouseId') || undefined, search: query.get('q') || undefined,
        lowOnly: query.get('low') === '1', type: query.get('type') || undefined,
      }),
      formula: stockFormula(db, ctx.companyId),
    }),
  },
  'GET /stock/movements': {
    permission: 'inventory.view',
    handler: ({ db, ctx, query }) =>
      listStockMovements(db, ctx.companyId, {
        productId: query.get('productId') || undefined, warehouseId: query.get('warehouseId') || undefined,
        type: query.get('type') || undefined, from: query.get('from') || undefined, to: query.get('to') || undefined,
        limit: Number(query.get('limit')) || 300,
      }),
  },
  'POST /stock/movements': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createManualMovement(db, ctx, {
        date: b.str(body.date, todayISO()), productId: b.str(body.productId), warehouseId: b.str(body.warehouseId),
        type: (b.str(body.type, 'receipt') as 'receipt'), qty: b.num(body.qty),
        direction: body.direction === -1 || body.direction === '-1' ? -1 : body.direction === 1 ? 1 : undefined,
        unitCost: body.unitCost === undefined || body.unitCost === '' ? undefined : b.num(body.unitCost),
        description: b.str(body.description) || undefined, offsetAccountCode: b.str(body.offsetAccountCode) || undefined,
      }),
  },
  'POST /stock/transfer': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      transferStock(db, ctx, {
        date: b.str(body.date, todayISO()), productId: b.str(body.productId), fromWarehouseId: b.str(body.fromWarehouseId),
        toWarehouseId: b.str(body.toWarehouseId), qty: b.num(body.qty), description: b.str(body.description) || undefined,
      }),
  },
  'GET /stock/counts': {
    permission: 'inventory.view',
    handler: ({ db, ctx }) => listStockCounts(db, ctx.companyId),
  },
  'GET /stock/counts/:id': {
    permission: 'inventory.view',
    handler: ({ db, ctx, params }) => {
      const count = stockCountDetail(db, ctx.companyId, params.id);
      if (!count) throw notFound('Inventarizatsiya topilmadi');
      return count;
    },
  },
  'POST /stock/counts': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createStockCount(db, ctx, {
        warehouseId: b.str(body.warehouseId), date: b.str(body.date, todayISO()), notes: b.str(body.notes) || undefined,
        lines: (Array.isArray(body.lines) ? body.lines : []).map((l: Record<string, unknown>) => ({ productId: b.str(l.productId), countedQty: b.num(l.countedQty) })),
      }),
  },
  'GET /stock/low': {
    permission: 'inventory.view',
    handler: ({ db, ctx }) => lowStockProducts(db, ctx.companyId),
  },
  'GET /stock/locations': {
    permission: 'inventory.view',
    handler: ({ db, ctx, query }) => listWarehouseLocations(db, ctx.companyId, query.get('warehouseId') || undefined),
  },
  'PATCH /stock/balances/location': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      setBalanceLocation(db, ctx, {
        warehouseId: b.str(body.warehouseId),
        productId: b.str(body.productId),
        locationId: b.str(body.locationId) || null,
      }),
  },
  /* Numbered warehouse documents: receipt (kirim), dispatch (chiqim), transfer */
  'POST /stock/receipts': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createStockOperation(db, ctx, {
        kind: 'receipt', date: b.str(body.date, todayISO()), warehouseId: b.str(body.warehouseId),
        counterpartyId: b.str(body.counterpartyId) || null, offsetAccountCode: b.str(body.offsetAccountCode) || undefined,
        description: b.str(body.description) || undefined, lines: operationLines(body.lines),
      }),
  },
  'POST /stock/dispatches': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createStockOperation(db, ctx, {
        kind: 'dispatch', date: b.str(body.date, todayISO()), warehouseId: b.str(body.warehouseId),
        counterpartyId: b.str(body.counterpartyId) || null, offsetAccountCode: b.str(body.offsetAccountCode) || undefined,
        description: b.str(body.description) || undefined, lines: operationLines(body.lines),
      }),
  },
  'POST /stock/transfers': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createStockTransfer(db, ctx, {
        date: b.str(body.date, todayISO()), fromWarehouseId: b.str(body.fromWarehouseId), toWarehouseId: b.str(body.toWarehouseId),
        description: b.str(body.description) || undefined,
        lines: (Array.isArray(body.lines) ? body.lines : []).map((l: Record<string, unknown>) => ({
          productId: b.str(l.productId), qty: b.num(l.qty), toLocationId: b.str(l.toLocationId) || null,
        })),
      }),
  },
  'POST /stock/operations/:id/documents': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params, body }) =>
      addStockDocument(db, ctx, {
        operationId: params.id, kind: b.str(body.kind, 'document'), title: b.str(body.title) || null,
        filename: b.str(body.filename, 'fayl'), mimeType: b.str(body.mimeType, 'application/octet-stream'),
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
      }),
  },
  'POST /stock/counts/:id/documents': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params, body }) =>
      addStockDocument(db, ctx, {
        countId: params.id, kind: b.str(body.kind, 'document'), title: b.str(body.title) || null,
        filename: b.str(body.filename, 'fayl'), mimeType: b.str(body.mimeType, 'application/octet-stream'),
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
      }),
  },
  'GET /stock/documents/:id': {
    permission: 'inventory.view',
    handler: ({ db, ctx, params }) => {
      const file = getStockDocument(db, ctx.companyId, params.id);
      return new NextResponse(new Uint8Array(file.data), {
        headers: {
          'Content-Type': file.mime_type,
          'Content-Length': String(file.size),
          'Content-Disposition': `inline; filename="${encodeURIComponent(file.filename)}"`,
          'Cache-Control': 'private, max-age=31536000, immutable',
        },
      });
    },
  },
  'DELETE /stock/documents/:id': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params }) => deleteStockDocument(db, ctx, params.id),
  },

  /* ───────────── Production ───────────── */
  'GET /boms': {
    permission: 'production.view',
    handler: ({ db, ctx }) => listBoms(db, ctx.companyId),
  },
  'GET /boms/:id': {
    permission: 'production.view',
    handler: ({ db, ctx, params }) => getBom(db, ctx.companyId, params.id),
  },
  'POST /boms': {
    permission: 'production.manage',
    handler: ({ db, ctx, body }) =>
      createBom(db, ctx, {
        productId: b.str(body.productId), name: b.str(body.name), version: b.str(body.version) || undefined,
        outputQty: b.num(body.outputQty, 1), standardLaborHours: b.num(body.standardLaborHours),
        standardOverheadPerUnit: b.num(body.standardOverheadPerUnit), notes: b.str(body.notes) || undefined,
        lines: (Array.isArray(body.lines) ? body.lines : []).map((l: Record<string, unknown>) => ({ materialId: b.str(l.materialId), qty: b.num(l.qty), scrapPct: b.num(l.scrapPct) })),
      }),
  },
  'GET /production-orders': {
    permission: 'production.view',
    handler: ({ db, ctx, query }) =>
      listProductionOrders(db, ctx.companyId, {
        status: query.get('status') || undefined, from: query.get('from') || undefined, to: query.get('to') || undefined,
        search: query.get('q') || undefined,
      }),
  },
  'GET /production-orders/:id': {
    permission: 'production.view',
    handler: ({ db, ctx, params }) => getProductionOrder(db, ctx.companyId, params.id),
  },
  'POST /production-orders': {
    permission: 'production.manage',
    handler: ({ db, ctx, body }) =>
      createProductionOrder(db, ctx, {
        productId: b.str(body.productId), bomId: b.str(body.bomId) || undefined, qty: b.num(body.qty),
        warehouseId: b.str(body.warehouseId), materialWarehouseId: b.str(body.materialWarehouseId) || undefined,
        plannedStart: b.str(body.plannedStart, todayISO()), plannedEnd: b.str(body.plannedEnd, addDays(todayISO(), 7)),
        shiftId: b.str(body.shiftId) || undefined, priority: b.str(body.priority, 'normal'), notes: b.str(body.notes) || undefined,
        projectId: b.str(body.projectId) || undefined,
      }),
  },
  'PATCH /production-orders/:id': {
    permission: 'production.manage',
    handler: ({ db, ctx, params, body }) =>
      updateProductionOrder(db, ctx, params.id, {
        laborHours: body.laborHours === undefined ? undefined : b.num(body.laborHours),
        notes: body.notes === undefined ? undefined : b.str(body.notes),
        priority: body.priority === undefined ? undefined : b.str(body.priority),
        plannedStart: body.plannedStart === undefined ? undefined : b.str(body.plannedStart),
        plannedEnd: body.plannedEnd === undefined ? undefined : b.str(body.plannedEnd),
      }),
  },
  'POST /production-orders/:id/start': {
    permission: 'production.manage',
    handler: ({ db, ctx, params }) => startProductionOrder(db, ctx, params.id),
  },
  'POST /production-orders/:id/issue': {
    permission: 'production.manage',
    handler: ({ db, ctx, params, body }) =>
      issueMaterials(db, ctx, params.id, {
        warehouseId: b.str(body.warehouseId) || undefined,
        date: b.str(body.date) || undefined,
        lines: Array.isArray(body.lines)
          ? body.lines.map((l: Record<string, unknown>) => ({ materialId: b.str(l.materialId), qty: b.num(l.qty) }))
          : undefined,
      }),
  },
  'POST /production-orders/:id/stages': {
    permission: 'production.manage',
    handler: ({ db, ctx, params, body }) => updateStage(db, ctx, params.id, b.str(body.stageId), b.str(body.status, 'done')),
  },
  'POST /production-orders/:id/complete': {
    permission: 'production.manage',
    handler: ({ db, ctx, params, body }) =>
      completeProductionOrder(db, ctx, params.id, {
        defectiveQty: b.num(body.defectiveQty), wasteQty: b.num(body.wasteQty),
        warehouseId: b.str(body.warehouseId) || undefined,
        laborHours: body.laborHours === undefined || body.laborHours === '' ? undefined : b.num(body.laborHours),
        date: b.str(body.date) || undefined,
      }),
  },
  'POST /production-orders/:id/cancel': {
    permission: 'production.manage',
    handler: ({ db, ctx, params, body }) => cancelProductionOrder(db, ctx, params.id, b.str(body.reason, 'Bekor qilindi')),
  },
  'GET /production/analytics': {
    permission: 'production.view',
    handler: ({ db, ctx, query }) =>
      productionAnalytics(db, ctx.companyId, query.get('from') || `${todayISO().slice(0, 7)}-01`, query.get('to') || todayISO()),
  },

  /* ───────────── HR ───────────── */
  'GET /payroll-runs': {
    permission: 'payroll.view',
    handler: ({ db, ctx }) => listPayrollRuns(db, ctx.companyId),
  },
  'GET /payroll-runs/:id': {
    permission: 'payroll.view',
    handler: ({ db, ctx, params }) => getPayrollRun(db, ctx.companyId, params.id),
  },
  'POST /payroll-runs': {
    permission: 'payroll.manage',
    handler: ({ db, ctx, body }) => createPayrollRun(db, ctx, b.str(body.month, monthOf(todayISO()))),
  },
  'POST /payroll-runs/:id/pay': {
    permission: 'payroll.manage',
    handler: ({ db, ctx, params, body }) => payPayroll(db, ctx, params.id, { cashAccountId: b.str(body.cashAccountId), date: b.str(body.date, todayISO()) }),
  },
  'GET /payroll-items': {
    permission: 'payroll.view',
    handler: ({ db, ctx, query }) => listPayrollItems(db, ctx.companyId, query.get('month') || undefined),
  },
  'POST /payroll-items': {
    permission: 'payroll.manage',
    handler: ({ db, ctx, body }) =>
      createPayrollItem(db, ctx, {
        employeeId: b.str(body.employeeId), type: (b.str(body.type, 'bonus') as 'bonus'), amount: b.num(body.amount),
        month: b.str(body.month, monthOf(todayISO())), date: b.str(body.date) || undefined,
        description: b.str(body.description) || undefined, cashAccountId: b.str(body.cashAccountId) || undefined,
      }),
  },
  'GET /hr/summary': {
    permission: 'payroll.view',
    handler: ({ db, ctx, query }) => payrollSummary(db, ctx.companyId, query.get('from') || `${todayISO().slice(0, 7)}-01`, query.get('to') || lastDayOfMonth(todayISO())),
  },
  'GET /employees/:id/profile': {
    permission: 'hr.view',
    handler: ({ db, ctx, params }) => employeeProfile(db, ctx.companyId, params.id),
  },
  'GET /attendance': {
    permission: 'hr.view',
    handler: ({ db, ctx, query }) => {
      const from = query.get('from') || `${todayISO().slice(0, 7)}-01`;
      const to = query.get('to') || todayISO();
      return {
        from, to,
        records: listAttendance(db, ctx.companyId, from, to, query.get('employeeId') || undefined),
        summary: attendanceSummary(db, ctx.companyId, from, to),
      };
    },
  },
  'POST /attendance': {
    permission: 'hr.manage',
    handler: ({ db, ctx, body }) =>
      upsertAttendance(
        db, ctx,
        (Array.isArray(body.rows) ? body.rows : [body]).map((r: Record<string, unknown>) => ({
          employeeId: b.str(r.employeeId), date: b.str(r.date, todayISO()), status: b.str(r.status, 'present'),
          checkIn: b.str(r.checkIn) || null, checkOut: b.str(r.checkOut) || null, hours: b.num(r.hours, 8),
          overtimeHours: b.num(r.overtimeHours), notes: b.str(r.notes) || undefined,
        })),
      ),
  },
  'GET /leaves': {
    permission: 'hr.view',
    handler: ({ db, info, ctx, query }) =>
      listLeaves(db, ctx.companyId, {
        status: query.get('status') || undefined,
        employeeId: query.get('mine') === '1' ? (info.employeeId ?? '__none__') : query.get('employeeId') || undefined,
      }),
  },
  'POST /leaves': {
    permission: 'hr.view',
    handler: ({ db, info, ctx, body }) =>
      createLeave(db, ctx, {
        employeeId: b.str(body.employeeId) || (info.employeeId ?? ''), type: b.str(body.type, 'annual'),
        startDate: b.str(body.startDate, todayISO()), endDate: b.str(body.endDate, todayISO()), reason: b.str(body.reason) || undefined,
      }),
  },
  'POST /leaves/:id/decide': {
    permission: 'hr.manage',
    handler: ({ db, ctx, params, body }) => decideLeave(db, ctx, params.id, b.str(body.decision) === 'rejected' ? 'rejected' : 'approved', b.str(body.note) || undefined),
  },

  /* ───────────── Taxes ───────────── */
  'GET /taxes/overview': {
    permission: 'taxes.view',
    handler: ({ db, ctx, query }) => ({
      overview: taxOverview(db, ctx.companyId, query.get('asOf') || todayISO()),
      periods: listTaxPeriods(db, ctx.companyId, { from: query.get('from') || undefined, to: query.get('to') || undefined, status: query.get('status') || undefined }),
      settings: listTaxSettings(db, ctx.companyId),
      note: DEMO_TAX_NOTE,
    }),
  },
  'GET /taxes/calendar': {
    permission: 'taxes.view',
    handler: ({ db, ctx, query }) => taxCalendar(db, ctx.companyId, query.get('from') || todayISO(), query.get('to') || addDays(todayISO(), 90)),
  },
  'POST /taxes/calculate': {
    permission: 'taxes.manage',
    handler: ({ db, ctx, body }) => calculateTaxPeriods(db, ctx, b.str(body.month, monthOf(todayISO()))),
  },
  'POST /taxes/pay': {
    permission: 'taxes.manage',
    handler: ({ db, ctx, body }) =>
      payTax(db, ctx, { taxPeriodId: b.str(body.taxPeriodId), cashAccountId: b.str(body.cashAccountId), date: b.str(body.date, todayISO()), amount: body.amount ? b.num(body.amount) : undefined }),
  },
  'POST /taxes/:id/file': {
    permission: 'taxes.manage',
    handler: ({ db, ctx, params }) => markTaxFiled(db, ctx, params.id),
  },
  'PUT /taxes/settings': {
    permission: 'taxes.manage',
    handler: ({ db, ctx, body }) => {
      const id = b.str(body.id);
      if (!id) throw badRequest('Soliq sozlamasi topilmadi', 'ID_REQUIRED');
      const rate = b.num(body.rate);
      if (!(rate >= 0 && rate <= 100)) throw badRequest('Stavka 0–100% oralig‘ida bo‘lishi kerak', 'INVALID_RATE');
      db.prepare('UPDATE tax_settings SET rate=?, deadline_day=?, is_verified=?, source_note=? WHERE id=? AND company_id=?').run(
        rate, b.num(body.deadlineDay, 20), b.bool(body.isVerified) ? 1 : 0, b.str(body.sourceNote) || null, id, ctx.companyId,
      );
      return listTaxSettings(db, ctx.companyId);
    },
  },

  /* ───────────── Assets ───────────── */
  'GET /assets': {
    permission: 'assets.view',
    handler: ({ db, ctx, query }) => ({
      assets: listAssets(db, ctx.companyId, { status: query.get('status') || undefined, category: query.get('category') || undefined, search: query.get('q') || undefined }),
      report: assetReport(db, ctx.companyId),
    }),
  },
  'GET /assets/:id': {
    permission: 'assets.view',
    handler: ({ db, ctx, params }) => ({ asset: getAsset(db, ctx.companyId, params.id), ...assetHistory(db, ctx.companyId, params.id) }),
  },
  'POST /assets': {
    permission: 'assets.manage',
    handler: ({ db, ctx, body }) =>
      createAsset(db, ctx, {
        name: b.str(body.name), category: b.str(body.category, 'equipment'), acquisitionDate: b.str(body.acquisitionDate, todayISO()),
        purchaseValue: b.num(body.purchaseValue), salvageValue: b.num(body.salvageValue), usefulLifeMonths: b.num(body.usefulLifeMonths, 60),
        location: b.str(body.location) || undefined, responsibleEmployeeId: b.str(body.responsibleEmployeeId) || undefined,
        offsetAccountCode: b.str(body.offsetAccountCode) || undefined, notes: b.str(body.notes) || undefined,
      }),
  },
  'POST /assets/depreciate': {
    permission: 'assets.manage',
    handler: ({ db, ctx, body }) => runDepreciation(db, ctx, b.str(body.month, monthOf(todayISO()))),
  },
  'POST /assets/:id/maintenance': {
    permission: 'assets.manage',
    handler: ({ db, ctx, params, body }) =>
      addMaintenance(db, ctx, params.id, {
        date: b.str(body.date, todayISO()), type: b.str(body.type, 'service'), description: b.str(body.description) || undefined,
        cost: b.num(body.cost), vendor: b.str(body.vendor) || undefined, nextDate: b.str(body.nextDate) || undefined,
        offsetAccountCode: b.str(body.offsetAccountCode) || undefined,
      }),
  },
  'POST /assets/:id/transfer': {
    permission: 'assets.manage',
    handler: ({ db, ctx, params, body }) =>
      transferAsset(db, ctx, params.id, { date: b.str(body.date, todayISO()), toLocation: b.str(body.toLocation) || undefined, toEmployeeId: b.str(body.toEmployeeId) || undefined, note: b.str(body.note) || undefined }),
  },
  'POST /assets/:id/dispose': {
    permission: 'assets.manage',
    handler: ({ db, ctx, params, body }) =>
      disposeAsset(db, ctx, params.id, { date: b.str(body.date, todayISO()), amount: b.num(body.amount), reason: b.str(body.reason) || undefined, cashAccountId: b.str(body.cashAccountId) || undefined }),
  },

  /* ───────────── Projects ───────────── */
  'GET /projects': {
    permission: 'projects.view',
    handler: ({ db, ctx }) => ({ projects: listProjects(db, ctx.companyId), tasks: listTasks(db, ctx.companyId) }),
  },
  'GET /projects/:id': {
    permission: 'projects.view',
    handler: ({ db, ctx, params }) => ({ ...projectDetail(db, ctx.companyId, params.id), financials: projectFinancials(db, ctx.companyId, params.id), tasks: listTasks(db, ctx.companyId, params.id) }),
  },
  'POST /projects': {
    permission: 'projects.manage',
    handler: ({ db, ctx, body }) =>
      createProject(db, ctx, {
        name: b.str(body.name), customerId: b.str(body.customerId) || null, managerId: b.str(body.managerId) || null,
        startDate: b.str(body.startDate, todayISO()), endDate: b.str(body.endDate) || null, budget: b.num(body.budget),
        status: b.str(body.status, 'active'), description: b.str(body.description) || undefined,
      }),
  },
  'PATCH /projects/:id': {
    permission: 'projects.manage',
    handler: ({ db, ctx, params, body }) => updateProject(db, ctx, params.id, body),
  },
  'POST /projects/:id/tasks': {
    permission: 'projects.manage',
    handler: ({ db, ctx, params, body }) => {
      const id = newId('tsk');
      db.prepare(
        'INSERT INTO tasks (id, company_id, project_id, title, description, assignee_id, due_date, status, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(id, ctx.companyId, params.id, b.str(body.title), b.str(body.description) || null, b.str(body.assigneeId) || null, b.str(body.dueDate) || null, b.str(body.status, 'todo'), b.str(body.priority, 'medium'), nowISO());
      return listTasks(db, ctx.companyId, params.id);
    },
  },
  'PATCH /tasks/:id': {
    permission: 'projects.manage',
    handler: ({ db, ctx, params, body }) => {
      const task = db.prepare('SELECT id, project_id FROM tasks WHERE id=? AND company_id=?').get(params.id, ctx.companyId) as { id: string; project_id: string } | undefined;
      if (!task) throw notFound('Vazifa topilmadi');
      db.prepare('UPDATE tasks SET status=COALESCE(?, status), priority=COALESCE(?, priority), completed_at=? WHERE id=? AND company_id=?').run(
        b.str(body.status) || null, b.str(body.priority) || null, b.str(body.status) === 'done' ? nowISO() : null, params.id, ctx.companyId,
      );
      return listTasks(db, ctx.companyId, task.project_id);
    },
  },

  /* ───────────── Documents ───────────── */
  'GET /documents': {
    permission: 'documents.view',
    handler: ({ db, ctx, query }) =>
      listDocuments(db, ctx.companyId, { category: query.get('category') || undefined, status: query.get('status') || undefined, search: query.get('q') || undefined }),
  },
  'GET /documents/:id': {
    permission: 'documents.view',
    handler: ({ db, ctx, params }) => getDocument(db, ctx.companyId, params.id),
  },
  'POST /documents': {
    permission: 'documents.manage',
    handler: ({ db, ctx, body }) =>
      createDocument(db, ctx, {
        title: b.str(body.title), category: b.str(body.category, 'other'), status: b.str(body.status, 'draft'), docDate: b.str(body.docDate, todayISO()),
        counterpartyType: b.str(body.counterpartyType) || null, counterpartyId: b.str(body.counterpartyId) || null,
        relatedType: b.str(body.relatedType) || null, relatedId: b.str(body.relatedId) || null,
        content: b.str(body.content) || undefined, tags: b.str(body.tags) || undefined,
      }),
  },
  'PATCH /documents/:id': {
    permission: 'documents.manage',
    handler: ({ db, ctx, params, body }) => updateDocument(db, ctx, params.id, body),
  },
  'POST /documents/:id/attachments': {
    permission: 'documents.manage',
    handler: ({ db, ctx, params, body }) =>
      addAttachment(db, ctx, { documentId: params.id, filename: b.str(body.filename, 'fayl'), mimeType: b.str(body.mimeType, 'application/octet-stream'), dataBase64: b.str(body.dataBase64) }),
  },
  'GET /attachments/:id': {
    permission: 'documents.view',
    handler: ({ db, ctx, params }) => {
      const att = getAttachment(db, ctx.companyId, params.id);
      const data = att.data as unknown as Buffer;
      return new Response(new Uint8Array(data), {
        headers: { 'Content-Type': String(att.mime_type), 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(String(att.filename))}` },
      });
    },
  },

  /* ───────────── Approvals ───────────── */
  'GET /approvals': {
    permission: 'approvals.view',
    handler: ({ db, ctx, query }) => listApprovals(db, ctx.companyId, { status: query.get('status') || undefined, type: query.get('type') || undefined }),
  },
  'GET /approvals/:id': {
    permission: 'approvals.view',
    handler: ({ db, ctx, params }) => ({ ...getApproval(db, ctx.companyId, params.id), history: approvalHistory(db, params.id) }),
  },
  'POST /approvals': {
    permission: 'approvals.request',
    handler: ({ db, ctx, body }) =>
      createApprovalRequest(db, ctx, {
        type: b.str(body.type), title: b.str(body.title), description: b.str(body.description) || undefined,
        amount: b.num(body.amount), priority: (b.str(body.priority, 'normal') as 'normal'), payload: body.payload,
        relatedType: b.str(body.relatedType) || undefined, relatedId: b.str(body.relatedId) || undefined,
      }),
  },
  'POST /approvals/:id/decide': {
    permission: 'approvals.decide',
    handler: ({ db, ctx, params, body }) => decideApproval(db, ctx, params.id, b.str(body.decision) === 'rejected' ? 'rejected' : 'approved', b.str(body.note) || undefined),
  },
  'POST /approvals/:id/cancel': {
    permission: 'approvals.request',
    handler: ({ db, ctx, params, body }) => cancelApproval(db, ctx, params.id, b.str(body.note) || undefined),
  },
};
