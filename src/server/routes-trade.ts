/**
 * Trade routes: master data (catalog), invoices, orders and finance.
 */
import { NextResponse } from 'next/server';
import { badRequest, forbidden, notFound } from '@/lib/core/errors';
import { todayISO, addDays, nowISO } from '@/lib/core/dates';
import { newId } from '@/lib/core/ids';
import {
  createBranch, createCategory, createCustomer, createDepartment, createEmployee, createPosition, createProduct,
  createSupplier, createWarehouse, getCustomer, getProduct, getSupplier, listBranches, listCategories, listCustomers,
  listDepartments, listEmployees, listPositions, listProducts, listSuppliers, listWarehouses, updateBranch, updateCustomer,
  updateEmployee, updateProduct, updateSupplier, updateWarehouse,
} from '@/lib/services/catalog';
import {
  createWarehouseLocation, deleteWarehouseLocation, listWarehouseLocations, updateWarehouseLocation,
} from '@/lib/services/inventory';
import { createInvoice, createReturn, getInvoice, postInvoice, voidInvoice } from '@/lib/services/invoices';
import { createOrder, getOrder, updateOrderStatus } from '@/lib/services/orders';
import { addEvidence, deleteEvidence, getEvidenceFile, getDelivery, updateDelivery, verifyEvidence, DELIVERY_STATUSES, EVIDENCE_KINDS } from '@/lib/services/delivery';
import { canCreateOrder } from '@/lib/services/subscription';
import {
  budgetVsActual, cashAccountsWithBalance, cashForecast, completeReconciliation, createCashAccount, createPayment,
  createReconciliation, getPayment, getReconciliation, paymentCalendar, setReconciliationLine, voidPayment,
} from '@/lib/services/finance';
import { b, type ApiContext, type RouteTable } from '@/lib/api/http';
import { listInvoices, listOrders, listPayments, listReconciliations } from './queries';
import type { SessionInfo } from '@/lib/types';

function need(info: SessionInfo, permission: string): void {
  if (!info.permissions.includes(permission)) throw forbidden(`Ruxsat etilmagan: ${permission}`, 'FORBIDDEN');
}
const has = (info: SessionInfo, permission: string) => info.permissions.includes(permission);
/** Orders are visible to the trade roles and to anyone working on deliveries. */
const canSeeOrder = (info: SessionInfo, type: string) =>
  has(info, type === 'purchase' ? 'purchases.view' : 'sales.view') || has(info, 'delivery.view');

const lines = (raw: unknown) =>
  (Array.isArray(raw) ? raw : []).map((l: Record<string, unknown>) => ({
    productId: b.str(l.productId),
    qty: b.num(l.qty),
    price: l.price === undefined || l.price === '' ? undefined : b.num(l.price),
    discountPct: l.discountPct === undefined ? undefined : b.num(l.discountPct),
    description: b.str(l.description) || undefined,
    expenseAccountId: b.str(l.expenseAccountId) || undefined,
  }));

export const tradeRoutes: RouteTable = {
  /* ───────────── Customers ───────────── */
  'GET /customers': {
    permission: 'sales.view',
    handler: ({ db, ctx, query }) => listCustomers(db, ctx.companyId, { search: query.get('q') || undefined, activeOnly: query.get('active') === '1' }),
  },
  'GET /customers/:id': {
    permission: 'sales.view',
    handler: ({ db, ctx, params }) => {
      const customer = getCustomer(db, ctx.companyId, params.id);
      const invoices = listInvoices(db, ctx.companyId, { counterpartyId: params.id, limit: 50 });
      return { customer, invoices };
    },
  },
  'POST /customers': {
    permission: 'sales.manage',
    handler: ({ db, ctx, body }) =>
      createCustomer(db, ctx, {
        code: b.str(body.code) || undefined, name: b.str(body.name), stir: b.str(body.stir) || null, phone: b.str(body.phone) || null,
        email: b.str(body.email) || null, address: b.str(body.address) || null, contactPerson: b.str(body.contactPerson) || null,
        category: b.str(body.category) || null, region: b.str(body.region) || null, creditLimit: b.num(body.creditLimit),
        paymentTermsDays: body.paymentTermsDays === undefined ? undefined : b.num(body.paymentTermsDays, 15), notes: b.str(body.notes) || null,
      }),
  },
  'PATCH /customers/:id': {
    permission: 'sales.manage',
    handler: ({ db, ctx, params, body }) => updateCustomer(db, ctx, params.id, body),
  },

  /* ───────────── Suppliers ───────────── */
  'GET /suppliers': {
    permission: 'purchases.view',
    handler: ({ db, ctx, query }) => listSuppliers(db, ctx.companyId, { search: query.get('q') || undefined, activeOnly: query.get('active') === '1' }),
  },
  'GET /suppliers/:id': {
    permission: 'purchases.view',
    handler: ({ db, ctx, params }) => {
      const supplier = getSupplier(db, ctx.companyId, params.id);
      const invoices = listInvoices(db, ctx.companyId, { counterpartyId: params.id, limit: 50 });
      return { supplier, invoices };
    },
  },
  'POST /suppliers': {
    permission: 'purchases.manage',
    handler: ({ db, ctx, body }) =>
      createSupplier(db, ctx, {
        code: b.str(body.code) || undefined, name: b.str(body.name), stir: b.str(body.stir) || null, phone: b.str(body.phone) || null,
        email: b.str(body.email) || null, address: b.str(body.address) || null, contactPerson: b.str(body.contactPerson) || null,
        category: b.str(body.category) || null, country: b.str(body.country) || null,
        paymentTermsDays: body.paymentTermsDays === undefined ? undefined : b.num(body.paymentTermsDays, 15), notes: b.str(body.notes) || null,
      }),
  },
  'PATCH /suppliers/:id': {
    permission: 'purchases.manage',
    handler: ({ db, ctx, params, body }) => updateSupplier(db, ctx, params.id, body),
  },

  /* ───────────── Products & other master data ───────────── */
  'GET /products': {
    permission: 'inventory.view',
    handler: ({ db, ctx, query }) =>
      listProducts(db, ctx.companyId, {
        search: query.get('q') || undefined, type: query.get('type') || undefined,
        categoryId: query.get('categoryId') || undefined, activeOnly: query.get('active') === '1',
      }),
  },
  'GET /products/:id': {
    permission: 'inventory.view',
    handler: ({ db, ctx, params }) => getProduct(db, ctx.companyId, params.id),
  },
  'POST /products': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createProduct(db, ctx, {
        sku: b.str(body.sku) || undefined, barcode: b.str(body.barcode) || null, name: b.str(body.name),
        categoryId: b.str(body.categoryId) || null, type: (b.str(body.type, 'goods') as 'goods'), unit: b.str(body.unit, 'dona'),
        costPrice: b.num(body.costPrice), salePrice: b.num(body.salePrice), minStock: b.num(body.minStock),
        vatExempt: b.bool(body.vatExempt), shelfLifeDays: body.shelfLifeDays ? b.num(body.shelfLifeDays) : null,
        description: b.str(body.description) || null,
      }),
  },
  'PATCH /products/:id': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params, body }) => updateProduct(db, ctx, params.id, body),
  },
  'GET /categories': {
    permission: 'inventory.view',
    handler: ({ db, ctx }) => listCategories(db, ctx.companyId),
  },
  'POST /categories': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) => createCategory(db, ctx, { name: b.str(body.name), description: b.str(body.description) || null }),
  },
  'GET /warehouses': {
    permission: 'inventory.view',
    handler: ({ db, ctx }) => listWarehouses(db, ctx.companyId),
  },
  'POST /warehouses': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, body }) =>
      createWarehouse(db, ctx, {
        name: b.str(body.name), code: b.str(body.code) || undefined, type: b.str(body.type, 'main'),
        branchId: b.str(body.branchId) || null, address: b.str(body.address) || null,
        managerEmployeeId: b.str(body.managerEmployeeId) || null,
      }),
  },
  'PATCH /warehouses/:id': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params, body }) =>
      updateWarehouse(db, ctx, params.id, {
        name: body.name === undefined ? undefined : b.str(body.name),
        code: body.code === undefined ? undefined : b.str(body.code),
        type: body.type === undefined ? undefined : b.str(body.type),
        branchId: body.branchId === undefined ? undefined : b.str(body.branchId) || null,
        address: body.address === undefined ? undefined : b.str(body.address),
        managerEmployeeId: body.managerEmployeeId === undefined ? undefined : b.str(body.managerEmployeeId) || null,
        isActive: body.isActive === undefined ? undefined : body.isActive === true || body.isActive === 1 || body.isActive === 'true',
      }),
  },
  'GET /warehouses/:id/locations': {
    permission: 'inventory.view',
    handler: ({ db, ctx, params }) => listWarehouseLocations(db, ctx.companyId, params.id),
  },
  'POST /warehouses/:id/locations': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params, body }) => createWarehouseLocation(db, ctx, params.id, { code: b.str(body.code), name: b.str(body.name) || null }),
  },
  'PATCH /locations/:id': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params, body }) =>
      updateWarehouseLocation(db, ctx, params.id, {
        code: body.code === undefined ? undefined : b.str(body.code),
        name: body.name === undefined ? undefined : b.str(body.name),
        isActive: body.isActive === undefined ? undefined : body.isActive === true || body.isActive === 1 || body.isActive === 'true',
      }),
  },
  'DELETE /locations/:id': {
    permission: 'inventory.manage',
    handler: ({ db, ctx, params }) => deleteWarehouseLocation(db, ctx, params.id),
  },
  'PATCH /branches/:id': {
    permission: 'settings.manage',
    handler: ({ db, ctx, params, body }) =>
      updateBranch(db, ctx, params.id, {
        name: body.name === undefined ? undefined : b.str(body.name),
        address: body.address === undefined ? undefined : b.str(body.address),
        phone: body.phone === undefined ? undefined : b.str(body.phone),
        isActive: body.isActive === undefined ? undefined : body.isActive === true || body.isActive === 1 || body.isActive === 'true',
      }),
  },
  'GET /branches': {
    permission: 'inventory.view',
    handler: ({ db, ctx }) => listBranches(db, ctx.companyId),
  },
  'POST /branches': {
    permission: 'settings.manage',
    handler: ({ db, ctx, body }) => createBranch(db, ctx, { name: b.str(body.name), code: b.str(body.code) || undefined, address: b.str(body.address) || null, phone: b.str(body.phone) || null }),
  },
  'GET /departments': {
    permission: 'hr.view',
    handler: ({ db, ctx }) => listDepartments(db, ctx.companyId),
  },
  'POST /departments': {
    permission: 'hr.manage',
    handler: ({ db, ctx, body }) =>
      createDepartment(db, ctx, { name: b.str(body.name), code: b.str(body.code) || undefined, costAccountCode: b.str(body.costAccountCode) || null, managerId: b.str(body.managerId) || null }),
  },
  'GET /positions': {
    permission: 'hr.view',
    handler: ({ db, ctx }) => listPositions(db, ctx.companyId),
  },
  'POST /positions': {
    permission: 'hr.manage',
    handler: ({ db, ctx, body }) => createPosition(db, ctx, { title: b.str(body.title), departmentId: b.str(body.departmentId) || null, baseSalary: b.num(body.baseSalary) }),
  },

  /* ───────────── Employees ───────────── */
  'GET /employees': {
    permission: 'hr.view',
    handler: ({ db, ctx, query }) =>
      listEmployees(db, ctx.companyId, { search: query.get('q') || undefined, departmentId: query.get('departmentId') || undefined, status: query.get('status') || undefined }),
  },
  'POST /employees': {
    permission: 'hr.manage',
    handler: ({ db, ctx, body }) =>
      createEmployee(db, ctx, {
        code: b.str(body.code) || undefined, fullName: b.str(body.fullName), departmentId: b.str(body.departmentId) || null,
        positionId: b.str(body.positionId) || null, hireDate: b.str(body.hireDate, todayISO()), fireDate: b.str(body.fireDate) || null,
        salary: b.num(body.salary), status: (b.str(body.status, 'active') as 'active'), phone: b.str(body.phone) || null, email: b.str(body.email) || null,
        passportSeries: b.str(body.passportSeries) || null, passportNumber: b.str(body.passportNumber) || null, pinfl: b.str(body.pinfl) || null,
        bankAccount: b.str(body.bankAccount) || null, address: b.str(body.address) || null, birthDate: b.str(body.birthDate) || null,
        gender: b.str(body.gender) || null, notes: b.str(body.notes) || null,
      }),
  },
  'PATCH /employees/:id': {
    permission: 'hr.manage',
    handler: ({ db, ctx, params, body }) => updateEmployee(db, ctx, params.id, body),
  },

  /* ───────────── Invoices ───────────── */
  'GET /invoices': {
    handler: ({ db, info, ctx, query }) => {
      const type = query.get('type') || 'sales';
      need(info, type === 'purchase' ? 'purchases.view' : 'sales.view');
      return listInvoices(db, ctx.companyId, {
        type, status: query.get('status') || undefined, search: query.get('q') || undefined,
        from: query.get('from') || undefined, to: query.get('to') || undefined,
        counterpartyId: query.get('counterpartyId') || undefined, projectId: query.get('projectId') || undefined,
        limit: Number(query.get('limit')) || 300,
      });
    },
  },
  'GET /invoices/:id': {
    handler: ({ db, info, ctx, params }) => {
      const invoice = getInvoice(db, ctx.companyId, params.id);
      need(info, invoice.type === 'purchase' ? 'purchases.view' : 'sales.view');
      return invoice;
    },
  },
  'POST /invoices': {
    handler: ({ db, info, ctx, body }) => {
      const type = b.str(body.type, 'sales') === 'purchase' ? 'purchase' : 'sales';
      need(info, type === 'purchase' ? 'purchases.manage' : 'sales.manage');
      return createInvoice(db, ctx, {
        type, counterpartyId: b.str(body.counterpartyId), date: b.str(body.date, todayISO()),
        dueDate: b.str(body.dueDate) || undefined, orderId: b.str(body.orderId) || undefined, projectId: b.str(body.projectId) || undefined,
        warehouseId: b.str(body.warehouseId) || undefined, notes: b.str(body.notes) || undefined,
        lines: lines(body.lines), status: body.status === 'draft' ? 'draft' : 'posted',
      });
    },
  },
  'POST /invoices/:id/post': {
    handler: ({ db, info, ctx, params }) => {
      const invoice = getInvoice(db, ctx.companyId, params.id);
      need(info, invoice.type === 'purchase' ? 'purchases.manage' : 'sales.manage');
      return postInvoice(db, ctx, params.id);
    },
  },
  'POST /invoices/:id/void': {
    handler: ({ db, info, ctx, params, body }) => {
      const invoice = getInvoice(db, ctx.companyId, params.id);
      need(info, invoice.type === 'purchase' ? 'purchases.manage' : 'sales.manage');
      return voidInvoice(db, ctx, params.id, b.str(body.reason, 'Bekor qilindi'));
    },
  },
  'POST /invoices/:id/return': {
    handler: ({ db, info, ctx, params, body }) => {
      const invoice = getInvoice(db, ctx.companyId, params.id);
      need(info, invoice.type === 'purchase' ? 'purchases.manage' : 'sales.manage');
      return createReturn(db, ctx, {
        invoiceId: params.id, date: b.str(body.date, todayISO()), warehouseId: b.str(body.warehouseId) || undefined,
        notes: b.str(body.notes) || undefined,
        lines: (Array.isArray(body.lines) ? body.lines : []).map((l: Record<string, unknown>) => ({ invoiceLineId: b.str(l.invoiceLineId), qty: b.num(l.qty) })),
      });
    },
  },

  /* ───────────── Orders ───────────── */
  'GET /orders': {
    handler: ({ db, info, ctx, query }) => {
      const type = query.get('type') || 'sales';
      need(info, type === 'purchase' ? 'purchases.view' : 'sales.view');
      return listOrders(db, ctx.companyId, { type, status: query.get('status') || undefined, search: query.get('q') || undefined });
    },
  },
  'GET /orders/:id': {
    handler: ({ db, info, ctx, params }) => {
      const order = getOrder(db, ctx.companyId, params.id);
      need(info, order.type === 'purchase' ? 'purchases.view' : 'sales.view');
      return order;
    },
  },
  'POST /orders': {
    handler: ({ db, info, ctx, body }) => {
      const type = b.str(body.type, 'sales') === 'purchase' ? 'purchase' : 'sales';
      need(info, type === 'purchase' ? 'purchases.manage' : 'sales.manage');
      const limit = canCreateOrder(db, ctx.companyId);
      if (!limit.allowed) throw forbidden(limit.message ?? 'Buyurtmalar limiti tugagan', 'ORDER_LIMIT');
      return createOrder(db, ctx, {
        type, counterpartyId: b.str(body.counterpartyId), date: b.str(body.date, todayISO()),
        deliveryDate: b.str(body.deliveryDate) || undefined, notes: b.str(body.notes) || undefined,
        projectId: b.str(body.projectId) || undefined, status: body.status === 'draft' ? 'draft' : 'confirmed',
        vehiclePlate: b.str(body.vehiclePlate) || null,
        lines: lines(body.lines),
      });
    },
  },
  'POST /orders/:id/status': {
    handler: ({ db, info, ctx, params, body }) => {
      const order = getOrder(db, ctx.companyId, params.id);
      need(info, order.type === 'purchase' ? 'purchases.manage' : 'sales.manage');
      return updateOrderStatus(db, ctx, params.id, b.str(body.status));
    },
  },

  /* ───────────── Delivery & photo evidence ───────────── */
  'GET /orders/:id/delivery': {
    handler: ({ db, info, ctx, params }) => {
      const order = getOrder(db, ctx.companyId, params.id);
      if (!canSeeOrder(info, order.type)) throw forbidden('Ruxsat etilmagan', 'FORBIDDEN');
      return getDelivery(db, ctx.companyId, params.id);
    },
  },
  'PATCH /orders/:id/delivery': {
    handler: ({ db, info, ctx, params, body }) => {
      const order = getOrder(db, ctx.companyId, params.id);
      const manage = order.type === 'purchase' ? 'purchases.manage' : 'sales.manage';
      if (!has(info, 'delivery.manage') && !has(info, manage)) throw forbidden('Ruxsat etilmagan: delivery.manage', 'FORBIDDEN');
      const status = b.str(body.deliveryStatus);
      const text = (v: unknown) => (v === undefined ? undefined : v === null ? null : b.str(v) || null);
      return updateDelivery(db, ctx, params.id, {
        customerName: text(body.customerName),
        customerPhone: text(body.customerPhone),
        deliveryAddress: text(body.deliveryAddress),
        deliveryDate: text(body.deliveryDate),
        driverEmployeeId: text(body.driverEmployeeId),
        vehiclePlate: text(body.vehiclePlate),
        receiverName: text(body.receiverName),
        deliveryNote: text(body.deliveryNote),
        deliveryStatus: status ? (DELIVERY_STATUSES.includes(status as (typeof DELIVERY_STATUSES)[number]) ? (status as (typeof DELIVERY_STATUSES)[number]) : undefined) : undefined,
        lat: body.lat === undefined ? undefined : b.num(body.lat),
        lng: body.lng === undefined ? undefined : b.num(body.lng),
      });
    },
  },
  'POST /orders/:id/evidence': {
    handler: ({ db, info, ctx, params, body }) => {
      const order = getOrder(db, ctx.companyId, params.id);
      const manage = order.type === 'purchase' ? 'purchases.manage' : 'sales.manage';
      if (!has(info, 'evidence.manage') && !has(info, manage)) throw forbidden('Ruxsat etilmagan: evidence.manage', 'FORBIDDEN');
      const kind = b.str(body.kind, 'photo');
      const isLoading = kind === 'loading';
      return addEvidence(db, ctx, params.id, {
        filename: b.str(body.filename, 'evidence.jpg'),
        mimeType: b.str(body.mimeType, 'image/jpeg'),
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
        kind: EVIDENCE_KINDS.includes(kind as (typeof EVIDENCE_KINDS)[number]) ? (kind as (typeof EVIDENCE_KINDS)[number]) : 'photo',
        title: b.str(body.title) || null,
        note: b.str(body.note) || null,
        lat: body.lat === undefined ? null : b.num(body.lat),
        lng: body.lng === undefined ? null : b.num(body.lng),
        takenAt: b.str(body.takenAt) || null,
        // the loading photo records who loaded what, where and onto which vehicle
        vehiclePlate: isLoading ? b.str(body.vehiclePlate) || null : null,
        branchId: isLoading ? b.str(body.branchId) || info.branchId : null,
        employeeId: isLoading ? info.employeeId : null,
      });
    },
  },
  'POST /evidence/:id/verify': {
    handler: ({ db, info, ctx, params, body }) => {
      need(info, 'evidence.verify');
      return verifyEvidence(db, ctx, params.id, { status: b.str(body.status), note: b.str(body.note) || null });
    },
  },
  'GET /evidence/:id': {
    handler: ({ db, info, ctx, params }) => {
      const file = getEvidenceFile(db, ctx.companyId, params.id);
      if (!canSeeOrder(info, file.order_type)) throw forbidden('Ruxsat etilmagan', 'FORBIDDEN');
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
  'DELETE /evidence/:id': {
    handler: ({ db, info, ctx, params }) => {
      const file = getEvidenceFile(db, ctx.companyId, params.id);
      const manage = file.order_type === 'purchase' ? 'purchases.manage' : 'sales.manage';
      if (!has(info, 'evidence.manage') && !has(info, manage)) throw forbidden('Ruxsat etilmagan: evidence.manage', 'FORBIDDEN');
      return deleteEvidence(db, ctx, params.id);
    },
  },

  /* ───────────── Payments & cash ───────────── */
  'GET /payments': {
    permission: 'finance.view',
    handler: ({ db, ctx, query }) =>
      listPayments(db, ctx.companyId, {
        direction: query.get('direction') || undefined, kind: query.get('kind') || undefined, status: query.get('status') || undefined,
        from: query.get('from') || undefined, to: query.get('to') || undefined, search: query.get('q') || undefined,
        cashAccountId: query.get('cashAccountId') || undefined, limit: Number(query.get('limit')) || 300,
      }),
  },
  'GET /payments/:id': {
    permission: 'finance.view',
    handler: ({ db, ctx, params }) => getPayment(db, ctx.companyId, params.id),
  },
  'POST /payments': {
    permission: 'finance.manage',
    handler: ({ db, ctx, body }) =>
      createPayment(db, ctx, {
        date: b.str(body.date, todayISO()),
        direction: b.str(body.direction, 'out') === 'in' ? 'in' : 'out',
        kind: (b.str(body.kind, 'other') as 'other'),
        counterpartyType: b.str(body.counterpartyType) || null,
        counterpartyId: b.str(body.counterpartyId) || null,
        cashAccountId: b.str(body.cashAccountId),
        toCashAccountId: b.str(body.toCashAccountId) || null,
        amount: b.num(body.amount),
        method: b.str(body.method) || undefined,
        reference: b.str(body.reference) || undefined,
        description: b.str(body.description) || undefined,
        projectId: b.str(body.projectId) || null,
        expenseAccountId: b.str(body.expenseAccountId) || null,
        taxPeriodId: b.str(body.taxPeriodId) || null,
        allocations: (Array.isArray(body.allocations) ? body.allocations : []).map((a: Record<string, unknown>) => ({ invoiceId: b.str(a.invoiceId), amount: b.num(a.amount) })),
      }),
  },
  'POST /payments/:id/void': {
    permission: 'finance.manage',
    handler: ({ db, ctx, params, body }) => voidPayment(db, ctx, params.id, b.str(body.reason, 'Bekor qilindi')),
  },
  'GET /cash-accounts': {
    permission: 'finance.view',
    handler: ({ db, ctx, query }) => cashAccountsWithBalance(db, ctx.companyId, query.get('asOf') || undefined),
  },
  'POST /cash-accounts': {
    permission: 'finance.manage',
    handler: ({ db, ctx, body }) =>
      createCashAccount(db, ctx, {
        name: b.str(body.name), type: (b.str(body.type, 'bank') as 'bank'), accountCode: b.str(body.accountCode) || undefined,
        bankName: b.str(body.bankName) || undefined, accountNumber: b.str(body.accountNumber) || undefined, cardNumber: b.str(body.cardNumber) || undefined,
      }),
  },
  'GET /finance/budget': {
    permission: 'finance.view',
    handler: ({ db, ctx, query }) => budgetVsActual(db, ctx.companyId, query.get('from') || `${todayISO().slice(0, 7)}-01`, query.get('to') || todayISO()),
  },
  'POST /finance/budget': {
    permission: 'finance.manage',
    handler: ({ db, ctx, body }) => {
      const name = b.str(body.name);
      const accountId = b.str(body.accountId);
      if (!name || !accountId) throw badRequest('Byudjet nomi va hisob kerak', 'NAME_REQUIRED');
      const id = newId('bdg');
      db.prepare(
        `INSERT INTO budgets (id, company_id, name, category, account_id, cost_center, period_start, period_end, planned_amount, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id, ctx.companyId, name, b.str(body.category, 'expense') || null, accountId, b.str(body.costCenter) || null,
        b.str(body.periodStart, `${todayISO().slice(0, 7)}-01`), b.str(body.periodEnd, `${todayISO().slice(0, 7)}-28`), b.num(body.plannedAmount), b.str(body.notes) || null, ctx.userId, nowISO(),
      );
      return { id };
    },
  },
  'GET /finance/calendar': {
    permission: 'finance.view',
    handler: ({ db, ctx, query }) => paymentCalendar(db, ctx.companyId, query.get('from') || todayISO(), query.get('to') || addDays(todayISO(), 60)),
  },
  'GET /finance/forecast': {
    permission: 'finance.view',
    handler: ({ db, ctx, query }) => cashForecast(db, ctx.companyId, Number(query.get('days')) || 90),
  },

  /* ───────────── Bank reconciliation ───────────── */
  'GET /reconciliations': {
    permission: 'finance.view',
    handler: ({ db, ctx }) => listReconciliations(db, ctx.companyId),
  },
  'POST /reconciliations': {
    permission: 'finance.manage',
    handler: ({ db, ctx, body }) =>
      createReconciliation(db, ctx, {
        cashAccountId: b.str(body.cashAccountId), periodStart: b.str(body.periodStart), periodEnd: b.str(body.periodEnd),
        statementBalance: b.num(body.statementBalance), notes: b.str(body.notes) || undefined,
      }),
  },
  'GET /reconciliations/:id': {
    permission: 'finance.view',
    handler: ({ db, ctx, params }) => getReconciliation(db, ctx.companyId, params.id),
  },
  'POST /reconciliations/:id/lines': {
    permission: 'finance.manage',
    handler: ({ db, ctx, params, body }) => setReconciliationLine(db, ctx, params.id, b.str(body.lineId), b.bool(body.cleared, true)),
  },
  'POST /reconciliations/:id/complete': {
    permission: 'finance.manage',
    handler: ({ db, ctx, params }) => completeReconciliation(db, ctx, params.id),
  },
};

export type { ApiContext };
export { badRequest, notFound };
