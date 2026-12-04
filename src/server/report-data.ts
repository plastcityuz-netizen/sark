/**
 * Report data builders: every report is reduced to a flat table
 * (`title`, `columns`, `rows`, `summary`) so the same structure can be
 * rendered on screen and exported to Excel / PDF / CSV.
 */
import type { DB } from '@/lib/db';
import { round2 } from '@/lib/core/money';
import { todayISO, lastDayOfMonth } from '@/lib/core/dates';
import { balanceSheet, cashFlow, generalLedger, profitAndLoss, trialBalance } from '@/lib/accounting/reports';
import { listInvoices, listJournal, listPayments, listStockBalances, listStockMovements } from './queries';
import { INVOICE_STATUS_LABELS, PAYMENT_KIND_LABELS, MOVEMENT_LABELS } from '@/lib/labels';

export type ColumnFormat = 'text' | 'money' | 'number' | 'date' | 'percent';
export interface ReportColumn {
  key: string;
  label: string;
  format?: ColumnFormat;
  align?: 'left' | 'right' | 'center';
  width?: number;
}
export interface ReportData {
  title: string;
  subtitle: string;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  /** Rows rendered in bold under the table (totals). */
  totals?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

export interface ReportParams {
  from?: string;
  to?: string;
  asOf?: string;
  accountId?: string;
  type?: string;
  status?: string;
  search?: string;
  warehouseId?: string;
  productId?: string;
}

export const REPORT_LIST: Array<{ id: string; title: string; group: string; description: string; needsAccount?: boolean }> = [
  { id: 'trial-balance', title: 'Aylanma vedomost', group: 'Buxgalteriya', description: 'Hisoblar bo‘yicha boshlang‘ich qoldiq, aylanma va yakuniy qoldiq' },
  { id: 'balance-sheet', title: 'Balans hisoboti', group: 'Buxgalteriya', description: 'Aktivlar, majburiyatlar va kapital holati' },
  { id: 'pnl', title: 'Foyda va zarar hisoboti', group: 'Buxgalteriya', description: 'Tushum, tannarx, xarajatlar va sof foyda' },
  { id: 'cash-flow', title: 'Pul oqimi hisoboti', group: 'Buxgalteriya', description: 'Kassa va bank harakatlari to‘g‘ridan-to‘g‘ri usulda' },
  { id: 'ledger', title: 'Bosh kitob (hisob bo‘yicha)', group: 'Buxgalteriya', description: 'Tanlangan hisob bo‘yicha barcha yozuvlar va yugurib boruvchi qoldiq', needsAccount: true },
  { id: 'journal', title: 'Provodkalar jurnali', group: 'Buxgalteriya', description: 'Barcha buxgalteriya yozuvlari' },
  { id: 'invoices', title: 'Hisob-fakturalar', group: 'Savdo', description: 'Sotuv va xarid hisob-fakturalari' },
  { id: 'payments', title: 'To‘lovlar', group: 'Moliya', description: 'Kassa va bank operatsiyalari' },
  { id: 'stock', title: 'Ombor qoldiqlari', group: 'Ombor', description: 'Mahsulotlar qoldig‘i va qiymati' },
  { id: 'movements', title: 'Ombor harakatlari', group: 'Ombor', description: 'Kirim, chiqim va o‘tkazmalar' },
];

const money: ReportColumn = { key: 'amount', label: 'Summa', format: 'money', align: 'right', width: 18 };

const LEDGER_COLUMNS: ReportColumn[] = [
  { key: 'date', label: 'Sana', format: 'date', width: 12 },
  { key: 'number', label: 'Provodka', width: 14 },
  { key: 'description', label: 'Izoh', width: 44 },
  { key: 'debit', label: 'Debet', format: 'money', align: 'right', width: 16 },
  { key: 'credit', label: 'Kredit', format: 'money', align: 'right', width: 16 },
  { key: 'balance', label: 'Qoldiq', format: 'money', align: 'right', width: 16 },
];

/**
 * The account the ledger report opens with when the URL carries no `accountId`:
 * the account with the most posted lines, otherwise the first account by code.
 */
export function defaultLedgerAccountId(db: DB, companyId: string): string | null {
  const busy = db
    .prepare(
      `SELECT jl.account_id AS id, COUNT(*) AS c
       FROM journal_lines jl JOIN journal_entries j ON j.id = jl.entry_id
       WHERE jl.company_id = ? AND j.status = 'posted'
       GROUP BY jl.account_id ORDER BY c DESC, jl.account_id LIMIT 1`,
    )
    .get(companyId) as { id: string } | undefined;
  if (busy) return busy.id;
  const first = db.prepare('SELECT id FROM accounts WHERE company_id = ? ORDER BY code LIMIT 1').get(companyId) as { id: string } | undefined;
  return first?.id ?? null;
}

export function buildReport(db: DB, companyId: string, name: string, p: ReportParams = {}): ReportData {
  const today = todayISO();
  const to = p.to || today;
  const from = p.from || `${to.slice(0, 7)}-01`;
  const asOf = p.asOf || to;
  const period = `${from} — ${to}`;

  switch (name) {
    case 'trial-balance': {
      const tb = trialBalance(db, companyId, from, to);
      return {
        title: 'Aylanma vedomost',
        subtitle: period,
        columns: [
          { key: 'code', label: 'Hisob', width: 10 },
          { key: 'name', label: 'Nomi', width: 38 },
          { key: 'openingDebit', label: 'Bosh. debet', format: 'money', align: 'right', width: 16 },
          { key: 'openingCredit', label: 'Bosh. kredit', format: 'money', align: 'right', width: 16 },
          { key: 'debit', label: 'Debet', format: 'money', align: 'right', width: 16 },
          { key: 'credit', label: 'Kredit', format: 'money', align: 'right', width: 16 },
          { key: 'closingDebit', label: 'Yak. debet', format: 'money', align: 'right', width: 16 },
          { key: 'closingCredit', label: 'Yak. kredit', format: 'money', align: 'right', width: 16 },
        ],
        rows: tb.rows as unknown as Array<Record<string, unknown>>,
        totals: { code: 'JAMI', name: '', ...tb.totals },
        meta: { isBalanced: tb.isBalanced },
      };
    }

    case 'balance-sheet': {
      const bs = balanceSheet(db, companyId, asOf);
      const rows: Array<Record<string, unknown>> = [];
      const push = (section: string, title: string, s: { rows: Array<{ code: string; name: string; amount: number }>; total: number }) => {
        for (const r of s.rows) rows.push({ section, item: `${r.code ? `${r.code} — ` : ''}${r.name}`, amount: r.amount });
        rows.push({ section, item: `JAMI: ${title}`, amount: s.total, bold: true });
      };
      bs.assets.forEach((s) => push('Aktivlar', s.title, s));
      bs.liabilities.forEach((s) => push('Majburiyatlar', s.title, s));
      bs.equity.forEach((s) => push('Kapital', s.title, s));
      return {
        title: 'Balans hisoboti',
        subtitle: `${asOf} holatiga`,
        columns: [
          { key: 'section', label: 'Bo‘lim', width: 18 },
          { key: 'item', label: 'Modda', width: 52 },
          money,
        ],
        rows,
        totals: { section: '', item: 'AKTIVLAR = MAJBURIYATLAR + KAPITAL', amount: bs.totalAssets },
        meta: {
          isBalanced: bs.isBalanced,
          totalAssets: bs.totalAssets,
          totalLiabilities: bs.totalLiabilities,
          totalEquity: bs.totalEquity,
          difference: bs.difference,
          sections: { assets: bs.assets, liabilities: bs.liabilities, equity: bs.equity },
        },
      };
    }

    case 'pnl': {
      const pnl = profitAndLoss(db, companyId, from, to);
      const rows: Array<Record<string, unknown>> = [];
      for (const line of pnl.lines) {
        rows.push({ item: line.label, amount: line.amount, bold: line.kind !== 'item' });
        for (const r of line.rows ?? []) rows.push({ item: `    ${r.code} — ${r.name}`, amount: r.amount });
      }
      return {
        title: 'Foyda va zarar hisoboti',
        subtitle: period,
        columns: [{ key: 'item', label: 'Modda', width: 58 }, money],
        rows,
        totals: { item: 'Sof foyda', amount: pnl.netProfit },
        meta: { grossMargin: pnl.grossMargin, netMargin: pnl.netMargin, pnl },
      };
    }

    case 'cash-flow': {
      const cf = cashFlow(db, companyId, from, to);
      const rows: Array<Record<string, unknown>> = [
        { item: 'Davr boshidagi qoldiq', amount: cf.opening, bold: true },
        ...cf.inflows.map((i) => ({ item: `Kirim: ${i.label}`, amount: i.amount })),
        { item: 'Jami kirim', amount: cf.totalIn, bold: true },
        ...cf.outflows.map((i) => ({ item: `Chiqim: ${i.label}`, amount: -i.amount })),
        { item: 'Jami chiqim', amount: -cf.totalOut, bold: true },
        { item: 'Sof o‘zgarish', amount: cf.net, bold: true },
      ];
      return {
        title: 'Pul oqimi hisoboti',
        subtitle: period,
        columns: [{ key: 'item', label: 'Modda', width: 58 }, money],
        rows,
        totals: { item: 'Davr oxiridagi qoldiq', amount: cf.closing },
        meta: { cf },
      };
    }

    case 'ledger': {
      // never throw: a ledger without a chosen account falls back to the busiest one
      const accountId = p.accountId || defaultLedgerAccountId(db, companyId);
      if (!accountId) {
        return { title: 'Bosh kitob', subtitle: 'Hisoblar rejasi bo‘sh', columns: LEDGER_COLUMNS, rows: [] };
      }
      const gl = generalLedger(db, companyId, accountId, from, to);
      return {
        title: `Bosh kitob: ${gl.account.code} — ${gl.account.name}`,
        subtitle: period,
        columns: LEDGER_COLUMNS,
        rows: gl.rows as unknown as Array<Record<string, unknown>>,
        totals: { date: '', number: 'JAMI', description: `Boshlang‘ich: ${gl.opening.toLocaleString('ru-RU')}`, debit: gl.totalDebit, credit: gl.totalCredit, balance: gl.closing },
        meta: { account: gl.account, opening: gl.opening, closing: gl.closing },
      };
    }

    case 'journal': {
      const entries = listJournal(db, companyId, { from, to, search: p.search, limit: 1000 });
      return {
        title: 'Provodkalar jurnali',
        subtitle: period,
        columns: [
          { key: 'date', label: 'Sana', format: 'date', width: 12 },
          { key: 'number', label: 'Raqam', width: 14 },
          { key: 'description', label: 'Izoh', width: 54 },
          { key: 'source_type', label: 'Manba', width: 14 },
          { key: 'total_debit', label: 'Debet', format: 'money', align: 'right', width: 16 },
          { key: 'total_credit', label: 'Kredit', format: 'money', align: 'right', width: 16 },
        ],
        rows: entries as unknown as Array<Record<string, unknown>>,
        totals: {
          date: '', number: 'JAMI', description: '', source_type: '',
          total_debit: round2(entries.reduce((s, e) => s + e.total_debit, 0)),
          total_credit: round2(entries.reduce((s, e) => s + e.total_credit, 0)),
        },
      };
    }

    case 'invoices': {
      const rows = listInvoices(db, companyId, { type: p.type, status: p.status, from, to, search: p.search, limit: 2000 });
      return {
        title: 'Hisob-fakturalar',
        subtitle: period,
        columns: [
          { key: 'number', label: 'Raqam', width: 14 },
          { key: 'date', label: 'Sana', format: 'date', width: 12 },
          { key: 'due_date', label: 'Muddat', format: 'date', width: 12 },
          { key: 'counterparty_name', label: 'Kontragent', width: 34 },
          { key: 'status', label: 'Holat', width: 14 },
          { key: 'subtotal', label: 'Summa (QQS siz)', format: 'money', align: 'right', width: 16 },
          { key: 'tax_total', label: 'QQS', format: 'money', align: 'right', width: 14 },
          { key: 'total', label: 'Jami', format: 'money', align: 'right', width: 16 },
          { key: 'paid_amount', label: 'To‘langan', format: 'money', align: 'right', width: 16 },
        ],
        rows: rows.map((r) => ({ ...r, status: INVOICE_STATUS_LABELS[r.status] ?? r.status })),
        totals: {
          number: 'JAMI', date: '', due_date: '', counterparty_name: '', status: '',
          subtotal: round2(rows.reduce((s, r) => s + r.subtotal, 0)),
          tax_total: round2(rows.reduce((s, r) => s + r.tax_total, 0)),
          total: round2(rows.reduce((s, r) => s + r.total, 0)),
          paid_amount: round2(rows.reduce((s, r) => s + r.paid_amount, 0)),
        },
      };
    }

    case 'payments': {
      const rows = listPayments(db, companyId, { from, to, search: p.search, limit: 2000 });
      return {
        title: 'To‘lovlar',
        subtitle: period,
        columns: [
          { key: 'number', label: 'Raqam', width: 14 },
          { key: 'date', label: 'Sana', format: 'date', width: 12 },
          { key: 'direction', label: 'Yo‘nalish', width: 10 },
          { key: 'kind', label: 'Turi', width: 22 },
          { key: 'counterparty_name', label: 'Kontragent', width: 30 },
          { key: 'cash_account_name', label: 'Hisob', width: 26 },
          { key: 'amount', label: 'Summa', format: 'money', align: 'right', width: 16 },
        ],
        rows: rows.map((r) => ({
          ...r,
          direction: r.direction === 'in' ? 'Kirim' : 'Chiqim',
          kind: PAYMENT_KIND_LABELS[r.kind] ?? r.kind,
        })),
        totals: { number: 'JAMI', date: '', direction: '', kind: '', counterparty_name: '', cash_account_name: '', amount: round2(rows.reduce((s, r) => s + r.amount, 0)) },
      };
    }

    case 'stock': {
      const rows = listStockBalances(db, companyId, { warehouseId: p.warehouseId, search: p.search });
      return {
        title: 'Ombor qoldiqlari',
        subtitle: `${asOf} holatiga`,
        columns: [
          { key: 'sku', label: 'SKU', width: 16 },
          { key: 'name', label: 'Mahsulot', width: 40 },
          { key: 'warehouse_name', label: 'Ombor', width: 24 },
          { key: 'qty', label: 'Miqdor', format: 'number', align: 'right', width: 12 },
          { key: 'unit', label: 'Birlik', width: 10 },
          { key: 'cost_price', label: 'Tannarx', format: 'money', align: 'right', width: 14 },
          { key: 'value', label: 'Qiymat', format: 'money', align: 'right', width: 16 },
        ],
        rows: rows as unknown as Array<Record<string, unknown>>,
        totals: { sku: 'JAMI', name: '', warehouse_name: '', qty: round2(rows.reduce((s, r) => s + r.qty, 0)), unit: '', cost_price: 0, value: round2(rows.reduce((s, r) => s + r.value, 0)) },
      };
    }

    case 'movements': {
      const rows = listStockMovements(db, companyId, { from, to, productId: p.productId, warehouseId: p.warehouseId, limit: 2000 });
      return {
        title: 'Ombor harakatlari',
        subtitle: period,
        columns: [
          { key: 'date', label: 'Sana', format: 'date', width: 12 },
          { key: 'type', label: 'Tur', width: 22 },
          { key: 'sku', label: 'SKU', width: 16 },
          { key: 'product_name', label: 'Mahsulot', width: 34 },
          { key: 'warehouse_name', label: 'Ombor', width: 22 },
          { key: 'qty', label: 'Miqdor', format: 'number', align: 'right', width: 12 },
          { key: 'unit_cost', label: 'Tannarx', format: 'money', align: 'right', width: 14 },
          { key: 'amount', label: 'Summa', format: 'money', align: 'right', width: 16 },
        ],
        rows: rows.map((r) => ({ ...r, type: MOVEMENT_LABELS[r.type as keyof typeof MOVEMENT_LABELS] ?? r.type })),
        totals: { date: '', type: 'JAMI', sku: '', product_name: '', warehouse_name: '', qty: round2(rows.reduce((s, r) => s + r.qty, 0)), unit_cost: 0, amount: round2(rows.reduce((s, r) => s + r.amount, 0)) },
      };
    }

    default:
      throw new Error(`Noma’lum hisobot: ${name}`);
  }
}

export function defaultRange(): { from: string; to: string } {
  const today = todayISO();
  return { from: `${today.slice(0, 7)}-01`, to: lastDayOfMonth(today) > today ? today : lastDayOfMonth(today) };
}
