'use client';

/**
 * Month field (`YYYY-MM`) with Uzbek month names instead of the browser's own
 * (`<input type="month">` follows the browser language).
 *
 * `MonthSelect` is the controlled pair of selects used inside forms;
 * `MonthField` is the same pair for a plain GET filter form: it keeps its own
 * state and carries the value in a hidden input.
 */
import { useState } from 'react';
import { cn } from '@/lib/cn';

export const MONTHS_UZ = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];

export function MonthSelect({ value, onChange, id, size = 'md' }: { value: string; onChange: (month: string) => void; id?: string; size?: 'sm' | 'md' }) {
  const year = Number(value.slice(0, 4)) || new Date().getFullYear();
  const month = Number(value.slice(5, 7)) || 1;
  const years = [year - 2, year - 1, year, year + 1];
  const select = cn('field rounded-xl px-2.5 pr-8 text-fg', size === 'sm' ? 'h-9 text-xs' : 'h-9 w-full text-[13px]');
  return (
    <div className={size === 'sm' ? 'flex items-center gap-1.5' : 'grid grid-cols-2 gap-2'} id={id}>
      <select value={String(month)} onChange={(e) => onChange(`${year}-${String(e.target.value).padStart(2, '0')}`)} className={select} aria-label="Oy">
        {MONTHS_UZ.map((name, i) => (
          <option key={name} value={String(i + 1)}>
            {name}
          </option>
        ))}
      </select>
      <select value={String(year)} onChange={(e) => onChange(`${e.target.value}-${String(month).padStart(2, '0')}`)} className={select} aria-label="Yil">
        {years.map((y) => (
          <option key={y} value={String(y)}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Month filter for `<form method="get">`: submits `name=YYYY-MM`. */
export function MonthField({ name, defaultValue }: { name: string; defaultValue?: string }) {
  const [value, setValue] = useState(defaultValue ?? '');
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <MonthSelect value={value} onChange={setValue} size="sm" />
    </>
  );
}
