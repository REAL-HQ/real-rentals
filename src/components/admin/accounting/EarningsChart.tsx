import { useMemo, useRef, useState, type Ref } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { EARNINGS_MONTH_SERIES, HoverBand, payloadMonthHasData } from "@/components/chart-hover";
import { barTooltipAnchor, type BarTipAnchor } from "@/lib/chart-tooltip-anchor";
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

const CHART_MARGIN = { top: 8, right: 4, bottom: 0, left: 0 } as const;
const Y_AXIS_WIDTH = 44;
/** Recharts' default X axis height. */
const X_AXIS_HEIGHT = 30;
const BAR_CATEGORY_GAP = 0.28;
const MAX_BAR_SIZE = 56;
/** Used until the tooltip has been drawn once and can be measured. */
const TIP_SIZE_GUESS = { width: 260, height: 330 } as const;
/** The tooltip is taller than the chart, so it may hang this far below it (over the legend) to stay level with a bar. */
const TIP_OVERFLOW_BELOW = 150;

type ChartHover = { isTooltipActive?: boolean; activeTooltipIndex?: number; activeCoordinate?: { x?: number } } | null;


/**
 * Monthly stacked bars for the Earnings overview. An all-zero month (every
 * series 0 or null, including Upcoming and Overdue) draws no tooltip and no
 * hover band. Any other month keeps the black tooltip and the gray band.
 * A selected month stays solid and the other bars dim. Fills stay flat.
 * Clicking a bar selects that month. Clicking it again clears the selection.
 * The tooltip appears at once beside the hovered bar (right, or left when there
 * is no room), never under the cursor, and jumps from month to month with no
 * animation or transition.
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
  const box = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<(BarTipAnchor & { index: number }) | null>(null);
  if (!hub) return <div className="h-[260px] rounded-lg bg-[#F7F7F8] sm:h-[300px]" aria-busy="true" />;
  const pick = (month: number) => onSelectMonth?.(month);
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
        topValue: row.total + row.upcoming + row.overdue,
        axisMin: scale.minCents,
        axisMax: scale.maxCents,
        tipWidth: tip.current?.offsetWidth || TIP_SIZE_GUESS.width,
        tipHeight: tip.current?.offsetHeight || TIP_SIZE_GUESS.height,
        overflowBelow: TIP_OVERFLOW_BELOW,
      }),
    });
  };
  return (
    <div ref={box} className="h-[260px] w-full sm:h-[300px]" data-selected-month={selectedMonth ?? "all"} data-tip-side={anchor?.side ?? "none"}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} stackOffset="sign" margin={CHART_MARGIN} barCategoryGap="28%" onMouseMove={onHover} onMouseLeave={() => setAnchor(null)}>
          <CartesianGrid vertical={false} stroke="#EDEDF0" />
          <XAxis
            dataKey="label"
            interval={0}
            tickLine={false}
            axisLine={{ stroke: "#EDEDF0" }}
            tick={(props: MonthTickProps) => <MonthTick {...props} selectedMonth={selectedMonth} onSelect={pick} />}
          />
          <YAxis
            width={Y_AXIS_WIDTH}
            domain={[scale.minCents, scale.maxCents]}
            ticks={scale.ticks}
            tickFormatter={formatAxis}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10.5, fill: "#8A8A93" }}
          />
          <ChartTooltip
            cursor={<HoverBand series={EARNINGS_MONTH_SERIES} />}
            content={<MonthTip year={year} side={anchor?.side ?? "right"} innerRef={tip} />}
            isAnimationActive={false}
            animationDuration={0}
            {...(anchor ? { position: { x: anchor.x, y: anchor.y } } : {})}
            allowEscapeViewBox={{ x: true, y: true }}
            wrapperStyle={{ transition: "none", animation: "none", zIndex: 20, pointerEvents: "none", visibility: anchor ? "visible" : "hidden" }}
          />
          {scale.minCents < 0 ? <ReferenceLine y={0} stroke="#B4B4BC" strokeWidth={1} /> : null}
          {STACK.map((id) => {
            const bucket = EARNINGS_BUCKETS.find((b) => b.id === id)!;
            return (
              <Bar key={id} dataKey={id} stackId="earned" fill={bucket.color} name={bucket.label} isAnimationActive={false} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)}>
                {data.map((row, index) => (
                  <Cell key={`${id}-${row.month}`} fill={bucket.color} fillOpacity={chartBarOpacity(selectedMonth, index + 1)} />
                ))}
              </Bar>
            );
          })}
          {OUTLOOK_SERIES.map((o, seriesIndex) => (
            <Bar key={o.id} dataKey={o.id} stackId="earned" fill={o.color} name={o.label} isAnimationActive={false} radius={seriesIndex === OUTLOOK_SERIES.length - 1 ? [3, 3, 0, 0] : 0} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)}>
              {data.map((row, index) => (
                <Cell key={`${o.id}-${row.month}`} fill={o.color} fillOpacity={chartBarOpacity(selectedMonth, index + 1)} />
              ))}
            </Bar>
          ))}
          <Bar dataKey="expensesNeg" stackId="earned" fill={EXPENSES_SERIES.color} name={EXPENSES_SERIES.label} isAnimationActive={false} radius={[0, 0, 3, 3]} maxBarSize={MAX_BAR_SIZE} cursor="pointer" onClick={(bar) => selectBar(bar, pick)}>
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

export function MonthTip({ active, payload, year, side = "right", innerRef }: {
  active?: boolean;
  payload?: { payload: Record<string, number | string> }[];
  year: number;
  /** Which side of the bar it sits on. A left-side tooltip ends at its anchor instead of starting there. */
  side?: "left" | "right";
  innerRef?: Ref<HTMLDivElement>;
}) {
  if (!active || !payloadMonthHasData(payload, EARNINGS_MONTH_SERIES)) return null;
  const row = payload![0]!.payload;
  const rows = EARNINGS_BUCKETS.filter((b) => b.id !== "other" || Number(row.other) !== 0);
  const projected = projectedRevenueCents({ collectedCents: Number(row.total) || 0, upcomingCents: Number(row.upcoming) || 0, overdueCents: Number(row.overdue) || 0 });
  return (
    <div ref={innerRef} className="w-max min-w-[190px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" style={side === "left" ? { transform: "translateX(-100%)" } : undefined} data-testid="earnings-hub-tip" data-side={side}>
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
