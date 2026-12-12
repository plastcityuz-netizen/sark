'use client';

/**
 * Date field in the Uzbek format DD.MM.YYYY with a calendar popover.
 * The value stays an ISO date string (`YYYY-MM-DD`), so nothing changes on the
 * server; only the way a date is typed and shown changes. A native
 * `<input type="date">` follows the browser language and shows `mm/dd/yyyy`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
const WEEKDAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];

/** `2026-12-01` → `01.12.2026` */
export function isoToUz(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** `01.12.2026` (or `1.12.2026`) → `2026-12-01`; `null` when it is not a real date. */
export function uzToIso(text: string): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (year < 1900 || year > 2100) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Today in Tashkent (UTC+5). */
export function todayInTashkent(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function shiftDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

function monthGrid(month: string): Array<{ iso: string; day: number; inMonth: boolean }> {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday = 0
  return Array.from({ length: 42 }, (_, i) => {
    const dt = new Date(Date.UTC(y, m - 1, 1 - lead + i));
    return { iso: dt.toISOString().slice(0, 10), day: dt.getUTCDate(), inMonth: dt.getUTCMonth() === m - 1 };
  });
}

/** Digits typed so far → `DD.MM.YYYY` as far as it is known. */
function mask(digits: string): string {
  if (digits.length > 4) return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
  if (digits.length > 2) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return digits;
}

export function DateInput({
  value,
  onChange,
  id,
  name,
  required,
  disabled,
  className,
  placeholder = 'DD.MM.YYYY',
  ariaLabel,
  bare = false,
}: {
  value: string;
  onChange: (iso: string) => void;
  id?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  /** Filter style: no field chrome and no frame of its own, the caller draws the pill around it. */
  bare?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const calendar = useRef<HTMLDivElement>(null);
  const dayRefs = useRef(new Map<string, HTMLButtonElement>());
  const [text, setText] = useState(() => isoToUz(value));
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => (value || todayInTashkent()).slice(0, 7));
  const [focusIso, setFocusIso] = useState(() => value || todayInTashkent());
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const today = todayInTashkent();
  const grid = useMemo(() => monthGrid(cursor), [cursor]);

  useEffect(() => {
    setText(isoToUz(value));
  }, [value]);

  const place = useCallback(() => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const height = 336;
    const below = window.innerHeight - r.bottom;
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - 296)),
      top: below < height && r.top > height ? r.top - height - 6 : r.bottom + 6,
    });
  }, []);

  const openCalendar = () => {
    const start = value || todayInTashkent();
    setCursor(start.slice(0, 7));
    setFocusIso(start);
    setOpen(true);
  };
  const closeCalendar = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) input.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    place();
    const hide = () => setOpen(false);
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !calendar.current?.contains(t)) setOpen(false);
    };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    document.addEventListener('mousedown', outside, true);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      document.removeEventListener('mousedown', outside, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (open) dayRefs.current.get(focusIso)?.focus();
  }, [open, focusIso]);

  const select = (iso: string) => {
    onChange(iso);
    closeCalendar();
  };

  const type = (raw: string) => {
    let digits = raw.replace(/\D/g, '').slice(0, 8);
    // a typed dot ends a one-digit day or month: "1." → "01."
    const segment = Math.floor((digits.length - 1) / 2);
    if (raw.endsWith('.') && digits.length % 2 === 1 && segment < 2) digits = `${digits.slice(0, -1)}0${digits.slice(-1)}`;
    const formatted = mask(digits);
    setText(formatted);
    const iso = uzToIso(formatted);
    if (iso) onChange(iso);
    else if (formatted === '') onChange('');
  };

  const blur = () => {
    const iso = uzToIso(text);
    if (iso) {
      onChange(iso);
      setText(isoToUz(iso));
    } else {
      setText(isoToUz(value)); // an unfinished or impossible date falls back to the last valid one
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation(); // only the calendar closes, not the dialog around it
      closeCalendar();
    }
  };

  const onGridKey = (e: KeyboardEvent) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in moves) {
      e.preventDefault();
      const next = shiftDays(focusIso, moves[e.key]);
      setFocusIso(next);
      setCursor(next.slice(0, 7));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // only the calendar closes, not the dialog around it
      closeCalendar();
    } else if (e.key === 'Tab') {
      // focus goes back to the field; the dialog must not move it somewhere else
      e.preventDefault();
      e.stopPropagation();
      closeCalendar();
    }
  };

  return (
    <div ref={wrap} className="relative" onKeyDown={onKeyDown}>
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onChange={(e) => type(e.target.value)}
        onBlur={blur}
        id={id}
        name={name}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        data-date="true"
        className={cn(
          bare ? 'tabular h-7 w-[6.75rem] min-w-0 bg-transparent pr-6 text-xs text-fg focus:outline-none' : 'field tabular h-9 w-full rounded-xl pr-9 pl-3 text-[13px] text-fg',
          className,
        )}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => (open ? closeCalendar(false) : openCalendar())}
        aria-expanded={open}
        aria-label="Taqvimni ochish"
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-fg-subtle hover:text-fg disabled:opacity-50"
      >
        <CalendarDays className="h-4 w-4" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={calendar}
            role="dialog"
            aria-label="Sana tanlash"
            style={{ left: pos.left, top: pos.top }}
            onKeyDown={onGridKey}
            className="popover fixed z-[70] w-72 rounded-2xl p-3"
          >
            <div className="mb-2 flex items-center justify-between">
              <button type="button" onClick={() => setCursor(shiftMonth(cursor, -1))} className="icon-btn p-1.5" aria-label="Oldingi oy">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="text-xs font-semibold text-fg">
                {MONTHS[Number(cursor.slice(5, 7)) - 1]} {cursor.slice(0, 4)}
              </div>
              <button type="button" onClick={() => setCursor(shiftMonth(cursor, 1))} className="icon-btn p-1.5" aria-label="Keyingi oy">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-semibold uppercase text-fg-subtle">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {grid.map((d) => (
                <button
                  key={d.iso}
                  ref={(el) => {
                    if (el) dayRefs.current.set(d.iso, el);
                    else dayRefs.current.delete(d.iso);
                  }}
                  type="button"
                  tabIndex={d.iso === focusIso ? 0 : -1}
                  onClick={() => select(d.iso)}
                  aria-label={isoToUz(d.iso)}
                  aria-current={d.iso === today ? 'date' : undefined}
                  className={cn(
                    'tabular h-8 rounded-lg text-xs transition',
                    d.inMonth ? 'text-fg hover:bg-surface-3' : 'text-fg-subtle hover:bg-surface-2',
                    d.iso === value && 'btn-primary font-semibold',
                    d.iso === today && d.iso !== value && 'ring-1 ring-brand/50',
                  )}
                >
                  {d.day}
                </button>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
              <button type="button" onClick={() => select(today)} className="text-xs font-medium text-brand hover:text-brand-hover">
                Bugun
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  closeCalendar();
                }}
                className="text-xs text-fg-muted hover:text-fg"
              >
                Tozalash
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** Date filter for `<form method="get">`: shows the Uzbek field, submits `name=YYYY-MM-DD`. */
export function DateField({ name, defaultValue, ariaLabel }: { name: string; defaultValue?: string; ariaLabel?: string }) {
  const [value, setValue] = useState(defaultValue ?? '');
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <DateInput value={value} onChange={setValue} ariaLabel={ariaLabel} />
    </>
  );
}
