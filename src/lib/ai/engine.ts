import type { DB } from '@/lib/db';
import { addDays, addMonths, diffDays, endOfMonth, lastDayOfMonth, startOfMonth, todayISO } from '@/lib/core/dates';
import { growth, round2, sum2 } from '@/lib/core/money';
import { profitAndLoss } from '@/lib/accounting/reports';
import { cashAccountsWithBalance, cashForecast, budgetVsActual, paymentCalendar } from '@/lib/services/finance';
import { outstandingAsOf, resolvePeriod, type Period, businessAnalytics } from '@/lib/services/analytics';
import { lowStockProducts } from '@/lib/services/inventory';
import { taxOverview } from '@/lib/services/taxes';
import { productionAnalytics } from '@/lib/services/production';
import { getSetting } from '@/lib/services/settings';

export type AiLabel = 'FAKT' | 'TAXMIN' | 'TAVSIYA';

export interface EvidenceRecord {
  type: 'invoice' | 'payment' | 'journal' | 'product' | 'customer' | 'supplier' | 'account' | 'stock' | 'tax' | 'production' | 'payroll' | 'budget';
  ref: string;
  date?: string;
  amount?: number;
  description: string;
}

export interface AiBlock {
  label: AiLabel;
  title: string;
  text: string;
  amount?: number;
}

export interface AiAction {
  type: 'report' | 'payment_request' | 'purchase_request' | 'reminder' | 'open';
  label: string;
  description: string;
  permission: string;
  params: Record<string, unknown>;
}

/** One headline figure shown on the statistics panel next to the robot. */
export type AiStatKind = 'money' | 'percent' | 'count' | 'text';
export type AiTone = 'brand' | 'success' | 'danger' | 'warning' | 'info' | 'neutral';

export interface AiStat {
  key: string;
  label: string;
  value: number | string;
  kind: AiStatKind;
  tone?: AiTone;
}

export interface AiChartItem {
  label: string;
  value: number;
}

/** A small bar chart for the statistics panel. */
export interface AiChart {
  title: string;
  kind: 'money' | 'count';
  items: AiChartItem[];
}

export interface AiResponse {
  intent: string;
  answer: string;
  /** The answer plus a short reading of the figures — what the robot says out loud. */
  explanation: string;
  blocks: AiBlock[];
  evidence: EvidenceRecord[];
  actions: AiAction[];
  metrics: Record<string, number | string | null>;
  /** Headline figures for the statistics panel. */
  stats: AiStat[];
  /** Optional bar chart for the statistics panel. */
  chart: AiChart | null;
  missingData: string[];
  period: { from: string; to: string; label: string };
  mode: 'demo' | 'provider' | 'gemini';
  providerNote?: string;
}

export const SUGGESTED_QUESTIONS = [
  'Bu oy qancha foyda qildik?',
  'Korxonamiz haqida ma’lumot ber',
  'Foydamiz nima sababdan kamaydi?',
  'Qaysi mijozlar bizdan eng ko‘p qarzdor?',
  'Korxonamizda hozir qancha pul bor?',
  'Zavodimizda nima ishlab chiqariladi?',
  'Qaysi mahsulot eng ko‘p sotilyapti?',
  'Zavodimizda nechta xodim ishlaydi?',
  'Kelasi oyda qancha to‘lov qilishimiz kerak?',
  'Omborda qaysi mahsulot kamayib qoldi?',
  'Xarajatlarimiz qaysi yo‘nalishda ko‘paygan?',
  'Biznesimizning moliyaviy holatini tahlil qil.',
  'Bugungi tushumimiz qancha?',
];

export const money = (n: number) => `${round2(n).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} so‘m`;
export const pct = (n: number | null) => (n === null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);

/* ───────────────────────── Intent detection ───────────────────────── */

const has = (q: string, re: RegExp) => re.test(q);

/** Words that mean the question is about figures rather than about the company itself. */
const FIGURE_WORD = /(foyda|profit|pribyl|tushum|daromad|sotuv|savdo|xarajat|rasxod|qarz|debitor|kreditor|pul|kassa|soliq|maosh|ish haqi|zarplata|byudjet|prognoz|to'lov|tolov|marja|rentabellik|hisobot|balans|tahlil|qoldiq|tannarx|brak|chiqindi|oqim)/;
const COMPANY_WORD = /(kompaniya|korxona|zavod|fabrika|tashkilot|firma|biznes)/;
const COMPANY_PHRASE = /(ma'lumot ber|malumot ber|tanishtir|tanish|nima bilan shug'ullan|qanday (kompaniya|korxona|zavod|firma|tashkilot|biznes)|kim rahbar|rahbari kim|direktori kim|rahbar|manzil|rekvizit|stir|inn\b|telefon|pochta|email|sayt|qachon (ochilgan|tashkil)|tarix|nechta xodim|necha kishi|nechta odam|nechta mahsulot|mahsulotlar|nima ishlab chiqar|ishlab chiqariladi|bo'limlar|filiallar|sexlar|omborlar|joylashgan|qayerda)/;

/** “Tell me about the company / the plant”: profile, staff, products, address, structure. */
export function isCompanyQuestion(q: string): boolean {
  if (/(biz haqimizda|o'zimiz haqida|bizning haqimizda|(kompaniya|korxona|zavod|fabrika|tashkilot|firma|biznes) haqida)/.test(q)) return true;
  if (FIGURE_WORD.test(q)) return false;
  if (/(kompaniyamiz|korxonamiz|zavodimiz|firmamiz|tashkilotimiz|bizning (kompaniya|korxona|zavod|firma|tashkilot))/.test(q)) return true;
  if (COMPANY_WORD.test(q) && COMPANY_PHRASE.test(q)) return true;
  return /(stir|inn)\b|rekvizit|manzilimiz|telefon raqamimiz|email manzilimiz|pochta manzilimiz|(^|\s)(rahbar|direktor|bosh buxgalter)(\s|$)/.test(q);
}

export function detectIntent(question: string): string {
  const q = question.toLowerCase().replace(/[’‘`]/g, "'");
  const revenueWord = /(tushum|daromad|sotuv|savdo|revenue|sales|vyruchka)/;
  if (has(q, /(foyda|profit|pribyl).*(kamay|pasay|tush|qisqar|yomon|sabab|nega|nima uchun)|(kamay|pasay|tush|qisqar).*(foyda|profit)|why.*profit/)) return 'profit_decline';
  if (has(q, /(bugun|today|segodnya|shu kun)/) && revenueWord.test(q)) return 'today_revenue';
  if (has(q, /(qarzdor|debitor|qarz|qarzdorlik|debt|dolzh)/)) return 'debtors';
  if (has(q, /(qaysi|eng).*(mahsulot|tovar|product).*(ko'p|sotil|top)|(mahsulot|tovar).*(eng ko'p|ko'p sotil)|top product/)) return 'top_products';
  if (has(q, /(ombor|qoldiq|tugab|kamayib|stock|sklad|zaxira)/)) return 'low_stock';
  if (has(q, /(qancha pul|pul qoldig|pul bor|kassa|bank|cash|dengi|likvid)/)) return 'cash';
  if (has(q, /(prognoz|kelajak|keyingi oy|kelasi oy|forecast|prognoz)/)) return 'forecast';
  if (has(q, /(to'lov|tolov|to'lash|tolash|kreditor|payment|oplata)/)) return 'upcoming_payments';
  if (has(q, /(soliq|qqs|jshds|ijtimoiy|tax|nalog)/)) return 'tax';
  if (isCompanyQuestion(q)) return 'company';
  if (has(q, /(ish haqi|maosh|xodimlar|payroll|salary|zarplata)/)) return 'payroll';
  if (has(q, /(ishlab chiqarish|tannarx|brak|chiqindi|production|proizvod)/)) return 'production';
  if (has(q, /(byudjet|reja-fakt|budget|plan)/)) return 'budget';
  if (has(q, /(marja|rentabellik|margin|marzha)/)) return 'margin';
  if (has(q, /(xarajat|rasxod|expense|cost)/)) return 'expenses';
  if (has(q, /(foyda|profit|pribyl)/)) return 'profit';
  if (revenueWord.test(q)) return 'revenue';
  if (has(q, /(ta'minotchi|taminotchi|xarid|supplier|postavshik)/)) return 'suppliers';
  if (has(q, /(mijoz|customer|klient)/)) return 'customers';
  if (has(q, /(hisobot|balans|report|otchet)/)) return 'report';
  if (has(q, /(tahlil|holat|umumiy|biznes|analyze|health|audit)/)) return 'health';
  if (has(q, /(salom|assalomu|hello|hi\b|yordam|nima qila|qanday ishlay|qanday yordam)/)) return 'greeting';
  return 'unknown';
}

export function detectPeriod(question: string, fallback = 'month'): string {
  const q = question.toLowerCase().replace(/[’‘`]/g, "'");
  if (/(bugun|today|segodnya)/.test(q)) return 'today';
  if (/(shu hafta|bu hafta|this week)/.test(q)) return 'week';
  if (/(o'tgan oy|otgan oy|last month)/.test(q)) return 'last_month';
  if (/(shu oy|bu oy|this month|oylik)/.test(q)) return 'month';
  if (/(chorak|quarter)/.test(q)) return 'quarter';
  if (/(shu yil|bu yil|this year|yillik)/.test(q)) return 'year';
  if (/(30 kun|30 days)/.test(q)) return 'last30';
  return fallback;
}

/* ───────────────────────── Fact builders ───────────────────────── */

interface Ctx {
  db: DB;
  companyId: string;
  today: string;
  period: Period;
  blocks: AiBlock[];
  evidence: EvidenceRecord[];
  actions: AiAction[];
  metrics: Record<string, number | string | null>;
  missing: string[];
  /** Set by a handler that builds its own chart (otherwise derived from the metrics / evidence). */
  chart?: AiChart | null;
  /** Extra sentences the robot adds after the one-line answer. */
  extra?: string;
}

function fact(c: Ctx, title: string, text: string, amount?: number) {
  c.blocks.push({ label: 'FAKT', title, text, amount });
}
function estimate(c: Ctx, title: string, text: string, amount?: number) {
  c.blocks.push({ label: 'TAXMIN', title, text, amount });
}
function advice(c: Ctx, title: string, text: string) {
  c.blocks.push({ label: 'TAVSIYA', title, text });
}

function salesByProduct(c: Ctx, from: string, to: string) {
  return c.db
    .prepare(
      `SELECT p.id, p.name, p.sku, p.unit, COALESCE(SUM(il.line_total), 0) AS revenue, COALESCE(SUM(il.qty), 0) AS qty,
              COALESCE(SUM(il.cost_amount), 0) AS cost
       FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id JOIN products p ON p.id = il.product_id
       WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
       GROUP BY p.id ORDER BY revenue DESC`,
    )
    .all(c.companyId, from, to) as Array<{ id: string; name: string; sku: string; unit: string; revenue: number; qty: number; cost: number }>;
}

function salesByCustomer(c: Ctx, from: string, to: string) {
  return c.db
    .prepare(
      `SELECT cu.id, cu.name, COALESCE(SUM(il.line_total), 0) AS revenue, COUNT(DISTINCT i.id) AS invoices
       FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id JOIN customers cu ON cu.id = i.counterparty_id
       WHERE i.company_id=? AND i.type='sales' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
       GROUP BY cu.id ORDER BY revenue DESC`,
    )
    .all(c.companyId, from, to) as Array<{ id: string; name: string; revenue: number; invoices: number }>;
}

function expensesByAccount(c: Ctx, from: string, to: string) {
  return c.db
    .prepare(
      `SELECT a.id, a.code, a.name, a.subtype, COALESCE(SUM(jl.debit - jl.credit), 0) AS amount
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense'
       GROUP BY a.id HAVING ABS(SUM(jl.debit - jl.credit)) > 0.01 ORDER BY amount DESC`,
    )
    .all(c.companyId, from, to) as Array<{ id: string; code: string; name: string; subtype: string | null; amount: number }>;
}

function topInvoices(c: Ctx, from: string, to: string, type: 'sales' | 'purchase', limit = 5) {
  const table = type === 'sales' ? 'customers' : 'suppliers';
  return c.db
    .prepare(
      `SELECT i.id, i.number, i.date, i.total, i.status, cp.name AS cp_name
       FROM invoices i JOIN ${table} cp ON cp.id = i.counterparty_id
       WHERE i.company_id=? AND i.type=? AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
       ORDER BY i.total DESC LIMIT ?`,
    )
    .all(c.companyId, type, from, to, limit) as Array<{ id: string; number: string; date: string; total: number; status: string; cp_name: string }>;
}

function addInvoiceEvidence(c: Ctx, rows: Array<{ id: string; number: string; date: string; total: number; cp_name: string }>, type: 'sales' | 'purchase') {
  for (const r of rows) {
    c.evidence.push({ type: 'invoice', ref: r.number, date: r.date, amount: r.total, description: `${type === 'sales' ? 'Sotuv' : 'Xarid'} — ${r.cp_name}` });
  }
}

function checkData(c: Ctx, from: string, to: string): boolean {
  const sales = (c.db
    .prepare("SELECT COUNT(*) AS n FROM invoices WHERE company_id=? AND type='sales' AND status IN ('posted','partial','paid') AND date BETWEEN ? AND ?")
    .get(c.companyId, from, to) as { n: number }).n;
  const entries = (c.db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE company_id=? AND status='posted'").get(c.companyId) as { n: number }).n;
  if (entries === 0) {
    c.missing.push('Kompaniyada birorta ham buxgalteriya yozuvi yo‘q. AI CFO tahlili uchun kamida sotuv hisob-fakturalari, to‘lovlar yoki xarajatlar kiritilishi kerak.');
    return false;
  }
  if (sales === 0) c.missing.push(`Tanlangan davrda (${from} — ${to}) sotuv hisob-fakturalari yo‘q.`);
  return true;
}

/* ───────────────────────── Statistics panel ───────────────────────── */

type Spec = [key: string, label: string, kind: AiStatKind, tone?: AiTone | 'sign' | 'inverse'];
type ChartSpec = { title: string; kind: 'money' | 'count'; items: Array<[key: string, label: string]> };

/** Which metrics each intent shows as headline tiles, and in which order. */
const STAT_SPECS: Record<string, Spec[]> = {
  profit: [['revenue', 'Tushum', 'money'], ['expenses', 'Xarajatlar', 'money', 'warning'], ['netProfit', 'Sof foyda', 'money', 'sign'], ['netMargin', 'Sof marja', 'percent', 'sign']],
  revenue: [['revenue', 'Tushum', 'money', 'brand'], ['expenses', 'Xarajatlar', 'money', 'warning'], ['netProfit', 'Sof foyda', 'money', 'sign'], ['netMargin', 'Sof marja', 'percent', 'sign']],
  profit_decline: [['netProfit', 'Sof foyda', 'money', 'sign'], ['prevNetProfit', 'Oldingi davr', 'money', 'neutral'], ['delta', 'Farq', 'money', 'sign'], ['growth', 'O‘zgarish', 'percent', 'sign']],
  today_revenue: [['receipts', 'Tushum', 'money', 'success'], ['invoiced', 'Sotuv', 'money'], ['invoices', 'Hisob-fakturalar', 'count'], ['vat', 'QQS', 'money', 'neutral']],
  debtors: [['total', 'Jami qarzdorlik', 'money', 'warning'], ['overdueTotal', 'Muddati o‘tgan', 'money', 'danger'], ['customers', 'Mijozlar', 'count'], ['overdueCustomers', 'Kechikkan hisob-fakturalar', 'count', 'danger']],
  top_products: [['totalRevenue', 'Jami tushum', 'money', 'brand'], ['products', 'Mahsulotlar', 'count']],
  cash: [['total', 'Jami pul', 'money', 'success'], ['cash', 'Kassa', 'money'], ['bank', 'Bank', 'money'], ['dayIn', 'Bugungi kirim', 'money', 'info'], ['dayOut', 'Bugungi chiqim', 'money', 'warning']],
  upcoming_payments: [['total', 'To‘lovlar', 'money', 'warning'], ['count', 'To‘lovlar soni', 'count']],
  low_stock: [['count', 'Kam qolgan', 'count', 'warning'], ['positions', 'Ombor pozitsiyalari', 'count'], ['value', 'Ombor qiymati', 'money']],
  expenses: [['total', 'Xarajatlar', 'money', 'warning'], ['prevTotal', 'Oldingi davr', 'money', 'neutral'], ['growth', 'O‘zgarish', 'percent', 'inverse']],
  health: [['revenue', 'Tushum', 'money', 'brand'], ['netProfit', 'Sof foyda', 'money', 'sign'], ['netMargin', 'Sof marja', 'percent', 'sign'], ['cash', 'Pul', 'money', 'success'], ['receivable', 'Debitorlik', 'money', 'warning'], ['payable', 'Kreditorlik', 'money', 'neutral']],
  tax: [['totalLiability', 'Soliq majburiyati', 'money', 'warning']],
  payroll: [['gross', 'Hisoblangan', 'money'], ['net', 'Qo‘lga tegadigan', 'money', 'success'], ['headcount', 'Xodimlar', 'count'], ['employerCost', 'Ish beruvchi xarajati', 'money', 'warning']],
  production: [['orders', 'Buyurtmalar', 'count'], ['completed', 'Yakunlangan', 'count', 'success'], ['defectRate', 'Brak ulushi', 'percent', 'warning'], ['actualCost', 'Fakt tannarx', 'money'], ['standardCost', 'Me’yoriy tannarx', 'money', 'neutral']],
  budget: [['planned', 'Reja', 'money', 'neutral'], ['actual', 'Fakt', 'money', 'warning'], ['lines', 'Qatorlar', 'count']],
  forecast: [['opening', 'Hozirgi pul', 'money'], ['endBalance', 'Prognoz', 'money', 'sign'], ['minBalance', 'Eng past nuqta', 'money', 'sign'], ['totalIn', 'Kirim', 'money', 'info'], ['totalOut', 'Chiqim', 'money', 'warning']],
  margin: [['grossMargin', 'Yalpi marja', 'percent', 'sign'], ['netMargin', 'Sof marja', 'percent', 'sign']],
  customers: [['customers', 'Faol mijozlar', 'count'], ['total', 'Tushum', 'money', 'brand']],
  suppliers: [['suppliers', 'Ta’minotchilar', 'count'], ['purchases', 'Xaridlar', 'money'], ['payable', 'Kreditorlik', 'money', 'warning']],
  company: [['employees', 'Xodimlar', 'count', 'brand'], ['products', 'Mahsulotlar', 'count'], ['customers', 'Mijozlar', 'count'], ['suppliers', 'Ta’minotchilar', 'count']],
  product: [['stock', 'Ombordagi qoldiq', 'count'], ['salePrice', 'Sotuv narxi', 'money'], ['costPrice', 'Tannarx', 'money', 'neutral'], ['revenue', 'Davr tushumi', 'money', 'brand']],
  customer: [['revenue', 'Davr tushumi', 'money', 'brand'], ['outstanding', 'Qarzdorlik', 'money', 'warning'], ['invoices', 'Hisob-fakturalar', 'count']],
  supplier: [['purchases', 'Xaridlar', 'money'], ['payable', 'Kreditorlik', 'money', 'warning'], ['invoices', 'Hisob-fakturalar', 'count']],
  employee: [['salary', 'Oylik maosh', 'money'], ['years', 'Ish staji', 'count']],
};

/** Charts built from the metrics; every other intent falls back to the evidence rows. */
const CHART_SPECS: Record<string, ChartSpec> = {
  profit: { title: 'Tushum, xarajat va foyda', kind: 'money', items: [['revenue', 'Tushum'], ['expenses', 'Xarajatlar'], ['netProfit', 'Sof foyda']] },
  revenue: { title: 'Tushum, xarajat va foyda', kind: 'money', items: [['revenue', 'Tushum'], ['expenses', 'Xarajatlar'], ['netProfit', 'Sof foyda']] },
  profit_decline: { title: 'Sof foyda: joriy va oldingi davr', kind: 'money', items: [['netProfit', 'Joriy davr'], ['prevNetProfit', 'Oldingi davr']] },
  cash: { title: 'Pul qoldig‘i', kind: 'money', items: [['cash', 'Kassa'], ['bank', 'Bank']] },
  health: { title: 'Asosiy ko‘rsatkichlar', kind: 'money', items: [['revenue', 'Tushum'], ['netProfit', 'Sof foyda'], ['cash', 'Pul'], ['receivable', 'Debitorlik'], ['payable', 'Kreditorlik']] },
  payroll: { title: 'Ish haqi', kind: 'money', items: [['gross', 'Hisoblangan'], ['net', 'Qo‘lga tegadigan']] },
  production: { title: 'Tannarx: fakt va me’yor', kind: 'money', items: [['actualCost', 'Fakt'], ['standardCost', 'Me’yor']] },
  budget: { title: 'Byudjet: reja va fakt', kind: 'money', items: [['planned', 'Reja'], ['actual', 'Fakt']] },
  forecast: { title: 'Pul oqimi prognozi', kind: 'money', items: [['opening', 'Hozir'], ['totalIn', 'Kirim'], ['totalOut', 'Chiqim'], ['endBalance', 'Yakun']] },
};

const EVIDENCE_TITLES: Record<EvidenceRecord['type'], string> = {
  invoice: 'Eng yirik hisob-fakturalar',
  payment: 'Eng yirik to‘lovlar',
  journal: 'Eng yirik yozuvlar',
  product: 'Mahsulotlar bo‘yicha',
  customer: 'Mijozlar bo‘yicha',
  supplier: 'Ta’minotchilar bo‘yicha',
  account: 'Hisoblar bo‘yicha',
  stock: 'Ombor qoldig‘i qiymati',
  tax: 'Soliq davrlari',
  production: 'Mahsulotlar bo‘yicha tannarx',
  payroll: 'Ish haqi',
  budget: 'Byudjet moddalari',
};

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toneFor(tone: AiTone | 'sign' | 'inverse' | undefined, value: number | string): AiTone | undefined {
  if (tone !== 'sign' && tone !== 'inverse') return tone;
  const n = num(value);
  if (n === null) return 'neutral';
  const good = tone === 'sign' ? n > 0 : n < 0;
  const bad = tone === 'sign' ? n < 0 : n > 0;
  return good ? 'success' : bad ? 'danger' : 'neutral';
}

function buildStats(intent: string, metrics: Record<string, number | string | null>): AiStat[] {
  const spec = STAT_SPECS[intent];
  if (!spec) return [];
  const out: AiStat[] = [];
  for (const [key, label, kind, tone] of spec) {
    const raw = metrics[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const value = kind === 'text' || typeof raw === 'string' ? String(raw) : Number(raw);
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    out.push({ key, label, value, kind, tone: toneFor(tone, value) });
  }
  return out;
}

function buildChart(intent: string, metrics: Record<string, number | string | null>, evidence: EvidenceRecord[]): AiChart | null {
  const spec = CHART_SPECS[intent];
  if (spec) {
    const items = spec.items
      .map(([key, label]) => ({ label, value: num(metrics[key]) ?? 0 }))
      .filter((i) => Math.abs(i.value) > 0.01);
    if (items.length >= 2) return { title: spec.title, kind: spec.kind, items };
  }
  const priced = evidence.filter((e) => num(e.amount) !== null && Math.abs(Number(e.amount)) > 0.01);
  if (!priced.length) return null;
  const types = new Set(priced.map((e) => e.type));
  const title = types.size === 1 ? EVIDENCE_TITLES[priced[0].type] : 'Eng yirik yozuvlar';
  const items = [...priced]
    .sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)))
    .slice(0, 5)
    .map((e) => ({ label: e.description, value: Number(e.amount) }));
  return { title, kind: 'money', items };
}

/** A sentence or two that reads the headline figures out loud. */
function buildExplanation(intent: string, answer: string, m: Record<string, number | string | null>): string {
  const n = (k: string) => num(m[k]);
  const parts: string[] = [];
  if (intent === 'profit' || intent === 'revenue') {
    if (n('netMargin') !== null) parts.push(`Sof marja ${n('netMargin')!.toFixed(1)}%.`);
    if ((n('prevNetProfit') ?? 0) < 0 && (n('netProfit') ?? 0) > 0) parts.push('Oldingi davrda zarar bo‘lgan, hozir foydaga chiqdik.');
    else if (n('growth') !== null) parts.push(`Oldingi davrga nisbatan foyda ${pct(n('growth'))} o‘zgargan.`);
  } else if (intent === 'today_revenue') {
    if (n('invoices') !== null) parts.push(`Bugun ${n('invoices')} ta hisob-faktura chiqarilgan${n('vat') ? `, QQS ${money(n('vat')!)}` : ''}.`);
  } else if (intent === 'debtors') {
    if (n('overdueTotal') !== null && n('overdueTotal')! > 0) parts.push(`Muddati o‘tgan qarz ${money(n('overdueTotal')!)}, ${n('overdueCustomers') ?? 0} ta hisob-faktura kechikmoqda.`);
  } else if (intent === 'cash') {
    if (n('dayIn') !== null || n('dayOut') !== null) parts.push(`Bugun kirim ${money(n('dayIn') ?? 0)}, chiqim ${money(n('dayOut') ?? 0)}.`);
  } else if (intent === 'payroll') {
    const gross = n('gross');
    const head = n('headcount');
    if (gross !== null && head) parts.push(`O‘rtacha oylik maosh ${money(gross / head)}.`);
  } else if (intent === 'budget') {
    const planned = n('planned');
    const actual = n('actual');
    if (planned && actual !== null) parts.push(`Byudjetning ${round2((actual / planned) * 100)}% i ishlatilgan.`);
  } else if (intent === 'production') {
    if (n('defectRate') !== null && (n('completed') ?? 0) > 0) parts.push(`Brak ulushi ${n('defectRate')}%.`);
  } else if (intent === 'forecast') {
    if (n('minBalance') !== null) parts.push(`Eng past nuqta ${money(n('minBalance')!)}.`);
  } else if (intent === 'expenses') {
    if (n('growth') !== null) parts.push(`Oldingi davrga nisbatan xarajatlar ${pct(n('growth'))} o‘zgargan.`);
  }
  return [answer, ...parts].filter(Boolean).join(' ').trim();
}

/* ───────────────────────── Intent handlers ───────────────────────── */

function handleProfit(c: Ctx, focus: 'profit' | 'revenue') {
  const { from, to, prevFrom, prevTo } = c.period;
  const pnl = profitAndLoss(c.db, c.companyId, from, to);
  const prev = profitAndLoss(c.db, c.companyId, prevFrom, prevTo);
  const revenue = round2(pnl.salesRevenue + pnl.otherIncome + pnl.financialIncome);
  const prevRevenue = round2(prev.salesRevenue + prev.otherIncome + prev.financialIncome);
  const expenses = round2(pnl.cogs + pnl.operatingExpenses + pnl.financialExpense + pnl.otherExpense + pnl.incomeTax);
  const g = growth(pnl.netProfit, prev.netProfit);

  c.metrics = {
    revenue, expenses, grossProfit: pnl.grossProfit, netProfit: pnl.netProfit,
    netMargin: pnl.netMargin, grossMargin: pnl.grossMargin, growth: g, prevRevenue, prevNetProfit: prev.netProfit,
  };

  if (focus === 'revenue') {
    fact(c, `Tushum: ${money(revenue)}`, `${c.period.label} davomida sotuv tushumi ${money(revenue)} (QQS siz). Oldingi davrda ${money(prevRevenue)} — o‘zgarish ${pct(growth(revenue, prevRevenue))}.`);
    const customers = salesByCustomer(c, from, to).slice(0, 3);
    if (customers.length) {
      fact(c, 'Eng yirik mijozlar', customers.map((x) => `${x.name} — ${money(x.revenue)}`).join('; ') + '.');
      for (const x of customers) c.evidence.push({ type: 'customer', ref: x.id, amount: x.revenue, description: x.name });
    }
    const products = salesByProduct(c, from, to).slice(0, 3);
    if (products.length) fact(c, 'Eng ko‘p sotilgan mahsulotlar', products.map((p) => `${p.name} — ${money(p.revenue)}`).join('; ') + '.');
    addInvoiceEvidence(c, topInvoices(c, from, to, 'sales'), 'sales');
    c.actions.push({ type: 'report', label: 'Sotuv hisobotini ochish', description: 'Sotuv hisoboti (davr filtri bilan)', permission: 'reports.view', params: { report: 'invoices', type: 'sales', from, to } });
    advice(c, 'Keyingi qadam', revenue < prevRevenue ? 'Tushum pasaygan: eng katta mijozlar bilan ishlashni kuchaytiring va yangi buyurtmalar oqimini ko‘rib chiqing.' : 'Tushum o‘sgan: o‘sish sur’atini saqlash uchun eng talabgir mahsulotlarga zaxira yetarli bo‘lishini tekshiring.');
    return `Sotuv tushumi ${money(revenue)}ni tashkil etdi (${c.period.label}).`;
  }

  fact(c, `Sof foyda: ${money(pnl.netProfit)}`, `${c.period.label} davomida tushum ${money(revenue)}, xarajatlar ${money(expenses)}, sof foyda ${money(pnl.netProfit)}. Yalpi foyda ${money(pnl.grossProfit)} (${pnl.grossMargin}%), sof marja ${pnl.netMargin}%.`);
  fact(c, 'Oldingi davr bilan taqqoslash', `Oldingi davrda sof foyda ${money(prev.netProfit)} edi — o‘zgarish ${pct(g)}. Tushum ${pct(growth(revenue, prevRevenue))}, xarajatlar ${pct(growth(expenses, round2(prev.cogs + prev.operatingExpenses + prev.financialExpense + prev.otherExpense + prev.incomeTax)))}.`);
  if (g !== null && g < -5) {
    fact(c, 'Foyda pasayishiga ta’sir qilgan omillar', `Tannarx ${money(pnl.cogs)} (oldingi ${money(prev.cogs)}), operatsion xarajatlar ${money(pnl.operatingExpenses)} (oldingi ${money(prev.operatingExpenses)}), soliq ${money(pnl.incomeTax)}.`);
  }

  const today = c.today;
  if (to >= today && from <= today) {
    const elapsed = diffDays(from, today) + 1;
    const total = diffDays(from, lastDayOfMonth(from)) + 1;
    if (elapsed < total && pnl.netProfit > 0) {
      const projected = round2((pnl.netProfit / elapsed) * total);
      estimate(c, `Oy oxirigacha prognoz: ~${money(projected)}`, `Joriy sur’at (${elapsed} kun ichida ${money(pnl.netProfit)}) saqlansa, oy oxirida sof foyda taxminan ${money(projected)} bo‘ladi. Bu hisob taxminiy — haqiqiy natija keyingi sotuv va xarajatlarga bog‘liq.`);
    }
  }

  const products = salesByProduct(c, from, to).slice(0, 3);
  if (products.length) {
    fact(c, 'Foydaga eng ko‘p ulush qo‘shgan mahsulotlar', products.map((p) => `${p.name} — tushum ${money(p.revenue)}, tannarx ${money(p.cost)}`).join('; ') + '.');
    for (const p of products) c.evidence.push({ type: 'product', ref: p.sku, amount: p.revenue, description: p.name });
  }
  addInvoiceEvidence(c, topInvoices(c, from, to, 'sales', 4), 'sales');

  if (pnl.netMargin < 8) {
    advice(c, 'Marja past', `Sof marja ${pnl.netMargin}% — xarajatlar tushumga nisbatan yuqori. Eng katta xarajat moddalarini qayta ko‘rib chiqing va tannarxni pasaytirish yo‘llarini izlang.`);
  } else if (pnl.netMargin >= 15) {
    advice(c, 'Marja yaxshi', `Sof marja ${pnl.netMargin}% — foydalilik barqaror. O‘sish uchun aylanma mablag‘ni eng foydali mahsulotlarga yo‘naltiring.`);
  } else {
    advice(c, 'Marja o‘rtacha', `Sof marja ${pnl.netMargin}%. Marjani oshirish uchun chegirma siyosati va xarajat nazoratini kuchaytiring.`);
  }
  c.actions.push(
    { type: 'report', label: 'Foyda va zarar hisobotini ochish', description: `P&L — ${from} … ${to}`, permission: 'reports.view', params: { report: 'pnl', from, to } },
    { type: 'open', label: 'Xarajatlar tahliliga o‘tish', description: 'Analitika → xarajatlar', permission: 'analytics.view', params: { path: '/analytics' } },
  );
  return `${c.period.label} davomida sof foyda ${money(pnl.netProfit)}ni tashkil etdi (tushum ${money(revenue)}, xarajatlar ${money(expenses)}).`;
}

function handleProfitDecline(c: Ctx) {
  const { from, to, prevFrom, prevTo } = c.period;
  const pnl = profitAndLoss(c.db, c.companyId, from, to);
  const prev = profitAndLoss(c.db, c.companyId, prevFrom, prevTo);
  const delta = round2(pnl.netProfit - prev.netProfit);
  const g = growth(pnl.netProfit, prev.netProfit);
  c.metrics = { netProfit: pnl.netProfit, prevNetProfit: prev.netProfit, delta, growth: g, revenue: pnl.salesRevenue, prevRevenue: prev.salesRevenue };

  if (Math.abs(delta) < 1) {
    fact(c, 'Foyda o‘zgarmagan', `${c.period.label} va oldingi davrda sof foyda deyarli bir xil: ${money(pnl.netProfit)}. Pasayish kuzatilmadi.`);
    advice(c, 'Tahlilni aniqlashtirish', 'Boshqa davrni tanlang yoki “Xarajatlarimiz qaysi yo‘nalishda ko‘paygan?” deb so‘rang.');
    return `Foyda oldingi davrga nisbatan o‘zgarmagan: ${money(pnl.netProfit)}.`;
  }

  fact(c, delta < 0 ? `Foyda ${money(-delta)} ga kamaydi` : `Foyda ${money(delta)} ga oshdi`, `Sof foyda ${money(prev.netProfit)} dan ${money(pnl.netProfit)} ga o‘zgardi (${pct(g)}).`);

  // Revenue drivers by product
  const cur = new Map(salesByProduct(c, from, to).map((p) => [p.id, p]));
  const prv = new Map(salesByProduct(c, prevFrom, prevTo).map((p) => [p.id, p]));
  const prodDeltas = [...new Set([...cur.keys(), ...prv.keys()])]
    .map((id) => ({
      id,
      name: (cur.get(id) ?? prv.get(id))!.name,
      cur: cur.get(id)?.revenue ?? 0,
      prev: prv.get(id)?.revenue ?? 0,
      delta: round2((cur.get(id)?.revenue ?? 0) - (prv.get(id)?.revenue ?? 0)),
    }))
    .sort((a, b) => a.delta - b.delta);
  const revenueDrop = prodDeltas.filter((p) => p.delta < 0).slice(0, 3);
  const revenueRise = [...prodDeltas].reverse().filter((p) => p.delta > 0).slice(0, 2);

  if (delta < 0) {
    const revDelta = round2(pnl.salesRevenue - prev.salesRevenue);
    if (revDelta < 0) {
      fact(c, `Tushum ${money(-revDelta)} ga kamaydi`, `Sotuv tushumi ${money(prev.salesRevenue)} dan ${money(pnl.salesRevenue)} ga tushdi.${revenueDrop.length ? ' Eng katta pasayish: ' + revenueDrop.map((p) => `${p.name} (${money(p.delta)})`).join('; ') + '.' : ''}`);
      for (const p of revenueDrop) c.evidence.push({ type: 'product', ref: p.id, amount: p.delta, description: `${p.name}: ${money(p.prev)} → ${money(p.cur)}` });
    }
    const expCur = new Map(expensesByAccount(c, from, to).map((e) => [e.id, e]));
    const expPrv = new Map(expensesByAccount(c, prevFrom, prevTo).map((e) => [e.id, e]));
    const expDeltas = [...new Set([...expCur.keys(), ...expPrv.keys()])]
      .map((id) => ({
        code: (expCur.get(id) ?? expPrv.get(id))!.code,
        name: (expCur.get(id) ?? expPrv.get(id))!.name,
        cur: expCur.get(id)?.amount ?? 0,
        prev: expPrv.get(id)?.amount ?? 0,
        delta: round2((expCur.get(id)?.amount ?? 0) - (expPrv.get(id)?.amount ?? 0)),
      }))
      .sort((a, b) => b.delta - a.delta);
    const increases = expDeltas.filter((e) => e.delta > 0).slice(0, 3);
    const totalIncrease = sum2(expDeltas.filter((e) => e.delta > 0).map((e) => e.delta));
    if (totalIncrease > 0) {
      fact(c, `Xarajatlar ${money(totalIncrease)} ga oshdi`, `Xarajatlar o‘sishi: ${increases.map((e) => `${e.name} (+${money(e.delta)})`).join('; ')}.`);
      for (const e of increases) c.evidence.push({ type: 'account', ref: e.code, amount: e.delta, description: `${e.code} ${e.name}: ${money(e.prev)} → ${money(e.cur)}` });
    }
    estimate(c, 'Trend davom etsa', `Agar tushum va xarajatlar shu sur’atda davom etsa, keyingi davrda sof foyda ${money(Math.max(pnl.netProfit + delta, 0))} atrofida bo‘lishi mumkin. Bu taxminiy hisob.`);
    advice(c, 'Nima qilish kerak', [
      revenueDrop.length ? `Pasaygan mahsulotlar bo‘yicha sotuvni tiklash: ${revenueDrop.map((p) => p.name).join(', ')}.` : '',
      increases.length ? `O‘sgan xarajat moddalarini tekshirish: ${increases.map((e) => e.name).join(', ')}.` : '',
      'Chegirma va tannarx siyosatini qayta ko‘rib chiqish.',
    ].filter(Boolean).join(' '));
  } else {
    fact(c, 'O‘sish manbalari', `${revenueRise.length ? 'Tushum o‘sgan mahsulotlar: ' + revenueRise.map((p) => `${p.name} (+${money(p.delta)})`).join('; ') + '.' : ''} Tannarx ${money(prev.cogs)} dan ${money(pnl.cogs)} ga, operatsion xarajatlar ${money(prev.operatingExpenses)} dan ${money(pnl.operatingExpenses)} ga o‘zgardi.`);
    for (const p of revenueRise) c.evidence.push({ type: 'product', ref: p.id, amount: p.delta, description: `${p.name}: ${money(p.prev)} → ${money(p.cur)}` });
    advice(c, 'Nima qilish kerak', 'O‘sish sur’atini saqlang: yetakchi mahsulotlarga zaxira va ishlab chiqarish quvvatini yetarli tuting.');
  }
  addInvoiceEvidence(c, topInvoices(c, from, to, 'sales', 3), 'sales');
  c.actions.push({ type: 'report', label: 'Foyda va zarar hisobotini ochish', description: `P&L — ${from} … ${to}`, permission: 'reports.view', params: { report: 'pnl', from, to } });
  return delta < 0
    ? `Sof foyda oldingi davrga nisbatan ${money(-delta)} ga kamaygan (${pct(g)}). Asosiy sabablar quyida.`
    : `Sof foyda oldingi davrga nisbatan ${money(delta)} ga oshgan (${pct(g)}).`;
}

function handleTodayRevenue(c: Ctx) {
  const today = c.today;
  const inv = c.db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(tax_total), 0) AS vat
       FROM invoices WHERE company_id=? AND type='sales' AND status IN ('posted','partial','paid') AND date=?`,
    )
    .get(c.companyId, today) as { n: number; total: number; vat: number };
  const pay = c.db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM payments
       WHERE company_id=? AND direction='in' AND status='posted' AND date=?`,
    )
    .get(c.companyId, today) as { n: number; total: number };
  const yesterday = c.db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE company_id=? AND direction='in' AND status='posted' AND date=?`,
    )
    .get(c.companyId, addDays(today, -1)) as { total: number };

  c.metrics = { invoices: inv.n, invoiced: inv.total, receipts: pay.total, vat: inv.vat };
  fact(c, `Bugungi tushum: ${money(pay.total)}`, `Bugun (${today}) kassa va bankka ${pay.n} ta to‘lov — jami ${money(pay.total)} tushdi. Kechagi tushum ${money(yesterday.total)}.`);
  fact(c, `Bugungi sotuv: ${money(inv.total)}`, `Bugun ${inv.n} ta hisob-faktura chiqarildi — jami ${money(inv.total)} (shu jumladan QQS ${money(inv.vat)}).`);
  if (inv.n === 0 && pay.n === 0) {
    c.missing.push('Bugun uchun sotuv yoki to‘lov yozuvlari yo‘q.');
  }
  const rows = c.db
    .prepare(
      `SELECT p.id, p.number, p.date, p.amount, COALESCE(c.name, 'Boshqa') AS cp_name
       FROM payments p LEFT JOIN customers c ON c.id = p.counterparty_id
       WHERE p.company_id=? AND p.direction='in' AND p.status='posted' AND p.date=? ORDER BY p.amount DESC LIMIT 5`,
    )
    .all(c.companyId, today) as Array<{ id: string; number: string; date: string; amount: number; cp_name: string }>;
  for (const r of rows) c.evidence.push({ type: 'payment', ref: r.number, date: r.date, amount: r.amount, description: `To‘lov — ${r.cp_name}` });
  advice(c, 'Keyingi qadam', pay.total > yesterday.total ? 'Tushum kechagidan yuqori — bugungi rejani bajarishga e’tibor qarating.' : 'Bugungi to‘lovlar kechagidan kam — muddati kelgan hisob-fakturalar bo‘yicha mijozlar bilan bog‘laning.');
  c.actions.push({ type: 'open', label: 'To‘lovlarni ko‘rish', description: 'Moliya → kirim/chqim', permission: 'finance.view', params: { path: '/payments' } });
  return `Bugungi qayd etilgan tushumingiz ${money(pay.total)}ni tashkil qiladi (${pay.n} ta to‘lov).`;
}

function handleDebtors(c: Ctx) {
  const asOf = c.today;
  const rows = outstandingAsOf(c.db, c.companyId, 'sales', asOf).filter((r) => r.outstanding > 0.01);
  const total = sum2(rows.map((r) => r.outstanding));
  const overdue = rows.filter((r) => r.due_date < asOf);
  const overdueTotal = sum2(overdue.map((r) => r.outstanding));
  const byCustomer = new Map<string, { id: string; name: string; outstanding: number; overdue: number; oldest: number; invoices: number }>();
  for (const r of rows) {
    const cur = byCustomer.get(r.counterparty_id) ?? { id: r.counterparty_id, name: r.counterparty_name, outstanding: 0, overdue: 0, oldest: 0, invoices: 0 };
    cur.outstanding = round2(cur.outstanding + r.outstanding);
    cur.invoices++;
    const d = diffDays(r.due_date, asOf);
    if (d > 0) {
      cur.overdue = round2(cur.overdue + r.outstanding);
      cur.oldest = Math.max(cur.oldest, d);
    }
    byCustomer.set(r.counterparty_id, cur);
  }
  const top = [...byCustomer.values()].sort((a, b) => b.outstanding - a.outstanding).slice(0, 5);
  c.metrics = { total, overdueTotal, customers: byCustomer.size, overdueCustomers: overdue.length };

  if (rows.length === 0) {
    fact(c, 'Debitorlik yo‘q', 'Barcha hisob-fakturalar to‘langan — mijozlar qarzi mavjud emas.');
    return 'Hozirda mijozlar qarzi yo‘q.';
  }
  fact(c, `Jami debitorlik: ${money(total)}`, `${byCustomer.size} ta mijozda jami ${money(total)} qarz bor (${rows.length} ta hisob-faktura). Muddati o‘tgan qarz: ${money(overdueTotal)} (${overdue.length} ta hisob-faktura).`);
  fact(c, 'Eng ko‘p qarzdor mijozlar', top.map((t) => `${t.name} — ${money(t.outstanding)}${t.oldest > 0 ? ` (${t.oldest} kun kechikgan)` : ''}`).join('; ') + '.');
  for (const t of top) c.evidence.push({ type: 'customer', ref: t.id, amount: t.outstanding, description: `${t.name} — ${t.invoices} ta hisob-faktura${t.oldest > 0 ? `, ${t.oldest} kun kechikgan` : ''}` });
  for (const r of overdue.sort((a, b) => b.outstanding - a.outstanding).slice(0, 4)) {
    c.evidence.push({ type: 'invoice', ref: r.number, date: r.due_date, amount: r.outstanding, description: `${r.counterparty_name} — muddat ${r.due_date}` });
  }
  const expected = round2(sum2(rows.map((r) => r.outstanding * (r.due_date >= asOf ? 0.9 : diffDays(r.due_date, asOf) <= 30 ? 0.7 : diffDays(r.due_date, asOf) <= 60 ? 0.5 : 0.25))));
  estimate(c, `30 kun ichida tushishi mumkin: ~${money(expected)}`, `Muddati kelmagan qarzlar 90%, 1–30 kun kechikkani 70%, 31–60 kun 50%, 60+ kun 25% ehtimol bilan hisoblanganda 30 kun ichida taxminan ${money(expected)} tushishi mumkin.`);
  advice(c, 'Nima qilish kerak', overdue.length ? `Muddati o‘tgan ${overdue.length} ta hisob-faktura bo‘yicha ${[...new Set(overdue.map((o) => o.counterparty_name))].slice(0, 3).join(', ')} bilan bog‘laning va to‘lov grafikasini kelishib oling.` : 'Barcha qarzlar muddatida — to‘lov intizomini saqlang.');
  const worst = top.find((t) => t.overdue > 0) ?? top[0];
  if (worst) {
    c.actions.push({
      type: 'reminder', label: `Qarzdorlik eslatmasi tayyorlash — ${worst.name}`,
      description: `${worst.name} uchun qarzdorlik eslatmasi hujjatini yaratadi (tasdiqlashdan so‘ng)`,
      permission: 'sales.manage', params: { customerId: worst.id },
    });
  }
  c.actions.push({ type: 'report', label: 'Mijozlar qarzlari hisoboti', description: 'Qarzdorlik hisoboti', permission: 'reports.view', params: { report: 'invoices', type: 'sales' } });
  return `Jami debitorlik ${money(total)}. Eng ko‘p qarzdor: ${top[0]?.name ?? '—'} — ${money(top[0]?.outstanding ?? 0)}.`;
}

function handleTopProducts(c: Ctx) {
  const { from, to, prevFrom, prevTo } = c.period;
  const cur = salesByProduct(c, from, to);
  const prev = new Map(salesByProduct(c, prevFrom, prevTo).map((p) => [p.id, p.revenue]));
  const total = sum2(cur.map((p) => p.revenue));
  c.metrics = { totalRevenue: total, products: cur.length };
  if (!cur.length) {
    c.missing.push('Tanlangan davrda sotuv yozuvlari yo‘q.');
    return 'Tanlangan davrda sotuv yozuvlari topilmadi.';
  }
  const top = cur.slice(0, 5);
  fact(c, 'Eng ko‘p sotilayotgan mahsulotlar', top.map((p) => `${p.name} — ${money(p.revenue)} (${p.qty.toLocaleString('ru-RU')} ${p.unit})`).join('; ') + '.');
  for (const p of top) {
    c.evidence.push({ type: 'product', ref: p.sku, amount: p.revenue, description: `${p.name} — ${p.qty.toLocaleString('ru-RU')} ${p.unit}, ulush ${total > 0 ? round2((p.revenue / total) * 100) : 0}%` });
  }
  const top1 = top[0];
  const share = total > 0 ? round2((top1.revenue / total) * 100) : 0;
  fact(c, `Yetakchi mahsulot ulushi: ${share}%`, `“${top1.name}” jami tushumning ${share}% ini tashkil qiladi. Oldingi davrda ${money(prev.get(top1.id) ?? 0)} — o‘zgarish ${pct(growth(top1.revenue, prev.get(top1.id) ?? 0))}.`);
  if (share > 50) {
    estimate(c, 'Konsentratsiya riski', `Tushumning ${share}% i bitta mahsulotga bog‘liq. Talab pasaysa, tushum sezilarli kamayishi mumkin.`);
    advice(c, 'Diversifikatsiya', 'Boshqa mahsulotlar sotuvini kengaytirib, xavfni kamaytiring.');
  } else {
    advice(c, 'Keyingi qadam', `“${top1.name}” uchun ombor zaxirasini tekshiring va ishlab chiqarish rejasini sotuv sur’atiga moslang.`);
  }
  c.actions.push({ type: 'open', label: 'Mahsulotlar tahliliga o‘tish', description: 'Analitika → mahsulotlar', permission: 'analytics.view', params: { path: '/products' } });
  return `Eng ko‘p sotilayotgan mahsulot — “${top1.name}”: ${money(top1.revenue)} (${top1.qty.toLocaleString('ru-RU')} ${top1.unit}).`;
}

function handleCash(c: Ctx) {
  const today = c.today;
  const accounts = cashAccountsWithBalance(c.db, c.companyId, today).filter((a) => a.is_active);
  const total = sum2(accounts.map((a) => a.balance));
  const cash = sum2(accounts.filter((a) => a.type === 'cash').map((a) => a.balance));
  const bank = round2(total - cash);
  const dayIn = (c.db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE company_id=? AND direction='in' AND status='posted' AND date=?").get(c.companyId, today) as { t: number }).t;
  const dayOut = (c.db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE company_id=? AND direction='out' AND status='posted' AND date=?").get(c.companyId, today) as { t: number }).t;
  c.metrics = { total, cash, bank, dayIn, dayOut };

  fact(c, `Jami pul: ${money(total)}`, `Hozir (${today}) kassa ${money(cash)}, bank hisoblari ${money(bank)}.`);
  if (accounts.length) {
    fact(c, 'Hisoblar bo‘yicha', accounts.map((a) => `${a.name}: ${money(a.balance)}`).join('; ') + '.');
    for (const a of accounts) c.evidence.push({ type: 'account', ref: a.account_code, amount: a.balance, description: `${a.name} (${a.type === 'cash' ? 'kassa' : 'bank'})` });
  }
  fact(c, 'Bugungi harakat', `Bugun kirim ${money(dayIn)}, chiqim ${money(dayOut)}, sof o‘zgarish ${money(dayIn - dayOut)}.`);

  const fc = cashForecast(c.db, c.companyId, 30);
  estimate(c, `30 kunlik prognoz: ${money(fc.endBalance)}`, `Kutilayotgan kirim ${money(fc.totalIn)}, chiqim ${money(fc.totalOut)}. Eng past nuqta ~${money(fc.min.balance)} (${fc.min.date}). Bu taxminiy hisob — debitorlik yig‘ilishi va yangi xarajatlar natijani o‘zgartiradi.`);
  if (fc.min.balance < 0) {
    estimate(c, 'Likvidlik riski', `Prognoz bo‘yicha ${fc.min.date} sanada pul qoldig‘i manfiy bo‘lishi mumkin.`);
    advice(c, 'Shoshilinch choralar', 'Muddati o‘tgan debitorlikni yig‘ishni tezlashtiring va yirik to‘lovlarni keyinga suring.');
  } else {
    advice(c, 'Keyingi qadam', 'To‘lov kalendarini ko‘rib chiqing va bo‘sh turgan mablag‘ni qisqa muddatli depozitga yo‘naltirish imkonini baholang.');
  }
  c.actions.push(
    { type: 'open', label: 'Pul oqimi hisoboti', description: 'Moliya → pul oqimi', permission: 'finance.view', params: { path: '/reports?report=cash-flow' } },
    { type: 'open', label: 'To‘lov kalendari', description: 'Moliya → to‘lov kalendari', permission: 'finance.view', params: { path: '/finance?tab=calendar' } },
  );
  return `Korxonada hozir jami ${money(total)} pul bor (kassa ${money(cash)}, bank ${money(bank)}).`;
}

function handleUpcomingPayments(c: Ctx) {
  const today = c.today;
  const q = c.period.key;
  let from = today;
  let to = addDays(today, 30);
  if (q === 'next_month') {
    const next = addMonths(startOfMonth(today), 1);
    from = next;
    to = endOfMonth(next);
  }
  const items = paymentCalendar(c.db, c.companyId, from, to, false);
  const outflows = items.filter((i) => i.type !== 'customer');
  const total = sum2(outflows.map((i) => i.amount));
  c.metrics = { total, count: outflows.length, from, to };
  if (!outflows.length) {
    fact(c, 'To‘lovlar yo‘q', `${from} — ${to} davrida rejalashtirilgan to‘lovlar topilmadi.`);
    return 'Yaqin davrda to‘lov majburiyatlari yo‘q.';
  }
  const byType = new Map<string, number>();
  for (const i of outflows) byType.set(i.type, round2((byType.get(i.type) ?? 0) + i.amount));
  const typeLabels: Record<string, string> = { supplier: 'Ta’minotchilarga', tax: 'Soliqlar', payroll: 'Ish haqi' };
  fact(c, `Jami to‘lovlar: ${money(total)}`, `${from} — ${to} davrida ${outflows.length} ta to‘lov: ${[...byType.entries()].map(([t, v]) => `${typeLabels[t] ?? t} ${money(v)}`).join(', ')}.`);
  const top = [...outflows].sort((a, b) => b.amount - a.amount).slice(0, 5);
  fact(c, 'Eng yirik to‘lovlar', top.map((i) => `${i.title} — ${money(i.amount)} (${i.date})`).join('; ') + '.');
  for (const i of top) c.evidence.push({ type: i.type === 'tax' ? 'tax' : i.type === 'payroll' ? 'payroll' : 'invoice', ref: i.id, date: i.date, amount: i.amount, description: i.title });
  const cashNow = sum2(cashAccountsWithBalance(c.db, c.companyId, today).map((a) => a.balance));
  const gap = round2(cashNow - total);
  if (gap < 0) {
    estimate(c, 'Mablag‘ yetishmovchiligi', `Hozirgi pul qoldig‘i ${money(cashNow)} — rejalashtirilgan to‘lovlar ${money(-gap)} ga ko‘p. Debitorlik tushumini hisobga olsak, ${money(cashNow + (total * 0.6))} atrofida bo‘lishi mumkin (taxminiy).`);
    advice(c, 'Nima qilish kerak', 'Muddati kelgan debitorlikni yig‘ishni tezlashtiring yoki yirik ta’minotchi to‘lovlarini bosqichma-bosqich rejalashtiring.');
  } else {
    fact(c, 'Mablag‘ yetarli', `Hozirgi pul qoldig‘i ${money(cashNow)} rejalashtirilgan to‘lovlarni (${money(total)}) qoplaydi.`);
    advice(c, 'Keyingi qadam', 'To‘lovlarni muddatida amalga oshiring — kechikish penya va obro‘ga ta’sir qiladi.');
  }
  c.actions.push({ type: 'open', label: 'To‘lov kalendarini ochish', description: 'Moliya → to‘lov kalendari', permission: 'finance.view', params: { path: '/finance?tab=calendar' } });
  return `${from} — ${to} davrida jami ${money(total)} to‘lov qilish kerak (${outflows.length} ta).`;
}

function handleLowStock(c: Ctx, question: string) {
  const q = question.toLowerCase().replace(/[’‘`]/g, "'");
  const low = lowStockProducts(c.db, c.companyId);
  const stock = c.db
    .prepare(
      `SELECT p.id, p.name, p.sku, p.unit, p.cost_price, p.min_stock, COALESCE(SUM(sb.qty), 0) AS qty
       FROM products p LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.company_id = p.company_id
       WHERE p.company_id=? AND p.is_active=1 GROUP BY p.id`,
    )
    .all(c.companyId) as Array<{ id: string; name: string; sku: string; unit: string; cost_price: number; min_stock: number; qty: number }>;
  const positions = stock.filter((s) => s.qty > 0).length;
  const totalValue = sum2(stock.map((s) => s.qty * s.cost_price));
  c.metrics = { count: low.length, positions, value: round2(totalValue) };

  // “Omborda nima bor?” — the whole stock, not only what is running out
  const full = /(nima bor|ro'yxat|qoldiq|qancha|umumiy|barcha|hammasi|nechta)/.test(q) && !/(kam|tugab|yetish|oz qol|minimal|xavf)/.test(q);
  if (full) {
    const top = [...stock].sort((a, b) => b.qty * b.cost_price - a.qty * a.cost_price).slice(0, 8);
    fact(c, `Omborda ${positions} ta pozitsiya`, `Jami qiymat ${money(totalValue)}. Eng qimmatlari: ${top.map((p) => `${p.name} — ${p.qty.toLocaleString('ru-RU')} ${p.unit} (${money(p.qty * p.cost_price)})`).join('; ')}.`);
    if (low.length) fact(c, `${low.length} ta mahsulot minimal qoldiqdan kam`, low.slice(0, 5).map((p) => `${p.name}: ${p.qty.toLocaleString('ru-RU')} / min ${p.min_stock.toLocaleString('ru-RU')} ${p.unit}`).join('; ') + '.');
    for (const p of top.slice(0, 5)) c.evidence.push({ type: 'stock', ref: p.sku, amount: round2(p.qty * p.cost_price), description: `${p.name} — ${p.qty.toLocaleString('ru-RU')} ${p.unit}` });
    advice(c, 'Keyingi qadam', low.length ? 'Kam qolgan mahsulotlar bo‘yicha xarid so‘rovi yarating.' : 'Zaxira yetarli — sekin sotilayotgan mahsulotlar zaxirasini kamaytirish imkonini ko‘rib chiqing.');
    c.actions.push({ type: 'open', label: 'Omborni ochish', description: 'Ombor → qoldiqlar', permission: 'inventory.view', params: { path: '/inventory?tab=stock' } });
    return `Omborda ${positions} ta mahsulot pozitsiyasi bor, qiymati ${money(totalValue)}.${low.length ? ` ${low.length} ta mahsulot minimal qoldiqdan kamaygan.` : ''}`;
  }

  if (!low.length) {
    fact(c, 'Zaxira yetarli', 'Barcha mahsulotlar minimal qoldiqdan yuqori — tugab qolish xavfi yo‘q.');
    advice(c, 'Keyingi qadam', 'Sekin sotilayotgan mahsulotlar zaxirasini kamaytirish imkonini ko‘rib chiqing.');
    return 'Omborda minimal qoldiqdan kamaygan mahsulot yo‘q.';
  }
  const value = sum2(low.map((p) => p.qty * p.cost_price));
  fact(c, `${low.length} ta mahsulot minimal qoldiqdan kam`, low.slice(0, 6).map((p) => `${p.name}: ${p.qty.toLocaleString('ru-RU')} / min ${p.min_stock.toLocaleString('ru-RU')} ${p.unit}`).join('; ') + '.');
  for (const p of low) c.evidence.push({ type: 'stock', ref: p.sku, amount: round2(p.qty * p.cost_price), description: `${p.name}: ${p.qty} ${p.unit} (min ${p.min_stock})` });

  const suggestions = low.slice(0, 5).map((p) => ({ productId: p.id, name: p.name, qty: Math.max(Math.ceil(p.min_stock * 2 - p.qty), 1) }));
  const estCost = sum2(suggestions.map((s) => {
    const pr = c.db.prepare('SELECT cost_price FROM products WHERE id=?').get(s.productId) as { cost_price: number };
    return s.qty * pr.cost_price;
  }));
  estimate(c, `Xarid tavsiyasi: ~${money(estCost)}`, `Yetishmovchilikni 2 baravar minimal qoldiqqa yetkazish uchun taxminan ${money(estCost)} lik xarid kerak. Bu tavsiyaviy hisob — haqiqiy ehtiyoj sotuv rejasi va yetkazib berish muddatiga bog‘liq.`);
  advice(c, 'Nima qilish kerak', 'Xarid so‘rovi yarating va ta’minotchilardan narx so‘rang. Ishlab chiqarish uchun xom ashyo kechiksa, buyurtmalar muddati buziladi.');
  c.actions.push({
    type: 'purchase_request', label: 'Xarid so‘rovi tayyorlash',
    description: `${suggestions.length} ta mahsulot uchun xarid buyurtmasi (tasdiqlashdan so‘ng yaratiladi)`,
    permission: 'purchases.manage', params: { items: suggestions.map((s) => ({ productId: s.productId, qty: s.qty })) },
  });
  return `Omborda ${low.length} ta mahsulot minimal qoldiqdan kamaygan. Eng muhim: ${low.slice(0, 3).map((p) => p.name).join(', ')}.`;
}

function handleExpenses(c: Ctx) {
  const { from, to, prevFrom, prevTo } = c.period;
  const cur = expensesByAccount(c, from, to);
  const prv = new Map(expensesByAccount(c, prevFrom, prevTo).map((e) => [e.id, e.amount]));
  const total = sum2(cur.map((e) => e.amount));
  const prevTotal = sum2([...prv.values()]);
  c.metrics = { total, prevTotal, growth: growth(total, prevTotal) };
  if (!cur.length) {
    c.missing.push('Tanlangan davrda xarajat yozuvlari yo‘q.');
    return 'Tanlangan davrda xarajatlar topilmadi.';
  }
  fact(c, `Jami xarajatlar: ${money(total)}`, `${c.period.label} davomida xarajatlar ${money(total)} (oldingi davrda ${money(prevTotal)}, o‘zgarish ${pct(growth(total, prevTotal))}).`);
  const deltas = cur
    .map((e) => ({ ...e, prev: prv.get(e.id) ?? 0, delta: round2(e.amount - (prv.get(e.id) ?? 0)) }))
    .sort((a, b) => b.delta - a.delta);
  const increased = deltas.filter((d) => d.delta > 0).slice(0, 4);
  if (increased.length) {
    fact(c, 'Eng ko‘p ko‘paygan yo‘nalishlar', increased.map((d) => `${d.name}: +${money(d.delta)} (${money(d.prev)} → ${money(d.amount)})`).join('; ') + '.');
    for (const d of increased) c.evidence.push({ type: 'account', ref: d.code, amount: d.delta, description: `${d.code} ${d.name}: ${money(d.prev)} → ${money(d.amount)}` });
  }
  fact(c, 'Xarajat tarkibi', cur.slice(0, 5).map((e) => `${e.name} — ${money(e.amount)} (${total > 0 ? round2((e.amount / total) * 100) : 0}%)`).join('; ') + '.');

  const topEntries = c.db
    .prepare(
      `SELECT j.id, j.number, j.date, j.description, jl.debit - jl.credit AS amount, a.name AS account_name
       FROM journal_entries j
       CROSS JOIN journal_lines jl ON jl.entry_id = j.id AND jl.company_id = j.company_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE j.company_id=? AND j.status='posted' AND j.is_closing=0 AND j.date BETWEEN ? AND ? AND a.type='expense' AND a.subtype != 'cogs'
       ORDER BY amount DESC LIMIT 4`,
    )
    .all(c.companyId, from, to) as Array<{ id: string; number: string; date: string; description: string; amount: number; account_name: string }>;
  for (const e of topEntries) c.evidence.push({ type: 'journal', ref: e.number, date: e.date, amount: e.amount, description: `${e.description} (${e.account_name})` });

  const totalIncrease = sum2(deltas.filter((d) => d.delta > 0).map((d) => d.delta));
  if (totalIncrease > 0 && growth(total, prevTotal) !== null && (growth(total, prevTotal) as number) > 5) {
    estimate(c, 'Xarajatlar shu sur’atda o‘ssa', `Keyingi davrda xarajatlar ~${money(round2(total * (1 + (growth(total, prevTotal) as number) / 100)))} ga yetishi mumkin (taxminiy).`);
  }
  advice(c, 'Nima qilish kerak', increased.length ? `${increased.slice(0, 2).map((d) => d.name).join(' va ')} bo‘yicha byudjet chegaralarini qayta ko‘rib chiqing va yirik yozuvlarni tekshiring.` : 'Xarajatlar barqaror — byudjet nazoratini davom ettiring.');
  c.actions.push(
    { type: 'open', label: 'Xarajatlar tahliliga o‘tish', description: 'Analitika → xarajatlar', permission: 'analytics.view', params: { path: '/analytics' } },
    { type: 'report', label: 'Foyda va zarar hisoboti', description: 'Xarajatlar tarkibi bilan', permission: 'reports.view', params: { report: 'pnl', from, to } },
  );
  return `Xarajatlar ${money(total)}. Eng ko‘p ko‘paygan yo‘nalish: ${increased[0]?.name ?? '—'}${increased[0] ? ` (+${money(increased[0].delta)})` : ''}.`;
}

function handleHealth(c: Ctx) {
  const a = businessAnalytics(c.db, c.companyId, c.period.key, c.period.from, c.period.to);
  const s = a.summary;
  c.metrics = {
    revenue: s.revenue, netProfit: s.netProfit, netMargin: s.netMargin, cash: s.cash, receivable: s.receivable,
    payable: s.payable, inventory: s.inventory, tax: s.tax, currentRatio: a.ratios.currentRatio, dso: a.ratios.dso,
  };
  fact(c, 'Moliyaviy natija', `${c.period.label}: tushum ${money(s.revenue)} (${pct(s.revenueGrowth)}), sof foyda ${money(s.netProfit)} (${pct(s.netProfitGrowth)}), sof marja ${s.netMargin}%.`);
  fact(c, 'Likvidlik', `Pul ${money(s.cash)}, debitorlik ${money(s.receivable)}, kreditorlik ${money(s.payable)}. Joriy likvidlik koeffitsiyenti ${a.ratios.currentRatio ?? '—'}, DSO ${a.ratios.dso ?? '—'} kun.`);
  fact(c, 'Balans holati', `Aktivlar ${money(s.totalAssets)}, majburiyatlar ${money(s.totalLiabilities)}, kapital ${money(s.totalEquity)}. Balans ${a.balanceSheet.isBalanced ? 'teng' : `farq ${money(a.balanceSheet.difference)}`}.`);
  fact(c, 'Zaxira va soliqlar', `Ombor qiymati ${money(s.inventory)}, soliq majburiyatlari ${money(s.tax)}.`);

  const risks: string[] = [];
  if (a.ratios.currentRatio !== null && a.ratios.currentRatio < 1) risks.push(`Joriy likvidlik ${a.ratios.currentRatio} — qisqa muddatli majburiyatlarni qoplash uchun mablag‘ yetarli emas`);
  if (a.arAging.d60 + a.arAging.d90 > 0) risks.push(`60 kundan oshgan debitorlik ${money(a.arAging.d60 + a.arAging.d90)}`);
  if (s.netMargin < 5) risks.push(`Sof marja ${s.netMargin}% — past`);
  if (a.inventory.lowStock.length) risks.push(`${a.inventory.lowStock.length} ta mahsulot minimal qoldiqdan kam`);
  if (a.ratios.dso !== null && a.ratios.dso > 60) risks.push(`DSO ${a.ratios.dso} kun — debitorlik sekin yig‘ilmoqda`);
  if (risks.length) {
    fact(c, 'Asosiy risklar', risks.join('; ') + '.');
  } else {
    fact(c, 'Risklar', 'Jiddiy moliyaviy risk belgilari aniqlanmadi.');
  }

  const opps: string[] = [];
  const bestProduct = a.products[0];
  if (bestProduct) opps.push(`“${bestProduct.name}” eng foydali mahsulot (marja ${bestProduct.margin}%) — sotuvni kengaytirish`);
  if (s.revenueGrowth !== null && s.revenueGrowth > 0) opps.push(`Tushum ${pct(s.revenueGrowth)} o‘sgan — o‘sish sur’atini saqlash`);
  if (a.ratios.dpo !== null && a.ratios.dpo < 30) opps.push(`Kreditorlik muddati ${a.ratios.dpo} kun — to‘lov shartlarini uzaytirish imkonini ko‘rish`);
  if (opps.length) fact(c, 'Imkoniyatlar', opps.join('; ') + '.');

  if (a.trend.length >= 2) {
    const last = a.trend[a.trend.length - 1];
    const prev = a.trend[a.trend.length - 2];
    estimate(c, 'Trend', `So‘nggi oyda tushum ${money(last.revenue)}, oldingi oyda ${money(prev.revenue)}. Shu sur’at saqlansa, keyingi oy tushumi ~${money(round2((last.revenue + prev.revenue) / 2))} atrofida bo‘lishi mumkin (taxminiy).`);
  }
  advice(c, 'Tavsiyalar', [
    risks.length ? 'Birinchi navbatda likvidlik va debitorlik nazoratiga e’tibor qarating.' : 'Moliyaviy holat barqaror — o‘sish imkoniyatlariga e’tibor qarating.',
    bestProduct ? `Eng foydali mahsulot — “${bestProduct.name}”ga marketing va ishlab chiqarish resurslarini yo‘naltiring.` : '',
    'Byudjet va pul oqimi prognozini haftalik yangilab turing.',
  ].filter(Boolean).join(' '));

  for (const p of a.products.slice(0, 3)) c.evidence.push({ type: 'product', ref: p.sku, amount: p.revenue, description: `${p.name} — marja ${p.margin}%` });
  for (const cu of a.customers.slice(0, 3)) c.evidence.push({ type: 'customer', ref: cu.id, amount: cu.revenue, description: `${cu.name} — qarz ${money(cu.outstanding)}` });
  c.actions.push(
    { type: 'report', label: 'Balans hisobotini ochish', description: 'Balans varaqasi', permission: 'reports.view', params: { report: 'balance-sheet', asOf: c.today } },
    { type: 'open', label: 'Analitikaga o‘tish', description: 'Barcha ko‘rsatkichlar va koeffitsiyentlar', permission: 'analytics.view', params: { path: '/analytics' } },
  );
  return `Moliyaviy holat: tushum ${money(s.revenue)}, sof foyda ${money(s.netProfit)} (${s.netMargin}%), pul ${money(s.cash)}. ${risks.length ? `Asosiy risk: ${risks[0]}.` : 'Jiddiy risklar aniqlanmadi.'}`;
}

function handleTax(c: Ctx) {
  const t = taxOverview(c.db, c.companyId, c.today);
  c.metrics = { totalLiability: t.totalLiability };
  fact(c, `Soliq majburiyatlari: ${money(t.totalLiability)}`, t.types.map((x) => `${x.label}: ${money(Math.max(x.liability, 0))}`).join('; ') + '.');
  for (const x of t.types) {
    for (const p of x.periods.filter((pp) => pp.status !== 'paid').slice(0, 2)) {
      c.evidence.push({ type: 'tax', ref: p.id, date: p.due_date, amount: round2(p.tax_amount - p.paid_amount), description: `${x.label} — ${p.period_start.slice(0, 7)}, muddat ${p.due_date}` });
    }
  }
  const upcoming = t.types.filter((x) => x.nextDue).sort((a, b) => a.nextDue!.due_date.localeCompare(b.nextDue!.due_date));
  if (upcoming.length) {
    const next = upcoming[0];
    const days = diffDays(c.today, next.nextDue!.due_date);
    fact(c, `Keyingi muddat: ${next.nextDue!.due_date}`, `${next.label} — ${money(next.nextDue!.tax_amount - next.nextDue!.paid_amount)}, ${days} kun qoldi.`);
    if (days <= 5) advice(c, 'Muddat yaqin', `${next.label} to‘lovini kechiktirmang — muddat ${next.nextDue!.due_date}.`);
  }
  const overdue = t.types.filter((x) => x.overdueCount > 0);
  if (overdue.length) {
    fact(c, 'Muddati o‘tgan soliqlar', overdue.map((x) => `${x.label}: ${money(x.overdueAmount)}`).join('; ') + '.');
    advice(c, 'Shoshilinch', 'Muddati o‘tgan soliq majburiyatlarini to‘lang — penya hisoblanishidan saqlaning.');
  }
  estimate(c, 'Eslatma', t.disclaimer);
  c.actions.push({ type: 'open', label: 'Soliq kalendarini ochish', description: 'Soliqlar → kalendar', permission: 'taxes.view', params: { path: '/taxes' } });
  return `Jami soliq majburiyatlari ${money(t.totalLiability)}.${upcoming.length ? ` Keyingi to‘lov: ${upcoming[0].label} — ${upcoming[0].nextDue!.due_date}.` : ''}`;
}

function handlePayroll(c: Ctx) {
  const run = c.db
    .prepare('SELECT * FROM payroll_runs WHERE company_id=? ORDER BY month DESC LIMIT 1')
    .get(c.companyId) as Record<string, unknown> | undefined;
  const headcount = (c.db.prepare("SELECT COUNT(*) AS n FROM employees WHERE company_id=? AND status='active'").get(c.companyId) as { n: number }).n;
  if (!run) {
    c.missing.push('Ish haqi hisoblanmagan. HR → Ish haqi bo‘limida oy uchun hisob-kitobni ishga tushiring.');
    return 'Ish haqi ma’lumotlari topilmadi.';
  }
  const gross = Number(run.total_gross);
  const net = Number(run.total_net);
  c.metrics = { month: String(run.month), gross, net, headcount, employerCost: round2(gross + Number(run.total_social_tax)) };
  fact(c, `Ish haqi — ${run.month}`, `${run.employee_count} xodim: jami hisoblangan ${money(gross)}, qo‘lga tegadigan ${money(net)}, JShDS ${money(Number(run.total_income_tax))}, ijtimoiy soliq ${money(Number(run.total_social_tax))}. Ish beruvchi xarajati: ${money(gross + Number(run.total_social_tax))}.`);
  fact(c, 'Xodimlar soni', `Faol xodimlar: ${headcount} ta. O‘rtacha oylik maosh: ${money(headcount ? gross / headcount : 0)}.`);
  c.evidence.push({ type: 'payroll', ref: String(run.number), date: String(run.period_end), amount: gross, description: `Ish haqi hisoboti — ${run.month}` });
  if (run.status !== 'paid') {
    advice(c, 'To‘lov', `Ish haqi hali to‘lanmagan — ${money(net)} to‘lovni amalga oshiring.`);
  } else {
    advice(c, 'Keyingi qadam', 'Davomat va bonuslar to‘g‘ri kiritilganini tekshiring.');
  }
  c.actions.push({ type: 'open', label: 'Ish haqi bo‘limiga o‘tish', description: 'HR → ish haqi', permission: 'payroll.view', params: { path: '/hr?tab=payroll' } });
  return `${run.month} oyi uchun ish haqi fondi ${money(gross)}, qo‘lga tegadigan ${money(net)}.`;
}

function handleProduction(c: Ctx) {
  const { from, to } = c.period;
  const p = productionAnalytics(c.db, c.companyId, from, to);
  c.metrics = { orders: p.orders, completed: p.completed, defectRate: p.defectRate, actualCost: p.actualCost, standardCost: p.standardCost };
  if (p.orders === 0) {
    c.missing.push('Tanlangan davrda ishlab chiqarish buyurtmalari yo‘q.');
    return 'Ishlab chiqarish ma’lumotlari topilmadi.';
  }
  fact(c, 'Ishlab chiqarish hajmi', `${c.period.label}: ${p.orders} ta buyurtma, ${p.completed} ta yakunlangan, ${p.totalQty.toLocaleString('ru-RU')} dona tayyor mahsulot. Brak ${p.totalDefective.toLocaleString('ru-RU')} dona (${p.defectRate}%), chiqindi ${p.totalWaste.toLocaleString('ru-RU')}.`);
  if (p.completed > 0) fact(c, 'Tannarx: fakt va standart', `Fakt tannarx ${money(p.actualCost)}, standart ${money(p.standardCost)}, farq ${money(p.costVariance)} (${p.costVariancePct}%). O‘rtacha birlik tannarx ${money(p.unitCost)}.`);
  if (p.byProduct.length) {
    fact(c, 'Mahsulotlar bo‘yicha', p.byProduct.slice(0, 3).map((x) => `${x.name}: ${x.qty.toLocaleString('ru-RU')} dona, tannarx ${money(x.cost)}`).join('; ') + '.');
    for (const x of p.byProduct.slice(0, 3)) c.evidence.push({ type: 'production', ref: x.name, amount: x.cost, description: `${x.name} — ${x.qty} dona, brak ${x.defective}` });
  }
  if (p.delayed > 0) fact(c, 'Kechikishlar', `${p.delayed} ta buyurtma reja muddatidan kechikmoqda. O‘z vaqtida bajarilgan ulush: ${p.onTimeRate}%.`);
  if (p.costVariancePct > 5) {
    estimate(c, 'Tannarx oshishi', `Fakt tannarx standartdan ${p.costVariancePct}% yuqori — asosan material narxi va brak hisobiga. Agar trend davom etsa, marja pasayadi.`);
    advice(c, 'Nima qilish kerak', 'Xom ashyo narxlarini qayta ko‘rib chiqing, brak sabablarini tahlil qiling va ishlab chiqarish jarayonini nazorat qiling.');
  } else {
    advice(c, 'Keyingi qadam', 'Tannarx standartga mos. Reja va smenalarni sotuv talabiga moslab turing.');
  }
  c.actions.push({ type: 'open', label: 'Ishlab chiqarishga o‘tish', description: 'Ish buyurtmalari va tannarx', permission: 'production.view', params: { path: '/manufacturing?tab=analytics' } });
  if (p.completed === 0) return `Ishlab chiqarishda ${p.orders} ta buyurtma bor, lekin ${c.period.label.toLowerCase()} davomida hali birortasi yakunlanmagan.`;
  return `Ishlab chiqarish: ${p.totalQty.toLocaleString('ru-RU')} dona mahsulot, fakt tannarx ${money(p.actualCost)} (standartdan ${p.costVariancePct}%).`;
}

function handleBudget(c: Ctx) {
  const { from, to } = c.period;
  const rows = budgetVsActual(c.db, c.companyId, from, to);
  c.metrics = { lines: rows.length, planned: sum2(rows.map((r) => r.planned)), actual: sum2(rows.map((r) => r.actual)) };
  if (!rows.length) {
    c.missing.push('Tanlangan davr uchun byudjet qatorlari kiritilmagan. Moliya → Byudjet bo‘limida reja qo‘shing.');
    return 'Byudjet ma’lumotlari topilmadi.';
  }
  const planned = sum2(rows.map((r) => r.planned));
  const actual = sum2(rows.map((r) => r.actual));
  fact(c, `Byudjet: reja ${money(planned)}, fakt ${money(actual)}`, `Foydalanish ${planned > 0 ? round2((actual / planned) * 100) : 0}%.`);
  const over = rows.filter((r) => r.status === 'over').sort((a, b) => b.variance - a.variance);
  if (over.length) {
    fact(c, 'Rejadan oshgan moddalar', over.slice(0, 4).map((r) => `${r.category}: reja ${money(r.planned)}, fakt ${money(r.actual)} (+${money(-r.variance)})`).join('; ') + '.');
    for (const r of over.slice(0, 4)) c.evidence.push({ type: 'budget', ref: r.id, amount: r.actual, description: `${r.category} — ${r.used_pct}%` });
    advice(c, 'Nima qilish kerak', 'Oshib ketgan moddalar bo‘yicha xarajatlarni cheklang yoki byudjetni qayta ko‘rib chiqing.');
  } else {
    fact(c, 'Byudjet doirasida', 'Barcha moddalar reja doirasida.');
    advice(c, 'Keyingi qadam', 'Byudjetdan tejamkor foydalanish imkoniyatlarini ko‘rib chiqing.');
  }
  estimate(c, 'Oy oxiri prognozi', `Joriy sur’atda oy oxirida xarajatlar ~${money(round2(actual + (rows.filter((r) => r.account_type !== 'revenue').reduce((a, r) => a + Math.max(r.planned - r.actual, 0), 0))))} gacha yetishi mumkin (taxminiy).`);
  c.actions.push({ type: 'open', label: 'Byudjetni ochish', description: 'Moliya → byudjet', permission: 'finance.view', params: { path: '/finance?tab=budget' } });
  return `Byudjet: reja ${money(planned)}, fakt ${money(actual)}${over.length ? `, ${over.length} ta modda oshgan` : ''}.`;
}

function handleForecast(c: Ctx) {
  const fc = cashForecast(c.db, c.companyId, 90);
  c.metrics = { opening: fc.opening, endBalance: fc.endBalance, minBalance: fc.min.balance, totalIn: fc.totalIn, totalOut: fc.totalOut };
  fact(c, `Hozirgi pul: ${money(fc.opening)}`, `Bugungi kassa va bank qoldig‘i.`);
  estimate(c, `90 kunlik prognoz: ${money(fc.endBalance)}`, `Kutilayotgan kirim ${money(fc.totalIn)}, chiqim ${money(fc.totalOut)}. Eng past nuqta ~${money(fc.min.balance)} (${fc.min.date}).`);
  estimate(c, 'Farazlar', fc.assumptions.join('; ') + '.');
  if (fc.min.balance < 0) {
    fact(c, 'Xavf', `Prognoz davrida pul qoldig‘i manfiy bo‘lishi mumkin (${fc.min.date}).`);
    advice(c, 'Nima qilish kerak', 'Debitorlik yig‘ilishini tezlashtiring, yirik xaridlarni kechiktiring yoki qisqa muddatli kredit olish imkonini ko‘rib chiqing.');
  } else {
    advice(c, 'Keyingi qadam', 'Prognoz ijobiy. Bo‘sh mablag‘ni qisqa muddatli depozitga joylashtirish yoki investitsiyalarni rejalashtirish mumkin.');
  }
  for (const f of fc.inflows.slice(0, 3)) c.evidence.push({ type: 'invoice', ref: f.label, date: f.date, amount: f.amount, description: `Kutilayotgan tushum (${Math.round((f.amount / Math.max(f.amount, 1)) * 100)}% ehtimol bilan)` });
  for (const f of fc.outflows.slice(0, 3)) c.evidence.push({ type: 'invoice', ref: f.label, date: f.date, amount: f.amount, description: 'Kutilayotgan to‘lov' });
  c.actions.push({ type: 'open', label: 'Prognoz sahifasini ochish', description: 'Moliya → prognoz', permission: 'finance.view', params: { path: '/finance?tab=forecast' } });
  return `90 kunlik prognoz: ${money(fc.endBalance)} (eng past nuqta ${money(fc.min.balance)} — ${fc.min.date}).`;
}

function handleMargin(c: Ctx) {
  const a = businessAnalytics(c.db, c.companyId, c.period.key, c.period.from, c.period.to);
  c.metrics = { grossMargin: a.summary.grossMargin, netMargin: a.summary.netMargin };
  fact(c, `Marja: yalpi ${a.summary.grossMargin}%, sof ${a.summary.netMargin}%`, `Oldingi davrda yalpi ${a.summary.prevGrossMargin}%, sof ${a.summary.prevNetMargin}%.`);
  const top = a.products.filter((p) => p.revenue > 0).slice(0, 5);
  if (top.length) {
    fact(c, 'Mahsulotlar bo‘yicha marja', top.map((p) => `${p.name}: ${p.margin}%`).join('; ') + '.');
    for (const p of top) c.evidence.push({ type: 'product', ref: p.sku, amount: p.profit, description: `${p.name} — marja ${p.margin}%` });
  }
  const low = a.products.filter((p) => p.revenue > 0 && p.margin < 10).slice(0, 3);
  if (low.length) {
    fact(c, 'Past marjali mahsulotlar', low.map((p) => `${p.name}: ${p.margin}%`).join('; ') + '.');
    advice(c, 'Nima qilish kerak', 'Past marjali mahsulotlar narxini yoki tannarxini qayta ko‘rib chiqing, yoki ularga chegirma berishni to‘xtating.');
  } else {
    advice(c, 'Keyingi qadam', 'Marja barqaror. Eng yuqori marjali mahsulotlar sotuvini oshirishga e’tibor qarating.');
  }
  c.actions.push({ type: 'open', label: 'Foydalilik tahlili', description: 'Analitika → foydalilik', permission: 'analytics.view', params: { path: '/analytics' } });
  return `Yalpi marja ${a.summary.grossMargin}%, sof marja ${a.summary.netMargin}%.`;
}

function handleCustomers(c: Ctx) {
  const { from, to } = c.period;
  const rows = salesByCustomer(c, from, to);
  const total = sum2(rows.map((r) => r.revenue));
  c.metrics = { customers: rows.length, total };
  if (!rows.length) {
    c.missing.push('Tanlangan davrda mijozlar bo‘yicha sotuv yo‘q.');
    return 'Mijozlar bo‘yicha ma’lumot topilmadi.';
  }
  const top = rows.slice(0, 5);
  fact(c, `Mijozlar: ${rows.length} ta faol`, `${c.period.label} davomida ${rows.length} ta mijozdan jami ${money(total)} tushum.`);
  fact(c, 'Eng yirik mijozlar', top.map((r) => `${r.name} — ${money(r.revenue)} (${r.invoices} ta hisob-faktura)`).join('; ') + '.');
  for (const r of top) c.evidence.push({ type: 'customer', ref: r.id, amount: r.revenue, description: `${r.name} — ${r.invoices} ta hisob-faktura` });
  const share = total > 0 ? round2((top[0].revenue / total) * 100) : 0;
  if (share > 40) {
    estimate(c, 'Konsentratsiya riski', `Eng yirik mijoz tushumning ${share}% ini beradi — u bilan ishlash to‘xtasa, tushum sezilarli kamayadi.`);
    advice(c, 'Nima qilish kerak', 'Yangi mijozlar oqimini kengaytiring va mavjud mijozlar bilan uzoq muddatli shartnomalar tuzing.');
  } else {
    advice(c, 'Keyingi qadam', 'Mijozlar bazasi diversifikatsiyalangan. Eng yaxshi mijozlarga maxsus shartlar taklif qiling.');
  }
  c.actions.push({ type: 'open', label: 'Mijozlar ro‘yxati', description: 'Sotuv → mijozlar', permission: 'sales.view', params: { path: '/customers' } });
  return `Eng yirik mijoz — ${top[0].name}: ${money(top[0].revenue)}.`;
}

function handleSuppliers(c: Ctx) {
  const { from, to } = c.period;
  const rows = c.db
    .prepare(
      `SELECT s.id, s.name, COALESCE(SUM(i.total), 0) AS total, COUNT(i.id) AS invoices
       FROM invoices i JOIN suppliers s ON s.id = i.counterparty_id
       WHERE i.company_id=? AND i.type='purchase' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
       GROUP BY s.id ORDER BY total DESC`,
    )
    .all(c.companyId, from, to) as Array<{ id: string; name: string; total: number; invoices: number }>;
  const ap = outstandingAsOf(c.db, c.companyId, 'purchase', c.today).filter((r) => r.outstanding > 0.01);
  const apTotal = sum2(ap.map((r) => r.outstanding));
  c.metrics = { suppliers: rows.length, purchases: sum2(rows.map((r) => r.total)), payable: apTotal };
  if (!rows.length && !ap.length) {
    c.missing.push('Xarid yozuvlari yo‘q.');
    return 'Ta’minotchilar bo‘yicha ma’lumot topilmadi.';
  }
  fact(c, `Xaridlar: ${money(sum2(rows.map((r) => r.total)))}`, `${c.period.label} davomida ${rows.length} ta ta’minotchidan xarid qilingan.`);
  if (rows.length) {
    fact(c, 'Eng yirik ta’minotchilar', rows.slice(0, 4).map((r) => `${r.name} — ${money(r.total)}`).join('; ') + '.');
    for (const r of rows.slice(0, 4)) c.evidence.push({ type: 'supplier', ref: r.id, amount: r.total, description: `${r.name} — ${r.invoices} ta hisob-faktura` });
  }
  fact(c, `Kreditorlik: ${money(apTotal)}`, ap.length ? `${ap.length} ta to‘lanmagan hisob-faktura. Eng yirik: ${ap.sort((a, b) => b.outstanding - a.outstanding).slice(0, 3).map((r) => `${r.counterparty_name} ${money(r.outstanding)}`).join('; ')}.` : 'To‘lanmagan hisob-fakturalar yo‘q.');
  advice(c, 'Keyingi qadam', apTotal > 0 ? 'To‘lov muddatlarini kuzating va yirik ta’minotchilar bilan narxlarni qayta ko‘rib chiqing.' : 'Kreditorlik yo‘q — to‘lov intizomi yaxshi.');
  c.actions.push({ type: 'open', label: 'Ta’minotchilar', description: 'Xarid → ta’minotchilar', permission: 'purchases.view', params: { path: '/customers?tab=suppliers' } });
  return `Xaridlar ${money(sum2(rows.map((r) => r.total)))}, kreditorlik ${money(apTotal)}.`;
}

/* ───────────────────────── The company / the plant ───────────────────────── */

type CompanyTopic = 'overview' | 'heads' | 'staff' | 'products' | 'requisites' | 'structure' | 'partners' | 'production';

function companyTopic(question: string): CompanyTopic {
  const q = question.toLowerCase().replace(/[’‘`]/g, "'");
  if (/(rahbar|direktor|bosh buxgalter)/.test(q) && !/(nechta|soni|maosh)/.test(q)) return 'heads';
  if (/(xodim|ishchi|personal|kadr|necha kishi|nechta odam|jamoa|kim ishlaydi)/.test(q)) return 'staff';
  if (/(mahsulot|tovar|assortiment|katalog|nima ishlab chiqar|nima sot|ishlab chiqariladi)/.test(q)) return 'products';
  if (/(manzil|adres|stir|inn\b|rekvizit|telefon|email|pochta|sayt|bank|hisob raqam|schyot)/.test(q)) return 'requisites';
  if (/(bo'lim|filial|sex|ombor|tuzilma|joylashgan|joylashuv|qayerda)/.test(q)) return 'structure';
  if (/(mijoz|ta'minotchi|hamkor|kontragent|kimga sot|qayerdan olamiz|xom ashyo)/.test(q)) return 'partners';
  if (/(quvvat|ishlab chiqarish|nechta buyurtma|ish buyurtma)/.test(q)) return 'production';
  return 'overview';
}

const PRODUCT_TYPE_LABELS: Record<string, string> = { finished: 'tayyor mahsulot', raw: 'xom ashyo', semi: 'yarim tayyor', service: 'xizmat' };
const WAREHOUSE_TYPE_LABELS: Record<string, string> = { main: 'asosiy', raw: 'xom ashyo', finished: 'tayyor mahsulot', transit: 'tranzit' };
const ORDER_STATUS_LABELS: Record<string, string> = { planned: 'rejada', in_progress: 'jarayonda', completed: 'yakunlangan', cancelled: 'bekor qilingan' };
const CASH_TYPE_LABELS: Record<string, string> = { cash: 'kassa', bank: 'bank', card: 'karta' };

function handleCompany(c: Ctx, question: string): string {
  const co = c.db.prepare('SELECT * FROM companies WHERE id=?').get(c.companyId) as Record<string, unknown> | undefined;
  if (!co) {
    c.missing.push('Kompaniya ma’lumotlari topilmadi.');
    return 'Kompaniya ma’lumotlari topilmadi.';
  }
  const topic = companyTopic(question);
  const count = (sql: string) => (c.db.prepare(sql).get(c.companyId) as { n: number }).n;
  const name = String(co.name);
  const legalForm = String(co.legal_form ?? '');
  const stir = co.stir ? String(co.stir) : null;
  const businessType = co.business_type ? String(co.business_type) : null;
  const director = co.director ? String(co.director) : null;
  const accountant = co.chief_accountant ? String(co.chief_accountant) : null;
  const address = co.address ? String(co.address) : null;
  const founded = String(co.created_at ?? '').slice(0, 4);

  const branches = c.db.prepare('SELECT name, code, address FROM branches WHERE company_id=? AND is_active=1 ORDER BY code').all(c.companyId) as Array<{ name: string; code: string; address: string | null }>;
  const warehouses = c.db.prepare('SELECT id, name, code, type FROM warehouses WHERE company_id=? AND is_active=1 ORDER BY code').all(c.companyId) as Array<{ id: string; name: string; code: string; type: string }>;
  const departments = c.db
    .prepare(
      `SELECT d.name, COUNT(e.id) AS n FROM departments d
       LEFT JOIN employees e ON e.department_id = d.id AND e.status = 'active'
       WHERE d.company_id = ? GROUP BY d.id ORDER BY n DESC, d.name`,
    )
    .all(c.companyId) as Array<{ name: string; n: number }>;
  const employees = count("SELECT COUNT(*) AS n FROM employees WHERE company_id=? AND status='active'");
  const products = count('SELECT COUNT(*) AS n FROM products WHERE company_id=? AND is_active=1');
  const byType = c.db.prepare('SELECT type, COUNT(*) AS n FROM products WHERE company_id=? AND is_active=1 GROUP BY type').all(c.companyId) as Array<{ type: string; n: number }>;
  const customers = count('SELECT COUNT(*) AS n FROM customers WHERE company_id=? AND is_active=1');
  const suppliers = count('SELECT COUNT(*) AS n FROM suppliers WHERE company_id=? AND is_active=1');
  const orderStatus = c.db.prepare('SELECT status, COUNT(*) AS n FROM production_orders WHERE company_id=? GROUP BY status').all(c.companyId) as Array<{ status: string; n: number }>;
  const orders = orderStatus.reduce((a, r) => a + r.n, 0);

  c.metrics = { employees, products, customers, suppliers, warehouses: warehouses.length, branches: branches.length, orders, founded };

  const profile = [`${legalForm}${stir ? `, STIR ${stir}` : ''}`, businessType ? `faoliyat: ${businessType}` : '', founded ? `tashkil etilgan: ${founded}-yil` : ''].filter(Boolean).join('; ');
  const heads = [director ? `rahbar: ${director}` : '', accountant ? `bosh buxgalter: ${accountant}` : ''].filter(Boolean).join(', ');
  fact(c, name, `${profile}.${heads ? ` ${heads[0].toUpperCase()}${heads.slice(1)}.` : ''}`);

  const structure = `${branches.length} ta filial, ${warehouses.length} ta ombor, ${departments.length} ta bo‘lim, ${employees} ta xodim.`;
  const assortment = byType.map((t) => `${t.n} ta ${PRODUCT_TYPE_LABELS[t.type] ?? t.type}`).join(', ');
  const inWork = orderStatus.filter((r) => r.status === 'in_progress' || r.status === 'planned').reduce((a, r) => a + r.n, 0);
  const done = orderStatus.find((r) => r.status === 'completed')?.n ?? 0;

  let answer: string;
  if (topic === 'heads') {
    fact(c, 'Rahbariyat', [director ? `Direktor — ${director}` : '', accountant ? `Bosh buxgalter — ${accountant}` : ''].filter(Boolean).join('. ') + '.');
    if (departments.length) fact(c, 'Ma’muriyat', `${departments.find((d) => /ma.muriyat/i.test(d.name))?.n ?? 0} ta xodim ma’muriyatda, jami ${employees} ta xodim.`);
    if (address) fact(c, 'Manzil va aloqa', `${address}.${co.phone ? ` Telefon: ${String(co.phone)}.` : ''}`);
    c.chart = departments.length ? { title: 'Bo‘limlar bo‘yicha xodimlar', kind: 'count', items: departments.map((d) => ({ label: d.name, value: d.n })) } : null;
    c.actions.push({ type: 'open', label: 'Kompaniya sozlamalari', description: 'Sozlamalar → kompaniya', permission: 'settings.view', params: { path: '/settings' } });
    answer = `${name} rahbari — ${director ?? 'kiritilmagan'}${accountant ? `, bosh buxgalter — ${accountant}` : ''}.`;
  } else if (topic === 'staff') {
    fact(c, `Xodimlar: ${employees} ta`, departments.length ? `Bo‘limlar bo‘yicha: ${departments.map((d) => `${d.name} — ${d.n} ta`).join('; ')}.` : 'Bo‘limlar ro‘yxati kiritilmagan.');
    if (director || accountant) fact(c, 'Rahbariyat', [director ? `Direktor — ${director}` : '', accountant ? `Bosh buxgalter — ${accountant}` : ''].filter(Boolean).join('. ') + '.');
    const staff = c.db
      .prepare(
        `SELECT e.full_name, e.hire_date, p.title, d.name AS dept FROM employees e
         LEFT JOIN positions p ON p.id = e.position_id LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.company_id=? AND e.status='active' ORDER BY e.hire_date LIMIT 8`,
      )
      .all(c.companyId) as Array<{ full_name: string; hire_date: string; title: string | null; dept: string | null }>;
    if (staff.length) {
      fact(c, 'Xodimlar ro‘yxati', staff.map((s) => `${s.full_name}${s.title ? ` — ${s.title}` : ''}${s.dept ? ` (${s.dept})` : ''}`).join('; ') + (employees > staff.length ? ` va yana ${employees - staff.length} ta.` : '.'));
      for (const s of staff) c.evidence.push({ type: 'payroll', ref: s.full_name, date: s.hire_date, description: [s.title, s.dept].filter(Boolean).join(' · ') || 'Xodim' });
    }
    c.chart = departments.length ? { title: 'Bo‘limlar bo‘yicha xodimlar', kind: 'count', items: departments.map((d) => ({ label: d.name, value: d.n })) } : null;
    c.extra = departments.length ? `Eng katta bo‘lim — ${departments[0].name}: ${departments[0].n} ta xodim.` : '';
    c.actions.push({ type: 'open', label: 'Xodimlar ro‘yxati', description: 'HR → xodimlar', permission: 'hr.view', params: { path: '/hr' } });
    answer = `${name}da ${employees} ta xodim ishlaydi${departments.length ? ` (${departments.map((d) => `${d.name}: ${d.n}`).join(', ')})` : ''}.${director ? ` Rahbar — ${director}.` : ''}`;
  } else if (topic === 'products') {
    const rows = c.db
      .prepare(
        `SELECT p.id, p.name, p.sku, p.type, p.unit, p.sale_price, p.cost_price, COALESCE(SUM(sb.qty), 0) AS qty
         FROM products p LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.company_id = p.company_id
         WHERE p.company_id=? AND p.is_active=1 GROUP BY p.id ORDER BY p.type='finished' DESC, p.name`,
      )
      .all(c.companyId) as Array<{ id: string; name: string; sku: string; type: string; unit: string; sale_price: number; cost_price: number; qty: number }>;
    const finishedGoods = rows.filter((r) => r.type === 'finished');
    fact(c, `Mahsulotlar: ${products} ta`, `${assortment || 'mahsulotlar kiritilmagan'}.${finishedGoods.length ? ` Tayyor mahsulotlar: ${finishedGoods.map((p) => `${p.name}${p.sale_price > 0 ? ` — ${money(p.sale_price)}` : ''}`).join('; ')}.` : ''}`);
    const raw = rows.filter((r) => r.type === 'raw');
    if (raw.length) fact(c, 'Xom ashyo', raw.map((p) => `${p.name}: ${p.qty.toLocaleString('ru-RU')} ${p.unit}`).join('; ') + '.');
    const byValue = [...rows].sort((a, b) => b.qty * b.cost_price - a.qty * a.cost_price).slice(0, 5);
    for (const p of byValue) c.evidence.push({ type: 'product', ref: p.sku, amount: round2(p.qty * p.cost_price), description: `${p.name} — ${p.qty.toLocaleString('ru-RU')} ${p.unit}` });
    c.chart = byValue.length ? { title: 'Ombordagi qiymat (eng yirik)', kind: 'money', items: byValue.map((p) => ({ label: p.name, value: round2(p.qty * p.cost_price) })) } : null;
    c.actions.push({ type: 'open', label: 'Mahsulotlar katalogi', description: 'Ombor → mahsulotlar', permission: 'inventory.view', params: { path: '/products' } });
    answer = `${name} ${products} ta mahsulot pozitsiyasiga ega: ${assortment || 'ro‘yxat bo‘sh'}.${finishedGoods.length ? ` Asosiy mahsulotlar: ${finishedGoods.slice(0, 3).map((p) => p.name).join(', ')}.` : ''}`;
  } else if (topic === 'requisites') {
    const details = [address ? `Manzil: ${address}` : '', co.phone ? `Telefon: ${String(co.phone)}` : '', co.email ? `Email: ${String(co.email)}` : '', co.website ? `Sayt: ${String(co.website)}` : ''].filter(Boolean).join('. ');
    fact(c, 'Rekvizitlar', `${details || 'Rekvizitlar kiritilmagan'}.${stir ? ` STIR: ${stir}.` : ''}`);
    const accounts = c.db.prepare('SELECT name, type, bank_name, account_number, card_number FROM cash_accounts WHERE company_id=? AND is_active=1').all(c.companyId) as Array<{ name: string; type: string; bank_name: string | null; account_number: string | null; card_number: string | null }>;
    if (accounts.length) {
      fact(c, 'Hisoblar', accounts.map((a) => `${a.name}${a.bank_name ? ` (${a.bank_name})` : ''}${a.account_number ? `: ${a.account_number}` : a.card_number ? `: ${a.card_number}` : ''}`).join('; ') + '.');
      for (const a of accounts) c.evidence.push({ type: 'account', ref: CASH_TYPE_LABELS[a.type] ?? a.type, description: a.name });
    }
    for (const b of branches) c.evidence.push({ type: 'account', ref: b.code, description: `${b.name}${b.address ? ` — ${b.address}` : ''}` });
    c.actions.push({ type: 'open', label: 'Kompaniya sozlamalari', description: 'Sozlamalar → kompaniya', permission: 'settings.view', params: { path: '/settings' } });
    answer = `${name}${stir ? `, STIR ${stir}` : ''}.${address ? ` Manzil: ${address}.` : ''}${co.phone ? ` Telefon: ${String(co.phone)}.` : ''}`;
  } else if (topic === 'structure') {
    fact(c, 'Tuzilma', structure);
    if (branches.length) fact(c, 'Filiallar', branches.map((b) => `${b.name}${b.address ? ` (${b.address})` : ''}`).join('; ') + '.');
    if (warehouses.length) fact(c, 'Omborlar', warehouses.map((w) => `${w.name} — ${WAREHOUSE_TYPE_LABELS[w.type] ?? w.type}`).join('; ') + '.');
    if (departments.length) fact(c, 'Bo‘limlar', departments.map((d) => `${d.name} — ${d.n} ta xodim`).join('; ') + '.');
    const stock = c.db
      .prepare(
        `SELECT w.name, COALESCE(SUM(sb.qty * p.cost_price), 0) AS value FROM warehouses w
         LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id AND sb.company_id = w.company_id
         LEFT JOIN products p ON p.id = sb.product_id
         WHERE w.company_id=? AND w.is_active=1 GROUP BY w.id ORDER BY value DESC`,
      )
      .all(c.companyId) as Array<{ name: string; value: number }>;
    c.chart = stock.some((s) => s.value > 0) ? { title: 'Omborlar bo‘yicha qiymat', kind: 'money', items: stock.map((s) => ({ label: s.name, value: round2(s.value) })) } : null;
    for (const s of stock) if (s.value > 0) c.evidence.push({ type: 'stock', ref: s.name, amount: round2(s.value), description: 'Ombor qiymati' });
    c.actions.push({ type: 'open', label: 'Omborlar', description: 'Ombor → omborlar', permission: 'inventory.view', params: { path: '/inventory' } });
    answer = `${name} tarkibida ${branches.length} ta filial, ${warehouses.length} ta ombor va ${departments.length} ta bo‘lim bor.${address ? ` Manzil: ${address}.` : ''}`;
  } else if (topic === 'partners') {
    const { from, to } = c.period;
    const topCustomers = salesByCustomer(c, from, to).slice(0, 5);
    const topSuppliers = c.db
      .prepare(
        `SELECT s.id, s.name, COALESCE(SUM(i.total), 0) AS total, COUNT(i.id) AS invoices
         FROM invoices i JOIN suppliers s ON s.id = i.counterparty_id
         WHERE i.company_id=? AND i.type='purchase' AND i.status IN ('posted','partial','paid') AND i.date BETWEEN ? AND ?
         GROUP BY s.id ORDER BY total DESC LIMIT 5`,
      )
      .all(c.companyId, from, to) as Array<{ id: string; name: string; total: number; invoices: number }>;
    fact(c, `Hamkorlar: ${customers} ta mijoz, ${suppliers} ta ta’minotchi`, `${c.period.label} davomida ${topCustomers.length} ta mijozdan tushum, ${topSuppliers.length} ta ta’minotchidan xarid bo‘lgan.`);
    if (topCustomers.length) {
      fact(c, 'Eng yirik mijozlar', topCustomers.map((x) => `${x.name} — ${money(x.revenue)}`).join('; ') + '.');
      for (const x of topCustomers) c.evidence.push({ type: 'customer', ref: x.id, amount: x.revenue, description: `${x.name} — ${x.invoices} ta hisob-faktura` });
    }
    if (topSuppliers.length) {
      fact(c, 'Eng yirik ta’minotchilar', topSuppliers.map((x) => `${x.name} — ${money(x.total)}`).join('; ') + '.');
      for (const x of topSuppliers) c.evidence.push({ type: 'supplier', ref: x.id, amount: x.total, description: `${x.name} — ${x.invoices} ta hisob-faktura` });
    }
    c.chart = topCustomers.length ? { title: 'Mijozlar bo‘yicha tushum', kind: 'money', items: topCustomers.map((x) => ({ label: x.name, value: x.revenue })) } : null;
    c.actions.push({ type: 'open', label: 'Mijozlar va ta’minotchilar', description: 'Sotuv → mijozlar', permission: 'sales.view', params: { path: '/customers' } });
    answer = `${name}ning ${customers} ta mijozi va ${suppliers} ta ta’minotchisi bor.${topCustomers.length ? ` Eng yirik mijoz — ${topCustomers[0].name}.` : ''}`;
  } else if (topic === 'production') {
    const { from, to } = c.period;
    const p = productionAnalytics(c.db, c.companyId, from, to);
    fact(c, `Ishlab chiqarish: ${orders} ta buyurtma`, orderStatus.length ? orderStatus.map((r) => `${ORDER_STATUS_LABELS[r.status] ?? r.status} — ${r.n} ta`).join(', ') + '.' : 'Ishlab chiqarish buyurtmalari yo‘q.');
    if (p.orders > 0) {
      fact(c, `${c.period.label}: ${p.totalQty.toLocaleString('ru-RU')} dona tayyor mahsulot`, `${p.orders} ta buyurtma, ${p.completed} tasi yakunlangan. Brak ${p.defectRate}%, o‘rtacha birlik tannarx ${money(p.unitCost)}.`);
      for (const x of p.byProduct.slice(0, 4)) c.evidence.push({ type: 'production', ref: x.name, amount: x.cost, description: `${x.name} — ${x.qty.toLocaleString('ru-RU')} dona` });
    }
    if (p.byProduct.length) fact(c, 'Mahsulotlar bo‘yicha', p.byProduct.slice(0, 4).map((x) => `${x.name}: ${x.qty.toLocaleString('ru-RU')} dona`).join('; ') + '.');
    if (warehouses.length) fact(c, 'Ishlab chiqarish maydoni', `${branches.map((b) => b.name).join(', ')}; omborlar: ${warehouses.map((w) => w.name).join(', ')}.`);
    c.chart = p.byProduct.length ? { title: 'Ishlab chiqarilgan mahsulot tannarxi', kind: 'money', items: p.byProduct.slice(0, 5).map((x) => ({ label: x.name, value: x.cost })) } : null;
    c.actions.push({ type: 'open', label: 'Ishlab chiqarish', description: 'Ishlab chiqarish → buyurtmalar', permission: 'production.view', params: { path: '/manufacturing' } });
    const allTime = c.db.prepare("SELECT COALESCE(SUM(good_qty), 0) AS qty FROM production_orders WHERE company_id=? AND status='completed'").get(c.companyId) as { qty: number };
    if (done) fact(c, 'Jami ishlab chiqarilgan', `${done} ta yakunlangan buyurtma bo‘yicha ${allTime.qty.toLocaleString('ru-RU')} dona tayyor mahsulot.`);
    answer = `${name} ishlab chiqarish quvvati: ${orders} ta buyurtma${inWork ? `, ${inWork} tasi hozir ishda` : ''}${done ? `, ${done} tasi yakunlangan — jami ${allTime.qty.toLocaleString('ru-RU')} dona mahsulot` : ''}.${p.orders > 0 && p.completed > 0 ? ` ${c.period.label} davomida ${p.totalQty.toLocaleString('ru-RU')} dona.` : ''}`;
  } else {
    fact(c, 'Tuzilma', structure);
    fact(c, 'Mahsulotlar va hamkorlar', `${products} ta mahsulot (${assortment || 'ro‘yxat bo‘sh'}), ${customers} ta mijoz, ${suppliers} ta ta’minotchi.`);
    if (orders) fact(c, 'Ishlab chiqarish', `${orders} ta ish buyurtmasi: ${orderStatus.map((r) => `${ORDER_STATUS_LABELS[r.status] ?? r.status} — ${r.n} ta`).join(', ')}.`);
    if (address) fact(c, 'Manzil va aloqa', `${address}.${co.phone ? ` Telefon: ${String(co.phone)}.` : ''}${co.email ? ` Email: ${String(co.email)}.` : ''}`);
    c.chart = departments.length ? { title: 'Bo‘limlar bo‘yicha xodimlar', kind: 'count', items: departments.map((d) => ({ label: d.name, value: d.n })) } : null;
    c.extra = `${branches.length} ta filial, ${warehouses.length} ta ombor va ${departments.length} ta bo‘lim ishlaydi.`;
    c.actions.push(
      { type: 'open', label: 'Kompaniya sozlamalari', description: 'Sozlamalar → kompaniya', permission: 'settings.view', params: { path: '/settings' } },
      { type: 'open', label: 'Xodimlar', description: 'HR → xodimlar', permission: 'hr.view', params: { path: '/hr' } },
    );
    answer = `${name} — ${businessType ? businessType.toLowerCase() : 'ishlab chiqarish'} bilan shug‘ullanuvchi ${legalForm}. Korxonada ${employees} ta xodim, ${products} ta mahsulot, ${customers} ta mijoz va ${suppliers} ta ta’minotchi bor.`;
  }
  advice(c, 'Yana so‘rashingiz mumkin', '“Nechta xodim ishlaydi?”, “Qaysi mahsulotlarni ishlab chiqaramiz?”, “Manzilimiz qayerda?”, “Kim eng yirik mijoz?”');
  return answer;
}

/* ───────────────────────── Questions that name something in the company ───────────────────────── */

const STOP_WORDS = new Set(['haqida', 'ma’lumot', 'malumot', 'qanday', 'qancha', 'nechta', 'uchun', 'bilan', 'bo‘yicha', 'boyicha', 'keyin', 'oldin', 'hozir', 'bizning', 'bizda', 'korxona', 'korxonamiz', 'kompaniya', 'kompaniyamiz', 'zavod', 'zavodimiz', 'mahsulot', 'mahsulotlar', 'mijoz', 'mijozlar', 'xodim', 'xodimlar', 'ishlaydi', 'ishlayotgan', 'sotilgan', 'sotildi', 'qoldiq', 'qoldig’i', 'narxi', 'tannarx', 'sotuv', 'tushum', 'ishlab', 'chiqarish', 'chiqarilgan', 'buyurtma', 'buyurtmalar', 'holati', 'ahvoli', 'nima', 'qaysi', 'kim', 'qayerda', 'ber', 'ayt', 'ko‘rsat', 'korsat']);

function words(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .split(/[^a-z0-9'’.\-]+/i)
    .map((w) => w.replace(/^[.\-]+|[.\-]+$/g, ''))
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/** Finds a product, customer, supplier or employee the question is about. */
function findMention(c: Ctx, question: string): { kind: 'product' | 'customer' | 'supplier' | 'employee'; row: Record<string, unknown> } | null {
  const q = question.toLowerCase().replace(/[’‘`]/g, "'");
  const tokens = words(question);
  const score = (name: string, code?: string) => {
    const n = name.toLowerCase();
    if (n.length >= 4 && q.includes(n)) return 100 + n.length;
    if (code && code.length >= 3 && q.includes(code.toLowerCase())) return 90 + code.length;
    let best = 0;
    for (const t of tokens) if (t.length >= 4 && n.includes(t)) best = Math.max(best, t.length);
    return best >= 4 ? best : 0;
  };
  const pick = (rows: Array<Record<string, unknown>>, nameKey: string, codeKey?: string) =>
    rows.map((r) => ({ r, s: score(String(r[nameKey] ?? ''), codeKey ? String(r[codeKey] ?? '') : undefined) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0]?.r;

  const product = pick(c.db.prepare('SELECT * FROM products WHERE company_id=? AND is_active=1').all(c.companyId) as Array<Record<string, unknown>>, 'name', 'sku');
  if (product) return { kind: 'product', row: product };
  const customer = pick(c.db.prepare('SELECT * FROM customers WHERE company_id=? AND is_active=1').all(c.companyId) as Array<Record<string, unknown>>, 'name');
  if (customer) return { kind: 'customer', row: customer };
  const supplier = pick(c.db.prepare('SELECT * FROM suppliers WHERE company_id=? AND is_active=1').all(c.companyId) as Array<Record<string, unknown>>, 'name');
  if (supplier) return { kind: 'supplier', row: supplier };
  const employee = pick(
    c.db
      .prepare(
        `SELECT e.*, p.title, d.name AS dept FROM employees e
         LEFT JOIN positions p ON p.id = e.position_id LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.company_id=? AND e.status='active'`,
      )
      .all(c.companyId) as Array<Record<string, unknown>>,
    'full_name',
  );
  if (employee) return { kind: 'employee', row: employee };
  return null;
}

function handleMention(c: Ctx, question: string, mention: NonNullable<ReturnType<typeof findMention>>): string {
  const { from, to } = c.period;
  const row = mention.row;
  if (mention.kind === 'product') {
    const name = String(row.name);
    const unit = String(row.unit ?? 'dona');
    const stock = (c.db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_balances WHERE company_id=? AND product_id=?').get(c.companyId, row.id) as { q: number }).q;
    const sales = salesByProduct(c, from, to).find((p) => p.id === row.id);
    const orders = (c.db.prepare("SELECT COUNT(*) AS n FROM production_orders WHERE company_id=? AND product_id=? AND status IN ('planned','in_progress')").get(c.companyId, row.id) as { n: number }).n;
    c.metrics = { stock, salePrice: Number(row.sale_price), costPrice: round2(Number(row.cost_price)), revenue: sales?.revenue ?? 0 };
    fact(c, `${name} — omborda ${stock.toLocaleString('ru-RU')} ${unit}`, `SKU ${String(row.sku)}, turi: ${PRODUCT_TYPE_LABELS[String(row.type)] ?? String(row.type)}.${Number(row.sale_price) > 0 ? ` Sotuv narxi ${money(Number(row.sale_price))}, tannarx ${money(Number(row.cost_price))}.` : ` Tannarx ${money(Number(row.cost_price))}.`}`);
    fact(c, `${c.period.label}: sotuv`, sales ? `${sales.qty.toLocaleString('ru-RU')} ${unit} sotilgan, tushum ${money(sales.revenue)}.` : 'Tanlangan davrda sotuv yozuvi yo‘q.');
    if (orders) fact(c, 'Ishlab chiqarish', `Hozir ${orders} ta buyurtma rejada yoki jarayonda.`);
    if (stock < Number(row.min_stock)) advice(c, 'Zaxira kam', `Ombordagi qoldiq minimal me’yordan (${Number(row.min_stock).toLocaleString('ru-RU')} ${unit}) kam — xarid rejasini ko‘rib chiqing.`);
    for (const p of salesByProduct(c, from, to).slice(0, 4)) c.evidence.push({ type: 'product', ref: p.sku, amount: p.revenue, description: `${p.name} — ${p.qty.toLocaleString('ru-RU')} ${p.unit}` });
    c.actions.push({ type: 'open', label: 'Mahsulot sahifasini ochish', description: 'Ombor → mahsulotlar', permission: 'inventory.view', params: { path: '/products' } });
    return `“${name}” omborda ${stock.toLocaleString('ru-RU')} ${unit} mavjud${sales ? `, ${c.period.label.toLowerCase()} davomida ${sales.qty.toLocaleString('ru-RU')} ${unit} sotilgan` : ''}.`;
  }
  if (mention.kind === 'customer') {
    const name = String(row.name);
    const sales = salesByCustomer(c, from, to).find((x) => x.id === row.id);
    const outstanding = sum2(outstandingAsOf(c.db, c.companyId, 'sales', c.today).filter((r) => r.counterparty_id === row.id).map((r) => r.outstanding));
    c.metrics = { revenue: sales?.revenue ?? 0, outstanding, invoices: sales?.invoices ?? 0 };
    fact(c, `${name}`, `${row.category ? `${String(row.category)}. ` : ''}${row.region ? `${String(row.region)}. ` : ''}${row.contact_person ? `Aloqa: ${String(row.contact_person)}${row.phone ? `, ${String(row.phone)}` : ''}. ` : ''}${row.payment_terms_days ? `To‘lov muddati ${Number(row.payment_terms_days)} kun.` : ''}`);
    fact(c, `${c.period.label}: sotuv`, sales ? `${sales.invoices} ta hisob-faktura, jami ${money(sales.revenue)}.` : 'Tanlangan davrda sotuv yozuvi yo‘q.');
    fact(c, 'Joriy qarzdorlik', outstanding > 0 ? `${money(outstanding)} to‘lanmagan.` : 'Qarzi yo‘q.');
    for (const x of salesByCustomer(c, from, to).slice(0, 4)) c.evidence.push({ type: 'customer', ref: x.id, amount: x.revenue, description: `${x.name} — ${x.invoices} ta hisob-faktura` });
    c.actions.push({ type: 'open', label: 'Mijozlar ro‘yxati', description: 'Sotuv → mijozlar', permission: 'sales.view', params: { path: '/customers' } });
    return `“${name}” ${c.period.label.toLowerCase()} davomida ${money(sales?.revenue ?? 0)} tushum bergan${outstanding > 0 ? `, hozir ${money(outstanding)} qarzdor` : ''}.`;
  }
  if (mention.kind === 'supplier') {
    const name = String(row.name);
    const purchases = c.db
      .prepare(
        `SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS n FROM invoices
         WHERE company_id=? AND type='purchase' AND counterparty_id=? AND status IN ('posted','partial','paid') AND date BETWEEN ? AND ?`,
      )
      .get(c.companyId, row.id, from, to) as { total: number; n: number };
    const payable = sum2(outstandingAsOf(c.db, c.companyId, 'purchase', c.today).filter((r) => r.counterparty_id === row.id).map((r) => r.outstanding));
    c.metrics = { purchases: purchases.total, payable, invoices: purchases.n };
    fact(c, `${name}`, `${row.category ? `${String(row.category)}. ` : ''}${row.country ? `${String(row.country)}. ` : ''}${row.contact_person ? `Aloqa: ${String(row.contact_person)}${row.phone ? `, ${String(row.phone)}` : ''}. ` : ''}`);
    fact(c, `${c.period.label}: xarid`, purchases.n ? `${purchases.n} ta hisob-faktura, jami ${money(purchases.total)}.` : 'Tanlangan davrda xarid yozuvi yo‘q.');
    fact(c, 'Kreditorlik', payable > 0 ? `${money(payable)} to‘lanmagan.` : 'To‘lanmagan hisob-faktura yo‘q.');
    c.actions.push({ type: 'open', label: 'Ta’minotchilar', description: 'Xarid → ta’minotchilar', permission: 'purchases.view', params: { path: '/customers?tab=suppliers' } });
    return `“${name}”dan ${c.period.label.toLowerCase()} davomida ${money(purchases.total)} xarid qilingan${payable > 0 ? `, hozir ${money(payable)} to‘lanmagan` : ''}.`;
  }
  const name = String(row.full_name);
  const years = Math.max(0, round2(diffDays(String(row.hire_date), c.today) / 365));
  c.metrics = { salary: Number(row.salary), years };
  fact(c, `${name}${row.title ? ` — ${String(row.title)}` : ''}`, `${row.dept ? `${String(row.dept)}. ` : ''}Ishga olingan: ${String(row.hire_date)}${row.phone ? `. Telefon: ${String(row.phone)}` : ''}.`);
  fact(c, 'Oylik maosh', `${money(Number(row.salary))}.`);
  c.actions.push({ type: 'open', label: 'Xodimlar ro‘yxati', description: 'HR → xodimlar', permission: 'hr.view', params: { path: '/hr' } });
  return `${name}${row.title ? ` — ${String(row.title)}` : ''}${row.dept ? `, ${String(row.dept)}` : ''}. Oylik maosh ${money(Number(row.salary))}.`;
}

function handleReport(c: Ctx) {
  fact(c, 'Hisobotlar tayyor', 'Quyidagi hisobotlarni bir tugma bilan ochishingiz yoki Excel/PDF shaklida yuklab olishingiz mumkin.');
  c.actions.push(
    { type: 'report', label: 'Balans varaqasi', description: `Holat: ${c.today}`, permission: 'reports.view', params: { report: 'balance-sheet', asOf: c.today } },
    { type: 'report', label: 'Foyda va zarar', description: `${c.period.from} … ${c.period.to}`, permission: 'reports.view', params: { report: 'pnl', from: c.period.from, to: c.period.to } },
    { type: 'report', label: 'Pul oqimi', description: `${c.period.from} … ${c.period.to}`, permission: 'reports.view', params: { report: 'cash-flow', from: c.period.from, to: c.period.to } },
    { type: 'report', label: 'Mijozlar qarzlari', description: `Holat: ${c.today}`, permission: 'reports.view', params: { report: 'invoices', type: 'sales', asOf: c.today } },
  );
  advice(c, 'Eslatma', 'Har bir hisobot jonli ma’lumotlardan hisoblanadi — yangi yozuv kiritilsa, hisobot darhol yangilanadi.');
  return 'Qaysi hisobotni tayyorlaylik? Quyidagi tugmalardan birini tanlang.';
}

function handleGreeting(c: Ctx) {
  const company = c.db.prepare('SELECT name FROM companies WHERE id=?').get(c.companyId) as { name: string };
  const entries = (c.db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE company_id=? AND status='posted'").get(c.companyId) as { n: number }).n;
  const invoices = (c.db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE company_id=? AND status != 'void'").get(c.companyId) as { n: number }).n;
  const staff = (c.db.prepare("SELECT COUNT(*) AS n FROM employees WHERE company_id=? AND status='active'").get(c.companyId) as { n: number }).n;
  const products = (c.db.prepare('SELECT COUNT(*) AS n FROM products WHERE company_id=? AND is_active=1').get(c.companyId) as { n: number }).n;
  c.metrics = { employees: staff, products };
  fact(c, `Assalomu alaykum! Men ${company.name} kompaniyasining AI CFO yordamchisiman.`, `Bazada ${entries} ta provodka va ${invoices} ta hisob-faktura mavjud. Men faqat shu yozuvlar asosida tahlil qilaman.`);
  fact(c, 'Nima qila olaman', 'Foyda va zarar tahlili, qarzdorlik, eng ko‘p sotilgan mahsulotlar, pul qoldig‘i, kelgusi to‘lovlar, ombor qoldig‘i, xarajatlar tahlili, soliqlar, ish haqi, ishlab chiqarish tannarxi — va korxona haqida ma’lumot: xodimlar, mahsulotlar, manzil, hamkorlar.');
  advice(c, 'Qanday so‘rash kerak', 'Masalan: “Bu oy qancha foyda qildik?”, “Qaysi mijozlar eng ko‘p qarzdor?”, “Korxonamizda hozir qancha pul bor?”, “Korxonamiz haqida ma’lumot ber”.');
  c.actions.push({ type: 'open', label: 'Korxona haqida', description: 'Sozlamalar → kompaniya', permission: 'settings.view', params: { path: '/settings' } });
  return 'Savolingizni yozing yoki mikrofon tugmasi orqali ovozli so‘rang.';
}

function handleUnknown(c: Ctx, question: string, mention: ReturnType<typeof findMention>) {
  if (mention) return handleMention(c, question, mention);
  fact(c, 'Savolni aniq tushunmadim', `“${question.slice(0, 120)}” savoli bo‘yicha aniq tahlil qila olmadim. Savolni boshqacha yozib ko‘ring yoki quyidagi mavzulardan birini tanlang.`);
  fact(c, 'Men biladigan mavzular', 'Foyda va zarar, tushum, qarzdorlik, pul qoldig‘i, kelgusi to‘lovlar, xarajatlar, soliqlar, ish haqi, ishlab chiqarish, ombor, byudjet, prognoz, korxona haqida ma’lumot (xodimlar, mahsulotlar, manzil, hamkorlar) — yoki mahsulot, mijoz, ta’minotchi yoki xodimning nomini yozing.');
  advice(c, 'Quyidagi savollardan birini sinab ko‘ring', SUGGESTED_QUESTIONS.slice(0, 6).join(' · '));
  return 'Iltimos, savolni aniqroq yozing — masalan: “Bu oy qancha foyda qildik?” yoki “Korxonamiz haqida ma’lumot ber”.';
}

/* ───────────────────────── Entry point ───────────────────────── */

export function analyze(db: DB, companyId: string, question: string, opts: { periodKey?: string; from?: string; to?: string } = {}): AiResponse {
  const today = todayISO();
  const detectedIntent = detectIntent(question);
  const detected = detectPeriod(question, detectedIntent === 'forecast' || /kelasi oy|keyingi oy/.test(question.toLowerCase()) ? 'next_month' : 'month');
  const key = opts.periodKey ?? detected;
  let period: Period;
  if (key === 'next_month') {
    period = { key, label: 'Kelasi oy', from: today, to: today, prevFrom: today, prevTo: today };
  } else {
    period = resolvePeriod(key, today, opts.from, opts.to);
  }
  const c: Ctx = { db, companyId, today, period, blocks: [], evidence: [], actions: [], metrics: {}, missing: [] };

  let intent = detectedIntent;
  let answer: string;
  if (intent === 'greeting') {
    answer = handleGreeting(c);
  } else if (intent === 'company') {
    answer = handleCompany(c, question);
  } else if (intent === 'unknown') {
    const mention = findMention(c, question);
    if (mention) intent = mention.kind;
    answer = handleUnknown(c, question, mention);
  } else {
    const hasData = checkData(c, period.from, period.to);
    if (!hasData && ['profit', 'revenue', 'profit_decline', 'expenses', 'top_products', 'today_revenue'].includes(intent)) {
      answer = 'Tahlil uchun ma’lumot yetarli emas.';
      fact(c, 'Ma’lumot yetishmayapti', c.missing.join(' '));
      advice(c, 'Nima qilish kerak', 'Sotuv hisob-fakturalari, to‘lovlar yoki xarajat yozuvlarini kiriting — so‘ngra qayta so‘rang.');
    } else {
      switch (intent) {
        case 'profit': answer = handleProfit(c, 'profit'); break;
        case 'revenue': answer = handleProfit(c, 'revenue'); break;
        case 'profit_decline': answer = handleProfitDecline(c); break;
        case 'today_revenue': answer = handleTodayRevenue(c); break;
        case 'debtors': answer = handleDebtors(c); break;
        case 'top_products': answer = handleTopProducts(c); break;
        case 'cash': answer = handleCash(c); break;
        case 'upcoming_payments': answer = handleUpcomingPayments(c); break;
        case 'low_stock': answer = handleLowStock(c, question); break;
        case 'expenses': answer = handleExpenses(c); break;
        case 'health': answer = handleHealth(c); break;
        case 'tax': answer = handleTax(c); break;
        case 'payroll': answer = handlePayroll(c); break;
        case 'production': answer = handleProduction(c); break;
        case 'budget': answer = handleBudget(c); break;
        case 'forecast': answer = handleForecast(c); break;
        case 'margin': answer = handleMargin(c); break;
        case 'customers': answer = handleCustomers(c); break;
        case 'suppliers': answer = handleSuppliers(c); break;
        case 'report': answer = handleReport(c); break;
        default: answer = handleUnknown(c, question, null);
      }
    }
  }

  const evidence = c.evidence.slice(0, 12);
  const explanation = [buildExplanation(intent, answer, c.metrics), c.extra].filter(Boolean).join(' ').trim();
  return {
    intent,
    answer,
    explanation,
    blocks: c.blocks,
    evidence,
    actions: c.actions,
    metrics: c.metrics,
    stats: buildStats(intent, c.metrics),
    chart: c.chart !== undefined ? c.chart : buildChart(intent, c.metrics, evidence),
    missingData: c.missing,
    period: { from: period.from, to: period.to, label: period.label },
    mode: 'demo',
  };
}

/* ───────────────────────── Dashboard insights ───────────────────────── */

export interface Insight {
  kind: 'fact' | 'risk' | 'opportunity' | 'insight';
  label: AiLabel;
  title: string;
  text: string;
  amount?: number;
  link?: string;
}

export function dashboardInsights(db: DB, companyId: string, period: Period): Insight[] {
  const today = todayISO();
  const out: Insight[] = [];
  const pnl = profitAndLoss(db, companyId, period.from, period.to);
  const prev = profitAndLoss(db, companyId, period.prevFrom, period.prevTo);
  const revenue = round2(pnl.salesRevenue + pnl.otherIncome + pnl.financialIncome);
  const prevRevenue = round2(prev.salesRevenue + prev.otherIncome + prev.financialIncome);
  const g = growth(revenue, prevRevenue);

  out.push({
    kind: 'fact', label: 'FAKT',
    title: g === null ? `Tushum: ${money(revenue)}` : `Tushum ${g >= 0 ? 'o‘sdi' : 'kamaydi'}: ${pct(g)}`,
    text: `${money(revenue)} — oldingi davrda ${money(prevRevenue)}. Sof foyda ${money(pnl.netProfit)}.`,
    amount: revenue, link: '/analytics',
  });

  const ar = outstandingAsOf(db, companyId, 'sales', period.to).filter((r) => r.outstanding > 0.01);
  const overdue = ar.filter((r) => r.due_date < period.to);
  const overdueTotal = sum2(overdue.map((r) => r.outstanding));
  const over30 = overdue.filter((r) => diffDays(r.due_date, period.to) > 30);
  if (overdueTotal > 0) {
    out.push({
      kind: 'risk', label: 'FAKT',
      title: `Muddati o‘tgan debitorlik: ${money(overdueTotal)}`,
      text: `${new Set(overdue.map((r) => r.counterparty_id)).size} ta mijozda ${overdue.length} ta hisob-faktura. 30 kundan ortig‘i: ${money(sum2(over30.map((r) => r.outstanding)))}.`,
      amount: overdueTotal, link: '/invoices?type=sales',
    });
  }

  const fc = cashForecast(db, companyId, 30);
  out.push({
    kind: 'opportunity', label: 'TAXMIN',
    title: `30 kunlik pul prognozi: ${money(fc.endBalance)}`,
    text: `Eng past nuqta ~${money(fc.min.balance)} (${fc.min.date}). Taxminiy hisob.`,
    amount: fc.endBalance, link: '/finance?tab=forecast',
  });

  // Unusual expense
  const stats = db
    .prepare(
      `SELECT COUNT(*) AS c, COALESCE(AVG(amount), 0) AS avg_amount FROM payments
       WHERE company_id=? AND kind='expense' AND status='posted' AND date BETWEEN ? AND ?`,
    )
    .get(companyId, addDays(today, -120), addDays(today, -30)) as { c: number; avg_amount: number };
  if (stats.c >= 3) {
    const threshold = Math.max(stats.avg_amount * 2.2, 10_000_000);
    const big = db
      .prepare(
        `SELECT id, number, date, amount, description FROM payments
         WHERE company_id=? AND kind='expense' AND status='posted' AND date BETWEEN ? AND ? AND amount > ?
         ORDER BY amount DESC LIMIT 1`,
      )
      .get(companyId, addDays(today, -30), today, threshold) as { id: string; number: string; date: string; amount: number; description: string | null } | undefined;
    if (big) {
      out.push({
        kind: 'insight', label: 'FAKT',
        title: 'G‘ayrioddiy xarajat aniqlandi',
        text: `${big.description ?? big.number} — ${money(big.amount)}, odatiydan ${(big.amount / stats.avg_amount).toFixed(1)}× katta.`,
        amount: big.amount, link: '/payments',
      });
    }
  }

  const low = lowStockProducts(db, companyId);
  if (low.length) {
    out.push({
      kind: 'risk', label: 'FAKT',
      title: `${low.length} ta mahsulot minimal qoldiqdan kam`,
      text: low.slice(0, 3).map((p) => `${p.name} (${p.qty} ${p.unit})`).join(', ') + '.',
      amount: sum2(low.map((p) => p.qty * p.cost_price)), link: '/inventory?tab=stock&low=1',
    });
  }

  const margin = revenue > 0 ? round2((pnl.netProfit / revenue) * 100) : 0;
  out.push({
    kind: 'insight', label: 'TAVSIYA',
    title: margin < 8 ? 'Marjani oshirish ustuvor' : 'O‘sish imkoniyati',
    text: margin < 8
      ? `Sof marja ${margin}% — xarajatlar va tannarxni qayta ko‘rib chiqing.`
      : `Sof marja ${margin}%. Eng foydali mahsulotlarga resurs yo‘naltiring va debitorlikni nazoratda tuting.`,
    link: '/analytics',
  });

  return out.slice(0, 5);
}

export function aiProviderStatus() {
  const key = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  const base = process.env.AI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  return { connected: Boolean(key), base: key ? base : null, model: key ? model : null };
}

export function companyDemoFlag(db: DB, companyId: string): boolean {
  return getSetting(db, companyId, '__demo') === '1' || ((db.prepare('SELECT is_demo FROM companies WHERE id=?').get(companyId) as { is_demo: number } | undefined)?.is_demo === 1);
}
