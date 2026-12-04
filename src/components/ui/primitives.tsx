/**
 * Server-safe presentational primitives of the design system.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { cn } from '@/lib/cn';
import { moneyShort, pct } from '@/lib/format';

export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const TONE_BADGE: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-fg-muted border-border',
  brand: 'bg-brand-soft text-brand border-transparent',
  success: 'bg-success-soft text-success border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
  danger: 'bg-danger-soft text-danger border-transparent',
  info: 'bg-info-soft text-info border-transparent',
};

export function Badge({ children, tone = 'neutral', className, dot }: { children: ReactNode; tone?: Tone; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap', TONE_BADGE[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Card({ children, className, as: As = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'article' }) {
  return <As className={cn('card', className)}>{children}</As>;
}

export function CardHeader({
  title, subtitle, action, icon, className,
}: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5', className)}>
      <div className="flex min-w-0 items-start gap-2.5">
        {icon && <div className="mt-0.5 text-fg-subtle">{icon}</div>}
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-fg">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-fg-muted">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SectionTitle({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-end justify-between gap-3', className)}>
      <h2 className="text-base font-semibold tracking-tight text-fg">{children}</h2>
      {action}
    </div>
  );
}

export function PageHeader({
  title, subtitle, actions, badge,
}: { title: string; subtitle?: ReactNode; actions?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-light tracking-tight text-fg sm:text-[26px]">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="mt-1 text-sm text-fg-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Reference-style KPI tile: label, tone badge, value, delta vs previous period. */
export function KpiCard({
  label, value, delta, tone = 'stable', toneLabel, hint, href, icon, invertDelta = false,
}: {
  label: string;
  value: ReactNode;
  delta?: number | null;
  tone?: 'good' | 'stable' | 'attention' | 'bad';
  toneLabel?: string;
  hint?: ReactNode;
  href?: string;
  icon?: ReactNode;
  invertDelta?: boolean;
}) {
  const toneMap: Record<string, Tone> = { good: 'success', stable: 'info', attention: 'warning', bad: 'danger' };
  const positive = delta !== null && delta !== undefined ? (invertDelta ? delta < 0 : delta > 0) : null;
  const body = (
    <div className="card group relative flex h-full flex-col justify-between p-4 transition hover:border-border-strong">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-fg-muted">{label}</span>
        {toneLabel && <Badge tone={toneMap[tone]}>{toneLabel}</Badge>}
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="tabular text-lg font-semibold tracking-tight text-fg sm:text-xl">{value}</span>
        {icon && <span className="text-fg-subtle">{icon}</span>}
      </div>
      <div className="mt-2 flex min-h-4 items-center gap-1.5 text-[11px]">
        {delta !== undefined && delta !== null ? (
          <span className={cn('inline-flex items-center gap-0.5 font-medium', positive ? 'text-success' : 'text-danger')}>
            {delta === 0 ? <Minus className="h-3 w-3" /> : positive ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {pct(Math.abs(delta)).replace('+', '')}
          </span>
        ) : null}
        {hint && <span className="truncate text-fg-subtle">{hint}</span>}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full focus:outline-none">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  const toneText: Record<Tone, string> = {
    neutral: 'text-fg', brand: 'text-brand', success: 'text-success', warning: 'text-warning', danger: 'text-danger', info: 'text-info',
  };
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-fg-subtle">{label}</div>
      <div className={cn('tabular mt-1 truncate text-base font-semibold', tone ? toneText[tone] : 'text-fg')}>{value}</div>
      {hint && <div className="mt-0.5 truncate text-xs text-fg-muted">{hint}</div>}
    </div>
  );
}

export function Progress({ value, tone = 'brand', className }: { value: number; tone?: Tone; className?: string }) {
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const bar: Record<Tone, string> = {
    neutral: 'bg-fg-subtle', brand: 'bg-brand', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', info: 'bg-info',
  };
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)}>
      <div className={cn('h-full rounded-full transition-all', bar[tone])} style={{ width: `${v}%` }} />
    </div>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="mb-1 text-fg-subtle">{icon}</div>}
      <p className="text-sm font-medium text-fg">{title}</p>
      {description && <p className="max-w-sm text-xs text-fg-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children, icon }: { tone?: Tone; title?: ReactNode; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className={cn('flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs', TONE_BADGE[tone])}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={cn(title && 'mt-0.5', 'opacity-90')}>{children}</div>}
      </div>
    </div>
  );
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
  const sizes = { sm: 'h-7 w-7 text-[11px]', md: 'h-9 w-9 text-xs', lg: 'h-12 w-12 text-sm' };
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-semibold text-brand', sizes[size])}>
      {initials || '·'}
    </span>
  );
}

export function Money({ value, className }: { value: number | null | undefined; className?: string }) {
  return <span className={cn('tabular', className)}>{moneyShort(value)}</span>;
}

/* ───────────── Table primitives ───────────── */

export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto', className)}>
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, align = 'left', className }: { children?: ReactNode; align?: 'left' | 'right' | 'center'; className?: string }) {
  return (
    <th
      className={cn(
        'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface-2/80 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle backdrop-blur',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, align = 'left', className, colSpan }: { children?: ReactNode; align?: 'left' | 'right' | 'center'; className?: string; colSpan?: number }) {
  return (
    <td
      colSpan={colSpan}
      className={cn('border-b border-border/70 px-3 py-2 align-middle text-[13px] text-fg', align === 'right' && 'text-right', align === 'center' && 'text-center', className)}
    >
      {children}
    </td>
  );
}

export function Tr({ children, className, href }: { children: ReactNode; className?: string; href?: string }) {
  return <tr className={cn('transition-colors hover:bg-surface-2/60', href && 'cursor-pointer', className)}>{children}</tr>;
}

export function KeyValue({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <dt className="text-[11px] font-medium uppercase tracking-wide text-fg-subtle">{it.label}</dt>
          <dd className="mt-0.5 break-words text-sm text-fg">{it.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
