'use client';

/**
 * Application shell: collapsible sidebar, top bar with company switcher,
 * notification bell, theme toggle and the user menu.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell, Building2, ChevronDown, LogOut, Menu, Moon, Search, Settings, Sparkles, Sun, X,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { api, ApiError } from '@/lib/api-client';
import { useToast } from '@/components/ui/controls';
import { Avatar } from '@/components/ui/primitives';
import { pageTitle, visibleNav, type NavItem } from './nav';

/* ───────────── Theme ───────────── */

type Theme = 'light' | 'dark';
const ThemeContext = createContext<{ theme: Theme; toggle: () => void }>({ theme: 'dark', toggle: () => undefined });
export const useTheme = () => useContext(ThemeContext);

/** The dark palette is the default; the `light` class on <html> switches to the day variant. */
function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('light', theme === 'light');
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark');
  useEffect(() => {
    const stored = (typeof localStorage !== 'undefined' && localStorage.getItem('balans-theme')) as Theme | null;
    const initial: Theme = stored === 'dark' || stored === 'light' ? stored : 'dark';
    setTheme(initial);
    applyTheme(initial);
  }, []);
  const toggle = () => {
    setTheme((prev) => {
      const next: Theme = prev === 'light' ? 'dark' : 'light';
      localStorage.setItem('balans-theme', next);
      applyTheme(next);
      return next;
    });
  };
  const value = useMemo(() => ({ theme, toggle }), [theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/* ───────────── Shell ───────────── */

export interface ShellUser {
  id: string;
  fullName: string;
  email: string;
  isDemo: boolean;
  role: string;
  roleLabel: string;
}

export interface ShellCompany {
  id: string;
  name: string;
  role: string;
  isDemo: boolean;
}

export function AppShell({
  user, company, companies, permissions, badges, children,
}: {
  user: ShellUser;
  company: ShellCompany;
  companies: ShellCompany[];
  permissions: string[];
  badges: { approvals: number; notifications: number };
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const groups = useMemo(() => visibleNav(permissions), [permissions]);
  const title = pageTitle(pathname);

  useEffect(() => setMobileOpen(false), [pathname]);

  const isActive = (item: NavItem) => {
    const base = item.href.split('?')[0];
    return base === '/dashboard' ? pathname === '/dashboard' : pathname === base || pathname.startsWith(`${base}/`);
  };

  const sidebar = (
    <nav className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-sm font-bold text-on-brand shadow-sm">B</span>
          <span className="text-sm font-semibold tracking-tight text-fg">
            Balans <span className="text-brand">AI</span>
          </span>
        </Link>
        {company.isDemo && (
          <span className="rounded-full bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">Demo</span>
        )}
      </div>
      <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{group.label}</div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item);
                const count = item.badgeKey ? badges[item.badgeKey] : 0;
                return (
                  <li key={`${item.href}${item.query ?? ''}`}>
                    <Link
                      href={`${item.href}${item.query ?? ''}`}
                      className={cn(
                        'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition',
                        active ? 'bg-brand-soft text-brand' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                      )}
                    >
                      <span className={cn(active ? 'text-brand' : 'text-fg-subtle group-hover:text-fg-muted')}>{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {count > 0 && (
                        <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] leading-none font-semibold', active ? 'bg-brand text-on-brand' : 'bg-warning-soft text-warning')}>
                          {count}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="shrink-0 border-t border-border p-3">
        <Link
          href="/ai-cfo"
          className="flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-brand-soft to-surface-2 px-3 py-2.5 text-xs transition hover:opacity-90"
        >
          <Sparkles className="h-4 w-4 shrink-0 text-brand" />
          <div className="min-w-0">
            <div className="font-semibold text-fg">AI CFO yordamchi</div>
            <div className="truncate text-[11px] text-fg-muted">Savol bering — tahlil va tavsiya</div>
          </div>
        </Link>
      </div>
    </nav>
  );

  return (
    <ThemeProvider>
      <div className="flex min-h-dvh bg-bg">
        {/* desktop sidebar */}
        <aside className="no-print sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-border bg-surface lg:block">{sidebar}</aside>

        {/* mobile drawer */}
        {mobileOpen && (
          <div className="no-print fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-black/45" onClick={() => setMobileOpen(false)} />
            <aside className="relative z-10 h-full w-64 bg-surface shadow-2xl">
              <button onClick={() => setMobileOpen(false)} className="absolute top-3 right-3 rounded-lg p-1.5 text-fg-subtle hover:bg-surface-2" aria-label="Menyuni yopish">
                <X className="h-4 w-4" />
              </button>
              {sidebar}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface/85 px-3 backdrop-blur sm:px-5">
            <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 lg:hidden" aria-label="Menyu">
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-fg">{title}</div>
            </div>
            <CompanySwitcher company={company} companies={companies} />
            <Link href="/ai-cfo" className="hidden items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-surface-2 hover:text-fg sm:inline-flex" title="AI CFO">
              <Search className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Savol berish…</span>
            </Link>
            <NotificationBell count={badges.notifications} />
            <ThemeToggle />
            <UserMenu user={user} canViewSettings={permissions.includes('settings.view')} />
          </header>
          <main className="min-w-0 flex-1 px-3 py-4 sm:px-6 sm:py-6">
            <div className="mx-auto w-full max-w-[1440px]">{children}</div>
          </main>
        </div>
      </div>
    </ThemeProvider>
  );
}

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button onClick={toggle} className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg" aria-label="Mavzuni almashtirish" title={theme === 'dark' ? 'Kunduzgi rejim' : 'Tungi rejim'}>
      {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function NotificationBell({ count }: { count: number }) {
  return (
    <Link href="/notifications" className="relative rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg" aria-label="Bildirishnomalar" title="Bildirishnomalar">
      <Bell className="h-4 w-4" />
      {count > 0 && (
        <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-on-danger">
          {count > 9 ? '9+' : count}
        </span>
      )}
    </Link>
  );
}

function CompanySwitcher({ company, companies }: { company: ShellCompany; companies: ShellCompany[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const switchTo = async (id: string) => {
    setOpen(false);
    if (id === company.id) return;
    setLoading(true);
    try {
      await api.post('/auth/company', { companyId: id });
      toast('Kompaniya almashtirildi');
      router.push('/dashboard');
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik', 'danger');
    } finally {
      setLoading(false);
    }
  };

  if (companies.length <= 1) {
    return (
      <div className="hidden items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-fg sm:flex">
        <Building2 className="h-3.5 w-3.5 text-fg-subtle" />
        <span className="max-w-44 truncate">{company.name}</span>
      </div>
    );
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={loading}
        className="flex items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-fg transition hover:bg-surface-3"
      >
        <Building2 className="h-3.5 w-3.5 text-fg-subtle" />
        <span className="max-w-32 truncate sm:max-w-44">{company.name}</span>
        <ChevronDown className="h-3.5 w-3.5 text-fg-subtle" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="animate-fade absolute right-0 z-50 mt-1.5 w-64 overflow-hidden rounded-xl border border-border bg-surface shadow-xl">
            <div className="border-b border-border px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Kompaniyalar</div>
            {companies.map((c) => (
              <button
                key={c.id}
                onClick={() => switchTo(c.id)}
                className={cn('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-surface-2', c.id === company.id && 'bg-brand-soft/60 text-brand')}
              >
                <span className="min-w-0 truncate font-medium">{c.name}</span>
                {c.isDemo && <span className="shrink-0 rounded bg-warning-soft px-1 text-[10px] text-warning">demo</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function UserMenu({ user, canViewSettings }: { user: ShellUser; canViewSettings: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);

  const logout = async () => {
    try {
      await api.post('/auth/logout');
      // full navigation: clears the client router cache of authenticated pages
      window.location.assign('/login');
    } catch {
      toast('Chiqishda xatolik', 'danger');
    }
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-lg p-1 hover:bg-surface-2" aria-label="Foydalanuvchi menyusi">
        <Avatar name={user.fullName} size="sm" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="animate-fade absolute right-0 z-50 mt-1.5 w-60 overflow-hidden rounded-xl border border-border bg-surface shadow-xl">
            <div className="border-b border-border px-3 py-2.5">
              <div className="truncate text-xs font-semibold text-fg">{user.fullName}</div>
              <div className="truncate text-[11px] text-fg-muted">{user.email}</div>
              <div className="mt-1 inline-block rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">{user.roleLabel}</div>
            </div>
            {canViewSettings && (
              <Link href="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 text-xs text-fg-muted hover:bg-surface-2 hover:text-fg">
                <Settings className="h-3.5 w-3.5" /> Sozlamalar
              </Link>
            )}
            <button onClick={logout} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-danger hover:bg-danger-soft">
              <LogOut className="h-3.5 w-3.5" /> Chiqish
            </button>
          </div>
        </>
      )}
    </div>
  );
}
