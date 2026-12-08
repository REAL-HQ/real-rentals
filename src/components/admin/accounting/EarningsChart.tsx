import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { EARNINGS_MONTH_SERIES, HoverBand, payloadMonthHasData } from "@/components/chart-hover";
import {
  EARNINGS_BUCKETS,
  EXPENSES_SERIES,
  MONTH_LABELS,
  OUTLOOK_SERIES,
  PROJECTED_REVENUE_HELP,
  PROJECTED_REVENUE_LABEL,
  chartBarOpacity,
  chartScaleSigned,
  projectedRevenueCents,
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
 * A selected month stays solid and the other bars dim. Fills stay flat.
 * Clicking a bar selects that month. Clicking it again clears the selection.
 */
export function EarningsChart({
  hub,
  year,
  outlook,
  expensesByMonth = null,
  selectedMonth = null,
  onSelectMonth,
}: {
  /** Jan through Dec, cents. Null for a month that did not load. Same source as the Expenses card. */
  expensesByMonth?: readonly (number | null)[] | null;
  hub: EarningsHub | null;
  year: number;
  outlook: EarningsChartOutlook;
  /** 1 through 12, or null for All Months. */
  selectedMonth?: number | null;
  onSelectMonth?: (month: number) => void;
}) {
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
    // Positive for the overlay; the bar uses the negative so it sits below $0.
    expenses: Math.max(0, expensesByMonth?.[i] ?? 0),
    expensesNeg: -Math.max(0, expensesByMonth?.[i] ?? 0),
  })), [hub, outlook, expensesByMonth]);
  const max = Math.max(0, ...data.map((d) => d.total + d.upcoming + d.overdue));
  const scale = chartScaleSigned(max, Math.max(0, ...data.map((d) => d.expenses)));
  if (!hub) return <div className="h-[260px] rounded-lg bg-[#F7F7F8] sm:h-[300px]" aria-busy="true" />;
  const pick = (month: number) => onSelectMonth?.(month);
  return (
    <div className="h-[260px] w-full sm:h-[300px]" data-selected-month={selectedMonth ?? "all"}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} stackOffset="sign" margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke="#EDEDF0" />
          <XAxis
            dataKey="label"
            interval={0}
            tickLine={false}
            axisLine={{ stroke: "#EDEDF0" }}
            tick={(props: MonthTickProps) => <MonthTick {...props} selectedMonth={selectedMonth} onSelect={pick} />}
          />
          <YAxis
            width={44}
            domain={[scale.minCents, scale.maxCents]}
            ticks={scale.ticks}
            tickFormatter={formatAxis}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10.5, fill: "#8A8A93" }}
          />
          <ChartTooltip cursor={<HoverBand series={EARNINGS_MONTH_SERIES} />} content={<MonthTip year={year} />} />
          {scale.minCents < 0 ? <ReferenceLine y={0} stroke="#B4B4BC" strokeWidth={1} /> : null}
          {STACK.map((id) => {
            const bucket = EARNINGS_BUCKETS.find((b) => b.id === id)!;
            return (
              <Bar key={id} dataKey={id} stackId="earned" fill={bucket.color} name={bucket.label} isAnimationActive={false} maxBarSize={56} cursor="pointer" onClick={(bar) => selectBar(bar, pick)}>
                {data.map((row, index) => (
                  <Cell key={`${id}-${row.month}`} fill={bucket.color} fillOpacity={chartBarOpacity(selectedMonth, index + 1)} />
                ))}
              </Bar>
            );
          })}
          {OUTLOOK_SERIES.map((o, seriesIndex) => (
            <Bar key={o.id} dataKey={o.id} stackId="earned" fill={o.color} name={o.label} isAnimationActive={false} radius={seriesIndex === OUTLOOK_SERIES.length - 1 ? [3, 3, 0, 0] : 0} maxBarSize={56} cursor="pointer" onClick={(bar) => selectBar(bar, pick)}>
              {data.map((row, index) => (
                <Cell key={`${o.id}-${row.month}`} fill={o.color} fillOpacity={chartBarOpacity(selectedMonth, index + 1)} />
              ))}
            </Bar>
          ))}
          <Bar dataKey="expensesNeg" stackId="earned" fill={EXPENSES_SERIES.color} name={EXPENSES_SERIES.label} isAnimationActive={false} radius={[0, 0, 3, 3]} maxBarSize={56} cursor="pointer" onClick={(bar) => selectBar(bar, pick)}>
            {data.map((row, index) => (
              <Cell key={`expenses-${row.month}`} fill={EXPENSES_SERIES.color} fillOpacity={chartBarOpacity(selectedMonth, index + 1)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type BarClick = { payload?: { month?: string } };

function selectBar(bar: BarClick, onSelect: (month: number) => void) {
  const month = Number(String(bar?.payload?.month ?? "").slice(5, 7));
  if (month >= 1 && month <= 12) onSelect(month);
}

type MonthTickProps = { x?: number; y?: number; payload?: { value?: string } };

function MonthTick({ x = 0, y = 0, payload, selectedMonth, onSelect }: MonthTickProps & { selectedMonth: number | null; onSelect: (month: number) => void }) {
  const label = String(payload?.value ?? "");
  const month = MONTH_LABELS.indexOf(label as (typeof MONTH_LABELS)[number]) + 1;
  const selected = month > 0 && month === selectedMonth;
  return (
    <g transform={`translate(${x},${y})`}>
      <text
        dy={14}
        textAnchor="middle"
        fill={selected ? "#111114" : "#55555E"}
        fontSize={11}
        fontWeight={selected ? 700 : 400}
        style={{ cursor: "pointer" }}
        onClick={() => { if (month > 0) onSelect(month); }}
      >
        {label}
      </text>
    </g>
  );
}

export function MonthTip({ active, payload, year }: { active?: boolean; payload?: { payload: Record<string, number | string> }[]; year: number }) {
  if (!active || !payloadMonthHasData(payload, EARNINGS_MONTH_SERIES)) return null;
  const row = payload![0]!.payload;
  const rows = EARNINGS_BUCKETS.filter((b) => b.id !== "other" || Number(row.other) !== 0);
  const projected = projectedRevenueCents({ collectedCents: Number(row.total) || 0, upcomingCents: Number(row.upcoming) || 0, overdueCents: Number(row.overdue) || 0 });
  return (
    <div className="min-w-[190px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" data-testid="earnings-hub-tip">
      <div className="text-[11px] tracking-[0.08em] text-white/60">{String(row.label).toUpperCase()} {year}</div>
      <div className="mt-1 text-[11px] font-medium tracking-[0.04em] text-white/70">Collected</div>
      <div className="mb-2 text-[20px] font-bold tabular-nums">{formatEarnings(Number(row.total))}</div>
      {rows.map((b) => (
        <div key={b.id} className="flex justify-between gap-4"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: b.color }} />{b.label}</span><b className="tabular-nums">{formatEarnings(Number(row[b.id]))}</b></div>
      ))}
      <div className="mt-2 border-t border-white/15 pt-2">
        <div className="mb-1 text-[11px] text-white/50">Not Included</div>
        {OUTLOOK_SERIES.map((o) => (
          <div key={o.id} className="flex justify-between gap-4 text-white/70"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: o.color }} />{o.label}</span><b className="tabular-nums">{formatEarnings(Number(row[o.id] || 0))}</b></div>
        ))}
      </div>
      <div className="mt-2 border-t border-white/15 pt-2" data-testid="earnings-hub-tip-projected">
        <div className="text-[11px] font-medium tracking-[0.04em] text-white/70">{PROJECTED_REVENUE_LABEL}</div>
        <div className="text-[20px] font-bold tabular-nums">{formatEarnings(projected)}</div>
        <div className="text-[11px] text-white/50">{PROJECTED_REVENUE_HELP}</div>
      </div>
      <div className="mt-2 border-t border-white/15 pt-2" data-testid="earnings-hub-tip-expenses">
        <div className="flex justify-between gap-4"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: EXPENSES_SERIES.color }} />{EXPENSES_SERIES.label}</span><b className="tabular-nums" style={{ color: EXPENSES_SERIES.color }}>{formatEarnings(Math.abs(Number(row.expenses) || 0))}</b></div>
      </div>
    </div>
  );
}
