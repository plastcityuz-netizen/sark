/**
 * Formatting helpers shared by server and client components.
 * Uzbek locale conventions: space thousands separator, comma decimals, dd.mm.yyyy dates.
 */

const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1 234 567 so‘m */
export function money(n: number | null | undefined, withCurrency = true): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '—';
  const text = Number.isInteger(v) || Math.abs(v - Math.round(v)) < 0.005 ? nf0.format(Math.round(v)) : nf2.format(v);
  return withCurrency ? `${text} so‘m` : text;
}

/** Compact: 1,7 mlrd so‘m · 684,3 mln so‘m · 12,5 ming so‘m */
export function moneyShort(n: number | null | undefined, withCurrency = true): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  let text: string;
  if (abs >= 1e12) text = `${(abs / 1e12).toFixed(abs >= 1e13 ? 1 : 2).replace('.', ',')} trln`;
  else if (abs >= 1e9) text = `${(abs / 1e9).toFixed(abs >= 1e10 ? 1 : 2).replace('.', ',')} mlrd`;
  else if (abs >= 1e6) text = `${(abs / 1e6).toFixed(abs >= 1e8 ? 0 : 1).replace('.', ',')} mln`;
  else if (abs >= 1e4) text = `${(abs / 1e3).toFixed(0)} ming`;
  else text = nf0.format(Math.round(abs));
  return `${sign}${text}${withCurrency ? ' so‘m' : ''}`;
}

export function num(n: number | null | undefined, digits = 0): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '—';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(v);
}

/** 2026-09-23 → 23.09.2026 */
export function dateUz(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = String(iso).slice(0, 10);
  const [y, m, day] = d.split('-');
  if (!y || !m || !day) return String(iso);
  return `${day}.${m}.${y}`;
}

/** 2026-09-23T10:00:00Z → 23.09.2026 15:00 */
export function dateTimeUz(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return dateUz(iso);
  return `${dateUz(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 2026-09 → Sentyabr 2026 */
const MONTHS_UZ = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
export function monthUz(ym: string | null | undefined): string {
  if (!ym) return '—';
  const [y, m] = String(ym).split('-');
  const idx = Number(m) - 1;
  return `${MONTHS_UZ[idx] ?? m} ${y}`;
}

export function monthShortUz(ym: string): string {
  const [, m] = String(ym).split('-');
  return (MONTHS_UZ[Number(m) - 1] ?? m).slice(0, 3);
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits).replace('.', ',')}%`;
}

export function days(n: number): string {
  const abs = Math.abs(Math.round(n));
  return `${abs} kun`;
}

/** Today's date in the application timezone (Asia/Tashkent by default). */
export function todayISO(): string {
  const tz = process.env.NEXT_PUBLIC_APP_TIMEZONE || 'Asia/Tashkent';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function endOfMonth(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

export function addDays(iso: string, daysToAdd: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + daysToAdd));
  return dt.toISOString().slice(0, 10);
}

/** CSV-safe plain text for exports and copy actions. */
export function plain(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

export const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'brand'> = {
  paid: 'success', posted: 'info', partial: 'warning', draft: 'neutral', void: 'danger',
  approved: 'success', rejected: 'danger', pending: 'warning', cancelled: 'neutral',
  completed: 'success', in_progress: 'info', planned: 'neutral', confirmed: 'info', invoiced: 'success',
  calculated: 'warning', filed: 'info', open: 'info', closed: 'neutral', done: 'success', todo: 'neutral',
  active: 'success', dismissed: 'neutral', in_use: 'success', disposed: 'danger', signed: 'success',
  present: 'success', late: 'warning', absent: 'danger', remote: 'info', leave: 'neutral',
  good: 'success', stable: 'info', attention: 'warning', bad: 'danger',
  info: 'info', success: 'success', warning: 'warning', danger: 'danger', critical: 'danger',
  high: 'danger', medium: 'warning', normal: 'info', low: 'neutral', urgent: 'danger',
};
