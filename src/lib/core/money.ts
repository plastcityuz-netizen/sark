/** Money helpers. All monetary amounts are stored rounded to 2 decimals (UZS tiyin). */

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Sum an array of amounts and round the result (avoids float drift). */
export function sum2(values: number[]): number {
  let total = 0;
  for (const v of values) total += Number.isFinite(v) ? v : 0;
  return round2(total);
}

/** Parse a user-entered number; returns NaN when invalid. */
export function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/\s| /g, '').replace(',', '.');
    if (cleaned === '') return NaN;
    return Number(cleaned);
  }
  return NaN;
}

export function isMoney(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return round2((part / whole) * 100);
}

export function growth(current: number, previous: number): number | null {
  if (!previous) return null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}
