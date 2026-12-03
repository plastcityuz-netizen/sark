'use client';

/** URL-driven toolbar: search box, filter selects and a reset action. */
import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { RotateCcw } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface FilterSpec {
  name: string;
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
}

export interface ToggleSpec {
  name: string;
  label: string;
  checked: boolean;
}

export function ListToolbar({
  search, filters = [], extra, toggles = [], children,
}: {
  search?: { value: string; placeholder?: string; name?: string };
  filters?: FilterSpec[];
  /** Filter controls that are not simple selects (e.g. date inputs). */
  extra?: React.ReactNode;
  /** Boolean URL flags (e.g. `low=1`). */
  toggles?: ToggleSpec[];
  /** Buttons (create, export…). */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const searchName = search?.name ?? 'q';
  const [text, setText] = useState(search?.value ?? '');

  useEffect(() => setText(search?.value ?? ''), [search?.value]);

  const push = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    next.delete('page');
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const hasFilters = Boolean(search?.value) || filters.some((f) => f.value) || toggles.some((t) => t.checked) || params.has('from') || params.has('to');

  return (
    <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      {search && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            push({ [searchName]: text || null });
          }}
          className="relative min-w-0 sm:w-64"
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => text !== (search.value ?? '') && push({ [searchName]: text || null })}
            placeholder={search.placeholder ?? 'Qidirish…'}
            className="h-9 w-full rounded-lg border border-border bg-surface pr-3 pl-8 text-[13px] text-fg placeholder:text-fg-subtle focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none"
          />
          <svg className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-fg-subtle" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </form>
      )}
      {filters.map((f) => (
        <select
          key={f.name}
          value={f.value}
          onChange={(e) => push({ [f.name]: e.target.value || null })}
          aria-label={f.label}
          className={cn('h-9 rounded-lg border border-border bg-surface px-2.5 text-xs text-fg focus:border-brand focus:outline-none', f.value && 'border-brand/50 bg-brand-soft/40')}
        >
          <option value="">{f.label}: barchasi</option>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ))}
      {toggles.map((t) => (
        <label key={t.name} className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-xs text-fg-muted">
          <input type="checkbox" checked={t.checked} onChange={(e) => push({ [t.name]: e.target.checked ? '1' : null })} className="h-3.5 w-3.5 accent-[var(--brand)]" />
          {t.label}
        </label>
      ))}
      {extra}
      {hasFilters && (
        <button
          onClick={() => {
            const next = new URLSearchParams();
            for (const key of ['tab', 'type', 'period']) if (params.get(key)) next.set(key, params.get(key) as string);
            router.push(next.toString() ? `${pathname}?${next.toString()}` : pathname, { scroll: false });
          }}
          className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-xs text-fg-muted hover:bg-surface-2 hover:text-fg"
          title="Filtrlarni tozalash"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Tozalash
        </button>
      )}
      {children && <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{children}</div>}
    </div>
  );
}
