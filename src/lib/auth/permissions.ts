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
  'subscription.view',
  'subscription.manage',
  'delivery.view',
  'delivery.manage',
  'evidence.view',
  'evidence.manage',
  'evidence.verify',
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
  'subscription.view': 'Obuna va tariflarni ko‘rish',
  'subscription.manage': 'Obunani boshqarish va to‘lov qilish',
  'delivery.view': 'Yetkazib berish ma’lumotlarini ko‘rish',
  'delivery.manage': 'Yetkazib berish holatini o‘zgartirish',
  'evidence.view': 'Buyurtma foto-dalillarini ko‘rish',
  'evidence.manage': 'Foto-dalil yuklash va o‘chirish',
  'evidence.verify': 'Yuklangan rasmni tasdiqlash yoki rad etish',
};

/** Eleven roles, from full system control down to a single employee. */
export const ROLES: Role[] = [
  'super_admin',
  'director',
  'chief_accountant',
  'accountant',
  'sales_manager',
  'warehouse_manager',
  'hr_manager',
  'cashier',
  'driver',
  'auditor',
  'employee',
];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Tizim administratori',
  director: 'Direktor',
  chief_accountant: 'Bosh buxgalter',
  accountant: 'Buxgalter',
  sales_manager: 'Sotuv menejeri',
  warehouse_manager: 'Ombor mudiri',
  hr_manager: 'HR menejeri',
  cashier: 'Kassir',
  driver: 'Haydovchi',
  auditor: 'Auditor',
  employee: 'Xodim',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  super_admin: 'Butun tizim, barcha kompaniyalar, obuna va xavfsizlik sozlamalari',
  director: 'Barcha modullar, tasdiqlashlar, obuna va sozlamalar',
  chief_accountant: 'Buxgalteriya, moliya, soliqlar, hisobotlar va tasdiqlashlar',
  accountant: 'Buxgalteriya, moliya, soliqlar, hisobotlar',
  sales_manager: 'Mijozlar, sotuv, buyurtmalar, yetkazib berish va to‘lovlar',
  warehouse_manager: 'Ombor, xarid va ishlab chiqarish',
  hr_manager: 'Xodimlar, davomat, ta’til va ish haqi',
  cashier: 'Kassa va bank operatsiyalari, to‘lovlar',
  driver: 'Buyurtmalarni yetkazish va foto-dalil yuklash',
  auditor: 'Barcha modullarni faqat ko‘rish va tekshirish',
  employee: 'Shaxsiy ma’lumotlar, davomat va ta’til so‘rovlari',
};

const ALL = [...PERMISSIONS];
const VIEW_ONLY = PERMISSIONS.filter((p) => p.endsWith('.view'));

const ACCOUNTANT: Permission[] = [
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
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  super_admin: ALL,
  director: ALL,
  chief_accountant: [
    ...ACCOUNTANT,
    'approvals.decide',
    'settings.manage',
    'subscription.view',
    'delivery.view',
    'evidence.view', 'evidence.verify',
  ],
  accountant: [
    ...ACCOUNTANT,
    'subscription.view',
    'delivery.view',
    'evidence.view',
  ],
  sales_manager: [
    'dashboard.view', 'ai.use',
    'sales.view', 'sales.manage',
    'inventory.view',
    'projects.view', 'projects.manage',
    'documents.view', 'documents.manage',
    'approvals.view', 'approvals.request',
    'reports.view', 'notifications.view',
    'delivery.view', 'delivery.manage',
    'evidence.view', 'evidence.manage', 'evidence.verify',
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
    'delivery.view', 'evidence.view', 'evidence.manage', 'evidence.verify',
  ],
  hr_manager: [
    'dashboard.view', 'ai.use',
    'hr.view', 'hr.manage', 'payroll.view', 'payroll.manage',
    'documents.view', 'documents.manage',
    'approvals.view', 'approvals.request', 'approvals.decide',
    'reports.view', 'notifications.view',
  ],
  cashier: [
    'dashboard.view', 'ai.use',
    'finance.view', 'finance.manage',
    'sales.view', 'purchases.view',
    'accounting.view',
    'documents.view', 'documents.manage',
    'reports.view', 'notifications.view',
    'subscription.view',
  ],
  driver: [
    'dashboard.view',
    'sales.view',
    'delivery.view', 'delivery.manage',
    'evidence.view', 'evidence.manage',
    'notifications.view',
  ],
  auditor: [...VIEW_ONLY, 'ai.use'],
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

/** True when the role may change other users (never a driver, cashier or auditor). */
export function canManageUsers(role: Role): boolean {
  return ROLE_PERMISSIONS[role].includes('users.manage');
}
