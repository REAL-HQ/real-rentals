import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { EARNINGS_MONTH_SERIES, HoverBand, payloadMonthHasData } from "@/components/chart-hover";
import {
  EARNINGS_BUCKETS,
  OUTLOOK_SERIES,
  chartScale,
  formatAxis,
  formatEarnings,
  type EarningsBucket,
  type EarningsHub,
} from "@/lib/earnings-hub";

const STACK: readonly EarningsBucket[] = ["rent", "reservation", "reimbursements", "other"];

export type EarningsChartOutlook = {
  upcomingByMonth: readonly number[];
  overdueByMonth: readonly number[];
} | null;

/**
 * Monthly stacked bars for the Earnings overview. An all-zero month (every
 * series 0 or null, including Upcoming and Overdue) draws no tooltip and no
 * hover band. Any other month keeps the black tooltip and the gray band.
 */
export function EarningsChart({ hub, year, outlook }: { hub: EarningsHub | null; year: number; outlook: EarningsChartOutlook }) {
  const data = useMemo(() => (hub?.months ?? []).map((m, i) => ({
    label: m.label,
    month: m.month,
    total: m.totalCents,
    rent: m.buckets.rent,
    reservation: m.buckets.reservation,
    reimbursements: m.buckets.reimbursements,
    other: m.buckets.other,
    upcoming: outlook?.upcomingByMonth[i] ?? 0,
    overdue: outlook?.overdueByMonth[i] ?? 0,
  })), [hub, outlook]);
  const max = Math.max(0, ...data.map((d) => d.total + d.upcoming + d.overdue));
  const scale = chartScale(max);
  if (!hub) return <div className="h-[260px] rounded-lg bg-[#F7F7F8] sm:h-[300px]" aria-busy="true" />;
  return (
    <div className="h-[260px] w-full sm:h-[300px]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke="#EDEDF0" />
          <XAxis dataKey="label" interval={0} tickLine={false} axisLine={{ stroke: "#EDEDF0" }} tick={{ fontSize: 11, fill: "#55555E" }} />
          <YAxis
            width={44}
            domain={[0, scale.maxCents]}
            ticks={scale.ticks}
            tickFormatter={formatAxis}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10.5, fill: "#8A8A93" }}
          />
          <ChartTooltip cursor={<HoverBand series={EARNINGS_MONTH_SERIES} />} content={<MonthTip year={year} />} />
          {STACK.map((id) => {
            const bucket = EARNINGS_BUCKETS.find((b) => b.id === id)!;
            return <Bar key={id} dataKey={id} stackId="earned" fill={bucket.color} name={bucket.label} isAnimationActive={false} maxBarSize={56} />;
          })}
          {OUTLOOK_SERIES.map((o, i) => (
            <Bar key={o.id} dataKey={o.id} stackId="earned" fill={o.color} name={o.label} isAnimationActive={false} radius={i === OUTLOOK_SERIES.length - 1 ? [3, 3, 0, 0] : 0} maxBarSize={56} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function MonthTip({ active, payload, year }: { active?: boolean; payload?: { payload: Record<string, number | string> }[]; year: number }) {
  if (!active || !payloadMonthHasData(payload, EARNINGS_MONTH_SERIES)) return null;
  const row = payload![0]!.payload;
  const rows = EARNINGS_BUCKETS.filter((b) => b.id !== "other" || Number(row.other) !== 0);
  return (
    <div className="min-w-[190px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" data-testid="earnings-hub-tip">
      <div className="text-[11px] tracking-[0.08em] text-white/60">{String(row.label).toUpperCase()} {year}</div>
      <div className="mb-2 mt-0.5 text-[20px] font-bold tabular-nums">{formatEarnings(Number(row.total))}</div>
      {rows.map((b) => (
        <div key={b.id} className="flex justify-between gap-4"><span>{b.label}</span><b className="tabular-nums">{formatEarnings(Number(row[b.id]))}</b></div>
      ))}
      {OUTLOOK_SERIES.filter((o) => Number(row[o.id]) > 0).map((o) => (
        <div key={o.id} className="flex justify-between gap-4 text-white/70"><span>{o.label}</span><b className="tabular-nums">{formatEarnings(Number(row[o.id]))}</b></div>
      ))}
    </div>
  );
}
