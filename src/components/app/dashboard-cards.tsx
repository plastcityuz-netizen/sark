'use client';

/**
 * The nine dashboard cards. Every card shows a real figure from the ledger, its
 * change against the comparison period, a status, and an interactive line
 * chart of the selected period:
 *
 * • hover / touch / arrow keys on the line show the value of that point;
 * • the "?" opens what the figure means and why the card has its status;
 * • a click on the chart opens the same series as a large chart with axes.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, CircleDollarSign, CircleHelp, CreditCard, HandCoins, Landmark, Package, Percent,
  TrendingDown, TrendingUp, Wallet, type LucideIcon,
} from 'lucide-react';
import type { CardStatus, MetricCard } from '@/lib/dashboard-cards';
import { STATUS_LABELS } from '@/lib/dashboard-cards';
import { moneyShort } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Dialog } from '@/components/ui/dialog';

const ICONS: Record<string, LucideIcon> = {
  TrendingUp, TrendingDown, Percent, CircleDollarSign, Wallet, HandCoins, CreditCard, Package, Landmark,
};

const STATUS_STYLE: Record<CardStatus, string> = {
  good: 'bg-success-soft text-success',
  stable: 'bg-surface-2 text-fg-muted',
  attention: 'bg-danger-soft text-danger',
};

function Triangle({ up }: { up: boolean }) {
  return (
    <svg viewBox="0 0 10 10" className={cn('h-2.5 w-2.5 fill-current', !up && 'rotate-180')} aria-hidden>
      <path d="M5 1.2 9.2 8.6H0.8z" />
    </svg>
  );
}

function StatusPill({ status }: { status: CardStatus }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none', STATUS_STYLE[status])}>
      {STATUS_LABELS[status]}
    </span>
  );
}

/**
 * The change against the comparison period. A percentage needs a base: from 0 it
 * is "yangi", and from a loss to a profit it is "tiklandi". The triangle always
 * follows the figure itself, so a smaller loss reads as an improvement.
 */
function Delta({ value, prev, invert }: { value: number; prev: number; invert: boolean }) {
  if (prev === 0) {
    return <span className="rounded-full bg-surface-2 px-1.5 py-0.5 font-medium text-fg-subtle">{value === 0 ? 'o‘zgarmadi' : 'yangi'}</span>;
  }
  if (prev < 0 && value >= 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-1.5 py-0.5 font-semibold text-success">
        <Triangle up /> tiklandi
      </span>
    );
  }
  const up = value > prev;
  const good = value === prev ? null : up !== invert;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-semibold', good === null ? 'bg-surface-2 text-fg-muted' : good ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger')}>
      {value !== prev && <Triangle up={up} />}
      {Math.abs(((value - prev) / Math.abs(prev)) * 100).toFixed(1)}%
    </span>
  );
}

/** Vertical position (0..1 from the top) of a value inside the chart band. */
function yRatio(value: number, min: number, max: number): number {
  const span = max - min;
  if (span < 1e-9) return 0.5;
  return 1 - (value - min) / span;
}

function Sparkline({
  card, active, onActive, onExpand,
}: {
  card: MetricCard;
  active: number | null;
  onActive: (index: number | null) => void;
  onExpand: () => void;
}) {
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const ref = useRef<HTMLButtonElement>(null);
  const points = card.series;
  const n = points.length;
  const W = 320;
  const H = 64;
  const PAD = 7;
  const { min, max } = useMemo(() => {
    const values = points.map((p) => p.value);
    return { min: Math.min(...values), max: Math.max(...values) };
  }, [points]);
  const yOf = (v: number) => PAD + yRatio(v, min, max) * (H - PAD * 2);
  const xOf = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const line = n <= 1 ? `M0,${yOf(points[0]?.value ?? 0)} L${W},${yOf(points[0]?.value ?? 0)}` : points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.value).toFixed(1)}`).join(' ');
  const area = n <= 1 ? '' : `${line} L${W},${H} L0,${H} Z`;
  const xPct = (i: number) => (n <= 1 ? 100 : (i / (n - 1)) * 100);

  const pick = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onActive(n <= 1 ? 0 : Math.round(t * (n - 1)));
  };
  const step = (delta: number) => {
    const base = active ?? (delta < 0 ? n : -1);
    onActive(Math.max(0, Math.min(n - 1, base + delta)));
  };
  const point = active !== null ? points[active] : undefined;

  return (
    <button
      ref={ref}
      type="button"
      onClick={onExpand}
      onPointerMove={(e) => pick(e.clientX)}
      onPointerLeave={() => onActive(null)}
      onFocus={() => onActive(n - 1)}
      onBlur={() => onActive(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      }}
      aria-label={`${card.label}: ${n} ta nuqta. Qiymatlarni ko‘rish uchun chapga va o‘ngga o‘ting, kattalashtirish uchun Enter bosing.`}
      className="group/chart relative block h-16 w-full cursor-pointer rounded-xl text-left focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:outline-none"
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={card.color} stopOpacity="0.38" />
            <stop offset="100%" stopColor={card.color} stopOpacity="0" />
          </linearGradient>
          {/* neon glow: a soft copy of the line under the line itself */}
          <filter id={`${gradientId}-glow`} filterUnits="userSpaceOnUse" x={-24} y={-24} width={W + 48} height={H + 48}>
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feComponentTransfer in="blur" result="soft">
              <feFuncA type="linear" slope="0.8" />
            </feComponentTransfer>
            <feMerge>
              <feMergeNode in="soft" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {area && <path d={area} fill={`url(#${gradientId})`} />}
        <path d={line} fill="none" stroke={card.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" filter={`url(#${gradientId}-glow)`} />
      </svg>
      {/* end marker, like the reference */}
      <span
        className="pointer-events-none absolute right-0 h-1.5 w-1.5 translate-x-1/2 -translate-y-1/2"
        style={{ top: `${(yOf(points[n - 1]?.value ?? 0) / H) * 100}%`, backgroundColor: card.color }}
        aria-hidden
      />
      {point && active !== null && (
        <>
          <span className="pointer-events-none absolute top-0 bottom-0 w-px bg-fg/25" style={{ left: `${xPct(active)}%` }} aria-hidden />
          <span
            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-bg"
            style={{ left: `${xPct(active)}%`, top: `${(yOf(point.value) / H) * 100}%`, backgroundColor: card.color }}
            aria-hidden
          />
          <span
            className="pointer-events-none absolute -top-1 z-20 -translate-y-full"
            style={{ left: `${Math.min(84, Math.max(16, xPct(active)))}%` }}
          >
            <span className="popover block -translate-x-1/2 rounded-xl px-2 py-1 text-[11px] whitespace-nowrap shadow-lg">
              <span className="block text-fg-subtle">{point.range}</span>
              <span className="tabular block font-semibold text-fg">{moneyShort(point.value)}</span>
            </span>
          </span>
        </>
      )}
      <span className="pointer-events-none absolute right-0 bottom-0 rounded-lg bg-surface-2/80 px-1.5 py-0.5 text-[10px] text-fg-subtle opacity-0 transition group-hover/chart:opacity-100">
        Kattalashtirish
      </span>
    </button>
  );
}

/** Large version of the card chart: axes, grid and a tooltip. */
function BigChart({ card }: { card: MetricCard }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const points = card.series;
  const n = points.length;
  const H = 240;
  const LEFT = 62;
  const RIGHT = 12;
  const TOP = 12;
  const BOTTOM = 28;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { min, max, ticks } = useMemo(() => {
    const values = points.map((p) => p.value);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (lo > 0) lo = 0; // levels start from zero so the height of the line is honest
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.08;
    const a = lo - pad;
    const b = hi + pad;
    return { min: a, max: b, ticks: [0, 0.25, 0.5, 0.75, 1].map((t) => a + (b - a) * t) };
  }, [points]);

  const plotW = Math.max(0, width - LEFT - RIGHT);
  const plotH = H - TOP - BOTTOM;
  const xOf = (i: number) => LEFT + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const yOf = (v: number) => TOP + yRatio(v, min, max) * plotH;
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.value).toFixed(1)}`).join(' ');
  const area = n > 1 ? `${line} L${xOf(n - 1).toFixed(1)},${TOP + plotH} L${xOf(0).toFixed(1)},${TOP + plotH} Z` : '';
  const labelStep = Math.max(1, Math.ceil(n / 7));
  const point = active !== null ? points[active] : undefined;
  const zeroY = min < 0 && max > 0 ? yOf(0) : null;

  return (
    <div ref={wrap} className="relative w-full select-none">
      {width > 0 && (
        <svg
          width={width}
          height={H}
          className="block touch-none"
          role="img"
          aria-label={`${card.label} grafigi`}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const t = Math.max(0, Math.min(1, (e.clientX - rect.left - LEFT) / Math.max(1, plotW)));
            setActive(n <= 1 ? 0 : Math.round(t * (n - 1)));
          }}
          onPointerLeave={() => setActive(null)}
        >
          <defs>
            <linearGradient id="big-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={card.color} stopOpacity="0.32" />
              <stop offset="100%" stopColor={card.color} stopOpacity="0" />
            </linearGradient>
            <filter id="big-glow" filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={H}>
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feComponentTransfer in="blur" result="soft">
                <feFuncA type="linear" slope="0.8" />
              </feComponentTransfer>
              <feMerge>
                <feMergeNode in="soft" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={LEFT} x2={LEFT + plotW} y1={yOf(t)} y2={yOf(t)} stroke="var(--border)" strokeDasharray="3 3" />
              <text x={LEFT - 8} y={yOf(t) + 4} textAnchor="end" className="fill-fg-subtle text-[10px]">
                {moneyShort(t, false)}
              </text>
            </g>
          ))}
          {zeroY !== null && <line x1={LEFT} x2={LEFT + plotW} y1={zeroY} y2={zeroY} stroke="var(--border-strong)" />}
          {points.map((p, i) =>
            i % labelStep === 0 || i === n - 1 ? (
              <text key={p.label + i} x={xOf(i)} y={H - 8} textAnchor="middle" className="fill-fg-subtle text-[10px]">
                {p.label}
              </text>
            ) : null,
          )}
          {area && <path d={area} fill="url(#big-area)" />}
          <path d={n <= 1 ? `M${LEFT},${yOf(points[0]?.value ?? 0)} L${LEFT + plotW},${yOf(points[0]?.value ?? 0)}` : line} fill="none" stroke={card.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" filter="url(#big-glow)" />
          {point && active !== null && (
            <>
              <line x1={xOf(active)} x2={xOf(active)} y1={TOP} y2={TOP + plotH} stroke="var(--border-strong)" />
              <circle cx={xOf(active)} cy={yOf(point.value)} r="4" fill={card.color} stroke="var(--bg)" strokeWidth="2" />
            </>
          )}
        </svg>
      )}
      {point && active !== null && (
        <div
          className="popover pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-xl px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg"
          style={{ left: `${Math.min(width - 70, Math.max(LEFT + 50, xOf(active)))}px` }}
        >
          <div className="text-[11px] text-fg-subtle">{point.range}</div>
          <div className="tabular font-semibold text-fg">{moneyShort(point.value)}</div>
        </div>
      )}
    </div>
  );
}

export function MetricCardView({
  card, prevRange, placement,
}: {
  card: MetricCard;
  /** Comparison period as text: 01.08–23.08 */
  prevRange: string;
  /** Where the explanation opens so it never leaves the screen. */
  placement: 'top' | 'bottom';
}) {
  /** Click, tap or Enter pins the explanation; hover and keyboard focus only show it. */
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const help = pinned || hovered;
  const [active, setActive] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const Icon = ICONS[card.icon] ?? TrendingUp;

  return (
    <article className="card card-lift relative flex h-full flex-col p-5">
      {/* the card's own light, in the colour of its line */}
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit]" style={{ background: `radial-gradient(115% 85% at 100% 0%, ${card.color}24 0%, transparent 62%)` }} />
      <div className="relative flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: `${card.color}1f`, color: card.color, boxShadow: `0 0 18px -5px ${card.color}` }}>
            <Icon className="h-4 w-4" aria-hidden />
          </span>
          <h3 className="truncate text-sm font-medium text-fg-muted">{card.label}</h3>
          <button
            type="button"
            aria-label={`${card.label}: tushuntirish`}
            aria-expanded={help}
            onClick={() => setPinned((v) => !v)}
            onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(false)}
            onFocus={(e) => e.currentTarget.matches(':focus-visible') && setHovered(true)}
            onBlur={() => setHovered(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setPinned(false);
                setHovered(false);
              }
            }}
            className="shrink-0 rounded-full text-fg-subtle transition hover:text-fg focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:outline-none"
          >
            <CircleHelp className="h-4 w-4" />
          </button>
        </div>
        <StatusPill status={card.status} />
      </div>

      <Link href={card.href} className="mt-3 block w-fit rounded-lg focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:outline-none">
        <span className="tabular block text-[26px] font-semibold tracking-tight text-fg sm:text-[30px] sm:leading-9">{moneyShort(card.value)}</span>
      </Link>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        <Delta value={card.value} prev={card.prev} invert={card.invert} />
        <span className="text-fg-subtle">
          vs {moneyShort(card.prev)} ({prevRange})
        </span>
      </div>

      <div className="mt-3">
        <Sparkline card={card} active={active} onActive={setActive} onExpand={() => setExpanded(true)} />
      </div>

      {help && (
        <div
          role="tooltip"
          className={cn(
            'popover animate-fade absolute left-4 z-30 w-[min(18rem,calc(100%-2rem))] rounded-xl p-3 text-xs leading-5 shadow-2xl',
            placement === 'top' ? 'bottom-full mb-2' : 'top-12',
          )}
        >
          <div className="font-semibold text-fg">{card.label}</div>
          <p className="mt-1 text-fg-muted">{card.explanation}</p>
          <p className="mt-2 border-t border-border pt-2 text-fg">
            <span className="text-fg-subtle">Holat: </span>
            {STATUS_LABELS[card.status]} — {card.reason}
          </p>
        </div>
      )}

      <Dialog
        open={expanded}
        onClose={() => setExpanded(false)}
        title={card.label}
        description={`${moneyShort(card.value)} · oldingi davr ${moneyShort(card.prev)} (${prevRange})`}
        size="lg"
        footer={
          <Link href={card.href} className="btn-primary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition">
            Batafsil <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={card.status} />
            <span className="text-xs text-fg-muted">{card.reason}</span>
          </div>
          <BigChart card={card} />
          <p className="text-[11px] text-fg-subtle">
            {card.kind === 'flow'
              ? 'Har bir nuqta — davr ichidagi yig‘indi; nuqtalar yig‘indisi kartadagi qiymatga teng.'
              : 'Har bir nuqta — davr oxiridagi qoldiq; oxirgi nuqta kartadagi qiymat.'}
          </p>
          <p className="text-xs leading-5 text-fg-muted">{card.explanation}</p>
        </div>
      </Dialog>
    </article>
  );
}

export function MetricCardGrid({ cards, prevRange }: { cards: MetricCard[]; prevRange: string }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {cards.map((card, i) => (
        <MetricCardView key={card.id} card={card} prevRange={prevRange} placement={i >= 6 ? 'top' : 'bottom'} />
      ))}
    </div>
  );
}
