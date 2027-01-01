import { useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { CHART_HOVER_BAND, EARNINGS_MONTH_SERIES, HoverBand, payloadMonthHasData } from "@/components/chart-hover";
import { barTooltipAnchor, type BarTipAnchor } from "@/lib/chart-tooltip-anchor";
import { STATUS_COLORS } from "@/lib/status-colors";
import { ZERO_PARTS, earningsMetrics, type EarningsMetrics } from "@/lib/earnings-metrics";
import { earningsWeekLabel, isDay } from "@/lib/earnings-week";
import {
  ACTUAL_NET_LABEL,
  ACTUAL_NET_SERIES,
  CHART_BAR_OPACITY,
  EARNINGS_BUCKETS,
  EXPENSES_SERIES,
  MONTH_BAR_SEGMENTS,
  OUTLOOK_SERIES,
  MONTH_LABELS,
  chartBarTopCents,
  chartScale,
  chartTopSegment,
  earningsChartRows,
  earningsChartVisibleRows,
  formatAxis,
  formatEarnings,
  formatNegative,
  type ChartBarSegmentId,
  type EarningsChartOutlook,
  type EarningsChartRow,
  type EarningsHub,
} from "@/lib/earnings-hub";

export type { EarningsChartOutlook };

const CHART_MARGIN = { top: 8, right: 4, bottom: 0, left: 0 } as const;
const Y_AXIS_WIDTH = 52;
/** Recharts' default X axis height. */
const X_AXIS_HEIGHT = 30;
/** Share of a month's width left empty on each side of its bar. */
const BAR_CATEGORY_GAP = 0.18;
const MAX_BAR_SIZE = 40;
/** Every segment of a month sits in this one stack, so a month is one bar. */
const MONTH_STACK = "month";
const BAR_RADIUS = 3;
/** Used until the tooltip has been drawn once and can be measured. */
const TIP_SIZE_GUESS = { width: 270, height: 380 } as const;
/** The tooltip is taller than the chart, so it may hang this far below it (over the legend) to stay level with a bar. */
const TIP_OVERFLOW_BELOW = 190;

/**
 * The square beside a bar series name (legend and hover overlay): always the series' solid color.
 * The overlay uses this for the four stacked bar colors: Actual Net green, Expenses red,
 * Upcoming yellow, and Overdue orange (Dolmar, Dec 26 2026: the orange square next to Overdue).
 */
export function seriesSwatchStyle(_id: string, color: string): CSSProperties {
  return { background: color };
}

const BAR_SWATCH = "h-2.5 w-2.5 shrink-0 rounded-[3px]";

type ChartHover = { isTooltipActive?: boolean; activeTooltipIndex?: number; activeCoordinate?: { x?: number } } | null;

type StackShapeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  payload?: EarningsChartRow;
  dataKey?: string | number;
};

/** Only the topmost non-zero segment of each bar gets rounded top corners. */
function StackedBarShape(props: unknown) {
  const { x = 0, y = 0, width = 0, height = 0, fill, payload, dataKey } = (props ?? {}) as StackShapeProps;
  if (width <= 0 || !payload) return <g />;
  const h = Math.abs(height);
  if (h <= 0) return <g />;
  const top = height < 0 ? y + height : y;
  const key = String(dataKey ?? "") as ChartBarSegmentId;
  const radius = chartTopSegment(payload) === key ? Math.min(BAR_RADIUS, width / 2, h) : 0;
  if (radius <= 0) return <rect x={x} y={top} width={width} height={h} fill={fill} fillOpacity={CHART_BAR_OPACITY} />;
  const path = `M${x},${top + h} L${x},${top + radius} Q${x},${top} ${x + radius},${top} L${x + width - radius},${top} Q${x + width},${top} ${x + width},${top + radius} L${x + width},${top + h} Z`;
  return <path d={path} fill={fill} fillOpacity={CHART_BAR_OPACITY} />;
}

/**
 * Monthly bars for the Earnings overview. Each month is ONE bar (Turo-style): Actual Net
 * (green), Expenses (red), Upcoming (yellow) and Overdue (orange) stack upward from $0.
 * The axis starts at $0 and never goes negative. Every bar is full color; the selected month
 * is marked only by the gray column behind it and its bold label. An all-zero month draws no
 * tooltip and no hover band. Clicking the bar or the label selects that month.
 * The tooltip appears at once beside the hovered bar (right, or left when there is no room),
 * never under the cursor, and jumps from month to month with no animation or transition.
 *
 * Week mode (Dec 16 2026): the same chart with a week for each bar. The rows are keyed by the week's Sunday
 * ("YYYY-MM-DD", label "Dec 13"), the tooltip names the seven days ("Dec 13 – Dec 19"), and `currentMonth`
 * is the Sunday of the week now running.
 */
export function EarningsChart({
  hub,
  outlook,
  expensesByMonth = null,
  metricsByMonth = null,
  selectedMonth = null,
  currentMonth = null,
  onSelectMonth,
  fixedSize = null,
}: {
  /** Draw at this exact size instead of filling the parent. For rendering the chart without a browser (tests, a still image). */
  fixedSize?: { width: number; height: number } | null;
  /** One entry per chart month, cents. Null for a month that did not load. Same source as the Expenses card. */
  expensesByMonth?: readonly (number | null)[] | null;
  /** One entry per chart month: the month through the shared formulas (lib/earnings-metrics.ts). The overlay prints these. */
  metricsByMonth?: readonly (EarningsMetrics | null)[] | null;
  hub: EarningsHub | null;
  outlook: EarningsChartOutlook;
  /** "YYYY-MM" (or a week's Sunday, "YYYY-MM-DD"), or null for All Months. */
  selectedMonth?: string | null;
  /** "YYYY-MM" of the month still running (a week's Sunday in Week mode). Its Actual Net is tagged "so far". */
  currentMonth?: string | null;
  onSelectMonth?: (month: string) => void;
}) {
  const allRows = useMemo(() => earningsChartRows({ hub, outlook, expensesByMonth, metricsByMonth }), [hub, outlook, expensesByMonth, metricsByMonth]);
  // Bars only for Jan through the selected month (or up to the selected week), unless All Months is selected;
  // later slots stay on the axis, empty, so each bar keeps its own column: earningsChartVisibleRows.
  const data = useMemo(() => earningsChartVisibleRows(allRows, selectedMonth), [allRows, selectedMonth]);
  const scale = chartScale(Math.max(0, ...data.map(chartBarTopCents)));
  const box = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<(BarTipAnchor & { index: number }) | null>(null);
  if (!hub) return <div className="h-[260px] rounded-lg bg-[#F7F7F8] sm:h-[300px]" aria-busy="true" />;
  const pick = (month: string) => onSelectMonth?.(month);
  const manyYears = data.length > 12 && !data.some((row) => isDay(row.key));
  // Anchor the tooltip to the hovered bar. It only changes when the pointer enters another month.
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
        maxBarSize: MAX_BAR_SIZE,
        topValue: chartBarTopCents(row),
        axisMin: 0,
        axisMax: scale.maxCents,
        tipWidth: tip.current?.offsetWidth || TIP_SIZE_GUESS.width,
        tipHeight: tip.current?.offsetHeight || TIP_SIZE_GUESS.height,
        overflowBelow: TIP_OVERFLOW_BELOW,
      }),
    });
  };
  const selected = selectedMonth && data.some((row) => row.key === selectedMonth) ? selectedMonth : null;
  const chart = (
    <BarChart data={data} margin={CHART_MARGIN} barCategoryGap={`${BAR_CATEGORY_GAP * 100}%`} {...(fixedSize ?? {})} onMouseMove={onHover} onMouseLeave={() => setAnchor(null)}>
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
      <ReferenceLine y={0} stroke="#C8C8CE" ifOverflow="extendDomain" />
      <ChartTooltip
        cursor={<HoverBand series={EARNINGS_MONTH_SERIES} />}
        content={<MonthTip side={anchor?.side ?? "right"} innerRef={tip} currentMonth={currentMonth} />}
        isAnimationActive={false}
        animationDuration={0}
        {...(anchor ? { position: { x: anchor.x, y: anchor.y } } : {})}
        allowEscapeViewBox={{ x: true, y: true }}
        wrapperStyle={{ transition: "none", animation: "none", zIndex: 20, pointerEvents: "none", visibility: anchor ? "visible" : "hidden" }}
      />
      {/* One stack, upward from $0: Actual Net, Expenses, Upcoming, Overdue. */}
      {MONTH_BAR_SEGMENTS.map((segment) => (
        <Bar key={segment.id} dataKey={segment.id} stackId={MONTH_STACK} fill={segment.color} fillOpacity={CHART_BAR_OPACITY} name={segment.label} isAnimationActive={false} shape={StackedBarShape} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)} />
      ))}
    </BarChart>
  );
  return (
    <div ref={box} className="h-[260px] w-full sm:h-[300px]" data-selected-month={selected ?? "all"} data-tip-side={anchor?.side ?? "none"} data-axis-min={0} data-stack="up">
      {fixedSize ? chart : <ResponsiveContainer width="100%" height="100%">{chart}</ResponsiveContainer>}
    </div>
  );
}

type BarClick = { payload?: { month?: string } };

function selectBar(bar: BarClick, onSelect: (month: string) => void) {
  const month = String(bar?.payload?.month ?? "");
  if (/^\d{4}-\d{2}$/.test(month) || isDay(month)) onSelect(month);
}

type MonthTickProps = { x?: number; y?: number; payload?: { value?: string } };



function MonthTick({ x = 0, y = 0, payload, selectedMonth, showYear, onSelect }: MonthTickProps & { selectedMonth: string | null; showYear: boolean; onSelect: (month: string) => void }) {
  const key = String(payload?.value ?? "");
  const week = isDay(key);
  const valid = week || /^\d{4}-\d{2}$/.test(key);
  const monthIndex = Number(key.slice(5, 7)) - 1;
  // A week bar is labeled by its Sunday: "Dec 13".
  const label = week ? `${MONTH_LABELS[monthIndex] ?? ""} ${Number(key.slice(8, 10))}` : MONTH_LABELS[monthIndex] ?? key;
  const selected = valid && key === selectedMonth;
  return (
    <g transform={`translate(${x},${y})`}>
      <text
        dy={showYear ? 11 : 14}
        textAnchor="middle"
        fill={selected ? "#111114" : "#55555E"}
        fontSize={showYear || week ? 10 : 11}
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
 * The hover overlay, read top to bottom as one sum: Collected, then non-zero revenue sub-lines
 * as muted indented plain text (no leftover Rent / Reservations / Incidentals swatches, and no
 * $0 clutter). Expenses keep the red bar swatch as one negative line. Actual Net is the biggest
 * number and carries the green bar swatch. Upcoming uses the yellow bar swatch. Overdue carries
 * the orange bar swatch, the same orange as its legend item and bar segment. Projected Net stays
 * at the bottom.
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
  const collectedLines = EARNINGS_BUCKETS.filter((b) => Number(row[b.id] || 0) !== 0);
  const weekKey = isDay(row.month) ? String(row.month) : null;
  const month = weekKey ?? (/^\d{4}-\d{2}$/.test(String(row.month ?? "")) ? String(row.month) : null);
  const shownYear = month ? month.slice(0, 4) : year ?? "";
  // Every figure below is the month's earnings-metrics result, carried on the chart row. A row
  // without them (an older caller) is run through the same formulas here.
  const fallback = earningsMetrics({ ...ZERO_PARTS, collectedCents: Number(row.total) || 0, companyCents: Math.abs(Number(row.tipExpenses ?? row.expenses) || 0), upcomingCents: Number(row.upcoming) || 0, overdueCents: Number(row.overdue) || 0 });
  const figure = (key: string, value: number) => (typeof row[key] === "number" ? Number(row[key]) : value);
  const collected = figure("tipRevenue", fallback.revenueCents);
  const expenses = figure("tipExpenses", fallback.expensesCents);
  // earningsMetrics: actualNetCents = revenueCents - expensesCents, so Collected minus Expenses is this figure.
  const actualNet = figure("tipActualNet", fallback.actualNetCents);
  const projectedNet = figure("tipProjectedNet", fallback.projectedNetCents);
  const outlook = OUTLOOK_SERIES.filter((o) => Number(row[o.id] || 0) !== 0);
  const soFar = !!month && month === currentMonth;
  const loss = STATUS_COLORS.red;
  return (
    <div ref={innerRef} className="w-max min-w-[210px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" style={side === "left" ? { transform: "translateX(-100%)" } : undefined} data-testid="earnings-hub-tip" data-side={side}>
      <div className="text-[11px] tracking-[0.08em] text-white/60">{(weekKey ? earningsWeekLabel(weekKey) : String(row.label)).toUpperCase()} {shownYear}</div>
      <div className="mt-1 flex items-baseline justify-between gap-4" data-testid="earnings-hub-tip-collected">
        <span className="text-[11px] font-medium tracking-[0.04em] text-white/70">Collected</span>
        <b className="text-[15px] tabular-nums">{formatEarnings(collected)}</b>
      </div>
      {collectedLines.length ? (
        <div className="mt-1 space-y-0.5 pl-2 text-[11.5px] text-white/55" data-testid="earnings-hub-tip-collected-lines">
          {collectedLines.map((b) => (
            <div key={b.id} className="flex justify-between gap-4" data-testid={`earnings-hub-tip-${b.id}`}><span>{b.label}</span><b className="tabular-nums font-medium">{formatEarnings(Number(row[b.id]))}</b></div>
          ))}
        </div>
      ) : null}
      {/* Expenses: the red segment stacked on Actual Net, taken off what was collected. */}
      <div className="mt-2 flex justify-between gap-4 border-t border-white/15 pt-2" data-testid="earnings-hub-tip-expenses"><span className="flex items-center gap-2"><span className={BAR_SWATCH} style={seriesSwatchStyle(EXPENSES_SERIES.id, EXPENSES_SERIES.color)} data-swatch="expenses" />{EXPENSES_SERIES.label}</span><b className="tabular-nums" style={{ color: EXPENSES_SERIES.color }}>{formatNegative(expenses)}</b></div>
      {/* Actual Net: Collected minus Expenses, the biggest number, tied to the green bar. */}
      <div className="mt-2 border-t border-white/25 pt-2" data-testid="earnings-hub-tip-actual-net">
        <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.04em] text-white/70">
          <span className={BAR_SWATCH} style={seriesSwatchStyle(ACTUAL_NET_SERIES.id, ACTUAL_NET_SERIES.color)} data-swatch="actualNetBar" />
          <span data-testid={soFar ? "earnings-hub-tip-so-far" : undefined}>{soFar ? `${ACTUAL_NET_LABEL} (So Far)` : ACTUAL_NET_LABEL}</span>
        </div>
        <div className="text-[22px] font-bold leading-7 tabular-nums" style={actualNet < 0 ? { color: loss } : undefined}>{actualNet < 0 ? formatNegative(actualNet) : formatEarnings(actualNet)}</div>
      </div>
      {outlook.length ? (
        <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2 text-[11.5px] text-white/60" data-testid="earnings-hub-tip-outlook">
          {outlook.map((o) => (
            <div key={o.id} className="flex justify-between gap-4" data-testid={`earnings-hub-tip-${o.id}`}>
              <span className="flex items-center gap-2">
                <span className={BAR_SWATCH} style={seriesSwatchStyle(o.id, o.color)} data-swatch={o.id} />
                {o.label}
              </span>
              <b className="tabular-nums">{formatEarnings(Number(row[o.id] || 0))}</b>
            </div>
          ))}
        </div>
      ) : null}
      <div className="mt-2 flex justify-between gap-4 border-t border-white/15 pt-2 text-[12px]" data-testid="earnings-hub-tip-projected-net">
        <span className="text-white/70">Projected Net</span>
        <b className="tabular-nums" style={projectedNet < 0 ? { color: loss } : undefined}>{projectedNet < 0 ? formatNegative(projectedNet) : formatEarnings(projectedNet)}</b>
      </div>
    </div>
  );
}
