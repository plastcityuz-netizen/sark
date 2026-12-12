/**
 * Hisobvaraqlar rejasi — 21-son BHMS.
 *
 * Manba: O‘zbekiston Respublikasi iqtisodiyot va moliya vazirining 2024-yil
 * 14-noyabrdagi 191-son buyrug‘i bilan tasdiqlangan 21-sonli BHMS
 * “Xo‘jalik yurituvchi subyektlarda buxgalteriya hisobining hisobvaraqlar
 * rejasi va uni qo‘llash bo‘yicha yo‘riqnoma” (lex.uz, ro‘yxat raqami 3593,
 * 2025-yil 1-yanvardan kuchga kirgan).
 *
 * Bu fayl — hisobvaraqlar rejasining yagona konfiguratsiyasi: kod, nom,
 * turi (A/P/KA/KP/T), guruh va tizim ichidagi tasnifi. Barcha provodka
 * shablonlari, seed ma’lumotlari, hisobotlar va AI CFO shu yerdagi
 * `ACCOUNT_CODES` orqali kodlarga murojaat qiladi — kodni almashtirish uchun
 * faqat shu faylni tahrirlash kifoya.
 *
 *   A  — aktiv              P  — passiv (majburiyat, kapital)
 *   KA — kontr-aktiv        KP — kontr-passiv
 *   T  — tranzit (daromad va xarajatlar)
 */

/** Tizim ichidagi hisob turi (balans va P&L hisobotlari shu bo‘yicha tuziladi). */
export type ChartKind = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
/** 21-son BHMS bo‘yicha hisobvaraq turi. */
export type StandardType = 'A' | 'P' | 'KA' | 'KP' | 'T';
/** Pul oqimi hisoboti (to‘g‘ridan-to‘g‘ri usul) uchun tasnif. */
export type CashFlowCategory =
  | 'internal'
  | 'investing'
  | 'financing'
  | 'operating_customer'
  | 'operating_supplier'
  | 'operating_expense'
  | 'operating_tax'
  | 'operating_other'
  | 'payroll';

export interface ChartAccount {
  code: string;
  name: string;
  /** 21-son BHMS bo‘yicha turi. */
  standard: StandardType;
  /** Guruh nomi (hisobot bo‘limlari shu bo‘yicha yig‘iladi). */
  group: string;
  kind: ChartKind;
  /** Ichki tasnif: balans bo‘limlari, P&L qatorlari va hisob-kitoblar shu kalit bilan ishlaydi. */
  subtype: string;
  /** Qoldiq qaysi tomonda musbat bo‘ladi. */
  normal: 'debit' | 'credit';
  cf: CashFlowCategory;
}

const A = 'Uzoq muddatli aktivlar';
const CA = 'Joriy aktivlar';
const CL = 'Joriy majburiyatlar';
const LL = 'Uzoq muddatli majburiyatlar';
const EQ = 'Xususiy kapital';
const REV = 'Daromadlar';
const EXP = 'Xarajatlar';

export const CHART_OF_ACCOUNTS: ChartAccount[] = [
  /* ── 1-bob. Aktivlar ── */
  { code: '0100', name: 'Asosiy vositalar', standard: 'A', group: A, kind: 'asset', subtype: 'fixed_assets', normal: 'debit', cf: 'investing' },
  { code: '0200', name: 'Asosiy vositalarning eskirishi', standard: 'KA', group: A, kind: 'asset', subtype: 'accumulated_depreciation', normal: 'credit', cf: 'investing' },
  { code: '0400', name: 'Nomoddiy aktivlar', standard: 'A', group: A, kind: 'asset', subtype: 'intangible', normal: 'debit', cf: 'investing' },
  { code: '0500', name: 'Nomoddiy aktivlar amortizatsiyasi', standard: 'KA', group: A, kind: 'asset', subtype: 'accumulated_depreciation', normal: 'credit', cf: 'investing' },
  { code: '0600', name: 'Uzoq muddatli investitsiyalar', standard: 'A', group: A, kind: 'asset', subtype: 'long_term_investments', normal: 'debit', cf: 'investing' },
  { code: '1010', name: 'Xom ashyo va materiallar', standard: 'A', group: CA, kind: 'asset', subtype: 'inventory', normal: 'debit', cf: 'operating_supplier' },
  { code: '2010', name: 'Asosiy ishlab chiqarish', standard: 'A', group: CA, kind: 'asset', subtype: 'wip', normal: 'debit', cf: 'operating_expense' },
  // ishlab chiqarish xarajatlari havzasi: davr xarajati emas, buyurtmalarga taqsimlanadi va 2010 orqali tannarxga o‘tadi
  { code: '2510', name: 'Umumiy ishlab chiqarish xarajatlari', standard: 'A', group: CA, kind: 'asset', subtype: 'wip', normal: 'debit', cf: 'operating_expense' },
  { code: '2810', name: 'Ombordagi tayyor mahsulotlar', standard: 'A', group: CA, kind: 'asset', subtype: 'inventory', normal: 'debit', cf: 'operating_supplier' },
  { code: '2910', name: 'Ombordagi tovarlar', standard: 'A', group: CA, kind: 'asset', subtype: 'inventory', normal: 'debit', cf: 'operating_supplier' },
  { code: '3100', name: 'Kelgusi davr xarajatlari — joriy qismi', standard: 'A', group: CA, kind: 'asset', subtype: 'other_asset', normal: 'debit', cf: 'operating_expense' },
  { code: '4010', name: 'Xaridorlar va buyurtmachilardan olinadigan to‘lovlar', standard: 'A', group: CA, kind: 'asset', subtype: 'receivable', normal: 'debit', cf: 'operating_customer' },
  { code: '4310', name: 'Mol yetkazib beruvchilar va pudratchilarga berilgan bo‘naklar', standard: 'A', group: CA, kind: 'asset', subtype: 'advance_given', normal: 'debit', cf: 'operating_supplier' },
  { code: '4410', name: 'Budjetga soliqlar va yig‘imlar bo‘yicha bo‘nak to‘lovlari (QQS)', standard: 'A', group: CA, kind: 'asset', subtype: 'tax', normal: 'debit', cf: 'operating_tax' },
  { code: '5010', name: 'Milliy valyutadagi pul mablag‘lari (kassa)', standard: 'A', group: CA, kind: 'asset', subtype: 'cash', normal: 'debit', cf: 'internal' },
  { code: '5110', name: 'Hisob-kitob hisobvarag‘i', standard: 'A', group: CA, kind: 'asset', subtype: 'bank', normal: 'debit', cf: 'internal' },
  { code: '5210', name: 'Mamlakat ichidagi chet el valyutasi hisobvaraqlari', standard: 'A', group: CA, kind: 'asset', subtype: 'bank', normal: 'debit', cf: 'internal' },
  { code: '5530', name: 'Boshqa maxsus hisobvaraqlar (korporativ karta)', standard: 'A', group: CA, kind: 'asset', subtype: 'bank', normal: 'debit', cf: 'internal' },
  { code: '5800', name: 'Qisqa muddatli investitsiyalar', standard: 'A', group: CA, kind: 'asset', subtype: 'other_asset', normal: 'debit', cf: 'investing' },

  /* ── 2-bob. Majburiyatlar ── */
  { code: '6010', name: 'Mol yetkazib beruvchilar va pudratchilarga to‘lovlar', standard: 'P', group: CL, kind: 'liability', subtype: 'payable', normal: 'credit', cf: 'operating_supplier' },
  { code: '6310', name: 'Xaridorlar va buyurtmachilardan olingan bo‘naklar', standard: 'P', group: CL, kind: 'liability', subtype: 'advance_received', normal: 'credit', cf: 'operating_customer' },
  { code: '6410', name: 'Budjetga to‘lovlar bo‘yicha qarz — QQS', standard: 'P', group: CL, kind: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '6420', name: 'Budjetga to‘lovlar bo‘yicha qarz — foyda solig‘i', standard: 'P', group: CL, kind: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '6430', name: 'Budjetga to‘lovlar bo‘yicha qarz — JShDS', standard: 'P', group: CL, kind: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '6440', name: 'Budjetga to‘lovlar bo‘yicha qarz — ijtimoiy soliq', standard: 'P', group: CL, kind: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '6490', name: 'Budjetga to‘lovlar bo‘yicha qarz — boshqa soliqlar', standard: 'P', group: CL, kind: 'liability', subtype: 'tax', normal: 'credit', cf: 'operating_tax' },
  { code: '6710', name: 'Ish haqi bo‘yicha xodimlar bilan hisob-kitoblar', standard: 'P', group: CL, kind: 'liability', subtype: 'payroll', normal: 'credit', cf: 'payroll' },
  { code: '6810', name: 'Qisqa muddatli kreditlar', standard: 'P', group: CL, kind: 'liability', subtype: 'loan', normal: 'credit', cf: 'financing' },
  { code: '6990', name: 'Boshqa majburiyatlar', standard: 'P', group: CL, kind: 'liability', subtype: 'other_liability', normal: 'credit', cf: 'operating_other' },
  { code: '7810', name: 'Uzoq muddatli kreditlar', standard: 'P', group: LL, kind: 'liability', subtype: 'loan', normal: 'credit', cf: 'financing' },

  /* ── 3-bob. Xususiy kapital ── */
  { code: '8330', name: 'Pay va ulushlar', standard: 'P', group: EQ, kind: 'equity', subtype: 'capital', normal: 'credit', cf: 'financing' },
  { code: '8520', name: 'Rezerv kapitali (fondi)', standard: 'P', group: EQ, kind: 'equity', subtype: 'reserve', normal: 'credit', cf: 'financing' },
  { code: '8710', name: 'Hisobot davrining taqsimlanmagan foydasi (qoplanmagan zarari)', standard: 'P', group: EQ, kind: 'equity', subtype: 'retained_earnings', normal: 'credit', cf: 'financing' },
  { code: '8720', name: 'Jamg‘arilgan foyda (qoplanmagan zarar)', standard: 'P', group: EQ, kind: 'equity', subtype: 'retained_earnings', normal: 'credit', cf: 'financing' },

  /* ── 4-bob. Daromadlar va xarajatlar ── */
  { code: '9010', name: 'Tayyor mahsulotlarni sotishdan daromadlar', standard: 'T', group: REV, kind: 'revenue', subtype: 'sales', normal: 'credit', cf: 'operating_customer' },
  { code: '9020', name: 'Tovarlarni sotishdan daromadlar', standard: 'T', group: REV, kind: 'revenue', subtype: 'sales', normal: 'credit', cf: 'operating_customer' },
  { code: '9030', name: 'Ishlar bajarish va xizmatlar ko‘rsatishdan daromadlar', standard: 'T', group: REV, kind: 'revenue', subtype: 'sales', normal: 'credit', cf: 'operating_customer' },
  { code: '9390', name: 'Boshqa operatsion daromadlar', standard: 'T', group: REV, kind: 'revenue', subtype: 'other_income', normal: 'credit', cf: 'operating_other' },
  { code: '9590', name: 'Moliyaviy faoliyatning boshqa daromadlari', standard: 'T', group: REV, kind: 'revenue', subtype: 'financial', normal: 'credit', cf: 'financing' },
  { code: '9110', name: 'Sotilgan tayyor mahsulotlarning tannarxi', standard: 'T', group: EXP, kind: 'expense', subtype: 'cogs', normal: 'debit', cf: 'operating_supplier' },
  { code: '9120', name: 'Sotilgan tovarlarning tannarxi', standard: 'T', group: EXP, kind: 'expense', subtype: 'cogs', normal: 'debit', cf: 'operating_supplier' },
  { code: '9130', name: 'Bajarilgan ish va ko‘rsatilgan xizmatlarning tannarxi', standard: 'T', group: EXP, kind: 'expense', subtype: 'cogs', normal: 'debit', cf: 'operating_expense' },
  { code: '9410', name: 'Sotish xarajatlari', standard: 'T', group: EXP, kind: 'expense', subtype: 'selling', normal: 'debit', cf: 'operating_expense' },
  { code: '9420', name: 'Ma’muriy xarajatlar', standard: 'T', group: EXP, kind: 'expense', subtype: 'admin', normal: 'debit', cf: 'operating_expense' },
  { code: '9430', name: 'Boshqa operatsion xarajatlar', standard: 'T', group: EXP, kind: 'expense', subtype: 'other_expense', normal: 'debit', cf: 'operating_expense' },
  { code: '9610', name: 'Foizlar ko‘rinishidagi xarajatlar', standard: 'T', group: EXP, kind: 'expense', subtype: 'financial', normal: 'debit', cf: 'financing' },
  { code: '9810', name: 'Foyda solig‘i bo‘yicha xarajatlar', standard: 'T', group: EXP, kind: 'expense', subtype: 'income_tax', normal: 'debit', cf: 'operating_tax' },
];

/**
 * Kodlarga nom berilgan murojaat: provodka shablonlari va hisob-kitoblar
 * raqamni emas, ma’noni ko‘rsatadi, shuning uchun reja o‘zgarganda ular
 * avtomatik ravishda yangi kodga o‘tadi.
 */
export const ACCOUNT_CODES = {
  // aktivlar
  fixedAssets: '0100',
  accumulatedDepreciation: '0200',
  intangible: '0400',
  intangibleAmortization: '0500',
  longTermInvestments: '0600',
  materials: '1010',
  productionCost: '2010',
  overhead: '2510',
  finishedGoods: '2810',
  goods: '2910',
  prepaid: '3100',
  receivable: '4010',
  advanceGiven: '4310',
  vat: '4410',
  cash: '5010',
  bank: '5110',
  fx: '5210',
  otherCash: '5530',
  shortInvestments: '5800',
  // majburiyatlar
  payable: '6010',
  advanceReceived: '6310',
  vatPayable: '6410',
  profitTaxPayable: '6420',
  jshdsPayable: '6430',
  socialTaxPayable: '6440',
  otherTaxPayable: '6490',
  payroll: '6710',
  shortTermLoan: '6810',
  otherPayables: '6990',
  longTermLoan: '7810',
  // kapital
  charterCapital: '8330',
  reserveCapital: '8520',
  retainedEarnings: '8710',
  accumulatedProfit: '8720',
  // daromadlar
  salesFinished: '9010',
  salesGoods: '9020',
  salesServices: '9030',
  otherIncome: '9390',
  financialIncome: '9590',
  // xarajatlar
  cogsFinished: '9110',
  cogsGoods: '9120',
  cogsServices: '9130',
  selling: '9410',
  admin: '9420',
  otherExpense: '9430',
  financialExpense: '9610',
  profitTaxExpense: '9810',
} as const;

export type AccountCodeKey = keyof typeof ACCOUNT_CODES;

/** Soliq majburiyatlari hisobvaraqlari (QQS bundan mustasno: u 4410 da yuritiladi). */
export const TAX_LIABILITY_CODES = [
  ACCOUNT_CODES.vatPayable,
  ACCOUNT_CODES.profitTaxPayable,
  ACCOUNT_CODES.jshdsPayable,
  ACCOUNT_CODES.socialTaxPayable,
  ACCOUNT_CODES.otherTaxPayable,
] as const;

/** Soliq hisob-kitoblari: QQS (4410) va budjetga to‘lovlar bo‘yicha qarzlar. */
export const TAX_CODES: readonly string[] = [ACCOUNT_CODES.vat, ...TAX_LIABILITY_CODES];

/** Pul mablag‘lari hisobvaraqlari. */
export const CASH_CODES = [ACCOUNT_CODES.cash, ACCOUNT_CODES.bank, ACCOUNT_CODES.fx, ACCOUNT_CODES.otherCash] as const;

/**
 * Eski (21-son BHMS gacha bo‘lgan) kodlar → yangi kodlar. Faqat bazadagi
 * mavjud kompaniyalarni yangi rejaga ko‘chirishda ishlatiladi.
 */
export const LEGACY_ACCOUNT_CODES: Record<string, string> = {
  '0110': '0200',
  '0200': '0400',
  '0210': '0500',
  '0400': '0600',
  '1000': '1010',
  '1600': '2810',
  '1700': '2910',
  '1800': '3100',
  '3000': '5010',
  '3100': '5110',
  '3200': '5210',
  '3300': '5530',
  '3500': '5800',
  '4020': '4310',
  '5010': '6010',
  '5020': '6310',
  '5110': '6420',
  '5120': '6430',
  '5130': '6440',
  '5140': '6490',
  '5210': '6710',
  '5300': '6990',
  '6010': '7810',
  '6020': '6810',
  '8010': '8330',
  '8030': '8520',
  '8090': '8710',
  '9020': '9030',
  '9030': '9020',
  '9040': '9390',
  '9050': '9590',
  '2610': '9420',
  '2710': '9410',
  '2810': '9610',
  '2910': '9430',
};
