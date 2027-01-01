import { lookaheadView } from "@/lib/earnings-lookahead";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { STATUS_CARD, STATUS_ON_FILL } from "@/lib/status-colors";
import { KpiCard as SharedKpiCard, KPI_CARD_SHELL_CLASS, KPI_CARD_TONES, type KpiCardTone } from "../KpiCard";
import { ArrowRight, CalendarClock, Receipt, TrendingUp } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { listExpenseTollTotals } from "@/lib/accounting-expenses.functions";
import { useOwnerPnlView } from "../OwnerPnlPanel";
import {
  ACTUAL_NET_SERIES,
  CHART_NOTE,
  EXPENSES_HELP,
  EXPENSES_SERIES,
  MONTH_LABELS,
  OUTLOOK_SERIES,
  buildEarningsHub,
  earningsChartMonths,
  earningsChartYears,
  earningsYearWindow,
  formatEarnings,
  formatEarningsDate,
  monthlyExpenseCents,
  type EarningsHub,
} from "@/lib/earnings-hub";
import { netAfterReserve } from "@/lib/owner-pnl-fixed";
import { formatDateUs } from "@/lib/fixed-costs";
import { reserveCardDetail, reserveFor, reserveHelp, type ReserveCarBalance } from "@/lib/reserve-balance";
import { aheadForMonth, companyCostsOn, fleetMonthlyFixedCents, metricsScope, monthMetrics, outlookByChartMonth, scopedOutlook, type CarCounts, type EarningsMetrics } from "@/lib/earnings-metrics";
import { earningsPageDates, earningsPageWindow } from "@/lib/earnings-page-scope";
import { buildWeeklyHub, chartWeekSpan, chartWeekStarts, earningsWeekTitle, weekStartOf } from "@/lib/earnings-week";
import { weekChartFigures } from "@/lib/earnings-week-chart";
import { withoutVehiclePurchaseExpenses } from "@/lib/earnings-operating";
import { rentersLabel } from "@/lib/revenue-renters";
import { useEarningsOutlook } from "@/lib/use-earnings-outlook";
import { useMoneyRefreshTick, useShownPair } from "@/lib/money-refresh";
import { EarningsChart } from "./EarningsChart";
import { HelpTip } from "./HelpTip";
import { getEarningsConsistency } from "@/lib/earnings-consistency.functions";

function EarningsMismatch({ from, through, ready }: { from: string; through: string; ready: boolean }) {
  const load = useServerFn(getEarningsConsistency);
  const [detail, setDetail] = useState<string | null>(null);
  useEffect(() => {
    // Wait until the cards and the chart have loaded, so this third full read never competes with them.
    if (!ready) return;
    let cancelled = false;
    load({ data: { from, through } }).then((result) => {
      if (!cancelled) setDetail(result.ok ? null : result.mismatches[0]?.detail ?? "Earnings figures do not match.");
    }).catch(() => { if (!cancelled) setDetail(null); });
    return () => { cancelled = true; };
  }, [from, through, load, ready]);
  if (!detail) return null;
  return (
    <span className="inline-flex items-center gap-1" data-testid="earnings-mismatch">
      <span className="rounded-full bg-[#D03020] px-2 py-0.5 text-[11px] font-semibold text-white">Mismatch</span>
      <HelpTip label="Mismatch" help={detail} />
    </span>
  );
}

type Outlook = NonNullable<ReturnType<typeof outlookByChartMonth>>;

/** Upcoming and Overdue for the period in view, from the page's one statement (lib/earnings-metrics.ts). `known` is false until the outlook read arrives. */
export type PeriodOutlook = { upcomingCents: number; overdueCents: number; known: boolean; /** Past-due balances on closed or repo rentals, left out of Projected Net but shown as the Repo Balance line. */ collectionsCents?: number };

/** `row` is null when the all-time totals did not finish loading. */
export type ReserveCard = { since: string; row: ReserveCarBalance | null };

export type EarningsKpis = {
  /** Revenue for the period: collected, refunds taken off (earnings-metrics revenueCents). */
  revenueCents: number | null;
  expensesCents: number | null;
  profitCents: number | null;
  refundsCents: number | null;
  reserveCents?: number | null;
  /** Projected Net for the period: the statement's own figure (earningsMetrics().projectedNetCents), the same one the overlay and the table Totals print. */
  projectedNetCents?: number | null;
  /** Cars rented in the period through today (Actual Net). Null while unknown. */
  actualCars?: number | null;
  /** Actual cars plus cars with Upcoming or Overdue rent in the period (Projected Net). */
  projectedCars?: number | null;
  /** Cars with Upcoming or Overdue rent in the period (Upcoming). Null while the outlook is unknown. */
  upcomingCars?: number | null;
  /** Distinct renters with counted revenue in the period (Revenue). Null when unknown; the pill is hidden at 0. */
  revenueRenters?: number | null;
};

/** The cards' figures, straight from the page's one statement. No math here: every value is a field of the shared metrics. */
export function kpisFromStatement(period: EarningsMetrics, extra: { refundsCents: number | null; reserveCents?: number | null; cars?: CarCounts | null; revenueRenters?: number | null }): EarningsKpis {
  return {
    revenueCents: period.revenueCents,
    expensesCents: period.expensesCents,
    profitCents: period.actualNetCents,
    projectedNetCents: period.projectedNetCents,
    refundsCents: extra.refundsCents,
    reserveCents: extra.reserveCents ?? null,
    actualCars: extra.cars?.actual ?? null,
    upcomingCars: extra.cars?.upcoming ?? null,
    projectedCars: extra.cars?.projected ?? null,
    revenueRenters: extra.revenueRenters ?? null,
  };
}

/**
 * Earnings hub header (Dolmar t980u, Dec 4 2026). Owner only and read only.
 * Year, Month, Vehicle and the Filters (renter, source, category) come from
 * the page's one pinned filter bar, so the headline, the tiles, the chart and
 * the sections below cover one period and one set of filters. The chart still
 * draws every month of the year (or of every year, under All Years), so the
 * read here stays on the whole year. Gross, Expenses and Net come from the
 * page P&L for the selected period.
 */
export function EarningsHubHeader({
  day,
  kpis,
  kpisLoading,
  year,
  month,
  week = null,
  vehicleId,
  driverId = "",
  source = "",
  category = "",
  period = null,
  activityYears,
  goal = null,
  onBar,
  onHistory,
  onPayments,
  collectionsCents = 0,
}: {
  /** Week mode: the week's Sunday (YYYY-MM-DD). The chart then draws weeks and the headline names the week. */
  week?: string | null;
  /** Past-due balances on closed or repo rentals in the period, shown beside Overdue as "Repo Balance". */
  collectionsCents?: number;
  /** The Goal button (Owner), shown top right on the headline's row. */
  goal?: ReactNode;
  /** Upcoming and Overdue for the cards. Without it the cards read the chart's own months. */
  period?: PeriodOutlook | null;
  /** Years with anything recorded, oldest first (OwnerPnlView.activityYears). All Years starts at the first one. */
  activityYears?: readonly number[] | null | undefined;
  /** The page Filters. They narrow the chart read the same way they narrow the cards. */
  driverId?: string;
  source?: string;
  category?: string;
  /** Eastern Time today, YYYY-MM-DD. */
  day: string;
  /** Page-period P&L totals for the shared window. Null while that read has not arrived. */
  kpis: EarningsKpis | null;
  kpisLoading?: boolean;
  /** A year, or null for All Years. */
  year: number | null;
  /** 1 through 12, or null for All Months. */
  month: number | null;
  vehicleId: string;
  /** A chart bar or month label was clicked: "YYYY-MM". */
  onBar: (monthKey: string) => void;
  onHistory: () => void;
  /** Opens Payments on the Overdue filter (plan step 2). */
  onPayments?: (filter: "overdue") => void;
}) {
  const thisYear = Number(day.slice(0, 4));
  // All Years reads from the first year with anything recorded through today, so every month has its expenses.
  const firstListedYear = Math.min(thisYear, ...(activityYears?.length ? activityYears : [thisYear]));
  const weekMode = !!week;
  // Week mode: the chart's twelve weeks (ending this week, or reaching back to an older selected week).
  const weekStarts = useMemo(() => (weekMode ? chartWeekStarts(week, day) : []), [weekMode, week, day]);
  // A look-ahead year (earnings-lookahead.ts) reads the current month for its cars and fixed costs; every month of it is a projection.
  const yearAhead = !weekMode && year !== null && year > thisYear;
  const span = weekMode ? chartWeekSpan(weekStarts, day) : year === null ? { from: `${firstListedYear}-01-01`, through: day } : earningsYearWindow(year, day) ?? (yearAhead ? { from: `${day.slice(0, 7)}-01`, through: day } : null);
  // The chart's Revenue and Expenses and its Upcoming and Overdue refresh on one tick and show together (money-refresh.ts).
  const moneyTick = useMoneyRefreshTick();
  const pnlRead = useOwnerPnlView({
    preset: "custom",
    from: span?.from ?? "",
    through: span?.through ?? "",
    vehicleId,
    driverId,
    source,
    category,
    day,
    collectLines: true,
    lane: "chart",
    refreshTick: moneyTick,
  }, !!span);
  const outlookLive = useEarningsOutlook(!!span, day, moneyTick);
  const shownPair = useShownPair({ key: pnlRead.key, pnl: pnlRead.view, outlook: outlookLive.data }, pnlRead.refreshing || outlookLive.refreshing);
  const read = { ...pnlRead, view: shownPair.pnl ? (yearAhead ? lookaheadView(withoutVehiclePurchaseExpenses(shownPair.pnl)) : withoutVehiclePurchaseExpenses(shownPair.pnl)) : shownPair.pnl };
  const outlookRead = { ...outlookLive, data: shownPair.outlook };
  // The years on the chart: the selected year, or under All Years every year from the first one with data.
  const chartYears = useMemo<number[]>(() => {
    if (year !== null) return [year];
    if (!read.view) return [thisYear];
    return earningsChartYears({ today: day, lineDates: (read.view.revenueLines ?? []).filter((line) => line.status === "counted").map((line) => line.date), expenseMonths: read.view.expenseMonths ?? null });
  }, [year, read.view, day, thisYear]);
  const hub = useMemo<EarningsHub | null>(() => {
    if (!read.view) return null;
    if (weekMode) return buildWeeklyHub({ starts: weekStarts, lines: read.view.revenueLines ?? [], refundsCents: read.view.current.refundsCents, vehicleId: vehicleId || null, today: day });
    return buildEarningsHub({
      year: year ?? thisYear,
      years: chartYears,
      lines: read.view.revenueLines ?? [],
      refundsCents: read.view.current.refundsCents,
      vehicleId: vehicleId || null,
    });
  }, [read.view, year, thisYear, chartYears, vehicleId, weekMode, weekStarts, day]);
  // Plan step 2: Upcoming and Overdue from the shared rental ledger (same rule as Payments).
  // The chart's own scope: the whole year (or every year), with the page's filters. The same shared rules as the cards.
  const chartScope = useMemo(() => metricsScope({ year, month: null, today: day, vehicleId, driverId, source, category }), [year, day, vehicleId, driverId, source, category]);
  const chartMonths = useMemo(() => earningsChartMonths(chartYears), [chartYears]);
  const outlookMonths = useMemo<Outlook | null>(
    () => outlookByChartMonth(scopedOutlook(outlookRead.data, chartScope), chartMonths),
    [outlookRead.data, chartScope, chartMonths],
  );
  // Toll and ticket bills by month for the year, the same ledger read the Expenses card adds for its period.
  const readTolls = useServerFn(listExpenseTollTotals);
  // A company cost: read for the whole fleet and counted only when no filter narrows the page (companyCostsOn).
  const tollsOn = companyCostsOn(chartScope);
  const tollScope = JSON.stringify({ from: span?.from ?? null, through: span?.through ?? null, on: tollsOn });
  const [tollRead, setTollRead] = useState<{ key: string; byMonth: Record<string, number> | null; byDay?: Record<string, number> | null } | null>(null);
  useEffect(() => {
    if (!span) return;
    if (!tollsOn) { setTollRead({ key: tollScope, byMonth: null, byDay: null }); return; }
    let cancelled = false;
    readTolls({ data: { from: span.from, through: span.through, vehicleId: null } })
      .then((page) => { if (!cancelled) setTollRead({ key: tollScope, byMonth: page?.tollsByMonth ?? null, byDay: page?.tollsByDay ?? null }); })
      .catch(() => { if (!cancelled) setTollRead({ key: tollScope, byMonth: null, byDay: null }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tollScope, readTolls, moneyTick]);
  // Week mode: each week's figures through the same formulas as the cards (earnings-week-chart.ts).
  const weekFigures = useMemo(
    () => (weekMode ? weekChartFigures({ starts: weekStarts, today: day, view: read.view, tollsByDay: tollRead?.key === tollScope ? tollRead.byDay : null, outlook: outlookRead.data, filters: { vehicleId, driverId, source, category } }) : null),
    [weekMode, weekStarts, day, read.view, tollRead, tollScope, outlookRead.data, vehicleId, driverId, source, category],
  );
  const outlook = weekMode ? weekFigures?.outlook ?? null : outlookMonths;
  const expensesByMonth = useMemo(
    () => (weekMode ? weekFigures?.expensesByWeek ?? null : read.view ? monthlyExpenseCents({ year: year ?? thisYear, years: chartYears, expenseMonths: read.view.expenseMonths, tollsByMonth: tollRead?.key === tollScope ? tollRead.byMonth : null }) : null),
    [weekMode, weekFigures, read.view, year, thisYear, chartYears, tollRead, tollScope],
  );
  // Every chart month through the shared formulas: what the hover overlay prints.
  const metricsByMonth = useMemo<(EarningsMetrics | null)[] | null>(() => {
    if (weekMode) return weekFigures?.metricsByWeek ?? null;
    if (!read.view) return null;
    const rows = new Map((read.view.expenseMonths ?? []).map((row) => [row.month, row]));
    const tolls = tollRead?.key === tollScope ? tollRead.byMonth : null;
    const monthly = fleetMonthlyFixedCents(read.view, chartScope);
    return chartMonths.map((key, index) => monthMetrics({
      row: rows.get(key) ?? null,
      tollsCents: tolls?.[key] ?? 0,
      upcomingCents: outlook?.upcomingByMonth[index] ?? 0,
      overdueCents: outlook?.overdueByMonth[index] ?? 0,
      reimbursableCents: outlook?.reimbursableByMonth[index] ?? 0,
      aheadCents: aheadForMonth(monthly, key, day),
      scope: chartScope,
    }));
  }, [weekMode, weekFigures, read.view, chartMonths, tollRead, tollScope, outlook, chartScope, day]);
  // All-time Reserve balance: company wide on the read, narrowed to one car when the vehicle filter is on.
  const reserve = read.view?.reserveBalance
    ? { since: read.view.reserveBalance.since, row: reserveFor(read.view.reserveBalance, vehicleId || null) }
    : null;
  const incomplete = !!read.view && (!read.view.current.revenueComplete || !read.view.current.refundsComplete);
  const problem = read.problem
    ?? (read.response?.status === "unavailable" ? read.response.reason : null)
    ?? (read.response?.status === "disabled" ? "P&L Is Off" : null);

  return (
    <EarningsHubView
      hub={hub}
      loading={read.loading && !hub}
      problem={problem}
      incomplete={incomplete}
      year={year}
      month={month}
      week={week}
      day={day}
      onBar={onBar}
      outlook={outlook}
      expensesByMonth={expensesByMonth}
      metricsByMonth={metricsByMonth}
      period={period}
      collectionsCents={collectionsCents}
      outlookFailed={outlookRead.failed}
      kpis={kpis}
      kpisLoading={!!kpisLoading}
      reserve={reserve}
      reserveLoading={read.loading && !read.view}
      goal={goal}
      onHistory={onHistory}
      onPayments={onPayments}
    />
  );
}

export function EarningsHubView({
  hub,
  loading,
  problem,
  incomplete,
  year,
  month,
  week = null,
  day,
  onBar,
  outlook,
  expensesByMonth,
  metricsByMonth = null,
  period = null,
  outlookFailed,
  kpis,
  kpisLoading,
  reserve,
  reserveLoading,
  goal = null,
  onHistory,
  onPayments,
  collectionsCents = 0,
}: {
  /** Past-due balances on closed or repo rentals in the period, shown beside Overdue as "Repo Balance". */
  collectionsCents?: number;
  /** The Goal button, shown top right on the headline's row. */
  goal?: ReactNode;
  /** Expenses for each chart month, cents. Same source as the Expenses card. */
  expensesByMonth?: readonly (number | null)[] | null;
  /** Each chart month through the shared formulas (lib/earnings-metrics.ts), for the hover overlay. */
  metricsByMonth?: readonly (EarningsMetrics | null)[] | null;
  /** Upcoming and Overdue for the period in view, from the page's statement. */
  period?: PeriodOutlook | null;
  /** All-time Reserve balance, said in the Actual Net (So Far) tooltip. Null when Fixed Costs are not on this read. */
  reserve?: ReserveCard | null;
  reserveLoading?: boolean;
  hub: EarningsHub | null;
  loading: boolean;
  problem: string | null;
  incomplete: boolean;
  /** A year, or null for All Years. */
  year: number | null;
  month: number | null;
  /** Eastern Time today, YYYY-MM-DD. The period line is measured from this day. */
  day: string;
  /** Week mode: the week's Sunday. The headline names the week and the chart's bars are weeks. */
  week?: string | null;
  /** A chart bar or month label was clicked: "YYYY-MM" (a week's Sunday, "YYYY-MM-DD", in Week mode). */
  onBar: (monthKey: string) => void;
  outlook: Outlook | null;
  outlookFailed: boolean;
  kpis: EarningsKpis | null;
  kpisLoading: boolean;
  onHistory: () => void;
  onPayments?: (filter: "overdue") => void;
}) {
  const subtitle = loading ? "Loading"
    : problem ? problem
    : [
      "All Adjustments Included",
      hub?.firstDate ? `Recorded Payments From ${formatEarningsDate(hub.firstDate)}` : "No Payments Yet",
      incomplete ? "Some Records Incomplete" : null,
    ].filter(Boolean).join(" · ");
  const monthLabel = month != null ? MONTH_LABELS[month - 1] : null;
  const weekMode = !!week;
  // Week mode: "Earned This Week", or "Earned Dec 13 \u2013 Dec 19" for another week.
  const earnedTitle = weekMode ? `Earned ${earningsWeekTitle(week, day)}`
    : year === null ? "Earned In All Years" : monthLabel ? `Earned In ${monthLabel} ${year}` : `Earned In ${year}`;
  // A month or year that has not started: the look-ahead figures when the page passes them, else $0.
  const futureMonth = !weekMode && year !== null && earningsPageWindow({ year, month }, day) === null;
  // The date line under the cards always names the period the bar selects.
  const periodText = earningsPageDates({ year, month, week }, day);
  const selectedKey = weekMode ? week : year !== null && month != null ? `${year}-${String(month).padStart(2, "0")}` : null;
  const periodKpis = futureMonth && !kpis ? { revenueCents: 0, expensesCents: 0, profitCents: 0, refundsCents: 0 } : kpis;
  // The headline is the period's Revenue: the same figure as the Revenue card and the By Vehicle total.
  const periodEarned = !futureMonth && periodKpis && periodKpis.revenueCents != null ? periodKpis.revenueCents : futureMonth ? 0 : null;
  // Until the period read arrives: the year read's own total (a year) or that month's collected (a month).
  const earnedCents = periodEarned ?? (weekMode ? hub?.months.find((m) => m.month === week)?.totalCents ?? 0 : month != null ? hub?.months[month - 1]?.totalCents ?? 0 : hub?.earnedCents ?? 0);
  const showEarned = hub != null || periodEarned != null || futureMonth;

  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white p-5 sm:p-7 print:hidden" data-testid="earnings-hub" aria-label="Earnings">
      <div className="flex items-start justify-between gap-3" data-testid="earnings-hub-head">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[38px] font-bold leading-none tracking-[-0.03em] tabular-nums text-[#111114] sm:text-[46px]" data-testid="earnings-hub-total">
              {showEarned ? formatEarnings(earnedCents) : loading ? "\u00A0" : "$0"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[18px] font-semibold text-[#55555E] sm:text-[20px]">
              {earnedTitle}
              <HelpTip label={earnedTitle} help={CHART_NOTE} />
              {/* The consistency check compares recorded money; a period that has not started has none. */}
              {futureMonth ? null : <EarningsMismatch ready={!loading && !kpisLoading} from={weekMode && week ? week : month != null && year != null ? `${year}-${String(month).padStart(2, "0")}-01` : `${day.slice(0, 4)}-01-01`} through={day} />}
            </span>
          </div>
          <p className={`mt-2 text-[13px] ${problem ? "text-[#D03020]" : "text-[#55555E]"}`} data-testid="earnings-hub-sub">{subtitle}</p>
        </div>
        {/* Goal: top right, on the headline's row. The headline wraps before it is covered. */}
        {goal ? <div className="shrink-0" data-testid="earnings-hub-goal">{goal}</div> : null}
      </div>
      <div className="mt-6" data-testid="earnings-hub-chart">
        <EarningsChart
          hub={hub}
          outlook={outlook}
          expensesByMonth={expensesByMonth ?? null}
          metricsByMonth={metricsByMonth}
          selectedMonth={selectedKey}
          currentMonth={weekMode ? weekStartOf(day) : day.slice(0, 7)}
          onSelectMonth={onBar}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-center" data-testid="earnings-hub-legend">
        {/* Same order as the single bar: Actual Net, Expenses, Upcoming, Overdue. */}
        <LegendItem label={ACTUAL_NET_SERIES.label} help={ACTUAL_NET_SERIES.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: ACTUAL_NET_SERIES.color }} />} />
        <LegendItem label={EXPENSES_SERIES.label} help={EXPENSES_SERIES.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: EXPENSES_SERIES.color }} />} />
        {OUTLOOK_SERIES.map((o) => {
          const cents = outlook ? (o.id === "upcoming" ? outlook.upcomingCents : outlook.overdueCents) : null;
          if (o.id === "upcoming" && cents === 0) return null;
          if (cents === 0) return null;
          return (
            <LegendItem key={o.id} label={o.label} help={o.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: o.color }} />} />
          );
        })}
      </div>

      <KpiRow allYears={year === null} period={futureMonth && !kpis ? null : period} reserve={reserve ?? null} reserveLoading={!!reserveLoading} kpis={periodKpis} loading={futureMonth ? false : kpisLoading} month={weekMode ? null : month} outlook={weekMode ? null : outlook} outlookFailed={outlookFailed} onPayments={onPayments} collectionsCents={collectionsCents} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1" data-testid="earnings-hub-footer">
        {periodText ? <p className="text-[12px] text-[#8A8A93]" data-testid="earnings-hub-period">{periodText}</p> : null}
        <button
          type="button"
          onClick={() => onHistory()}
          className="ml-auto inline-flex items-center gap-1 text-[13px] font-semibold text-[#D03020] hover:underline"
          data-testid="earnings-hub-history"
        >
          View Payments <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}

function LegendItem({ label, help, swatch }: { label: string; help: string; swatch: ReactNode }) {
  return (
    <div className="flex items-center justify-center gap-1.5 text-center text-[12px] font-medium text-[#55555E]">
      {swatch}
      <span className="whitespace-nowrap">{label}</span>
      <HelpTip label={label} help={help} />
    </div>
  );
}

/**
 * Card help text (Dolmar, Dec 8 2026): the cards show the label, the (?) and the main number only.
 * What used to sit under the number is said here, from the same values, so nothing is lost.
 */
const cardMoney = (cents: number) => formatEarnings(cents, true);

export const REVENUE_CARD_LABEL = "Revenue";

export function grossRevenueHelp(periodWord: string, refundsCents: number | null | undefined): string {
  // Dolmar, Dec 9 2026: one short sentence, no figures.
  return "Money collected, after refunds.";
}

export function netProfitHelp(periodWord: string, reserveCents: number | null | undefined, afterReserveCents: number | null): string {
  return "Revenue minus expenses.";
}

/**
 * The five cards, in order (Dolmar, Dec 9 2026): two each side of Actual Net, which is centered and
 * keeps the vibrant solid hero fill. Overdue is no longer a card; it is the red line under Upcoming.
 */
export const KPI_CARDS = [
  { id: "revenue", label: "Revenue", tone: "green" },
  { id: "expenses", label: "Expenses", tone: "red" },
  { id: "profit", label: "Actual Net (So Far)", tone: "green" },
  { id: "projected", label: "Upcoming", tone: "yellow" },
  { id: "projected-net", label: "Projected Net", tone: "blue" },
] as const;
export type KpiTone = "green" | "red" | "yellow" | "orange" | "blue";

/** Pastel value color for each Earnings KPI tone. */
export function kpiNumberColor(tone: KpiTone): string {
  if (tone === "yellow") return KPI_CARD_TONES.yellow.value;
  if (tone === "red" || tone === "orange") return KPI_CARD_TONES.red.value;
  if (tone === "blue") return KPI_CARD_TONES.blue.value;
  return KPI_CARD_TONES.green.value;
}

export const PROJECTED_NET_HELP = "Revenue plus upcoming and overdue, minus expenses.";

/**
 * Actual Net (So Far) help (Dolmar, Dec 9 2026): one short line. The reserve figures that used to
 * follow it are in the By Vehicle Reserve column, so the card only says the reserve is left out.
 */
export function actualNetHelp(periodWord: string, reserveCents: number | null | undefined, afterReserveCents: number | null, reserve: ReserveCard | null, reserveLoading = false): string {
  return reserve || reserveCents ? "Revenue minus expenses so far. Reserve not included." : "Revenue minus expenses so far.";
}

/** All-time text, then the spent and paid-from-revenue figures for the same scope (the company, or the selected car). */
export function reservesCardHelp(sinceLabel: string, row: ReserveCarBalance | null): string {
  const base = reserveHelp(sinceLabel);
  return row ? `${base} ${reserveCardDetail(row, cardMoney)}.` : base;
}

/**
 * The cards size from the ROW's own width, never from the window (Dolmar, Dec 8 2026). The back
 * office is drawn at 90% (html.admin-scale { zoom: .9 } from 768px), and viewport breakpoints do not
 * know that: they fire on the unzoomed window, so `xl:grid-cols-6` waited for a 1280px window even
 * though the page had the room of a 1422px one, and the six cards wrapped. A container query reads
 * the real space.
 *
 * Measured at a 1024px window (Chromium, zoom 0.9): layout width 1024 / 0.9 = 1138 CSS px, minus the
 * shell: 220 rail (shellChrome.rail w-[220px]) + 32 + 32 page gutter (shellSpace.gutter md:px-8)
 * + 28 + 28 card padding (earnings-hub sm:p-7) + 2 card border = 342, leaving 796 CSS px for the row.
 * Five cards since Dec 9 2026 (Overdue moved under Upcoming). Five columns need 640:
 * (640 - 4 x 8 gap) / 5 = 121.6 per card, less 24 padding = 97 for the number, and "$11,344.23" in
 * 18px bold tabular figures is about 92 wide. So one row of five equal columns from 640, with Actual
 * Net in the middle. Below that (a phone or a narrow pane) two columns: Revenue and Expenses, then
 * Actual Net across the full width (KPI_CENTER_CARD_CLASS), then Upcoming and Projected Net,
 * so the narrow layout stays symmetric too. No viewport breakpoint belongs on this grid.
 */
export const KPI_ROW_CONTAINER_CLASS = "@container mt-6";
export const KPI_ROW_GRID_CLASS = "grid grid-cols-2 gap-2 @[640px]:grid-cols-5";
/** Actual Net (So Far): full width in the two-column layout, one equal column in the row of five. */
export const KPI_CENTER_CARD_CLASS = "col-span-2 @[640px]:col-span-1";
/** The card number: 18px in the tightest six-column row, growing with the row to 24px. Container units, so the 90% scale cannot mislead it. */
/**
 * The "N Cars" pill sits at the top right of the Actual Net and Projected Net titles when the row is
 * wide enough for title, ? and pill on ONE line (measured: 1120px of row, about 1320px of window).
 * Narrower, the same count moves to the line under the number, so a title never wraps because of it.
 */
// Tailwind needs the whole class spelled out where it is used: "@[1120px]:block" and "@[1120px]:hidden" below.
export const KPI_NUMBER_SIZE = "clamp(18px, 2cqi, 24px)";
/** Title row height on every Earnings Overview KPI card: the 28px icon on the pastel cards, so all five titles share one baseline. */
export const KPI_TITLE_ROW_CLASS = "flex h-7 items-center";

/** Repo Balance line under Overdue (Dec 14 2026): closed and repo balances that Overview and Payments still count as past due. */
export const REPO_BALANCE_LINE_HELP = "Past due on closed or repo rentals, not in Projected Net.";

export const ACTUAL_CARS_HELP = "Cars rented so far this period.";
export const PROJECTED_CARS_HELP = "Cars rented this period, plus cars with rent still due, including reservations.";
export const UPCOMING_CARS_HELP = "Cars with rent still due this period, including reservations.";
export const carsLabel = (n: number) => (n === 1 ? "1 Car" : n + " Cars");
export const REVENUE_RENTERS_HELP = "Renters with revenue this period.";

function KpiRow({
  allYears = false,
  period = null,
  kpis,
  loading,
  month,
  outlook,
  outlookFailed,
  onPayments,
  collectionsCents = 0,
  reserve,
  reserveLoading,
}: {
  collectionsCents?: number;
  allYears?: boolean;
  period?: PeriodOutlook | null;
  reserve: ReserveCard | null;
  reserveLoading: boolean;
  kpis: EarningsKpis | null;
  loading: boolean;
  month: number | null;
  outlook: Outlook | null;
  outlookFailed: boolean;
  onPayments?: (filter: "overdue") => void;
}) {
  const money = (cents: number | null | undefined, failed = false) => {
    if (failed) return "Unavailable";
    if (cents == null) return "-";
    return formatEarnings(cents, true);
  };
  // Upcoming and Overdue for the period: the statement's figures, or the chart's own months when no statement was passed.
  const index = month == null ? -1 : month - 1;
  const oneMonth = !!outlook && index >= 0 && index < 12 && index < outlook.upcomingByMonth.length;
  const fromChart = outlook ? {
    upcomingCents: oneMonth ? outlook.upcomingByMonth[index] ?? 0 : outlook.upcomingCents,
    overdueCents: oneMonth ? outlook.overdueByMonth[index] ?? 0 : outlook.overdueCents,
  } : null;
  const owed = period ? (period.known ? period : null) : fromChart;
  const scoped = { grossCents: kpis?.revenueCents ?? null, expensesCents: kpis?.expensesCents ?? null, netCents: kpis?.profitCents ?? null };
  const projected = owed ? owed.upcomingCents : null;
  const overdue = owed ? owed.overdueCents : null;
  const periodWord = allYears ? "selected years" : month == null ? "selected year" : "selected month";
  const upcomingHelp = OUTLOOK_SERIES.find((o) => o.id === "upcoming")!.help;
  const overdueHelp = OUTLOOK_SERIES.find((o) => o.id === "overdue")!.help;
  const afterReserve = !loading && kpis?.reserveCents && kpis.profitCents != null ? netAfterReserve(kpis.profitCents, kpis.reserveCents) : null;
  const projectedNet = owed && !loading ? kpis?.projectedNetCents ?? null : null;
  const net = loading ? null : scoped.netCents;
  // The Overdue line under Upcoming: only when something is overdue (hidden at $0, while loading, or when the read failed).
  // Repo Balance is still computed and passed in (collectionsCents) but is not shown on this card (Dolmar, Dec 15 2026).
  const showOverdue = overdue != null && overdue !== 0;
  const detailLines = 1;
  // Any count on screen: every card then keeps the narrow count line (see KpiCard).
  const revenueRenters = !loading && kpis?.revenueRenters != null && kpis.revenueRenters > 0 ? kpis.revenueRenters : null;
  const anyCount = !loading && (kpis?.actualCars != null || kpis?.upcomingCars != null || kpis?.projectedCars != null || revenueRenters != null);
  return (
    <div className={KPI_ROW_CONTAINER_CLASS} data-testid="earnings-kpis-container">
    <div className={KPI_ROW_GRID_CLASS} data-testid="earnings-kpis">
      <KpiCard
        id="revenue"
        label={REVENUE_CARD_LABEL}
        tone="green"
        help={grossRevenueHelp(periodWord, loading ? null : kpis?.refundsCents)}
        value={loading ? null : money(scoped.grossCents, !loading && !kpis)}
        loading={loading}
        detailSlot={showOverdue ? detailLines : false} countSlot={anyCount}
        renters={revenueRenters}
      />
      <KpiCard id="expenses" label="Expenses" tone="red" help={EXPENSES_HELP} value={loading ? null : money(scoped.expensesCents, !loading && !kpis)} loading={loading} detailSlot={showOverdue ? detailLines : false} countSlot={anyCount} />
      <KpiCard
        id="profit"
        label="Actual Net (So Far)"
        tone={net != null && net < 0 ? "red" : "green"}
        filled
        help={actualNetHelp(periodWord, loading ? null : kpis?.reserveCents, afterReserve, reserve, reserveLoading)}
        value={loading ? null : money(scoped.netCents, !loading && !kpis)}
        loading={loading}
        className={KPI_CENTER_CARD_CLASS}
        detailSlot={showOverdue ? detailLines : false} countSlot={anyCount}
        count={!loading && kpis?.actualCars != null ? { n: kpis.actualCars, help: ACTUAL_CARS_HELP } : null}
      />
      <KpiCard
        id="projected"
        count={kpis?.upcomingCars != null && owed ? { n: kpis.upcomingCars, help: UPCOMING_CARS_HELP } : null}
        label="Upcoming"
        tone="yellow"
        help={`${upcomingHelp} Overview counts only our toll and ticket fee. Payments Upcoming also counts the pass-through principal, so Overview Upcoming + pass-through principal = Payments Upcoming.`}
        value={money(projected, outlookFailed && projected == null)}
        loading={false}
        detailSlot={showOverdue ? detailLines : false} countSlot={anyCount}
        detail={showOverdue ? (
          <OverdueLine
            cents={overdue ?? 0}
            help={overdueHelp}
            onOpen={onPayments ? () => onPayments("overdue") : undefined}
          />
        ) : null}
      />
      <KpiCard id="projected-net" label="Projected Net" tone={projectedNet != null && projectedNet < 0 ? "red" : "blue"} help={PROJECTED_NET_HELP} value={loading ? null : money(projectedNet, outlookFailed && projectedNet == null)} loading={loading} detailSlot={showOverdue ? detailLines : false} countSlot={anyCount} count={!loading && kpis?.projectedCars != null ? { n: kpis.projectedCars, help: PROJECTED_CARS_HELP } : null} />
    </div>
    </div>
  );
}

function KpiCard({
  id,
  label,
  help,
  value,
  loading,
  tone,
  filled = false,
  onOpen,
  testId,
  className = "",
  detail = null,
  detailSlot = false,
  count = null,
  countSlot = false,
  renters = null,
}: {
  /** Revenue card: distinct renters behind the Revenue number. Shown like the Cars pill. */
  renters?: number | null;
  /** True when any card in the row shows a count, so a card without one still keeps the narrow count line. */
  countSlot?: boolean;
  /** How many cars are behind this card's number. */
  count?: { n: number; help: string } | null;
  /** Extra grid classes (Actual Net spans the two-column layout). */
  className?: string;
  /** A small line under the number (the Overdue line on Upcoming). */
  detail?: ReactNode;
  /** Keep a detail line's height even when this card has none, so the numbers in the row stay level. */
  detailSlot?: boolean | number;
  /** The card's palette hue (STATUS_COLORS base). A white card shows it as a 4px top bar and in its number. */
  tone: KpiTone;
  /** The whole card in its hue with dark text. Actual Net only. */
  filled?: boolean;
  id: string;
  label: string;
  help: string;
  value: string | null;
  loading: boolean;
  onOpen?: () => void;
  testId?: string;
}) {
  const fill = filled ? STATUS_CARD[tone === "red" ? "red" : "green"] : null;
  if (fill) {
    const numberStyle: CSSProperties = { color: fill.fg, fontSize: KPI_NUMBER_SIZE };
    return (
      <div
        className={`relative flex flex-col ${KPI_CARD_SHELL_CLASS}${className ? ` ${className}` : ""}`}
        style={{ background: fill.bg, borderColor: fill.bg, color: fill.fg }}
        data-filled="true"
        data-tone={tone}
        data-testid={testId ?? `earnings-kpi-${id}`}
      >
        <div className={`${KPI_TITLE_ROW_CLASS} gap-1 @[1120px]:gap-1.5 text-[13px] font-semibold`}>
          <span className="min-w-0">{label}</span>
          <HelpTip label={label} help={help} color={fill.fg} />
          {count ? <span className={"ml-auto hidden shrink-0 @[1120px]:block"} data-testid="earnings-kpi-cars-title"><CarCount n={count.n} help={count.help} filled /></span> : null}
        </div>
        <div className="min-w-0">
        {loading ? (
          <div className="mt-1.5 h-7 w-24 animate-pulse rounded-md bg-current opacity-25" aria-busy="true" />
        ) : onOpen ? (
          <button type="button" onClick={onOpen} style={numberStyle} className="mt-1.5 whitespace-nowrap text-left font-bold leading-8 tabular-nums underline decoration-[#D6D6DB] underline-offset-4 hover:decoration-[#111114]" aria-label={`Open ${label} On Payments`}>{value}</button>
        ) : (
          <div className="mt-1.5 whitespace-nowrap font-bold leading-8 tabular-nums" style={numberStyle}>{value}</div>
        )}
        {detail ?? (detailSlot ? <div aria-hidden="true" className={detailSlot === 2 ? KPI_DETAIL_SLOT_TWO_CLASS : KPI_DETAIL_LINE_CLASS} data-kpi-detail-slot="true" /> : null)}
        {countSlot ? (
          <div className={KPI_DETAIL_LINE_CLASS + " @[1120px]:hidden"} data-kpi-count-slot="true">
            {count ? <span data-testid="earnings-kpi-cars-line"><CarCount n={count.n} help={count.help} filled plain /></span> : null}
          </div>
        ) : null}
        </div>
      </div>
    );
  }
  const cardTone: KpiCardTone = tone === "yellow" ? "yellow" : tone === "blue" ? "blue" : tone === "red" || tone === "orange" ? "red" : "green";
  const palette = KPI_CARD_TONES[cardTone];
  const Icon = id === "expenses" ? Receipt : id === "projected" ? CalendarClock : TrendingUp;
  const numberStyle: CSSProperties = { color: palette.value, fontSize: KPI_NUMBER_SIZE };
  return (
    <SharedKpiCard
      title={label}
      titleExtra={
        <>
          <HelpTip label={label} help={help} color={palette.title} />
          {count ? <span className={"ml-auto hidden shrink-0 @[1120px]:block"} data-testid="earnings-kpi-cars-title"><CarCount n={count.n} help={count.help} filled={false} tone={cardTone} /></span> : null}
          {renters ? <span className={"ml-auto hidden shrink-0 @[1120px]:block"} data-testid="earnings-kpi-renters-title"><CarCount n={renters} help={REVENUE_RENTERS_HELP} filled={false} tone={cardTone} label={rentersLabel(renters)} testId="earnings-kpi-renters" /></span> : null}
        </>
      }
      icon={Icon}
      tone={cardTone}
      testId={testId ?? `earnings-kpi-${id}`}
      className={className}
      loading={loading}
      valueNode={loading ? undefined : onOpen ? (
        <button type="button" onClick={onOpen} style={numberStyle} className="mt-1.5 whitespace-nowrap text-left font-bold leading-8 tabular-nums underline decoration-[#D6D6DB] underline-offset-4 hover:decoration-[#111114]" aria-label={`Open ${label} On Payments`}>{value}</button>
      ) : (
        <div className="mt-1.5 whitespace-nowrap font-bold leading-8 tabular-nums" style={numberStyle}>{value}</div>
      )}
      detail={(
        <>
          {detail ?? (detailSlot ? <div aria-hidden="true" className={detailSlot === 2 ? KPI_DETAIL_SLOT_TWO_CLASS : KPI_DETAIL_LINE_CLASS} data-kpi-detail-slot="true" /> : null)}
          {countSlot ? (
            <div className={KPI_DETAIL_LINE_CLASS + " @[1120px]:hidden"} data-kpi-count-slot="true">
              {count ? <span data-testid="earnings-kpi-cars-line"><CarCount n={count.n} help={count.help} filled={false} tone={cardTone} plain /></span> : null}
              {renters ? <span data-testid="earnings-kpi-renters-line"><CarCount n={renters} help={REVENUE_RENTERS_HELP} filled={false} tone={cardTone} plain label={rentersLabel(renters)} testId="earnings-kpi-renters" /></span> : null}
            </div>
          ) : null}
        </>
      )}
    />
  );
}

/** One line under a card's number: the same height whether it holds the Overdue line or is an empty slot. */
const KPI_DETAIL_LINE_CLASS = "mt-0.5 flex h-4 items-center gap-1 text-[12px] font-semibold leading-4";
/** The empty slot when the Overdue line has a Repo Balance line under it. */
const KPI_DETAIL_SLOT_TWO_CLASS = "mt-0.5 h-8";

/**
 * Overdue, under the Upcoming number (Dolmar, Dec 9 2026). It replaces the Overdue card:
 * the same figure, the same help, and the same click, which opens Payments on the Overdue filter.
 */
function OverdueLine({ cents, help, onOpen }: { cents: number; help: string; onOpen?: () => void }) {
  const text = `${formatEarnings(cents, true)} Overdue`;
  const style: CSSProperties = { color: KPI_CARD_TONES.red.value };
  return (
    <div className={KPI_DETAIL_LINE_CLASS} data-testid="earnings-hub-overdue" data-tone="red">
      {onOpen ? (
        <button type="button" onClick={onOpen} style={style} className="min-w-0 whitespace-nowrap text-left tabular-nums underline decoration-[#D6D6DB] underline-offset-2 hover:decoration-current" aria-label="Open Overdue On Payments">{text}</button>
      ) : (
        <span style={style} className="min-w-0 whitespace-nowrap tabular-nums">{text}</span>
      )}
      <HelpTip label="Overdue" help={help} />
    </div>
  );
}

/** "7 Cars": a small count. Tap or hover says what it counts. On the filled card it is dark on a light tint; on a pastel card it uses that card's own tint, text and border. */
function CarCount({ n, help, filled, tone, plain = false, label: labelText, testId = "earnings-kpi-cars" }: { n: number; help: string; filled: boolean; tone?: KpiCardTone; plain?: boolean; label?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  const label = labelText ?? carsLabel(n);
  const palette = tone ? KPI_CARD_TONES[tone] : null;
  const pill = filled
    ? { background: "rgba(17,17,20,0.12)", color: STATUS_ON_FILL }
    : palette
      ? { background: palette.iconBg, color: palette.title, borderColor: palette.border }
      : { background: "#F4F4F6", color: "#55555E" };
  const text = filled ? { color: STATUS_ON_FILL, opacity: 0.75 } : palette ? { color: palette.title } : { color: "#55555E" };
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={label}
            style={plain ? text : pill}
            className={plain ? "whitespace-nowrap text-[12px] font-semibold leading-4 tabular-nums" : `inline-flex h-[18px] items-center whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-none tabular-nums${filled || !palette ? "" : " border"}`}
            data-testid={testId}
          >
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-[260px] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">
          <div className="font-semibold">{label}</div>
          <div className="mt-1 text-[#55555E]">{help}</div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
