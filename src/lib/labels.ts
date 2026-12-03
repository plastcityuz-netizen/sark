/**
 * UI label maps (Uzbek). Kept free of database imports so client components
 * can use them; the service modules re-export these maps.
 */
import type { ProductRow } from '@/lib/types';

export const MOVEMENT_LABELS: Record<string, string> = {
  opening: 'Boshlang‘ich qoldiq',
  receipt: 'Kirim',
  issue: 'Chiqim',
  sale: 'Sotuv',
  purchase: 'Xarid',
  return_in: 'Qaytarish (kirim)',
  return_out: 'Qaytarish (chiqim)',
  transfer_out: 'Ko‘chirish (chiqim)',
  transfer_in: 'Ko‘chirish (kirim)',
  adjustment: 'Tuzatish',
  production_issue: 'Ishlab chiqarishga sarf',
  production_receipt: 'Ishlab chiqarishdan kirim',
};

export const TAX_TYPE_LABELS: Record<string, string> = {
  qqs: 'QQS (qo‘shilgan qiymat solig‘i)',
  profit: 'Foyda solig‘i',
  jshds: 'JShDS (daromad solig‘i)',
  social: 'Ijtimoiy soliq',
  property: 'Mol-mulk solig‘i',
  other: 'Boshqa soliq',
};

export const APPROVAL_TYPE_LABELS: Record<string, string> = {
  payment: 'To‘lov',
  purchase_order: 'Xarid buyurtmasi',
  sales_order: 'Sotuv buyurtmasi',
  production_order: 'Ish buyurtmasi',
  leave: 'Ta’til so‘rovi',
  asset_disposal: 'Asosiy vositani hisobdan chiqarish',
  journal_adjustment: 'Buxgalteriya tuzatishi',
  budget: 'Byudjet o‘zgarishi',
  other: 'Boshqa',
};

export const PAYMENT_KIND_LABELS: Record<string, string> = {
  customer_payment: 'Mijoz to‘lovi',
  supplier_payment: 'Ta’minotchiga to‘lov',
  expense: 'Xarajat to‘lovi',
  tax: 'Soliq to‘lovi',
  payroll: 'Ish haqi to‘lovi',
  advance: 'Mijoz avansi',
  transfer: 'Ichki o‘tkazma',
  other: 'Boshqa',
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  draft: 'Qoralama',
  pending_approval: 'Tasdiqlash kutilmoqda',
  confirmed: 'Tasdiqlangan',
  partially_invoiced: 'Qisman hisob-fakturalangan',
  invoiced: 'Hisob-fakturalangan',
  cancelled: 'Bekor qilingan',
};

export const STAGE_TEMPLATE = ['Tayyorlov va kesish', 'Yig‘ish', 'Elektr montaj', 'Sinov va nazorat', 'Tayyor mahsulot'];

export const PRODUCTION_STATUS_LABELS: Record<string, string> = {
  planned: 'Rejalashtirilgan',
  in_progress: 'Jarayonda',
  completed: 'Yakunlangan',
  cancelled: 'Bekor qilingan',
};

export const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  present: 'Ishda',
  late: 'Kechikdi',
  absent: 'Kelmadi',
  leave: 'Ta’tilda',
  remote: 'Masofadan',
};

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  annual: 'Yillik ta’til',
  sick: 'Kasallik varaqasi',
  unpaid: 'Haqsiz ta’til',
  maternity: 'Dekret ta’tili',
  other: 'Boshqa',
};

export const PAYROLL_ITEM_LABELS: Record<string, string> = {
  bonus: 'Bonus',
  allowance: 'Ustama haq',
  advance: 'Avans',
  deduction: 'Jarima / ushlov',
};

export const ASSET_CATEGORY_LABELS: Record<string, string> = {
  building: 'Bino va inshootlar',
  equipment: 'Ishlab chiqarish uskunalari',
  vehicle: 'Transport vositalari',
  furniture: 'Mebel va ofis jihozlari',
  it: 'Kompyuter va IT uskunalar',
  other: 'Boshqa',
};

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  planning: 'Rejalashtirilmoqda',
  active: 'Faol',
  on_hold: 'To‘xtatilgan',
  completed: 'Yakunlangan',
  cancelled: 'Bekor qilingan',
};

export const DOCUMENT_CATEGORY_LABELS: Record<string, string> = {
  contract: 'Shartnoma',
  invoice: 'Hisob-faktura',
  act: 'Dalolatnoma',
  letter: 'Xat',
  order: 'Buyruq',
  report: 'Hisobot',
  tax: 'Soliq hujjati',
  other: 'Boshqa',
};

export const DOCUMENT_STATUS_LABELS: Record<string, string> = {
  draft: 'Qoralama',
  active: 'Faol',
  signed: 'Imzolangan',
  archived: 'Arxiv',
};

export const APPROVAL_STATUS_LABELS: Record<string, string> = {
  pending: 'Kutilmoqda',
  approved: 'Tasdiqlangan',
  rejected: 'Rad etilgan',
  cancelled: 'Bekor qilingan',
};

export const PRODUCT_TYPES: Record<ProductRow['type'], string> = {
  finished: 'Tayyor mahsulot',
  semi: 'Yarim tayyor mahsulot',
  raw: 'Xom ashyo',
  goods: 'Tovar',
  service: 'Xizmat',
};

export const WAREHOUSE_TYPES: Record<string, string> = {
  main: 'Asosiy',
  raw: 'Xom ashyo',
  finished: 'Tayyor mahsulot',
  goods: 'Tovar',
  transit: 'Tranzit',
};

export const PERIOD_LABELS: Record<string, string> = {
  today: 'Bugun',
  week: 'Shu hafta',
  month: 'Shu oy',
  last_month: 'O‘tgan oy',
  quarter: 'Shu chorak',
  year: 'Shu yil',
  last30: 'So‘nggi 30 kun',
  custom: 'Maxsus davr',
};

export const CF_LABELS: Record<string, string> = {
  operating_customer: 'Mijozlar tushumi',
  operating_supplier: 'Ta’minotchilarga to‘lovlar',
  payroll: 'Ish haqi to‘lovlari',
  operating_tax: 'Soliq to‘lovlari',
  operating_expense: 'Operatsion xarajatlar',
  operating_other: 'Boshqa operatsion oqimlar',
  investing: 'Investitsion faoliyat',
  financing: 'Moliyaviy faoliyat',
  internal: 'Ichki o‘tkazmalar',
  other: 'Boshqa',
};


/* ───────────── Additional UI labels ───────────── */

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: 'Qoralama',
  posted: 'Kiritilgan',
  partial: 'Qisman to‘langan',
  paid: 'To‘langan',
  void: 'Bekor qilingan',
};

export const INVOICE_TYPE_LABELS: Record<string, string> = {
  sales: 'Sotuv',
  purchase: 'Xarid',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  draft: 'Qoralama',
  pending_approval: 'Tasdiq kutilmoqda',
  posted: 'Kiritilgan',
  void: 'Bekor qilingan',
};

export const PAYMENT_DIRECTION_LABELS: Record<string, string> = {
  in: 'Kirim',
  out: 'Chiqim',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Naqd',
  bank: 'Bank o‘tkazmasi',
  card: 'Karta',
  other: 'Boshqa',
};

export const CASH_ACCOUNT_TYPE_LABELS: Record<string, string> = {
  cash: 'Kassa',
  bank: 'Bank hisobi',
  card: 'Korporativ karta',
  wallet: 'Elektron hamyon',
};

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  asset: 'Aktiv',
  liability: 'Majburiyat',
  equity: 'Kapital',
  revenue: 'Daromad',
  expense: 'Xarajat',
};

export const PERIOD_STATUS_LABELS: Record<string, string> = {
  open: 'Ochiq',
  closed: 'Yopilgan',
};

export const JOURNAL_STATUS_LABELS: Record<string, string> = {
  posted: 'Kiritilgan',
  void: 'Bekor qilingan',
};

export const SOURCE_TYPE_LABELS: Record<string, string> = {
  invoice: 'Hisob-faktura',
  payment: 'To‘lov',
  payroll: 'Ish haqi',
  production: 'Ishlab chiqarish',
  stock: 'Ombor',
  stock_count: 'Inventarizatsiya',
  asset: 'Asosiy vosita',
  depreciation: 'Amortizatsiya',
  tax: 'Soliq',
  closing: 'Davrni yopish',
  opening: 'Boshlang‘ich balans',
  manual: 'Qo‘lda kiritilgan',
  reversal: 'Teskari provodka',
};

export const ASSET_STATUS_LABELS: Record<string, string> = {
  in_use: 'Foydalanilmoqda',
  disposed: 'Hisobdan chiqarilgan',
  transferred: 'O‘tkazilgan',
};

export const TASK_STATUS_LABELS: Record<string, string> = {
  todo: 'Bajarilmagan',
  in_progress: 'Jarayonda',
  done: 'Bajarilgan',
};

export const PRIORITY_LABELS: Record<string, string> = {
  low: 'Past',
  normal: 'O‘rta',
  medium: 'O‘rta',
  high: 'Yuqori',
  urgent: 'Shoshilinch',
};

export const STAGE_STATUS_LABELS: Record<string, string> = {
  pending: 'Kutilmoqda',
  in_progress: 'Jarayonda',
  done: 'Bajarilgan',
};

export const TAX_STATUS_LABELS: Record<string, string> = {
  calculated: 'Hisoblangan',
  filed: 'Hisobot topshirilgan',
  partial: 'Qisman to‘langan',
  paid: 'To‘langan',
};

export const EMPLOYEE_STATUS_LABELS: Record<string, string> = {
  active: 'Faol',
  dismissed: 'Ishdan bo‘shatilgan',
  on_leave: 'Ta’tilda',
};

export const LEAVE_STATUS_LABELS: Record<string, string> = {
  pending: 'Kutilmoqda',
  approved: 'Tasdiqlangan',
  rejected: 'Rad etilgan',
};

export const RECONCILIATION_STATUS_LABELS: Record<string, string> = {
  open: 'Jarayonda',
  completed: 'Yakunlangan',
};

export const SEVERITY_LABELS: Record<string, string> = {
  info: 'Ma’lumot',
  success: 'Yaxshi',
  warning: 'Diqqat',
  danger: 'Xavf',
  critical: 'Kritik',
};

export const KPI_TONE_LABELS: Record<string, string> = {
  good: 'Yaxshi',
  stable: 'Barqaror',
  attention: 'E’tibor',
  bad: 'Xavf',
};
