/** Period helpers shared by server pages and client pickers. */
import { PERIOD_LABELS } from '@/lib/labels';

export type SearchParamsLike = Record<string, string | string[] | undefined>;

export function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Reads `period` (and `from`/`to` for custom ranges) from URL search params. */
export function readPeriod(sp: SearchParamsLike, fallback = 'last30'): { key: string; from?: string; to?: string } {
  const key = one(sp.period) ?? fallback;
  const from = one(sp.from);
  const to = one(sp.to);
  if (key === 'custom' && from && to) return { key, from, to };
  return { key: key in PERIOD_LABELS && key !== 'custom' ? key : fallback };
}

/** Reads a single query parameter. */
export function param(sp: SearchParamsLike, name: string, fallback = ''): string {
  return one(sp[name]) ?? fallback;
}
