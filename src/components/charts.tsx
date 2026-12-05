'use client';

/**
 * Recharts wrappers. All charts are responsive and themed through CSS variables.
 */
import { useId } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { moneyShort } from '@/lib/format';

const AXIS = { stroke: 'var(--fg-subtle)', fontSize: 11 };
const GRID = 'var(--border)';
const LEGEND = { fontSize: 12, color: 'var(--fg-muted)' } as React.CSSProperties;

function MoneyTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="popover rounded-xl px-3 py-2 text-xs">
      <div className="mb-1 text-[11px] font-medium text-fg-muted">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center justify-between gap-4 text-xs">
          <span className="flex items-center gap-1.5 text-fg-muted">
            <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="tabular font-medium text-fg">{moneyShort(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

export interface SeriesPoint {
  label: string;
  revenue: number;
  expenses: number;
  netProfit: number;
  cashIn?: number;
  cashOut?: number;
}

/** A vertical gradient for the bars: bright at the top, fading into the glass. */
function BarGradient({ id, color }: { id: string; color: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={color} stopOpacity={0.95} />
      <stop offset="100%" stopColor={color} stopOpacity={0.3} />
    </linearGradient>
  );
}

/** Revenue vs expenses bars with a net-profit line. */
export function RevenueExpenseChart({ data, height = 260 }: { data: SeriesPoint[]; height?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <BarGradient id={`${uid}-rev`} color="var(--chart-purple)" />
          <BarGradient id={`${uid}-exp`} color="var(--chart-pink)" />
        </defs>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => moneyShort(v, false)} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: 'var(--surface-2)' }} />
        <Legend wrapperStyle={LEGEND} />
        <Bar dataKey="revenue" name="Tushum" fill={`url(#${uid}-rev)`} radius={[6, 6, 0, 0]} maxBarSize={28} />
        <Bar dataKey="expenses" name="Xarajat" fill={`url(#${uid}-exp)`} radius={[6, 6, 0, 0]} maxBarSize={28} />
        <Line type="monotone" dataKey="netProfit" name="Sof foyda" stroke="var(--chart-cyan)" strokeWidth={2} dot={false} className="glow-cyan" activeDot={{ r: 4, stroke: 'var(--bg)', strokeWidth: 2 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Cash in / out per period. */
export function CashFlowChart({ data, height = 220 }: { data: SeriesPoint[]; height?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <BarGradient id={`${uid}-in`} color="var(--chart-cyan)" />
          <BarGradient id={`${uid}-out`} color="var(--chart-orange)" />
        </defs>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => moneyShort(v, false)} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: 'var(--surface-2)' }} />
        <Legend wrapperStyle={LEGEND} />
        <Bar dataKey="cashIn" name="Kirim" fill={`url(#${uid}-in)`} radius={[6, 6, 0, 0]} maxBarSize={24} />
        <Bar dataKey="cashOut" name="Chiqim" fill={`url(#${uid}-out)`} radius={[6, 6, 0, 0]} maxBarSize={24} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Projected cash balance line. */
export function ForecastChart({ data, height = 200 }: { data: Array<{ date: string; balance: number }>; height?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const flat = data.length > 0 && data.every((d) => d.balance === data[0].balance);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={`${uid}-fc`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--chart-purple)" stopOpacity={0.4} />
            <stop offset="95%" stopColor="var(--chart-purple)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={(v: string) => v.slice(5).replace('-', '.')} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => moneyShort(v, false)} />
        <Tooltip content={<MoneyTooltip />} />
        <Area type="monotone" dataKey="balance" name="Qoldiq" stroke="var(--chart-purple)" strokeWidth={2} fill={`url(#${uid}-fc)`} className={flat ? undefined : 'glow-purple'} activeDot={{ r: 4, stroke: 'var(--bg)', strokeWidth: 2 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

const DONUT_COLORS = ['var(--chart-purple)', 'var(--chart-cyan)', 'var(--chart-pink)', 'var(--chart-green)', 'var(--chart-orange)', 'var(--chart-blue)', '#a78bfa', '#2dd4bf', '#64748b'];

export function DonutChart({ data, height = 200 }: { data: Array<{ name: string; value: number }>; height?: number }) {
  if (!data.length) return <div className="flex h-40 items-center justify-center text-xs text-fg-muted">Ma’lumot yo‘q</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius="60%" outerRadius="88%" paddingAngle={2} stroke="none">
          {data.map((_, i) => (
            <Cell key={i} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={<MoneyTooltip />} />
      </PieChart>
    </ResponsiveContainer>
  );
}

/** Horizontal comparison bars (aging buckets, budgets, categories…). */
export function HorizontalBars({ data, height = 220, color = 'var(--chart-purple)' }: { data: Array<{ name: string; value: number; color?: string }>; height?: number; color?: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v, false)} />
        <YAxis type="category" dataKey="name" tick={{ ...AXIS, width: 120 }} width={130} tickLine={false} axisLine={false} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: 'var(--surface-2)' }} />
        <Bar dataKey="value" name="Summa" radius={[0, 6, 6, 0]} maxBarSize={22}>
          {data.map((d, i) => (
            <Cell key={i} fill={d.color ?? color} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
