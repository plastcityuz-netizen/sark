/**
 * Subscription catalogue (pure data — no imports).
 *
 * Prices are the product's own list prices in UZS. The yearly price is ten
 * monthly payments (two months free). Limits are enforced by
 * `src/lib/services/subscription.ts`.
 */

export interface PlanDef {
  code: string;
  name: string;
  description: string;
  monthlyPrice: number;
  yearlyPrice: number;
  maxUsers: number;
  maxAiRequests: number;
  maxOrders: number;
  features: string[];
  sortOrder: number;
  popular?: boolean;
}

export const PLAN_DEFS: PlanDef[] = [
  {
    code: 'start',
    name: 'Start',
    description: 'Kichik biznes va yakka tartibdagi tadbirkorlar uchun',
    monthlyPrice: 149_000,
    yearlyPrice: 1_490_000,
    maxUsers: 3,
    maxAiRequests: 150,
    maxOrders: 300,
    features: [
      'Buxgalteriya va moliya',
      'Sotuv, xarid va ombor',
      '3 ta foydalanuvchi',
      'Oyiga 150 ta AI so‘rov',
      'Standart hisobotlar',
    ],
    sortOrder: 1,
  },
  {
    code: 'business',
    name: 'Biznes',
    description: 'O‘sayotgan kompaniyalar uchun to‘liq ERP va AI CFO',
    monthlyPrice: 399_000,
    yearlyPrice: 3_990_000,
    maxUsers: 15,
    maxAiRequests: 1_500,
    maxOrders: 3_000,
    features: [
      'Barcha modullar: HR, ishlab chiqarish, soliqlar',
      '15 ta foydalanuvchi',
      'Oyiga 1 500 ta AI so‘rov',
      'Ovozli AI yordamchi',
      'Buyurtma foto-dalillari',
      'Excel / PDF eksport',
    ],
    sortOrder: 2,
    popular: true,
  },
  {
    code: 'pro',
    name: 'Pro',
    description: 'Katta jamoalar va bir nechta filial uchun',
    monthlyPrice: 899_000,
    yearlyPrice: 8_990_000,
    maxUsers: 50,
    maxAiRequests: 6_000,
    maxOrders: 15_000,
    features: [
      '50 ta foydalanuvchi',
      'Oyiga 6 000 ta AI so‘rov',
      'Filiallar va bo‘limlar kesimida hisobot',
      '11 rol va ruxsatlar matritsasi',
      'Ustuvor qo‘llab-quvvatlash',
    ],
    sortOrder: 3,
  },
  {
    code: 'enterprise',
    name: 'Korporativ',
    description: 'Korporatsiyalar uchun maksimal imkoniyatlar va SLA',
    monthlyPrice: 2_490_000,
    yearlyPrice: 24_900_000,
    maxUsers: 9_999,
    maxAiRequests: 100_000,
    maxOrders: 999_999,
    features: [
      'Cheksiz foydalanuvchilar',
      'Yuqori AI limiti',
      'Maxsus integratsiyalar va API',
      'SLA va shaxsiy menejer',
      'O‘rnatish hamda xodimlarni o‘qitish',
    ],
    sortOrder: 4,
  },
];

/** Launch promotion: 70% off the first payment. */
export const LAUNCH_PROMO = {
  code: 'BALANS70',
  discountPct: 70,
  description: 'Ishga tushirish aksiyasi — birinchi to‘lovga 70% chegirma',
  validUntil: '2027-03-31',
  maxUses: 5_000,
} as const;

export const TRIAL_DAYS = 14;
export const TRIAL_PLAN = 'business';
export const DEMO_PLAN = 'enterprise';

export function planByCode(code: string): PlanDef | undefined {
  return PLAN_DEFS.find((p) => p.code === code);
}
