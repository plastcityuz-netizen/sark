'use client';

/** Period selector that keeps the choice in the URL so server components re-query. */
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Calendar } from 'lucide-react';
import { PERIOD_LABELS } from '@/lib/labels';
import { cn } from '@/lib/cn';

const ORDER = ['today', 'week', 'month', 'last_month', 'quarter', 'year', 'last30', 'custom'];

export function PeriodPicker({ value, from, to, className }: { value: string; from?: string; to?: string; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const set = (key: string, extra?: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    next.set('period', key);
    for (const [k, v] of Object.entries(extra ?? {})) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <div className={cn('flex min-w-0 max-w-full flex-wrap items-center gap-1.5', className)}>
      <div className="no-scrollbar flex max-w-full min-w-0 items-center gap-1 overflow-x-auto rounded-lg border border-border bg-surface p-0.5">
        {ORDER.filter((k) => k !== 'custom').map((k) => (
          <button
            key={k}
            onClick={() => set(k, { from: null, to: null })}
            className={cn(
              'shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition',
              value === k ? 'bg-brand text-on-brand shadow-sm' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
            )}
          >
            {PERIOD_LABELS[k]}
          </button>
        ))}
      </div>
      <div className="flex max-w-full min-w-0 items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1">
        <Calendar className="h-3.5 w-3.5 text-fg-subtle" />
        <input
          type="date"
          value={from ?? ''}
          onChange={(e) => set('custom', { from: e.target.value || null, to: to ?? null })}
          className="w-28 min-w-0 bg-transparent text-xs text-fg focus:outline-none"
          aria-label="Boshlanish sanasi"
        />
        <span className="text-xs text-fg-subtle">—</span>
        <input
          type="date"
          value={to ?? ''}
          onChange={(e) => set('custom', { from: from ?? null, to: e.target.value || null })}
          className="w-28 min-w-0 bg-transparent text-xs text-fg focus:outline-none"
          aria-label="Tugash sanasi"
        />
      </div>
    </div>
  );
}
