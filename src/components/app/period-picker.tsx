'use client';

/** Period selector that keeps the choice in the URL so server components re-query. */
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { PERIOD_LABELS } from '@/lib/labels';
import { cn } from '@/lib/cn';
import { DateInput } from '@/components/ui/date-input';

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
      <div className="segmented no-scrollbar flex max-w-full min-w-0 items-center gap-0.5 overflow-x-auto p-0.5">
        {ORDER.filter((k) => k !== 'custom').map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => set(k, { from: null, to: null })}
            className={cn(
              'shrink-0 px-2.5 py-1 text-xs font-medium',
              value === k && 'on',
            )}
          >
            {PERIOD_LABELS[k]}
          </button>
        ))}
      </div>
      <div className="flex max-w-full min-w-0 items-center gap-1 rounded-full border border-border bg-surface-2/60 px-2.5 py-1 transition focus-within:border-brand/60">
        <DateInput bare value={from ?? ''} onChange={(iso) => set('custom', { from: iso || null, to: to ?? null })} ariaLabel="Boshlanish sanasi" />
        <span className="text-xs text-fg-subtle">—</span>
        <DateInput bare value={to ?? ''} onChange={(iso) => set('custom', { from: from ?? null, to: iso || null })} ariaLabel="Tugash sanasi" />
      </div>
    </div>
  );
}
