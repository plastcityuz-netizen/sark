/**
 * Sidebar navigation. Items are filtered by the effective permissions of the
 * signed-in role, so every role sees only what it can open.
 *
 * Four working categories (Boshqaruv · Operatsiyalar · Moliya · Boshqaruv tizimi)
 * plus "Qo‘shimcha" for the pages that are used less often. Several items point
 * at a tab of a page (`/hr?tab=payroll`); `isNavActive` keeps exactly one of
 * them highlighted.
 */
import type { ReactNode } from 'react';
import {
  Archive, Banknote, BarChart3, Bell, Bot, Boxes, Building2, Calculator, CheckSquare, ClipboardList, CreditCard,
  Factory, FileText, FolderKanban, Landmark, LayoutDashboard, LineChart, Package, Receipt, Settings, ShoppingBag,
  ShoppingCart, UserCog, UserRound, Users, Wallet,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** One permission, or any one of several (e.g. sales or purchases). */
  permission?: string | string[];
  /** The tab this item opens on a tabbed page (see `NAV_TABS`). */
  tab?: string;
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
      { href: '/approvals', label: 'Tasdiqlashlar', icon: <CheckSquare className={ICON} />, permission: 'approvals.view', badgeKey: 'approvals' },
    ],
  },
  {
    label: 'Operatsiyalar',
    items: [
      { href: '/sales', label: 'Sotuv', icon: <ShoppingBag className={ICON} />, permission: 'sales.view' },
      { href: '/purchases', label: 'Xarid', icon: <ShoppingCart className={ICON} />, permission: 'purchases.view' },
      { href: '/orders', label: 'Buyurtmalar', icon: <ClipboardList className={ICON} />, permission: ['sales.view', 'purchases.view'] },
      { href: '/inventory', label: 'Omborlar', icon: <Boxes className={ICON} />, permission: 'inventory.view' },
      { href: '/manufacturing', label: 'Ishlab chiqarish', icon: <Factory className={ICON} />, permission: 'production.view' },
      { href: '/products', label: 'Mahsulotlar', icon: <Package className={ICON} />, permission: 'inventory.view' },
    ],
  },
  {
    label: 'Moliya',
    items: [
      { href: '/accounting', label: 'Buxgalteriya', icon: <Calculator className={ICON} />, permission: 'accounting.view' },
      { href: '/finance', label: 'Moliya va g‘aznachilik', icon: <Landmark className={ICON} />, permission: 'finance.view' },
      { href: '/payments', label: 'To‘lovlar', icon: <Wallet className={ICON} />, permission: 'finance.view' },
      { href: '/taxes', label: 'Soliqlar', icon: <Receipt className={ICON} />, permission: 'taxes.view' },
      { href: '/assets', label: 'Asosiy vositalar', icon: <Archive className={ICON} />, permission: 'assets.view' },
    ],
  },
  {
    label: 'Boshqaruv tizimi',
    items: [
      { href: '/customers', label: 'Mijozlar va ta’minotchilar', icon: <Users className={ICON} />, permission: ['sales.view', 'purchases.view'] },
      { href: '/hr', label: 'Xodimlar', icon: <UserRound className={ICON} />, permission: 'hr.view', tab: 'employees' },
      { href: '/hr', label: 'Ish haqi', icon: <Banknote className={ICON} />, permission: 'payroll.view', tab: 'payroll' },
      { href: '/settings', label: 'Filiallar', icon: <Building2 className={ICON} />, permission: 'settings.view', tab: 'branches' },
      { href: '/settings', label: 'Foydalanuvchilar', icon: <UserCog className={ICON} />, permission: 'settings.view', tab: 'users' },
    ],
  },
  {
    label: 'Qo‘shimcha',
    items: [
      { href: '/documents', label: 'Hujjatlar', icon: <FileText className={ICON} />, permission: 'documents.view' },
      { href: '/projects', label: 'Loyihalar', icon: <FolderKanban className={ICON} />, permission: 'projects.view' },
      { href: '/notifications', label: 'Bildirishnomalar', icon: <Bell className={ICON} />, permission: 'notifications.view', badgeKey: 'notifications' },
      { href: '/settings', label: 'Sozlamalar', icon: <Settings className={ICON} />, permission: 'settings.view' },
      { href: '/subscription', label: 'Obuna', icon: <CreditCard className={ICON} />, permission: 'subscription.view' },
    ],
  },
];

/** Tabs of a page that have their own navigation item, and the tab shown when none is given. */
export const NAV_TABS: Record<string, { tabs: string[]; fallback: string }> = {
  '/hr': { tabs: ['employees', 'payroll'], fallback: 'employees' },
  '/settings': { tabs: ['users', 'branches'], fallback: 'company' },
};

/** True when this navigation item is the one the current URL belongs to. */
export function isNavActive(item: NavItem, pathname: string, tab: string | null): boolean {
  const base = item.href.split('?')[0];
  if (base === '/dashboard') return pathname === '/dashboard';
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
  const tabs = NAV_TABS[base];
  if (!tabs) return true;
  const current = tab ?? tabs.fallback;
  return item.tab ? current === item.tab : !tabs.tabs.includes(current);
}

export function visibleNav(permissions: string[]): NavGroup[] {
  const set = new Set(permissions);
  const allowed = (p?: string | string[]) => !p || (Array.isArray(p) ? p.some((x) => set.has(x)) : set.has(p));
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.permission)) })).filter((g) => g.items.length > 0);
}

/** Human-readable page title for a path (used in the top bar). */
export const PAGE_TITLES: Array<[RegExp, string]> = [
  [/^\/app\/?$/, 'Boshqaruv paneli'],
  [/^\/dashboard/, 'Boshqaruv paneli'],
  [/^\/ai-cfo/, 'AI CFO'],
  [/^\/analytics/, 'Tahlil'],
  [/^\/reports/, 'Hisobotlar'],
  [/^\/approvals/, 'Tasdiqlashlar'],
  [/^\/sales/, 'Sotuv'],
  [/^\/purchases/, 'Xarid'],
  [/^\/invoices/, 'Hisob-fakturalar'],
  [/^\/orders/, 'Buyurtmalar'],
  [/^\/payments/, 'To‘lovlar'],
  [/^\/customers/, 'Mijozlar va ta’minotchilar'],
  [/^\/products/, 'Mahsulotlar'],
  [/^\/inventory/, 'Omborlar'],
  [/^\/manufacturing/, 'Ishlab chiqarish'],
  [/^\/accounting/, 'Buxgalteriya'],
  [/^\/finance/, 'Moliya va g‘aznachilik'],
  [/^\/taxes/, 'Soliqlar'],
  [/^\/assets/, 'Asosiy vositalar'],
  [/^\/hr/, 'Xodimlar'],
  [/^\/projects/, 'Loyihalar'],
  [/^\/documents/, 'Hujjatlar'],
  [/^\/notifications/, 'Bildirishnomalar'],
  [/^\/settings/, 'Sozlamalar'],
  [/^\/subscription/, 'Obuna'],
];

export function pageTitle(pathname: string): string {
  for (const [re, title] of PAGE_TITLES) if (re.test(pathname)) return title;
  return 'FINEXPERT';
}
