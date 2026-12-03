/**
 * Sidebar navigation. Items are filtered by the effective permissions of the
 * signed-in role, so every role sees only what it can open.
 */
import type { ReactNode } from 'react';
import {
  Archive, BarChart3, Bell, Bot, Boxes, Building2, Calculator, CalendarCheck2, CheckSquare, FileText,
  CreditCard, FolderKanban, LayoutDashboard, Landmark, LineChart, Package, Settings, ShoppingBag, ShoppingCart, Users, Wallet,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** One permission, or any one of several (e.g. sales or purchases). */
  permission?: string | string[];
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
      { href: '/dashboard', label: 'Boshqaruv paneli', icon: <LayoutDashboard className={ICON} />, permission: 'dashboard.view' },
      { href: '/ai-cfo', label: 'AI CFO', icon: <Bot className={ICON} />, permission: 'ai.use' },
      { href: '/analytics', label: 'Tahlil', icon: <LineChart className={ICON} />, permission: 'analytics.view' },
      { href: '/reports', label: 'Hisobotlar', icon: <BarChart3 className={ICON} />, permission: 'reports.view' },
      { href: '/approvals', label: 'Tasdiqlar', icon: <CheckSquare className={ICON} />, permission: 'approvals.view', badgeKey: 'approvals' },
    ],
  },
  {
    label: 'Savdo va xarid',
    items: [
      { href: '/sales', label: 'Sotuv', icon: <ShoppingBag className={ICON} />, permission: 'sales.view' },
      { href: '/purchases', label: 'Xarid', icon: <ShoppingCart className={ICON} />, permission: 'purchases.view' },
      { href: '/orders', label: 'Buyurtmalar', icon: <ShoppingCart className={ICON} />, permission: ['sales.view', 'purchases.view'] },
      { href: '/payments', label: 'To‘lovlar', icon: <Wallet className={ICON} />, permission: 'finance.view' },
      { href: '/customers', label: 'Mijozlar va ta’minotchilar', icon: <Users className={ICON} />, permission: ['sales.view', 'purchases.view'] },
      { href: '/products', label: 'Mahsulotlar', icon: <Package className={ICON} />, permission: 'inventory.view' },
    ],
  },
  {
    label: 'Ombor va ishlab chiqarish',
    items: [
      { href: '/inventory', label: 'Ombor', icon: <Boxes className={ICON} />, permission: 'inventory.view' },
      { href: '/manufacturing', label: 'Ishlab chiqarish', icon: <Building2 className={ICON} />, permission: 'production.view' },
    ],
  },
  {
    label: 'Moliya',
    items: [
      { href: '/accounting', label: 'Buxgalteriya', icon: <Calculator className={ICON} />, permission: 'accounting.view' },
      { href: '/finance', label: 'Byudjet va prognoz', icon: <CalendarCheck2 className={ICON} />, permission: 'finance.view' },
      { href: '/taxes', label: 'Soliqlar', icon: <Landmark className={ICON} />, permission: 'taxes.view' },
      { href: '/assets', label: 'Asosiy vositalar', icon: <Archive className={ICON} />, permission: 'assets.view' },
    ],
  },
  {
    label: 'Tashkilot',
    items: [
      { href: '/hr', label: 'Xodimlar va ish haqi', icon: <Users className={ICON} />, permission: 'hr.view' },
      { href: '/projects', label: 'Loyihalar', icon: <FolderKanban className={ICON} />, permission: 'projects.view' },
      { href: '/documents', label: 'Hujjatlar', icon: <FileText className={ICON} />, permission: 'documents.view' },
    ],
  },
  {
    label: 'Tizim',
    items: [
      { href: '/notifications', label: 'Bildirishnomalar', icon: <Bell className={ICON} />, permission: 'notifications.view', badgeKey: 'notifications' },
      { href: '/settings', label: 'Sozlamalar', icon: <Settings className={ICON} />, permission: 'settings.view' },
      { href: '/subscription', label: 'Obuna', icon: <CreditCard className={ICON} />, permission: 'subscription.view' },
    ],
  },
];

export function visibleNav(permissions: string[]): NavGroup[] {
  const set = new Set(permissions);
  const allowed = (p?: string | string[]) => !p || (Array.isArray(p) ? p.some((x) => set.has(x)) : set.has(p));
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.permission)) })).filter((g) => g.items.length > 0);
}

/** Human-readable section title for a path (used in the top bar breadcrumb). */
export const PAGE_TITLES: Array<[RegExp, string]> = [
  [/^\/app\/?$/, 'Boshqaruv paneli'],
  [/^\/dashboard/, 'Boshqaruv paneli'],
  [/^\/ai-cfo/, 'AI CFO'],
  [/^\/analytics/, 'Tahlil'],
  [/^\/reports/, 'Hisobotlar'],
  [/^\/approvals/, 'Tasdiqlar'],
  [/^\/sales/, 'Sotuv'],
  [/^\/purchases/, 'Xarid'],
  [/^\/invoices/, 'Hisob-fakturalar'],
  [/^\/orders/, 'Buyurtmalar'],
  [/^\/payments/, 'To‘lovlar'],
  [/^\/customers/, 'Mijozlar va ta’minotchilar'],
  [/^\/products/, 'Mahsulotlar'],
  [/^\/inventory/, 'Ombor'],
  [/^\/manufacturing/, 'Ishlab chiqarish'],
  [/^\/accounting/, 'Buxgalteriya'],
  [/^\/finance/, 'Byudjet va prognoz'],
  [/^\/taxes/, 'Soliqlar'],
  [/^\/assets/, 'Asosiy vositalar'],
  [/^\/hr/, 'Xodimlar va ish haqi'],
  [/^\/projects/, 'Loyihalar'],
  [/^\/documents/, 'Hujjatlar'],
  [/^\/notifications/, 'Bildirishnomalar'],
  [/^\/settings/, 'Sozlamalar'],
  [/^\/subscription/, 'Obuna'],
];

export function pageTitle(pathname: string): string {
  for (const [re, title] of PAGE_TITLES) if (re.test(pathname)) return title;
  return 'Balans AI';
}
