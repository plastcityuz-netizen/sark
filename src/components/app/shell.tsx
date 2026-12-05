'use client';

/**
 * Application shell: collapsible sidebar, top bar with company switcher,
 * notification bell, theme toggle and the user menu.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bell, Building2, ChevronDown, LogOut, Menu, Search, Settings, Sparkles, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { api, ApiError } from '@/lib/api-client';
import { useToast } from '@/components/ui/controls';
import { Avatar } from '@/components/ui/primitives';
import { isNavActive, pageTitle, visibleNav, type NavItem } from './nav';
import { ThemeProvider, ThemeToggle } from './theme';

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
  const searchParams = useSearchParams();
  const [mobileOpen, setMobileOpen] = useState(false);
  const groups = useMemo(() => visibleNav(permissions), [permissions]);
  const title = pageTitle(pathname);
  const tab = searchParams.get('tab');

  useEffect(() => setMobileOpen(false), [pathname]);

  const isActive = (item: NavItem) => isNavActive(item, pathname, tab);

  const sidebar = (
    <nav className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center gap-2 px-4">
        <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="btn-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-bold">B</span>
          <span className="truncate text-[15px] font-semibold tracking-tight text-fg">
            Balans <span className="text-gradient">AI</span>
          </span>
        </Link>
        {company.isDemo && (
          <span className="shrink-0 rounded-full border border-warning/25 bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">Demo</span>
        )}
      </div>
      <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-subtle">{group.label}</div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item);
                const count = item.badgeKey ? badges[item.badgeKey] : 0;
                return (
                  <li key={`${item.href}?${item.tab ?? ''}`}>
                    <Link href={item.tab ? `${item.href}?tab=${item.tab}` : item.href} aria-current={active ? 'page' : undefined} className={cn('nav-item', active && 'on')}>
                      <span className="nav-icon">{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {count > 0 && (
                        <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] leading-none font-semibold', active ? 'bg-brand text-on-brand shadow-[0_0_12px_rgb(168_85_247/0.8)]' : 'bg-warning-soft text-warning')}>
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
      <div className="shrink-0 p-3">
        <Link
          href="/ai-cfo"
          className="group flex items-center gap-2.5 rounded-2xl border border-brand/25 bg-[linear-gradient(135deg,rgb(155_92_255/0.18),rgb(244_114_182/0.08)_60%,transparent)] px-3 py-2.5 text-xs transition duration-200 hover:border-brand/45 hover:shadow-[0_0_30px_-10px_rgb(168_85_247/0.8)]"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand transition group-hover:scale-105">
            <Sparkles className="h-4 w-4" />
          </span>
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
      <div className="flex min-h-dvh lg:gap-3 lg:p-3">
        {/* desktop sidebar: a floating glass panel */}
        <aside className="no-print glass sticky top-3 hidden h-[calc(100dvh-1.5rem)] w-60 shrink-0 overflow-hidden rounded-[26px] lg:block">{sidebar}</aside>

        {/* mobile drawer */}
        {mobileOpen && (
          <div className="no-print fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
            <aside role="dialog" aria-modal="true" aria-label="Asosiy menyu" className="glass relative z-10 h-full w-64 rounded-r-3xl shadow-2xl">
              <button onClick={() => setMobileOpen(false)} className="icon-btn absolute top-4 right-3 p-1.5" aria-label="Menyuni yopish">
                <X className="h-4 w-4" />
              </button>
              {sidebar}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print sticky top-0 z-30 px-3 pt-2 sm:px-4 lg:px-0 lg:pt-0">
            <div className="glass flex h-12 items-center gap-1.5 rounded-full px-2 sm:gap-2 sm:px-3">
              <button onClick={() => setMobileOpen(true)} className="icon-btn p-2 lg:hidden" aria-label="Menyu">
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0 flex-1 px-1.5">
                <div className="truncate text-sm font-medium text-fg">{title}</div>
              </div>
              <CompanySwitcher company={company} companies={companies} />
              <Link
                href="/ai-cfo"
                className="hidden items-center gap-1.5 rounded-full border border-border bg-surface-2/60 px-3 py-1.5 text-xs font-medium text-fg-muted transition hover:border-brand/40 hover:text-fg sm:inline-flex"
                title="AI CFO"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Savol berish…</span>
              </Link>
              <NotificationBell count={badges.notifications} />
              <ThemeToggle />
              <UserMenu user={user} canViewSettings={permissions.includes('settings.view')} />
            </div>
          </header>
          <main className="min-w-0 flex-1 px-3 py-4 sm:px-5 sm:py-5">
            <div className="mx-auto w-full max-w-[1440px]">{children}</div>
          </main>
        </div>
      </div>
    </ThemeProvider>
  );
}

function NotificationBell({ count }: { count: number }) {
  return (
    <Link href="/notifications" className="icon-btn relative p-2" aria-label="Bildirishnomalar" title="Bildirishnomalar">
      <Bell className="h-4 w-4" />
      {count > 0 && (
        <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-on-danger shadow-[0_0_10px_rgb(248_113_113/0.8)]">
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
      <div className="hidden items-center gap-1.5 rounded-full border border-border bg-surface-2/60 px-3 py-1.5 text-xs font-medium text-fg sm:flex">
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
        className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2/60 px-3 py-1.5 text-xs font-medium text-fg transition hover:border-border-strong hover:bg-surface-3"
      >
        <Building2 className="h-3.5 w-3.5 text-fg-subtle" />
        <span className="max-w-32 truncate sm:max-w-44">{company.name}</span>
        <ChevronDown className="h-3.5 w-3.5 text-fg-subtle" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="popover animate-fade absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl">
            <div className="border-b border-border px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-subtle">Kompaniyalar</div>
            {companies.map((c) => (
              <button
                key={c.id}
                onClick={() => switchTo(c.id)}
                className={cn('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-surface-2', c.id === company.id && 'bg-brand-soft text-brand')}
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
      <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-full p-0.5 transition hover:bg-surface-3" aria-label="Foydalanuvchi menyusi">
        <Avatar name={user.fullName} size="sm" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="popover animate-fade absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl">
            <div className="border-b border-border px-3 py-2.5">
              <div className="truncate text-xs font-semibold text-fg">{user.fullName}</div>
              <div className="truncate text-[11px] text-fg-muted">{user.email}</div>
              <div className="mt-1 inline-block rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">{user.roleLabel}</div>
            </div>
            {canViewSettings && (
              <Link href="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 text-xs text-fg-muted transition hover:bg-surface-2 hover:text-fg">
                <Settings className="h-3.5 w-3.5" /> Sozlamalar
              </Link>
            )}
            <button onClick={logout} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-danger transition hover:bg-danger-soft">
              <LogOut className="h-3.5 w-3.5" /> Chiqish
            </button>
          </div>
        </>
      )}
    </div>
  );
}
