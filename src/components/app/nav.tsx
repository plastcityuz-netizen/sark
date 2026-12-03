/**
 * Sidebar navigation. Items are filtered by the effective permissions of the
 * signed-in role, so every role sees only what it can open.
 */
import type { ReactNode } from 'react';
import {
  Archive, BarChart3, Bot, Boxes, Building2, Calculator, CalendarCheck2, CheckSquare, FileSpreadsheet,
  FileText, FolderKanban, LayoutDashboard, Landmark, Package, Receipt, Settings, ShoppingCart, Users, Wallet,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  permission?: string;
  /** Optional query string appended to the href. */
  query?: string;
  badgeKey?: 'approvals' | 'notifications';
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ICON = 'h-4 w-4 shrink-0';

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Boshqaruv',
    items: [
      { href: '/app', label: 'Boshqaruv paneli', icon: <LayoutDashboard className={ICON} />, permission: 'dashboard.view' },
      { href: '/app/ai', label: 'AI CFO', icon: <Bot className={ICON} />, permission: 'ai.use' },
      { href: '/app/reports', label: 'Hisobotlar', icon: <BarChart3 className={ICON} />, permission: 'reports.view' },
      { href: '/app/approvals', label: 'Tasdiqlar', icon: <CheckSquare className={ICON} />, permission: 'approvals.view', badgeKey: 'approvals' },
    ],
  },
  {
    label: 'Savdo va xarid',
    items: [
      { href: '/app/invoices', label: 'Hisob-fakturalar', icon: <Receipt className={ICON} />, permission: 'sales.view' },
      { href: '/app/orders', label: 'Buyurtmalar', icon: <ShoppingCart className={ICON} />, permission: 'sales.view' },
      { href: '/app/payments', label: 'To‘lovlar', icon: <Wallet className={ICON} />, permission: 'finance.view' },
      { href: '/app/customers', label: 'Mijozlar va ta’minotchilar', icon: <Users className={ICON} />, permission: 'sales.view' },
      { href: '/app/products', label: 'Mahsulotlar', icon: <Package className={ICON} />, permission: 'inventory.view' },
    ],
  },
  {
    label: 'Ombor va ishlab chiqarish',
    items: [
      { href: '/app/inventory', label: 'Ombor', icon: <Boxes className={ICON} />, permission: 'inventory.view' },
      { href: '/app/production', label: 'Ishlab chiqarish', icon: <Building2 className={ICON} />, permission: 'production.view' },
    ],
  },
  {
    label: 'Moliya',
    items: [
      { href: '/app/accounting', label: 'Buxgalteriya', icon: <Calculator className={ICON} />, permission: 'accounting.view' },
      { href: '/app/finance', label: 'Byudjet va prognoz', icon: <CalendarCheck2 className={ICON} />, permission: 'finance.view' },
      { href: '/app/taxes', label: 'Soliqlar', icon: <Landmark className={ICON} />, permission: 'taxes.view' },
      { href: '/app/assets', label: 'Asosiy vositalar', icon: <Archive className={ICON} />, permission: 'assets.view' },
    ],
  },
  {
    label: 'Tashkilot',
    items: [
      { href: '/app/hr', label: 'Xodimlar va ish haqi', icon: <Users className={ICON} />, permission: 'hr.view' },
      { href: '/app/projects', label: 'Loyihalar', icon: <FolderKanban className={ICON} />, permission: 'projects.view' },
      { href: '/app/documents', label: 'Hujjatlar', icon: <FileText className={ICON} />, permission: 'documents.view' },
      { href: '/app/reports', label: 'Eksport markazi', icon: <FileSpreadsheet className={ICON} />, permission: 'reports.view', query: '?tab=export' },
    ],
  },
  {
    label: 'Tizim',
    items: [{ href: '/app/settings', label: 'Sozlamalar', icon: <Settings className={ICON} />, permission: 'settings.view' }],
  },
];

export function visibleNav(permissions: string[]): NavGroup[] {
  const set = new Set(permissions);
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || set.has(i.permission)) })).filter((g) => g.items.length > 0);
}

/** Human-readable section title for a path (used in the top bar breadcrumb). */
export const PAGE_TITLES: Array<[RegExp, string]> = [
  [/^\/app$/, 'Boshqaruv paneli'],
  [/^\/app\/ai/, 'AI CFO'],
  [/^\/app\/reports/, 'Hisobotlar'],
  [/^\/app\/approvals/, 'Tasdiqlar'],
  [/^\/app\/invoices/, 'Hisob-fakturalar'],
  [/^\/app\/orders/, 'Buyurtmalar'],
  [/^\/app\/payments/, 'To‘lovlar'],
  [/^\/app\/customers/, 'Mijozlar va ta’minotchilar'],
  [/^\/app\/products/, 'Mahsulotlar'],
  [/^\/app\/inventory/, 'Ombor'],
  [/^\/app\/production/, 'Ishlab chiqarish'],
  [/^\/app\/accounting/, 'Buxgalteriya'],
  [/^\/app\/finance/, 'Byudjet va prognoz'],
  [/^\/app\/taxes/, 'Soliqlar'],
  [/^\/app\/assets/, 'Asosiy vositalar'],
  [/^\/app\/hr/, 'Xodimlar va ish haqi'],
  [/^\/app\/projects/, 'Loyihalar'],
  [/^\/app\/documents/, 'Hujjatlar'],
  [/^\/app\/notifications/, 'Bildirishnomalar'],
  [/^\/app\/settings/, 'Sozlamalar'],
];

export function pageTitle(pathname: string): string {
  for (const [re, title] of PAGE_TITLES) if (re.test(pathname)) return title;
  return 'Balans AI';
}
