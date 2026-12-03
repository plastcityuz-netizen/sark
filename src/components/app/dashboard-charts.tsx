'use client';

/**
 * Interactive line charts of the dashboard. The first render comes from the
 * server; switching granularity refetches `GET /api/dashboard/series`.
 */
import { useCallback, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { money, moneyShort } from '@/lib/format';

export interface LinePoint {
  key: string;
  label: string;
  revenue: number;
  expenses: number;
  grossProfit: number;
  netProfit: number;
  cashIn?: number;
  cashOut?: number;
}

type Granularity = 'day' | 'week' | 'month';
type View = 'pnl' | 'cash';

const GRANULARITY: Array<{ id: Granularity; label: string }> = [
  { id: 'day', label: 'Kun' },
  { id: 'week', label: 'Hafta' },
  { id: 'month', label: 'Oy' },
];

interface SeriesDef {
  key: keyof LinePoint & string;
  name: string;
  color: string;
}

const VIEWS: Record<View, SeriesDef[]> = {
  pnl: [
    { key: 'revenue', name: 'Tushum', color: 'var(--brand)' },
    { key: 'expenses', name: 'Xarajat', color: 'var(--warning)' },
    { key: 'netProfit', name: 'Sof foyda', color: 'var(--success)' },
  ],
  cash: [
    { key: 'cashIn', name: 'Kirim', color: 'var(--success)' },
    { key: 'cashOut', name: 'Chiqim', color: 'var(--danger)' },
  ],
};

const AXIS = { stroke: 'var(--fg-subtle)', fontSize: 11 };

function LineTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string; dataKey: string; payload?: LinePoint }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload as LinePoint | undefined;
  const net = row ? (row.cashIn ?? 0) - (row.cashOut ?? 0) : 0;
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-xl">
      <div className="mb-1.5 text-[11px] font-medium text-fg-muted">{row?.key ?? label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-6">
          <span className="flex items-center gap-1.5 text-fg-muted">
            <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="tabular font-medium text-fg">{money(p.value)}</span>
        </div>
      ))}
      {payload.some((p) => p.dataKey === 'cashIn') && (
        <div className="mt-1 flex items-center justify-between gap-6 border-t border-border pt-1">
          <span className="text-fg-muted">Sof oqim</span>
          <span className={cn('tabular font-semibold', net >= 0 ? 'text-success' : 'text-danger')}>{money(net)}</span>
        </div>
      )}
    </div>
  );
}

export function FinancialLineChart({
  initial,
  periodKey,
  from,
  to,
  height = 300,
}: {
  initial: { granularity: Granularity; points: LinePoint[] };
  periodKey: string;
  from?: string;
  to?: string;
  height?: number;
}) {
  const [series, setSeries] = useState(initial);
  const [view, setView] = useState<View>('pnl');
  const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);

  const load = useCallback(
    async (granularity: Granularity) => {
      setLoading(true);
      try {
        const res = await api.get<{ series: { granularity: Granularity; points: LinePoint[] } }>('/dashboard/series', {
          period: periodKey,
          from,
          to,
          granularity,
        });
        setSeries(res.series);
      } catch {
        // keep the previous series
      } finally {
        setLoading(false);
      }
    },
    [from, periodKey, to],
  );

  const toggle = (key: string) => setHidden((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const defs = VIEWS[view];
  const totals = useMemo(() => {
    const sum = (k: keyof LinePoint) => series.points.reduce((a, p) => a + (Number(p[k]) || 0), 0);
    return { revenue: sum('revenue'), expenses: sum('expenses'), netProfit: sum('netProfit'), cashIn: sum('cashIn'), cashOut: sum('cashOut') };
  }, [series.points]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <div className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5">
          {(['pnl', 'cash'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition', view === v ? 'bg-brand text-on-brand' : 'text-fg-muted hover:text-fg')}
            >
              {v === 'pnl' ? 'Foyda va zarar' : 'Pul oqimi'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-subtle" />}
          <div className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5">
            {GRANULARITY.map((g) => (
              <button
                key={g.id}
                onClick={() => void load(g.id)}
                disabled={loading}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition disabled:opacity-60',
                  series.granularity === g.id ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted hover:text-fg',
                )}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-4 text-xs">
        {defs.map((d) => {
          const off = hidden.includes(d.key);
          const value = d.key === 'revenue' ? totals.revenue : d.key === 'expenses' ? totals.expenses : d.key === 'netProfit' ? totals.netProfit : d.key === 'cashIn' ? totals.cashIn : totals.cashOut;
          return (
            <button
              key={d.key}
              onClick={() => toggle(d.key)}
              aria-pressed={!off}
              className={cn('flex items-center gap-1.5 rounded-md px-1.5 py-0.5 transition hover:bg-surface-2', off && 'opacity-40')}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: d.color }} />
              <span className="text-fg-muted">{d.name}</span>
              <span className="tabular font-semibold text-fg">{moneyShort(value)}</span>
            </button>
          );
        })}
      </div>

      <div className="px-2 pt-2 pb-3">
        {series.points.length === 0 ? (
          <div className="flex items-center justify-center text-xs text-fg-muted" style={{ height }}>
            Tanlangan davrda ma’lumot yo‘q
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={height}>
            <LineChart data={series.points} margin={{ top: 10, right: 14, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={18} />
              <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => moneyShort(v, false)} />
              <ReferenceLine y={0} stroke="var(--border-strong)" />
              <Tooltip content={<LineTooltip />} cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1 }} />
              {defs
                .filter((d) => !hidden.includes(d.key))
                .map((d) => (
                  <Line
                    key={d.key}
                    type="monotone"
                    dataKey={d.key}
                    name={d.name}
                    stroke={d.color}
                    strokeWidth={2}
                    dot={series.points.length <= 31 ? { r: 2.5, strokeWidth: 0, fill: d.color } : false}
                    activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
