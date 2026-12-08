import { useMemo, useRef, useState, type Ref } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { CHART_HOVER_BAND, EARNINGS_MONTH_SERIES, HoverBand, payloadMonthHasData } from "@/components/chart-hover";
import { barTooltipAnchor, type BarTipAnchor } from "@/lib/chart-tooltip-anchor";
import { STATUS_COLORS } from "@/lib/status-colors";
import { ZERO_PARTS, earningsMetrics, type EarningsMetrics } from "@/lib/earnings-metrics";
import {
  ACTUAL_NET_LABEL,
  CHART_BAR_OPACITY,
  EARNINGS_BUCKETS,
  EXPENSES_SERIES,
  MONTH_LABELS,
  OUTLOOK_SERIES,
  PROJECTED_NET_HELP,
  PROJECTED_NET_HELP_AHEAD,
  PROJECTED_NET_LABEL,
  PROJECTED_EXPENSES_LABEL,
  PROJECTED_REVENUE_LABEL,
  chartScale,
  formatAxis,
  formatEarnings,
  formatNegative,
  type EarningsBucket,
  type EarningsHub,
} from "@/lib/earnings-hub";

const STACK: readonly EarningsBucket[] = ["rent", "reservation", "reimbursements", "other"];

export type EarningsChartOutlook = {
  upcomingByMonth: readonly number[];
  overdueByMonth: readonly number[];
} | null;

const CHART_MARGIN = { top: 8, right: 4, bottom: 0, left: 0 } as const;
const Y_AXIS_WIDTH = 44;
/** Recharts' default X axis height. */
const X_AXIS_HEIGHT = 30;
/** Share of a month's width left empty on each side of its two bars. */
const BAR_CATEGORY_GAP = 0.18;
/** Space between a month's revenue stack and its Expenses bar. */
const BAR_GAP = 3;
const MAX_BAR_SIZE = 40;
/** Used until the tooltip has been drawn once and can be measured. */
const TIP_SIZE_GUESS = { width: 270, height: 380 } as const;
/** The tooltip is taller than the chart, so it may hang this far below it (over the legend) to stay level with a bar. */
const TIP_OVERFLOW_BELOW = 190;

type ChartHover = { isTooltipActive?: boolean; activeTooltipIndex?: number; activeCoordinate?: { x?: number } } | null;

/**
 * Monthly bars for the Earnings overview (Dolmar, Dec 8 2026). Each month is a pair that starts at
 * $0: the revenue stack (Rent, Reservations, Incidentals, Other, then Upcoming and Overdue) and,
 * beside it, one red Expenses bar. The axis never goes below $0. Every bar is full color; the
 * selected month is marked only by the gray column behind it and its bold label. An all-zero
 * month draws no tooltip and no hover band. Clicking either bar or the label selects that month.
 * The tooltip appears at once beside the hovered pair (right, or left when there is no room),
 * never under the cursor, and jumps from month to month with no animation or transition.
 */
export function EarningsChart({
  hub,
  outlook,
  expensesByMonth = null,
  metricsByMonth = null,
  selectedMonth = null,
  currentMonth = null,
  onSelectMonth,
}: {
  /** One entry per chart month, cents. Null for a month that did not load. Same source as the Expenses card. */
  expensesByMonth?: readonly (number | null)[] | null;
  /** One entry per chart month: the month through the shared formulas (lib/earnings-metrics.ts). The overlay prints these. */
  metricsByMonth?: readonly (EarningsMetrics | null)[] | null;
  hub: EarningsHub | null;
  outlook: EarningsChartOutlook;
  /** "YYYY-MM", or null for All Months. */
  selectedMonth?: string | null;
  /** "YYYY-MM" of the month still running. Its Actual Net is tagged "so far". */
  currentMonth?: string | null;
  onSelectMonth?: (month: string) => void;
}) {
  const data = useMemo(() => (hub?.months ?? []).map((m, i) => ({
    ...tipFields(metricsByMonth?.[i] ?? earningsMetrics({
      // No statement for this month: the same formulas over what the chart itself holds.
      ...ZERO_PARTS,
      collectedCents: m.totalCents,
      companyCents: Math.max(0, expensesByMonth?.[i] ?? 0),
      upcomingCents: outlook?.upcomingByMonth[i] ?? 0,
      overdueCents: outlook?.overdueByMonth[i] ?? 0,
    })),
    key: m.month,
    label: m.label,
    month: m.month,
    total: m.totalCents,
    rent: m.buckets.rent,
    reservation: m.buckets.reservation,
    reimbursements: m.buckets.reimbursements,
    other: m.buckets.other,
    upcoming: outlook?.upcomingByMonth[i] ?? 0,
    overdue: outlook?.overdueByMonth[i] ?? 0,
    expenses: Math.max(0, expensesByMonth?.[i] ?? 0),
  })), [hub, outlook, expensesByMonth, metricsByMonth]);
  const scale = chartScale(Math.max(0, ...data.map((d) => Math.max(d.total + d.upcoming + d.overdue, d.expenses))));
  const box = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<(BarTipAnchor & { index: number }) | null>(null);
  if (!hub) return <div className="h-[260px] rounded-lg bg-[#F7F7F8] sm:h-[300px]" aria-busy="true" />;
  const pick = (month: string) => onSelectMonth?.(month);
  const manyYears = data.length > 12;
  // Anchor the tooltip to the hovered pair of bars. It only changes when the pointer enters another month.
  const onHover = (state: ChartHover) => {
    const index = state?.activeTooltipIndex;
    const centerX = state?.activeCoordinate?.x;
    const row = index == null ? undefined : data[index];
    const el = box.current;
    if (!state?.isTooltipActive || index == null || centerX == null || !row || !el) {
      if (anchor) setAnchor(null);
      return;
    }
    if (anchor?.index === index) return;
    setAnchor({
      index,
      ...barTooltipAnchor({
        centerX,
        chartWidth: el.clientWidth,
        chartHeight: el.clientHeight,
        plotLeft: CHART_MARGIN.left + Y_AXIS_WIDTH,
        plotRight: CHART_MARGIN.right,
        plotTop: CHART_MARGIN.top,
        plotBottom: CHART_MARGIN.bottom + X_AXIS_HEIGHT,
        categories: data.length,
        categoryGap: BAR_CATEGORY_GAP,
        // The pair: both bars and the space between them.
        maxBarSize: MAX_BAR_SIZE * 2 + BAR_GAP,
        topValue: Math.max(row.total + row.upcoming + row.overdue, row.expenses),
        axisMin: 0,
        axisMax: scale.maxCents,
        tipWidth: tip.current?.offsetWidth || TIP_SIZE_GUESS.width,
        tipHeight: tip.current?.offsetHeight || TIP_SIZE_GUESS.height,
        overflowBelow: TIP_OVERFLOW_BELOW,
      }),
    });
  };
  const selected = selectedMonth && data.some((row) => row.key === selectedMonth) ? selectedMonth : null;
  return (
    <div ref={box} className="h-[260px] w-full sm:h-[300px]" data-selected-month={selected ?? "all"} data-tip-side={anchor?.side ?? "none"} data-axis-min="0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={CHART_MARGIN} barCategoryGap={`${BAR_CATEGORY_GAP * 100}%`} barGap={BAR_GAP} onMouseMove={onHover} onMouseLeave={() => setAnchor(null)}>
          <CartesianGrid vertical={false} stroke="#EDEDF0" />
          <XAxis
            dataKey="key"
            interval={0}
            height={X_AXIS_HEIGHT}
            tickLine={false}
            axisLine={{ stroke: "#EDEDF0" }}
            tick={(props: MonthTickProps) => <MonthTick {...props} selectedMonth={selected} showYear={manyYears} onSelect={pick} />}
          />
          <YAxis
            width={Y_AXIS_WIDTH}
            domain={[0, scale.maxCents]}
            ticks={scale.ticks}
            tickFormatter={formatAxis}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10.5, fill: "#8A8A93" }}
          />
          {/* The selected month: the same gray column the hover band uses, behind the bars. */}
          {selected ? <ReferenceArea x1={selected} x2={selected} fill={CHART_HOVER_BAND} fillOpacity={1} stroke="none" ifOverflow="hidden" data-testid="earnings-chart-selected" /> : null}
          <ChartTooltip
            cursor={<HoverBand series={EARNINGS_MONTH_SERIES} />}
            content={<MonthTip side={anchor?.side ?? "right"} innerRef={tip} currentMonth={currentMonth} />}
            isAnimationActive={false}
            animationDuration={0}
            {...(anchor ? { position: { x: anchor.x, y: anchor.y } } : {})}
            allowEscapeViewBox={{ x: true, y: true }}
            wrapperStyle={{ transition: "none", animation: "none", zIndex: 20, pointerEvents: "none", visibility: anchor ? "visible" : "hidden" }}
          />
          {STACK.map((id) => {
            const bucket = EARNINGS_BUCKETS.find((b) => b.id === id)!;
            return <Bar key={id} dataKey={id} stackId="earned" fill={bucket.color} fillOpacity={CHART_BAR_OPACITY} name={bucket.label} isAnimationActive={false} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)} />;
          })}
          {OUTLOOK_SERIES.map((o, seriesIndex) => (
            <Bar key={o.id} dataKey={o.id} stackId="earned" fill={o.color} fillOpacity={CHART_BAR_OPACITY} name={o.label} isAnimationActive={false} radius={seriesIndex === OUTLOOK_SERIES.length - 1 ? [3, 3, 0, 0] : 0} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)} />
          ))}
          {/* Expenses: its own bar beside the revenue stack, from $0 up. */}
          <Bar dataKey="expenses" stackId="spent" fill={EXPENSES_SERIES.color} fillOpacity={CHART_BAR_OPACITY} name={EXPENSES_SERIES.label} isAnimationActive={false} radius={[3, 3, 0, 0]} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The overlay's figures on a chart row. Plain numbers, because a chart row is a flat record. */
function tipFields(metrics: EarningsMetrics) {
  return {
    tipRevenue: metrics.revenueCents,
    tipExpenses: metrics.expensesCents,
    tipActualNet: metrics.actualNetCents,
    tipProjectedRevenue: metrics.projectedRevenueCents,
    tipProjectedExpenses: metrics.projectedExpensesCents,
    tipProjectedNet: metrics.projectedNetCents,
  };
}

type BarClick = { payload?: { month?: string } };

function selectBar(bar: BarClick, onSelect: (month: string) => void) {
  const month = String(bar?.payload?.month ?? "");
  if (/^\d{4}-\d{2}$/.test(month)) onSelect(month);
}

type MonthTickProps = { x?: number; y?: number; payload?: { value?: string } };



function MonthTick({ x = 0, y = 0, payload, selectedMonth, showYear, onSelect }: MonthTickProps & { selectedMonth: string | null; showYear: boolean; onSelect: (month: string) => void }) {
  const key = String(payload?.value ?? "");
  const valid = /^\d{4}-\d{2}$/.test(key);
  const monthIndex = Number(key.slice(5, 7)) - 1;
  const label = MONTH_LABELS[monthIndex] ?? key;
  const selected = valid && key === selectedMonth;
  return (
    <g transform={`translate(${x},${y})`}>
      <text
        dy={showYear ? 11 : 14}
        textAnchor="middle"
        fill={selected ? "#111114" : "#55555E"}
        fontSize={showYear ? 10 : 11}
        fontWeight={selected ? 700 : 400}
        style={{ cursor: "pointer" }}
        onClick={() => { if (valid) onSelect(key); }}
      >
        {label}
      </text>
      {/* All Years: each January carries its year under the month. */}
      {showYear && monthIndex === 0 ? <text dy={23} textAnchor="middle" fill="#8A8A93" fontSize={9.5}>{key.slice(0, 4)}</text> : null}
    </g>
  );
}

/**
 * The hover overlay, read top to bottom like a statement: Collected and its lines, the month's
 * Actual Net, what is Not Included, then Projected Revenue, Expenses as a negative, and the big
 * Projected Net.
 */
export function MonthTip({ active, payload, year, side = "right", innerRef, currentMonth = null }: {
  active?: boolean;
  payload?: { payload: Record<string, number | string> }[];
  /** Used only when the row does not carry its own YYYY-MM. */
  year?: number;
  /** Which side of the bar it sits on. A left-side tooltip ends at its anchor instead of starting there. */
  side?: "left" | "right";
  innerRef?: Ref<HTMLDivElement>;
  /** "YYYY-MM" of the month still running: its Actual Net is tagged "so far". */
  currentMonth?: string | null;
}) {
  if (!active || !payloadMonthHasData(payload, EARNINGS_MONTH_SERIES)) return null;
  const row = payload![0]!.payload;
  const rows = EARNINGS_BUCKETS.filter((b) => b.id !== "other" || Number(row.other) !== 0);
  const month = /^\d{4}-\d{2}$/.test(String(row.month ?? "")) ? String(row.month) : null;
  const shownYear = month ? month.slice(0, 4) : year ?? "";
  // Every figure below is the month's earnings-metrics result, carried on the chart row. A row
  // without them (an older caller) is run through the same formulas here.
  const fallback = earningsMetrics({ ...ZERO_PARTS, collectedCents: Number(row.total) || 0, companyCents: Math.abs(Number(row.expenses) || 0), upcomingCents: Number(row.upcoming) || 0, overdueCents: Number(row.overdue) || 0 });
  const figure = (key: string, value: number) => (typeof row[key] === "number" ? Number(row[key]) : value);
  const collected = figure("tipRevenue", fallback.revenueCents);
  const expenses = figure("tipExpenses", fallback.expensesCents);
  const projected = figure("tipProjectedRevenue", fallback.projectedRevenueCents);
  const projectedExpenses = figure("tipProjectedExpenses", fallback.projectedExpensesCents);
  const projectedNet = figure("tipProjectedNet", fallback.projectedNetCents);
  const actualNet = figure("tipActualNet", fallback.actualNetCents);
  const soFar = !!month && month === currentMonth;
  const loss = STATUS_COLORS.red;
  return (
    <div ref={innerRef} className="w-max min-w-[210px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" style={side === "left" ? { transform: "translateX(-100%)" } : undefined} data-testid="earnings-hub-tip" data-side={side}>
      <div className="text-[11px] tracking-[0.08em] text-white/60">{String(row.label).toUpperCase()} {shownYear}</div>
      <div className="mt-1 text-[11px] font-medium tracking-[0.04em] text-white/70">Collected</div>
      <div className="mb-2 text-[20px] font-bold tabular-nums">{formatEarnings(collected)}</div>
      {rows.map((b) => (
        <div key={b.id} className="flex justify-between gap-4"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: b.color }} />{b.label}</span><b className="tabular-nums">{formatEarnings(Number(row[b.id]))}</b></div>
      ))}
      {/* Actual Net: Collected minus Expenses, directly under what was collected. */}
      <div className="mt-1.5 flex items-baseline justify-between gap-4 text-[11.5px] text-white/70" data-testid="earnings-hub-tip-actual-net">
        <span className="flex items-baseline gap-1.5">
          {ACTUAL_NET_LABEL}
          {soFar ? <span className="text-[11px] font-medium text-white/45" data-testid="earnings-hub-tip-so-far">so far</span> : null}
        </span>
        <b className="tabular-nums" style={actualNet < 0 ? { color: loss } : undefined}>{actualNet < 0 ? formatNegative(actualNet) : formatEarnings(actualNet)}</b>
      </div>
      <div className="mt-2 border-t border-white/15 pt-2">
        <div className="mb-1 text-[11px] text-white/50">Not Included</div>
        {OUTLOOK_SERIES.map((o) => (
          <div key={o.id} className="flex justify-between gap-4 text-white/70"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: o.color }} />{o.label}</span><b className="tabular-nums">{formatEarnings(Number(row[o.id] || 0))}</b></div>
        ))}
      </div>
      <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2" data-testid="earnings-hub-tip-statement">
        <div className="flex justify-between gap-4" data-testid="earnings-hub-tip-projected"><span>{PROJECTED_REVENUE_LABEL}</span><b className="tabular-nums">{formatEarnings(projected)}</b></div>
        <div className="flex justify-between gap-4" data-testid="earnings-hub-tip-expenses"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: EXPENSES_SERIES.color }} />{EXPENSES_SERIES.label}</span><b className="tabular-nums" style={{ color: EXPENSES_SERIES.color }}>{formatNegative(expenses)}</b></div>
        {/* Shown only when fixed costs for the rest of the month are still ahead: Expenses so far plus those. */}
        {projectedExpenses !== expenses ? (
          <div className="flex justify-between gap-4" data-testid="earnings-hub-tip-projected-expenses"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border" style={{ borderColor: EXPENSES_SERIES.color }} />{PROJECTED_EXPENSES_LABEL}</span><b className="tabular-nums" style={{ color: EXPENSES_SERIES.color }}>{formatNegative(projectedExpenses)}</b></div>
        ) : null}
      </div>
      <div className="mt-2 border-t border-white/25 pt-2" data-testid="earnings-hub-tip-projected-net">
        <div className="text-[11px] font-medium tracking-[0.04em] text-white/70">{PROJECTED_NET_LABEL}</div>
        <div className="text-[20px] font-bold tabular-nums" style={projectedNet < 0 ? { color: loss } : undefined}>{projectedNet < 0 ? formatNegative(projectedNet) : formatEarnings(projectedNet)}</div>
        <div className="text-[11px] text-white/50">{projectedExpenses !== expenses ? PROJECTED_NET_HELP_AHEAD : PROJECTED_NET_HELP}</div>
      </div>
    </div>
  );
}
