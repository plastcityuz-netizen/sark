import type { Role } from '@/lib/types';

export const PERMISSIONS = [
  'dashboard.view',
  'ai.use',
  'ai.actions',
  'accounting.view',
  'accounting.manage',
  'accounting.close',
  'finance.view',
  'finance.manage',
  'sales.view',
  'sales.manage',
  'purchases.view',
  'purchases.manage',
  'inventory.view',
  'inventory.manage',
  'production.view',
  'production.manage',
  'hr.view',
  'hr.manage',
  'payroll.view',
  'payroll.manage',
  'taxes.view',
  'taxes.manage',
  'assets.view',
  'assets.manage',
  'projects.view',
  'projects.manage',
  'documents.view',
  'documents.manage',
  'approvals.view',
  'approvals.request',
  'approvals.decide',
  'reports.view',
  'analytics.view',
  'settings.view',
  'settings.manage',
  'users.manage',
  'notifications.view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  'dashboard.view': 'Bosh sahifani ko‘rish',
  'ai.use': 'AI CFO dan foydalanish',
  'ai.actions': 'AI CFO amallarini bajarish',
  'accounting.view': 'Buxgalteriyani ko‘rish',
  'accounting.manage': 'Buxgalteriya yozuvlari va provodkalar',
  'accounting.close': 'Davrni yopish va qayta ochish',
  'finance.view': 'Moliyani ko‘rish',
  'finance.manage': 'Kassa, bank va to‘lov operatsiyalari',
  'sales.view': 'Sotuvni ko‘rish',
  'sales.manage': 'Sotuv operatsiyalari',
  'purchases.view': 'Xaridni ko‘rish',
  'purchases.manage': 'Xarid operatsiyalari',
  'inventory.view': 'Omborni ko‘rish',
  'inventory.manage': 'Ombor operatsiyalari',
  'production.view': 'Ishlab chiqarishni ko‘rish',
  'production.manage': 'Ishlab chiqarish operatsiyalari',
  'hr.view': 'HR ma’lumotlarini ko‘rish',
  'hr.manage': 'HR operatsiyalari',
  'payroll.view': 'Ish haqini ko‘rish',
  'payroll.manage': 'Ish haqini hisoblash va to‘lash',
  'taxes.view': 'Soliqlarni ko‘rish',
  'taxes.manage': 'Soliq hisob-kitobi va to‘lovlar',
  'assets.view': 'Asosiy vositalarni ko‘rish',
  'assets.manage': 'Asosiy vositalar operatsiyalari',
  'projects.view': 'Loyihalarni ko‘rish',
  'projects.manage': 'Loyihalar operatsiyalari',
  'documents.view': 'Hujjatlarni ko‘rish',
  'documents.manage': 'Hujjatlar bilan ishlash',
  'approvals.view': 'Tasdiqlashlarni ko‘rish',
  'approvals.request': 'Tasdiqlash so‘rovi yuborish',
  'approvals.decide': 'So‘rovlarni tasdiqlash yoki rad etish',
  'reports.view': 'Hisobotlarni ko‘rish',
  'analytics.view': 'Analitikani ko‘rish',
  'settings.view': 'Sozlamalarni ko‘rish',
  'settings.manage': 'Sozlamalarni o‘zgartirish',
  'users.manage': 'Foydalanuvchilar va rollarni boshqarish',
  'notifications.view': 'Bildirishnomalarni ko‘rish',
};

export const ROLES: Role[] = [
  'director',
  'accountant',
  'sales_manager',
  'warehouse_manager',
  'hr_manager',
  'employee',
];

export const ROLE_LABELS: Record<Role, string> = {
  director: 'Direktor',
  accountant: 'Buxgalter',
  sales_manager: 'Sotuv menejeri',
  warehouse_manager: 'Ombor mudiri',
  hr_manager: 'HR menejeri',
  employee: 'Xodim',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  director: 'Barcha modullar, tasdiqlashlar va sozlamalar',
  accountant: 'Buxgalteriya, moliya, soliqlar, hisobotlar',
  sales_manager: 'Mijozlar, sotuv, buyurtmalar va to‘lovlar',
  warehouse_manager: 'Ombor, xarid va ishlab chiqarish',
  hr_manager: 'Xodimlar, davomat, ta’til va ish haqi',
  employee: 'Shaxsiy ma’lumotlar, davomat va ta’til so‘rovlari',
};

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  director: ALL,
  accountant: [
    'dashboard.view', 'ai.use', 'ai.actions',
    'accounting.view', 'accounting.manage', 'accounting.close',
    'finance.view', 'finance.manage',
    'sales.view', 'purchases.view', 'inventory.view', 'production.view',
    'hr.view', 'payroll.view',
    'taxes.view', 'taxes.manage',
    'assets.view', 'assets.manage',
    'projects.view',
    'documents.view', 'documents.manage',
    'approvals.view', 'approvals.request',
    'reports.view', 'analytics.view',
    'settings.view', 'notifications.view',
  ],
  sales_manager: [
    'dashboard.view', 'ai.use',
    'sales.view', 'sales.manage',
    'inventory.view',
    'projects.view', 'projects.manage',
    'documents.view', 'documents.manage',
    'approvals.view', 'approvals.request',
    'reports.view', 'notifications.view',
  ],
  warehouse_manager: [
    'dashboard.view', 'ai.use',
    'inventory.view', 'inventory.manage',
    'purchases.view', 'purchases.manage',
    'production.view', 'production.manage',
    'assets.view',
    'documents.view', 'documents.manage',
    'approvals.view', 'approvals.request',
    'notifications.view',
  ],
  hr_manager: [
    'dashboard.view', 'ai.use',
    'hr.view', 'hr.manage', 'payroll.view', 'payroll.manage',
    'documents.view', 'documents.manage',
    'approvals.view', 'approvals.request', 'approvals.decide',
    'reports.view', 'notifications.view',
  ],
  employee: [
    'dashboard.view',
    'hr.view',
    'documents.view',
    'approvals.view', 'approvals.request',
    'notifications.view',
  ],
};

/** Effective permissions = role defaults with per-company overrides applied. */
export function effectivePermissions(
  role: Role,
  overrides: Array<{ permission: string; allowed: number }> = [],
): string[] {
  const set = new Set<string>(ROLE_PERMISSIONS[role] ?? []);
  for (const o of overrides) {
    if (o.allowed) set.add(o.permission);
    else set.delete(o.permission);
  }
  return [...set].filter((p) => (PERMISSIONS as readonly string[]).includes(p));
}

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as string[]).includes(v);
}

export function isPermission(v: unknown): v is Permission {
  return typeof v === 'string' && (PERMISSIONS as readonly string[]).includes(v);
}
