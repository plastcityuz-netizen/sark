/**
 * Date helpers working on ISO date strings (`YYYY-MM-DD`).
 * Using strings everywhere avoids timezone drift between server and browser.
 */

export const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Tashkent';

export function todayISO(): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function nowISO(): string {
  return new Date().toISOString();
}

export function isDateStr(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Validates both format and real calendar date (rejects 2026-02-31). */
export function isValidDate(s: unknown): s is string {
  if (!isDateStr(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toUTC(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmt(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  const dt = toUTC(s);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmt(dt);
}

export function addMonths(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, lastDay));
  return fmt(dt);
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((toUTC(b).getTime() - toUTC(a).getTime()) / 86400000);
}

export function startOfMonth(s: string): string {
  return `${s.slice(0, 7)}-01`;
}

export function endOfMonth(s: string): string {
  const [y, m] = s.split('-').map(Number);
  return fmt(new Date(Date.UTC(y, m, 0)));
}

export function startOfQuarter(s: string): string {
  const [y, m] = s.split('-').map(Number);
  const q = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${String(q).padStart(2, '0')}-01`;
}

export function endOfQuarter(s: string): string {
  return endOfMonth(addMonths(startOfQuarter(s), 2));
}

export function startOfYear(s: string): string {
  return `${s.slice(0, 4)}-01-01`;
}

export function endOfYear(s: string): string {
  return `${s.slice(0, 4)}-12-31`;
}

export function startOfWeek(s: string): string {
  const dt = toUTC(s);
  const day = dt.getUTCDay(); // 0 = Sun
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  dt.setUTCDate(dt.getUTCDate() + diff);
  return fmt(dt);
}

export function endOfWeek(s: string): string {
  return addDays(startOfWeek(s), 6);
}

export function monthKey(s: string): string {
  return s.slice(0, 7);
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 5000) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export function eachMonth(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = startOfMonth(from);
  const end = startOfMonth(to);
  let guard = 0;
  while (cur <= end && guard++ < 600) {
    out.push(cur.slice(0, 7));
    cur = addMonths(cur, 1);
  }
  return out;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return fmt(new Date(Date.UTC(y, m, 0)));
}

export function clampDate(s: string, from: string, to: string): string {
  if (s < from) return from;
  if (s > to) return to;
  return s;
}

export function dateOf(isoDateTime: string): string {
  return isoDateTime.slice(0, 10);
}

const UZ_MONTHS = [
  'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
  'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr',
];
const UZ_MONTHS_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];

export function monthNameUz(month: string, short = false): string {
  const idx = Number(month.slice(5, 7)) - 1;
  const name = (short ? UZ_MONTHS_SHORT : UZ_MONTHS)[idx] ?? month;
  return short ? name : `${name} ${month.slice(0, 4)}`;
}
