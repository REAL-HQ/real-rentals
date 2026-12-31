import { aheadCarRow, aheadFixedCents } from "@/lib/earnings-lookahead";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { WEEKLY_RATE_HELP, weeklyRateNote } from "./accounting/FleetPerformancePanel";
import { expenseBreakdown, fixedCostBreakdown, type CellBreakdown } from "@/lib/by-vehicle-breakdown";
import { searchRows } from "@/lib/accounting-overview";
import { useServerFn } from "@tanstack/react-start";
import { EXPENSES_CHANGED_EVENT } from "@/lib/expenses-changed-event";
import { sortRows, vehicleSortText, ariaSortValue } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { AdminTableScroll } from "./AdminTableScroll";
import { SortHeaderButton } from "./SortableColumnHeader";
import { LinkedVehicleCell } from "./VehicleCell";
import { RenterDurationLine } from "./VehicleRenterCell";
import { renterLengthLabel } from "@/lib/renter-tenure";
import { previousRentersLabel, type PeriodRenter } from "@/lib/by-vehicle-renter";
import { getOwnerPnlView } from "@/lib/owner-pnl.functions";
import { FIXED_COSTS_COPY, NET_GOAL_PER_CAR, formatDateUs, type ProjectedCarNet } from "@/lib/fixed-costs";
import { ownerPnlViewCsv, type OwnerPnlView, type PnlCarRow, type PnlPreset, type PnlRenterRow } from "@/lib/owner-pnl-range";
import type { OwnerPnlViewResponse } from "@/lib/owner-pnl.server";
import { readFor, readKey, type KeyedRead } from "@/lib/keyed-read";
import { withOwnerPnlFlight, type OwnerPnlLane } from "@/lib/owner-pnl-flight";
import { cachedOwnerPnlView, clearOwnerPnlViewCache, rememberOwnerPnlView } from "@/lib/owner-pnl-view-cache";
import type { OwnerIncomeSource } from "@/lib/owner-pnl";
import { EXPENSES_HELP } from "@/lib/earnings-hub";
import { attentionItems, factualNotes, rowIsZero, statementRows, visibleStatementRows, type AttentionItem, type StatementRow } from "@/lib/earnings-overview";
import { HelpTip } from "./accounting/HelpTip";
import { RESERVE_COLUMN_HELP, reserveRowTip } from "@/lib/reserve-balance";
import { partialMonthGoalReason } from "@/lib/partial-month-goal";
import { swapCellText, swapProjectedTip, type PeriodSwapMark } from "@/lib/earnings-swap-row";
import { groupSwapRows } from "@/lib/earnings-swap-group";
import { rowVehicleId, splitBookingRows } from "@/lib/earnings-booking-rows";
import { monthsText, projectionFactor, scaleProjected, type VehicleTablePeriod } from "@/lib/by-vehicle-period";
import { isOnboardingVehicle, overviewMonthShare, vehicleCreatedDay } from "@/lib/overview-car-share";
import { STATUS_BAND, STATUS_ON_FILL, STATUS_TEXT } from "@/lib/status-colors";
import { breakdownRows, type BreakdownRow } from "@/lib/earnings-breakdown";
import type { TableRows } from "./accounting/TableBits";
import type { BreakdownGrain } from "@/lib/earnings-page-scope";
import { buildEarningsStatement, scopeFromView, sumParts, type ArchivedMetricsRow, type CompanyMetricsRow, type EarningsMetrics, type EarningsStatement, type MetricParts, type MetricsScope } from "@/lib/earnings-metrics";
import { byVehicleExportRows } from "@/lib/by-vehicle-export";
import { breakdownExportRows, breakdownTotals, categoryExportRows, categoryPillRows, categoryTotalCents, renterExportRows, renterPillRows, renterTotalCents, sourceExportRows, sourcePillRows, sourceTotalCents, summaryExportRows } from "@/lib/earnings-pill-export";
import type { BreakdownTolls } from "@/lib/earnings-breakdown";

/**
 * Owner P&L, now Accounting > Overview for Owners (t870u). One Eastern Time
 * range, the prior period beside it. CSV and Print are built in the browser.
 * The read lives in useOwnerPnlView so Accounting fetches ONCE and the KPI
 * cards and this report show the same numbers. The period and the filters
 * are owned by Accounting (URL backed); this file only reads and renders.
 */

/** View switch (Dolmar, Nov 28 2026): one report at a time, same filters. */
export const PNL_VIEWS = [
  { id: "by_car", label: "By Vehicle" },
  { id: "by_category", label: "By Category" },
  { id: "by_month", label: "By Month" },
  { id: "by_source", label: "By Source" },
  { id: "by_renter", label: "By Renter" },
  { id: "summary", label: "Summary" },
] as const;
export type PnlViewId = (typeof PNL_VIEWS)[number]["id"];

export const PRESETS: { id: PnlPreset; label: string }[] = [
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "last_30", label: "Last 30 Days" },
  { id: "ytd", label: "YTD" },
  { id: "all_time", label: "All Time" },
  { id: "custom", label: "Custom" },
];

/** A By Vehicle row: the P&L's car details carrying the statement's figures for it. */
type CarTableRow = PnlCarRow & { metrics: EarningsMetrics; parts: MetricParts };

type CarSort = "label" | "weeklyRate" | "revenueCents" | "expenseCents" | "fixedCents" | "feesCents" | "netCents" | "reserveBalanceCents" | "allTimeRevenueCents" | "allTimeNetCents" | "projectedNetCents" | "paybackPct";

export function money(cents: number | null): string {
  if (cents === null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function netIsPartial(month: OwnerPnlView["current"]): boolean {
  return !month.feesComplete && month.revenueComplete && month.expensesComplete && month.refundsComplete;
}

export function downloadCsv(view: OwnerPnlView, tollsCents?: number | null) {
  const blob = new Blob([ownerPnlViewCsv(view, tollsCents)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `owner-pnl-${view.from}-to-${view.through}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const field = "rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm text-[#111114]";

export type OwnerPnlParams = {
  preset: PnlPreset;
  from: string;
  through: string;
  vehicleId: string;
  driverId: string;
  source: string;
  category: string;
  /**
   * Eastern Time day the read is for (useEasternDay). A new day re-reads, and a
   * response read on an earlier day is never shown: This Month on Dec 1 is
   * December, even on a page opened Nov 30.
   */
  day?: string;
  /** Also return every income line, so the Revenue ledger does not read again. */
  collectLines?: boolean;
  /** "chart" for the Earnings chart's own whole-year read, so the page's cards do not queue behind it. */
  lane?: OwnerPnlLane;
  /**
   * money-refresh.ts useMoneyRefreshTick(): a new value re-reads in the background, keeping the
   * last read on screen until the new one arrives (the same tick re-reads Upcoming and Overdue).
   */
  refreshTick?: number;
};

/** The one Owner P&L read. Refreshes when an expense is added or edited. */
export function useOwnerPnlView(params: OwnerPnlParams, enabled = true) {
  const read = useServerFn(getOwnerPnlView);
  const { preset, from, through, vehicleId, driverId, source, category, day = "", collectLines = false, lane = "page", refreshTick = 0 } = params;
  // The response is tagged with every param it was read for (keyed-read.ts): a
  // new period, filter or ET day shows Loading, never the last period's cards.
  const key = readKey({ preset, from: preset === "custom" ? from : "", through: preset === "custom" ? through : "", vehicleId, driverId, source, category, lines: collectLines ? "1" : "", day });
  // Coming back to the page: the last read for these params, if it was read on this money refresh tick.
  const [initialCache] = useState(() => (enabled ? cachedOwnerPnlView(key, refreshTick) : null));
  const [reading, setLoading] = useState(!initialCache);
  const [problem, setProblem] = useState<string | null>(null);
  const [stored, setStored] = useState<KeyedRead<OwnerPnlViewResponse> | null>(initialCache ? { key, value: initialCache.value } : null);
  const [expensesTick, setExpensesTick] = useState(0);
  // A refresh tick re-reads in the background: the read on screen stays until the new one lands.
  const [refreshing, setRefreshing] = useState(false);
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const lastTick = useRef(refreshTick);
  const lastExpensesTick = useRef(expensesTick);
  // Retry: the cards' Retry button, plus one automatic retry after a failed read
  // (a cold server right after a publish can fail or time out the first call).
  // It reuses the refresh tick, so a retry is just another refresh.
  const autoRetried = useRef(false);
  const retry = useCallback(() => { clearOwnerPnlViewCache(); setExpensesTick((n) => n + 1); }, []);
  useEffect(() => {
    const onChange = () => { clearOwnerPnlViewCache(); setExpensesTick((n) => n + 1); };
    window.addEventListener(EXPENSES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (preset === "custom" && (!from || !through)) return;
    let cancelled = false;
    const byTick = refreshTick !== lastTick.current;
    lastTick.current = refreshTick;
    // Retry and an expense change always read again.
    const forced = expensesTick !== lastExpensesTick.current;
    lastExpensesTick.current = expensesTick;
    const cached = byTick || forced ? null : cachedOwnerPnlView(key, refreshTick);
    // Fresh (under 60 seconds, same money refresh tick): show it and do not read again.
    if (cached?.fresh) {
      setStored({ key, value: cached.value });
      setProblem(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    // Older than 60 seconds: keep it on screen and re-read in the background.
    if (cached) setStored({ key, value: cached.value });
    const background = byTick && !!readFor(storedRef.current, key);
    const cachedBackground = background || !!cached;
    setRefreshing(cachedBackground);
    if (!cachedBackground) {
      setLoading(true);
      setProblem(null);
    }
    // The retry and a filter change wait. A second full read does not start
    // while this one is still in flight.
    void withOwnerPnlFlight(async () => {
      if (cancelled) return;
      try {
        const result = await read({
          data: {
            preset,
            from: preset === "custom" ? from : undefined,
            through: preset === "custom" ? through : undefined,
            vehicleId: vehicleId || null,
            driverId: driverId || null,
            source: (source || null) as OwnerIncomeSource | null,
            category: category || null,
            collectLines,
          },
        });
        if (cancelled) return;
        autoRetried.current = false;
        rememberOwnerPnlView(key, refreshTick, result);
        setStored({ key, value: result });
      } catch (error: unknown) {
        if (cancelled) return;
        if (!autoRetried.current) {
          autoRetried.current = true;
          window.setTimeout(() => { if (!cancelled) setExpensesTick((n) => n + 1); }, 1500);
          return;
        }
        setProblem(error instanceof Error ? error.message : "Admin P&L unavailable");
      } finally {
        if (!cancelled) { setLoading(false); setRefreshing(false); }
      }
    }, lane);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, enabled, key, expensesTick, refreshTick]);

  // Only the response read for these exact params (period, filters, ET day) is ever shown.
  const response = readFor(stored, key);
  const loading = reading || (enabled && !response && !problem);
  const view = response?.status === "ready" ? response.view : null;
  return { response, view, loading, problem, refreshing, key, retry };
}

/**
 * By Vehicle's own filters (Vehicle, Month, Year in the toolbar). They replace the page's top date
 * filter for that table only; `view` is the Owner P&L read for that month or year.
 */
export type CarPeriodControl = {
  view: OwnerPnlView | null;
  loading: boolean;
  problem: string | null;
  /** "" for All Vehicles. Narrows the rows. */
  vehicleId: string;
  /** True when the chosen month has not started, so there is nothing to read. */
  future: boolean;
  /** A look-ahead period (earnings-lookahead.ts): Revenue reads Upcoming and Fixed Costs the fixed costs ahead. */
  ahead?: boolean;
  /** The period in view: its label, whether it is still running, and what Projected Net is scaled to. */
  period?: VehiclePeriodInfo;
  /** Eastern Time today, for the All Time projection. */
  today?: string;
  /** The fleet-wide monthly net goal just saved, in cents. Used for the gap lines until the re-read arrives. */
  fleetGoalCents?: number | null;
};
export type VehiclePeriodInfo = Pick<VehicleTablePeriod, "kind" | "label" | "from" | "end" | "soFar" | "toDate">;

/** A car's projection scaled to the period in view. `monthly*` keep the one-month figures for the tooltip. */
export type ScaledProjected = ProjectedCarNet & { monthlyNetCents: number | null; monthlyGoalCents: number; factor: number };

/**
 * Projected Net and the goal for the period in view: the car's monthly projection and its monthly
 * goal (its override, else the fleet goal) times the same factor (by-vehicle-period projectionFactor).
 * A period with nothing to count for the car has no figure.
 */
export function scaleCarProjection(row: Pick<PnlCarRow, "projected" | "firstRentalDate" | "createdAt" | "vehicleStatus">, input: { period: VehiclePeriodInfo | null | undefined; since?: string | null | undefined; today?: string | undefined; fleetGoalCents?: number | null | undefined }): ScaledProjected | undefined {
  if (!row.projected || isOnboardingVehicle(row.vehicleStatus)) return undefined;
  const monthly = !row.projected.goalOverridden && input.fleetGoalCents != null ? { ...row.projected, goalCents: input.fleetGoalCents } : row.projected;
  const created = vehicleCreatedDay(row.createdAt);
  const first = [row.firstRentalDate, created].filter((d): d is string => !!d).sort().pop() ?? row.firstRentalDate;
  const factor = input.period ? projectionFactor(input.period, { firstRentalDate: first, since: input.since }, input.today ?? "") : 1;
  const monthShare = input.period && (input.period.kind === "month" || input.period.kind === "day" || input.period.kind === "week") && input.period.from
    ? overviewMonthShare({ month: input.period.from.slice(0, 7), createdAt: row.createdAt, status: row.vehicleStatus })
    : 1;
  const scaled = scaleProjected(monthly, factor * monthShare);
  return factor * monthShare > 0 ? scaled : { ...scaled, netCents: null };
}

/**
 * The Overview report. Compact Summary, By Vehicle, By Category or By Month: one
 * at a time, so the statement, the car table and the month table are never
 * all on screen together. All-time totals show only under All Time.
 */
export function OwnerPnlReport({
  view,
  pnlView,
  q = "",
  vehicleText,
  tollsCents,
  carPeriod,
  grain = "month",
  statement: pageStatement,
  earningsScope,
  breakdownTolls = null,
  onExportRows,
}: {
  /** The page's one set of figures (lib/earnings-metrics.ts). Without it the table builds the same statement from `view` alone. */
  statement?: EarningsStatement | null;
  /** The page's period and filters. Without it the scope is read back from the view. */
  earningsScope?: MetricsScope;
  /** Toll and ticket bills by day and by month, for the By Day / Week / Month table. */
  breakdownTolls?: BreakdownTolls;
  /** The rows of the pill on screen, as shown (search, sort, special rows, Total), for Export CSV. Every pill reports its own. */
  onExportRows?: (pill: PnlViewId, rows: TableRows) => void;
  /** The "By Month" pill's grouping: the period by day, by week or by month. */
  grain?: BreakdownGrain;
  view: OwnerPnlView;
  pnlView: PnlViewId;
  /** Accounting toolbar search: narrows the By Vehicle, By Category and renter tables, never the totals. */
  q?: string;
  vehicleText?: Map<string, string>;
  /** Same toll and ticket cents the Earnings tiles subtract from Net. */
  tollsCents?: number | null;
  /** By Vehicle's own filters. Without them the table follows the page period, as before. */
  carPeriod?: CarPeriodControl;
}) {
  const [sort, setSort] = useState<CarSort>("netCents");
  // Hovering one car of a swap softly highlights its partner rows too.
  const [hoveredSwap, setHoveredSwap] = useState<string | null>(null);
  const [sortDesc, setSortDesc] = useState(true);
  // The By Vehicle table reads its own month or year when it has one; every other report keeps `view`.
  const carView = carPeriod ? carPeriod.view : view;
  const carPick = carPeriod?.vehicleId ?? "";
  const ahead = !!carPeriod?.ahead;
  const period = carPeriod?.period ?? null;
  const periodToday = carPeriod?.today;
  const fleetGoalCents = carPeriod?.fleetGoalCents ?? null;
  const fixedSince = carView?.fixed?.since ?? null;
  // The days the Fixed Costs cell counts, for the popover's share line. Without the table's own period it is the page range.
  const fixedSpan = useMemo(() => period
    ? { from: period.from, end: period.end, since: fixedSince, today: periodToday }
    : carView && carView.preset !== "all_time" ? { from: carView.from, end: carView.through, since: fixedSince, today: carView.through }
    : null, [period, fixedSince, periodToday, carView]);
  // Every figure in the table comes from the one statement (lib/earnings-metrics.ts).
  const scope = useMemo(() => earningsScope ?? scopeFromView(carView ?? view, { today: periodToday, end: period?.end }), [earningsScope, carView, view, periodToday, period]);
  const statement = useMemo(
    () => pageStatement ?? (carView ? buildEarningsStatement({ view: carView, tollsCents, outlook: null, scope }) : null),
    [pageStatement, carView, tollsCents, scope],
  );
  // A car row: the P&L's car details with the statement's figures. The goal is the car's monthly goal scaled to the period.
  const cars = useMemo(() => {
    const rows = (statement?.cars ?? []).filter((row) => !carPick || row.car.id === carPick).map(({ car, metrics, parts }): CarTableRow => {
      const goal = scaleCarProjection(car, { period, since: fixedSince, today: periodToday, fleetGoalCents });
      return {
        ...car,
        revenueCents: metrics.revenueCents,
        netCents: metrics.actualNetCents,
        ...(goal ? { projected: { ...goal, netCents: metrics.projectedNetCents }, projectedNetCents: metrics.projectedNetCents } : {}),
        metrics,
        parts,
      };
    });
    // One row per booking: a renter who swapped off a car keeps it, a later renter gets a row of their own (Dolmar, Dec 29 2026).
    const shown = ahead ? rows.map((row) => aheadCarRow(row)) : rows;
    const booked = (carView ?? view).preset === "all_time" ? shown.map((row) => ({ ...row, vehicleId: row.id })) : splitBookingRows(shown);
    // A renter's swap cars stay next to each other under every sort (Dolmar, Dec 26 2026).
    return groupSwapRows(sortCars(searchCarRows(booked, q, vehicleText), sort, sortDesc));
  }, [statement, carPick, sort, sortDesc, q, vehicleText, period, periodToday, fleetGoalCents, fixedSince, carView, view, ahead]);
  // Archived Vehicles and Company Costs are not cars, so a search hides them (and Total then sums what is shown).
  const searching = q.trim() !== "";
  const archivedRow = !searching && !carPick ? statement?.archived ?? null : null;
  const companyRow = !searching && !carPick ? statement?.company ?? null : null;
  const swapPositions = cars.positions;
  const totals = useMemo(() => carTotals(cars.rows), [cars]);
  const totalMetrics = useMemo(
    () => sumParts([...cars.rows.map((row) => row.parts), ...(archivedRow ? [archivedRow.parts] : []), ...(companyRow ? [companyRow.parts] : [])]),
    [cars, archivedRow, companyRow],
  );
  const totalProjected = totals.projected ? { ...totals.projected, netCents: totalMetrics.projectedNetCents } : undefined;
  useEffect(() => {
    if (!onExportRows || pnlView !== "by_car") return;
    onExportRows("by_car", byVehicleExportRows({
      cars: cars.rows.map((row) => ({ label: row.label, plate: row.plate, renter: row.periodRenter?.name ?? (row.inFleet === false ? null : "Unassigned"), weeklyRate: row.weeklyRate, waiverWeekly: row.waiverWeekly, metrics: row.metrics, goalCents: row.projected?.goalCents, reserveCents: row.reserveBalanceCents })),
      archived: archivedRow,
      company: companyRow,
      totals: totalMetrics,
      totalGoalCents: totals.projected?.goalCents,
      totalReserveCents: totals.reserveBalanceCents,
    }));
  }, [onExportRows, pnlView, cars, archivedRow, companyRow, totalMetrics, totals]);
  const breakdown = useMemo(() => breakdownRows(view, grain, breakdownTolls), [view, grain, breakdownTolls]);
  const monthlyGoalCents = fleetGoalCents ?? Math.round(((carView ?? view).fixed?.netGoal ?? NET_GOAL_PER_CAR) * 100);
  // The other pills add up to the cards: a row is added for whatever the listed rows do not hold (refunds, income with no renter).
  const periodRevenue = statement?.period?.revenueCents ?? null;
  // The rows and the Total of each pill come from lib/earnings-pill-export.ts, which also builds its Export CSV.
  const renterRows = useMemo(() => renterPillRows(view, q, periodRevenue), [view, q, periodRevenue]);
  const categoryRows = useMemo(() => categoryPillRows(view, tollsCents, scope, q), [view, tollsCents, scope, q]);
  const breakdownTotal = useMemo(() => breakdownTotals(breakdown), [breakdown]);
  const allTime = (carView ?? view).preset === "all_time";
  const lines = useMemo(() => statementRows({ ...view, tollsCents }), [view, tollsCents]);
  const sourceRows = useMemo(() => sourcePillRows(view, q, periodRevenue), [view, q, periodRevenue]);
  const attention = attentionItems({
    openCents: view.receivables.openCents,
    openCount: view.receivables.openCount,
    depositsHeldCents: view.receivables.depositsHeldCents,
    depositCount: view.receivables.depositCount,
    unattributedRevenueCents: view.current.unattributedRevenueCents,
    unattributedCount: view.unattributed.length,
    depositsExcludedCents: view.current.depositsExcludedCents,
    depositRefundsExcludedCents: view.current.depositRefundsExcludedCents,
  });
  const notices = factualNotes(view.notes);

  const showReserve = !!(carView ?? view).reserveBalance?.known;
  // Net / Mo comes with the Fixed Costs basis; without it the column is left out.
  const showProjected = !!(carView ?? view).fixed;
  const showFixed = !!(carView ?? view).fixed;

  // All Time adds Payback, so its cells sit a little closer and the table still fits a 1280px screen.
  const cellPad = allTime ? "px-0.5" : "px-1.5";

  function toggleSort(key: CarSort) {
    if (sort === key) setSortDesc((value) => !value);
    else {
      setSort(key);
      setSortDesc(key !== "label");
    }
  }

  return (
    <div className="owner-pnl space-y-5" data-testid="owner-pnl-report">
      <style>{PRINT_CSS}</style>
      <style>{SWAP_GROUP_CSS}</style>
      {/* Summary | By Vehicle | By Category | By Month, Export CSV and Print live in the Accounting toolbar (t874u). */}
      {/* The range ("Dec 1 to Dec 31 vs Nov 1 to Nov 30") is on the Accounting summary line, one compact line under the cards (t918u). */}
      {!view.current.revenueComplete && <p className="text-sm text-[#D03020]">Revenue Is Incomplete. Amounts that depend on it are left blank.</p>}
      {!view.current.expensesComplete && <p className="text-sm text-[#D03020]">Expenses Are Incomplete. Amounts that depend on them are left blank.</p>}
      {!view.current.refundsComplete && <p className="text-sm text-[#D03020]">Refunds Are Incomplete. Amounts that depend on them are left blank.</p>}
      {view.current.unmatched.length > 0 && <p className="text-sm text-[#D03020]">Partial Coverage. A recorded Stripe payment has no Payment Intent, charge, invoice, or payment reference, so it is excluded.</p>}
      {(netIsPartial(view.current) || (view.previous && netIsPartial(view.previous))) && <p className="text-sm text-[#D03020]">Stripe fees are Unavailable, so the net is Partial.</p>}
      {!view.feesInNet && <p className="text-sm text-[#55555E]">Stripe fees stay on the company total. This filtered net does not subtract them.</p>}

      {/* All-time totals are not repeated here: under All Time the Accounting cards above ARE all-time, and under any other period they stay hidden (t870u). The CSV keeps its all-time columns. */}

      {pnlView === "summary" && (
        <>
          <PnlStatement rows={lines} onShown={(rows) => onExportRows?.("summary", summaryExportRows(rows))} />
          <NeedsAttention view={view} items={attention} />
        </>
      )}

      {pnlView === "by_source" && (
        <Section title="Income By Source" help="Where payments came from." testId="pnl-by-source">
          {view.current.sources.length === 0 ? <Empty>Source totals are blank until income is complete.</Empty> : sourceRows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Income In This Range"}</Empty> : (
            <SimpleTable
              limit={5}
              columns={[
                { key: "source", header: "Source", kind: "text", get: (row) => row.label, cell: (row) => row.label },
                { key: "range", header: "This Range", kind: "number", firstDir: "desc", align: "right", get: (row) => row.cents, cell: (row) => money(row.cents) },
              ]}
              rows={sourceRows}
              rowKey={(row) => row.label}
              total={{ source: "Total", range: money(sourceTotalCents(sourceRows)) }}
              onOrder={(rows) => onExportRows?.("by_source", sourceExportRows(rows))}
            />
          )}
        </Section>
      )}

      {pnlView === "by_renter" && (
        <Section title="Revenue By Renter" help="Revenue tied to each renter." testId="pnl-by-renter">
          {renterRows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Renter Totals In This Range"}</Empty> : (
            <SimpleTable
              limit={5}
              columns={[
                { key: "renter", header: "Renter", kind: "text", get: (row) => row.name, cell: (row) => <ByRenterName row={row} /> },
                { key: "rentalLength", header: "Rental Length", kind: "number", firstDir: "desc", align: "right", get: (row) => row.rentalLengthDays ?? null, cell: (row) => (row.id === "remainder" ? "" : renterLengthLabel(row.rentalLengthDays ?? null)) },
                { key: "revenue", header: "Revenue", kind: "number", firstDir: "desc", align: "right", get: (row) => row.revenueCents, cell: (row) => money(row.revenueCents) },
              ]}
              rows={renterRows}
              rowKey={(row) => row.id}
              initialSort="revenue"
              total={{ renter: "Total", revenue: money(renterTotalCents(renterRows)) }}
              onOrder={(rows) => onExportRows?.("by_renter", renterExportRows(rows))}
            />
          )}
        </Section>
      )}

      {pnlView === "by_month" && (
        <Section title={BREAKDOWN_TITLE[grain]} help={breakdownHelp(grain, view.trendCapped)} testId="pnl-by-month">
          {breakdown.length === 0 ? <Empty>{grain === "month" ? "No Months In This Range" : grain === "week" ? "No Weeks In This Range" : "No Days In This Range"}</Empty> : (
            <SimpleTable
              columns={[
                { key: "month", header: grain === "day" ? "Day" : grain === "week" ? "Week" : "Month", kind: "date", get: (point) => point.key, cell: (point) => point.label },
                { key: "revenue", header: "Revenue", kind: "number", firstDir: "desc", align: "right", get: (point) => point.revenueCents, cell: (point) => money(point.revenueCents) },
                ...(breakdownTotal.refundsCents !== 0 ? [{ key: "refunds", header: "Refunds", help: "Money returned to renters.", kind: "number" as const, firstDir: "desc" as const, align: "right" as const, get: (point: BreakdownRow) => point.refundsCents ?? 0, cell: (point: BreakdownRow) => money(point.refundsCents ?? 0) }] : []),
                { key: "expenses", header: "Expenses", help: EXPENSES_HELP, kind: "number", firstDir: "desc", align: "right", get: (point) => point.expenseCents, cell: (point) => money(point.expenseCents) },
                ...(view.fixed ? [{ key: "fixed", header: "Fixed Costs", help: "Monthly fixed costs, counted on the 1st.", kind: "number" as const, firstDir: "desc" as const, align: "right" as const, get: (point: BreakdownRow) => point.fixedCents ?? 0, cell: (point: BreakdownRow) => money(point.fixedCents ?? 0) }] : []),
                { key: "company", header: "Fees And Tolls", help: "Processing fees and toll bills.", kind: "number" as const, firstDir: "desc" as const, align: "right" as const, get: (point: BreakdownRow) => point.companyCents ?? 0, cell: (point: BreakdownRow) => money(point.companyCents ?? 0) },
                { key: "net", header: "Net", kind: "number", firstDir: "desc", align: "right", get: (point) => point.netCents, cell: (point) => money(point.netCents) },
              ]}
              rows={breakdown}
              rowKey={(point) => point.key}
              total={{
                month: "Total",
                revenue: money(breakdownTotal.revenueCents),
                refunds: money(breakdownTotal.refundsCents),
                expenses: money(breakdownTotal.expenseCents),
                fixed: money(breakdownTotal.fixedCents),
                company: money(breakdownTotal.companyCents),
                net: money(breakdownTotal.netCents),
              }}
              onOrder={(rows) => onExportRows?.("by_month", breakdownExportRows(rows, grain, !!view.fixed))}
            />
          )}
        </Section>
      )}

      {pnlView === "by_category" && (
        <Section title="Category Breakdown" help="Expenses grouped by category." testId="pnl-by-category">
          {categoryRows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Expenses In This Range"}</Empty> : (
            <SimpleTable
              columns={[
                { key: "category", header: "Category", kind: "text", get: (row) => row.label, cell: (row) => row.label },
                { key: "range", header: "This Range", kind: "number", firstDir: "desc", align: "right", get: (row) => row.cents, cell: (row) => money(row.cents) },
              ]}
              rows={categoryRows}
              rowKey={(row) => row.key}
              total={{ category: "Total", range: money(categoryTotalCents(categoryRows)) }}
              onOrder={(rows) => onExportRows?.("by_category", categoryExportRows(rows))}
            />
          )}
        </Section>
      )}

      {pnlView === "by_car" && (
        <>
          {/* No heading, link or footnotes here (Dolmar, Dec 8 2026): the filters are in the toolbar and every explanation is in a column (?) tooltip. */}
          <section className="space-y-3" data-testid="pnl-by-vehicle">
            {carPeriod && !carView ? (
              carPeriod.future ? <Empty>No Vehicle Totals In This Range</Empty>
                : carPeriod.problem ? <p className="text-sm text-[#D03020]" data-testid="pnl-car-period-problem">{carPeriod.problem}</p> : <p className="text-sm text-[#55555E]" data-testid="pnl-car-period-loading">Loading</p>
            ) : cars.rows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Vehicle Totals In This Range"}</Empty> : (
              <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
                <table className="w-full text-sm">
                  {/* Every column is centered under its title (Dolmar, Dec 8 2026); only Vehicle stays left. */}
                  <thead className="bg-[#FAFAFB] text-left">
                    <tr>
                      <SortHead label="Vehicle" help={VEHICLE_COLUMN_HELP} active={sort === "label"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("label")} pad="px-1.5" />
                      <SortHead wrap label="Weekly Rate" help={WEEKLY_RATE_HELP} align="center" active={sort === "weeklyRate"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("weeklyRate")} pad={cellPad} />
                      <SortHead label={ahead ? "Upcoming" : "Revenue"} align="center" active={sort === "revenueCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("revenueCents")} pad={cellPad} />
                      <SortHead label="Expenses" help={EXPENSES_HELP} align="center" active={sort === "expenseCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("expenseCents")} pad={cellPad} />
                      {showFixed ? <SortHead wrap label="Fixed Costs" sub={period?.from ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(period.from.slice(5, 7)) - 1] : null} help={fixedColumnHelp(period)} align="center" active={sort === "fixedCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("fixedCents")} pad={cellPad} /> : null}
                      <SortHead label="Fees" help={FEES_COLUMN_HELP} align="center" active={sort === "feesCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("feesCents")} pad={cellPad} />
                      {/* Payback shows under All Time only. The table always ends Actual Net, Projected Net, Reserve. */}
                      {allTime ? <SortHead label="Payback" title={PAYBACK_HELP} align="center" active={sort === "paybackPct"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("paybackPct")} pad={cellPad} /> : null}
                      <SortHead wrap band="green" label="Actual Net" help={actualNetHelp(period)} align="center" active={sort === "netCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("netCents")} pad={cellPad} />
                      {showProjected ? <SortHead wrap band="yellow" label="Projected Net" help={projectedNetHelp(period, monthlyGoalCents)} align="center" active={sort === "projectedNetCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("projectedNetCents")} pad={cellPad} /> : null}
                      {/* Reserve stays the last column. */}
                      {showReserve ? <SortHead label="Reserve" help={RESERVE_COLUMN_HELP} align="center" active={sort === "reserveBalanceCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("reserveBalanceCents")} pad={cellPad} /> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {cars.rows.map((row) => {
                      const swapAt = swapPositions.get(row.id);
                      const swapClass = swapAt
                        ? " pnl-swap-row" + (swapAt.first ? " pnl-swap-first" : "") + (swapAt.last ? " pnl-swap-last" : "") + (hoveredSwap && hoveredSwap === swapAt.groupId ? " pnl-swap-hover" : "")
                        : "";
                      return (
                      <tr
                        key={row.id}
                        className={"border-t border-[#EDEDF0]" + swapClass}
                        {...(swapAt ? {
                          "data-swap-group": swapAt.groupId,
                          "data-swap-index": swapAt.index,
                          onMouseEnter: () => setHoveredSwap(swapAt.groupId),
                          onMouseLeave: () => setHoveredSwap(null),
                        } : {})}
                      >
                        {/* Wide enough for the three-line Vehicle stack in every view; a longer name still ends in an ellipsis rather than pushing the table past the screen. */}
                        <td className={`min-w-0 ${allTime ? "pl-1.5 pr-0.5" : cellPad} py-3 ${allTime ? "max-w-[15rem]" : "max-w-[18rem]"}`}>
                          <LinkedVehicleCell
                            vehicleId={rowVehicleId(row)}
                            fallback={{ label: row.label, year: row.year, make: row.make, model: row.model, plate: row.plate, vinLast6: row.vinLast6 }}
                            thumbnailPath={row.thumbnailPath ?? null}
                            compactPlateVin
                            titleExtra={row.periodSwap ? <SwapTag role={row.periodSwap.role} /> : null}
                            after={<CurrentRenter renter={row.periodRenter} />}
                          />
                        </td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-car-weekly-rate" title={weeklyRateNote({ weeklyRate: row.weeklyRate ?? null, weeklyRateSource: row.weeklyRateSource ?? null, weeklyRateCount: row.weeklyRateCount ?? 0 })}><WeeklyRateCell weeklyRate={row.weeklyRate ?? null} waiverWeekly={row.waiverWeekly ?? null} /></td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>{money(row.revenueCents)}</td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-car-expenses"><BreakdownCell title="Expenses" amount={money(row.expenseCents)} breakdown={expenseBreakdown(row)} /></td>
                        {showFixed ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-car-fixed"><BreakdownCell title="Fixed Costs" amount={money(row.fixedCents ?? 0)} breakdown={fixedCostBreakdown(row, fixedSpan)} /></td> : null}
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-car-fees">{row.feesCents == null ? "-" : money(row.metrics.feesCents)}</td>
                        {allTime ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-car-payback">{row.paybackPct === null ? "-" : `${row.paybackPct}%`}</td> : null}
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("green")} data-band="green" data-testid="pnl-car-net"><ActualNetCell cents={row.netCents} period={period} /></td>
                        {showProjected ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("yellow")} data-band="yellow" data-testid="pnl-car-projected"><ProjectedNetCell projected={row.projected} period={period} metrics={row.metrics} firstRentedDay={row.firstRentedDayInRange} createdAt={row.createdAt} periodSwap={row.periodSwap} swapTip={swapTipFor(row, [...cars.rows.map((shown) => ({ car: shown, metrics: shown.metrics })), ...(statement?.cars ?? [])])} /></td> : null}
                        {showReserve ? (
                          <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-car-reserve" title={row.reserve ? reserveRowTip(row.reserve, money) : undefined}>
                            <span className="cursor-help underline decoration-dotted decoration-[#B4B4BC] underline-offset-4" style={{ color: (row.reserveBalanceCents ?? 0) > 0 ? STATUS_TEXT.green : undefined }}>{money(row.reserveBalanceCents ?? 0)}</span>
                          </td>
                        ) : null}
                      </tr>
                      );
                    })}
                    {/* Cars no longer in the fleet: their history in the period, as one row, so Total holds it. */}
                    {archivedRow ? (
                      <tr className="border-t border-[#EDEDF0]" data-testid="pnl-archived-row">
                        <td className={`${allTime ? "pl-1.5 pr-0.5" : cellPad} py-3 text-left`}><ArchivedLabel row={archivedRow} /></td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>-</td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-archived-revenue">{money(archivedRow.metrics.revenueCents)}</td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-archived-expenses">{money(archivedRow.metrics.vehicleExpenseCents)}</td>
                        {showFixed ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>{money(archivedRow.metrics.fixedCents)}</td> : null}
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-archived-fees">{money(archivedRow.metrics.feesCents)}</td>
                        {allTime ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} /> : null}
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("green")} data-band="green" data-testid="pnl-archived-net"><ActualNetCell cents={archivedRow.metrics.actualNetCents} /></td>
                        {showProjected ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("yellow")} data-band="yellow" data-testid="pnl-archived-projected"><SpecialProjected metrics={archivedRow.metrics} /></td> : null}
                        {showReserve ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>-</td> : null}
                      </tr>
                    ) : null}
                    {/* Costs not split by car: Stripe fees, tolls and tickets, Spare Trackers. Shown for All Vehicles only. */}
                    {companyRow ? (
                      <tr className="border-t border-[#EDEDF0]" data-testid="pnl-company-row">
                        <td className={`${allTime ? "pl-1.5 pr-0.5" : cellPad} py-3 text-left`}>
                          <span className="inline-flex items-center gap-1 font-medium">Company Costs <HelpTip label="Company Costs" help={COMPANY_COSTS_HELP} /></span>
                        </td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>-</td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>-</td>
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-company-expenses"><BreakdownCell title="Company Costs" amount={money(companyRow.metrics.companyCents)} breakdown={companyBreakdown(companyRow)} /></td>
                        {showFixed ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>{(ahead ? aheadFixedCents(companyRow.metrics) : companyRow.metrics.fixedCents) ? money(ahead ? aheadFixedCents(companyRow.metrics) : companyRow.metrics.fixedCents) : "-"}</td> : null}
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-company-fees">{money(companyRow.metrics.feesCents)}</td>
                        {allTime ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} /> : null}
                        <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("green")} data-band="green" data-testid="pnl-company-net"><ActualNetCell cents={companyRow.metrics.actualNetCents} /></td>
                        {showProjected ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("yellow")} data-band="yellow" data-testid="pnl-company-projected"><SpecialProjected metrics={companyRow.metrics} aheadLabel="Spare GPS Trackers for months not started yet" /></td> : null}
                        {showReserve ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`}>-</td> : null}
                      </tr>
                    ) : null}
                  </tbody>
                  {/* Total: the sum of the rows above, pinned to the bottom of the screen while the table scrolls. */}
                  <tfoot data-testid="pnl-car-total">
                    <tr className="pnl-total-row border-t border-[#D6D6DB] font-semibold">
                      <td className={`${allTime ? "pl-1.5 pr-0.5" : cellPad} py-3 text-left`} data-testid="pnl-total-label">Total</td>
                      <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-weekly-rate" title="The average weekly rate of the cars shown that have one. A sum of weekly rates would not be a figure for this period.">
                        {totals.weeklyRateAvgCents === null ? "-" : (
                          <span className="inline-flex flex-col items-center leading-tight">
                            <span>{money(totals.weeklyRateAvgCents)}</span>
                            <span className="text-[11px] font-medium" style={{ color: STATUS_TEXT.gray }}>avg</span>
                          </span>
                        )}
                      </td>
                      <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-revenue">{money(ahead ? totalMetrics.projectedRevenueCents : totalMetrics.revenueCents)}</td>
                      <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-expenses" title={totalMetrics.companyCents ? `Vehicle expenses ${money(totalMetrics.vehicleExpenseCents)} plus Company Costs ${money(totalMetrics.companyCents)}. With Fixed Costs and Fees this is the Expenses card: ${money(totalMetrics.expensesCents)}.` : undefined}>{money(totalMetrics.vehicleExpenseCents + totalMetrics.companyCents)}</td>
                      {showFixed ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-fixed">{money(ahead ? aheadFixedCents(totalMetrics) : totalMetrics.fixedCents)}</td> : null}
                      <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-fees">{money(totalMetrics.feesCents)}</td>
                      {/* A fleet payback would need every car's purchase price; several have none, so it is left blank. */}
                      {allTime ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-payback" /> : null}
                      <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("green")} data-band="green" data-testid="pnl-total-net"><ActualNetCell cents={totalMetrics.actualNetCents} period={period} /></td>
                      {showProjected ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} style={columnBand("yellow")} data-band="yellow" data-testid="pnl-total-projected"><ProjectedNetCell projected={totalProjected} period={period} fleet metrics={totalMetrics} /></td> : null}
                      {showReserve ? <td className={`${cellPad} py-3 text-center tabular-nums whitespace-nowrap`} data-testid="pnl-total-reserve"><span style={{ color: totals.reserveBalanceCents > 0 ? STATUS_TEXT.green : undefined }}>{money(totals.reserveBalanceCents)}</span></td> : null}
                    </tr>
                  </tfoot>
                </table>
              </AdminTableScroll>
            )}
          </section>
        </>
      )}

      {/* By Vehicle carries no footnotes: its notes are in the column tooltips, and a read that fails leaves the cell blank. */}
      {pnlView !== "by_car" && notices.length > 0 && (
        <ul className="space-y-1 text-[13px] text-[#55555E]" data-testid="pnl-notices">
          {notices.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
    </div>
  );
}

const BREAKDOWN_TITLE: Record<BreakdownGrain, string> = { day: "Daily Performance", week: "Weekly Performance", month: "Monthly Performance" };

function breakdownHelp(grain: BreakdownGrain, capped: boolean): string {
  if (grain === "day") return "Revenue, costs and net by day.";
  if (grain === "week") return "Revenue, costs and net by week.";
  return capped ? "The latest 36 months." : "Revenue, costs and net by month.";
}

/**
 * The cars By Vehicle lists: every car still in the fleet, with or without anything in the period.
 * A car that is sold, retired, totaled or archived (PnlCarRow.inFleet false) is hidden. Rows that
 * carry no fleet flag (Fixed Costs off) are all kept.
 */
export function fleetCars<T extends { inFleet?: boolean }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.inFleet !== false);
}

export type CarTotals = {
  revenueCents: number;
  expenseCents: number;
  fixedCents: number;
  netCents: number;
  reserveBalanceCents: number;
  /** The average weekly rate of the rows that have one, in cents. Null when none has. */
  weeklyRateAvgCents: number | null;
  /**
   * Projected Net for the rows shown and the combined goal: the sum of each row's projected net,
   * against the sum of each row's goal for the period (its monthly goal, scaled like the row).
   * Undefined when no row carries a projection.
   */
  projected: ProjectedCarNet | undefined;
  count: number;
};

/** The Total row: each figure is the sum of the visible rows, so it follows the vehicle filter, Filters and search. */
export function carTotals(rows: readonly Pick<PnlCarRow, "revenueCents" | "expenseCents" | "fixedCents" | "netCents" | "reserveBalanceCents" | "weeklyRate" | "projected">[]): CarTotals {
  let revenueCents = 0;
  let expenseCents = 0;
  let fixedCents = 0;
  let netCents = 0;
  let reserveBalanceCents = 0;
  let rateCents = 0;
  let rated = 0;
  let projectedNet = 0;
  let goalCents = 0;
  let projectedRows = 0;
  let projectedKnown = 0;
  for (const row of rows) {
    revenueCents += row.revenueCents;
    expenseCents += row.expenseCents;
    fixedCents += row.fixedCents ?? 0;
    netCents += row.netCents;
    reserveBalanceCents += row.reserveBalanceCents ?? 0;
    if (row.weeklyRate != null) { rateCents += Math.round(row.weeklyRate * 100); rated += 1; }
    if (row.projected) {
      projectedRows += 1;
      goalCents += row.projected.goalCents;
      if (row.projected.netCents !== null) { projectedNet += row.projected.netCents; projectedKnown += 1; }
    }
  }
  const first = rows.find((row) => row.projected)?.projected;
  return {
    revenueCents,
    expenseCents,
    fixedCents,
    netCents,
    reserveBalanceCents,
    weeklyRateAvgCents: rated > 0 ? Math.round(rateCents / rated) : null,
    projected: first && projectedRows > 0 ? { ...first, netCents: projectedKnown > 0 ? projectedNet : null, goalCents, goalOverridden: false } : undefined,
    count: rows.length,
  };
}

/** What the period in view is called in a tooltip. Without the table's own period it is the page period. */
function periodName(period: VehiclePeriodInfo | null | undefined): string {
  return period ? period.label : "the period chosen";
}

/** One sentence for a period still running: the actual columns stop today, Projected Net does not. */
function soFarNote(period: VehiclePeriodInfo | null | undefined): string {
  return period?.soFar && period.toDate
    ? ` This period is still running, so Revenue, Expenses and Actual Net run through today: ${period.toDate}. That is the "so far" tag, and it is why they match the Actual Net (So Far) card. Fixed Costs are already in full. Projected Net is the full-period figure.`
    : "";
}

/** Actual Net column help. It names the period in view; the header carries no period suffix. */
export function actualNetHelp(period: VehiclePeriodInfo | null | undefined): string {
  return "Revenue minus expenses for this car.";
}

/** How the Fixed Costs cell is built. The per-car lines are in the cell's popover. */
export function fixedColumnHelp(period: VehiclePeriodInfo | null | undefined): string {
  const month = period?.from && /^\d{4}-\d{2}/.test(period.from) ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(period.from.slice(5, 7)) - 1] : null;
  return month ? `${month} fixed costs for this car.` : "Fixed costs for this car.";
}

/** Projected Net column help: the one definition, and the goal it is compared with. */
export function projectedNetHelp(period: VehiclePeriodInfo | null | undefined, monthlyGoalCents: number): string {
  return "Expected net for this car, compared with its goal.";
}

export const COMPANY_COSTS_HELP = "Costs not split by car, like tolls and account fees.";

/** Fees column help: one plain sentence (Dolmar's rule for (?) tips). */
export const FEES_COLUMN_HELP = "Stripe processing fees per car, with account-level billing fees in Company Costs.";

/** "Incl. $35 Waiver": the Damage Waiver part of a weekly rate, whole dollars when it has no cents. */
export function waiverLabel(waiverWeekly: number | null | undefined): string | null {
  if (waiverWeekly == null || !Number.isFinite(waiverWeekly) || waiverWeekly <= 0) return null;
  const cents = Math.round(waiverWeekly * 100);
  const amount = cents % 100 === 0 ? `${(cents / 100).toLocaleString("en-US")}` : `${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `Incl. $${amount} Waiver`;
}

/** Weekly Rate cell: the full weekly charge, with "Incl. $35 Waiver" under it when the renter took the Damage Waiver. */
export function WeeklyRateCell({ weeklyRate, waiverWeekly }: { weeklyRate: number | null; waiverWeekly: number | null }) {
  if (weeklyRate == null) return <>-</>;
  const label = waiverLabel(waiverWeekly);
  const amount = money(Math.round(weeklyRate * 100));
  if (!label) return <>{amount}</>;
  return (
    <span className="inline-flex flex-col items-center leading-tight" data-testid="pnl-car-waiver">
      <span>{amount}</span>
      <span className="text-[11px] font-medium" style={{ color: STATUS_TEXT.gray }}>{label}</span>
    </span>
  );
}

/** The Company Costs popover: each type with its amount. The lines add up to the cell. */
export function companyBreakdown(row: CompanyMetricsRow): CellBreakdown | null {
  if (row.lines.length === 0) return null;
  return { lines: row.lines.map((line) => ({ label: line.label, cents: line.cents })), totalCents: row.metrics.companyCents };
}

/** "Archived Vehicles", with the cars and what each one had in the period on hover or tap. */
export function ArchivedLabel({ row }: { row: ArchivedMetricsRow }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button type="button" aria-label="Archived Vehicles, Show The Cars" onClick={() => setOpen((value) => !value)} className="cursor-help font-medium underline decoration-dotted decoration-[#B4B4BC] underline-offset-4" data-testid="pnl-archived-label">Archived Vehicles</button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="start" className="w-[320px] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">
          <div data-testid="pnl-archived-list">
            <div className="font-semibold">Archived Vehicles</div>
            <div className="text-[11.5px] leading-[15px] text-[#6B6B74]">Cars no longer in the fleet. Their history in this period still counts in Total. They take no share of fixed costs.</div>
            <dl className="mt-1.5 space-y-1 text-[#55555E]">
              {row.cars.map((car) => (
                <div key={car.id} className="flex items-baseline justify-between gap-4" data-testid="pnl-archived-car">
                  <dt>{car.label}</dt>
                  <dd className="whitespace-nowrap tabular-nums text-[#111114]">{money(car.metrics.revenueCents)} revenue{car.metrics.expensesCents ? `, ${money(car.metrics.expensesCents)} expenses` : ""}</dd>
                </div>
              ))}
            </dl>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** How a Projected Net adds up, for a tooltip. */
export function projectedNetBreakdown(metrics: EarningsMetrics, aheadLabel = "fixed costs of months not started yet"): string {
  const revenue = `Projected Revenue ${money(metrics.projectedRevenueCents)} (Revenue ${money(metrics.revenueCents)} + Upcoming ${money(metrics.upcomingCents)} + Overdue ${money(metrics.overdueCents)})`;
  const expenses = `Projected Expenses ${money(metrics.projectedExpensesCents)} (so far ${money(metrics.expensesCents)} + ${aheadLabel} ${money(metrics.remainingFixedCents)}${metrics.reimbursableCents ? ` - bills renters repay ${money(metrics.reimbursableCents)}` : ""})`;
  return `${revenue} minus ${expenses}.`;
}

/** Projected Net for a row that has no goal (Archived Vehicles, Company Costs). */
function SpecialProjected({ metrics, aheadLabel }: { metrics: EarningsMetrics; aheadLabel?: string }) {
  return <span title={projectedNetBreakdown(metrics, aheadLabel)} style={{ color: metrics.projectedNetCents < 0 ? STATUS_TEXT.red : STATUS_ON_FILL }}>{money(metrics.projectedNetCents)}</span>;
}

export const PAYBACK_HELP = "All-time net as a share of what the car cost. Shown under All Time only.";
export const VEHICLE_COLUMN_HELP = "Plate, VIN and renter.";

/**
 * One-word tag on a car that was part of a completed swap in the period.
 * The car the renter swapped into keeps Swap; the previous car they returned
 * reads Returned, matching the Returned line under its Projected Net (Dolmar, Dec 26 2026).
 */
export function swapTagLabel(role: PeriodSwapMark["role"] | null | undefined): "Swap" | "Returned" {
  return role === "out" ? "Returned" : "Swap";
}

export function SwapTag({ role }: { role?: PeriodSwapMark["role"] | null | undefined } = {}) {
  const label = swapTagLabel(role);
  return (
    <span
      data-testid="pnl-car-swap"
      data-swap-tag={label === "Returned" ? "returned" : "swap"}
      className="inline-flex shrink-0 items-center rounded-full bg-[#F2F2F4] px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#55555E]"
    >
      {label}
    </span>
  );
}

/** Third line under a car: renter and tenure, linked to the driver profile, else Unassigned. */
export function CurrentRenter({ renter }: { renter: PeriodRenter | PnlCarRow["currentRenter"] | null | undefined; status?: string | null }) {
  if (!renter) return <span data-testid="pnl-car-renter" data-renter="none" className="mt-0.5 block truncate text-[12px] leading-tight text-[#8A8A93]">Unassigned</span>;
  const tenure = "tenure" in renter && renter.tenure ? renter.tenure : null;
  const previous = "previousCount" in renter ? previousRentersLabel(renter.previousCount) : null;
  return (
    <span data-testid="pnl-car-renter">
      <RenterDurationLine name={renter.name} renterId={renter.applicationId} duration={tenure} extra={previous} />
    </span>
  );
}

/** By Vehicle search: the car (label, plate, VIN last 6, number) or a renter who had it. */
export function searchCarRows<T extends { id: string | null; vehicleId?: string | null; label: string; plate?: string | null; vinLast6?: string | null; currentRenter?: { name: string } | null; periodRenter?: { name: string; previousNames?: string[] } | null }>(rows: readonly T[], q: string | null | undefined, vehicles?: Map<string, string>): T[] {
  return searchRows(rows, q, (row) => `${row.label} ${row.plate ?? ""} ${row.vinLast6 ?? ""} ${((row.vehicleId || row.id) && vehicles?.get((row.vehicleId || row.id)!)) || ""} ${row.periodRenter?.name ?? row.currentRenter?.name ?? ""} ${(row.periodRenter?.previousNames ?? []).join(" ")}`);
}

/**
 * The breakdown popover: as wide as its longest line (never under 280px) so every label sits on one
 * line with its amount, and never wider than the window. The popper wrapper already undoes the 90%
 * back-office scale for placement, so no extra scale math is needed here.
 */
export const BREAKDOWN_POPOVER_CLASS = "w-max min-w-[280px] max-w-[calc(100vw-24px)] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg";

/** A cell amount whose lines open on hover, or on tap where there is no hover. The lines add up to the amount. */
export function BreakdownCell({ title, amount, breakdown }: { title: string; amount: string; breakdown: CellBreakdown | null }) {
  const [open, setOpen] = useState(false);
  if (!breakdown) return <>{amount}</>;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button type="button" aria-label={`${title} Breakdown, ${amount}`} onClick={() => setOpen((value) => !value)} className="cursor-help tabular-nums underline decoration-dotted decoration-[#B4B4BC] underline-offset-4">{amount}</button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="center" className={BREAKDOWN_POPOVER_CLASS}>
          <BreakdownList title={title} breakdown={breakdown} />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The popover body. Separate so the lines can be rendered and checked without a browser. */
export function BreakdownList({ title, breakdown }: { title: string; breakdown: CellBreakdown }) {
  return (
    <div data-testid="pnl-breakdown">
      <div className="font-semibold">{title}</div>
      {breakdown.shareLabel ? <div className="text-[11.5px] leading-[15px] text-[#6B6B74]" data-testid="pnl-breakdown-share">{breakdown.shareLabel}</div> : null}
      <dl className="mt-1.5 space-y-1 text-[#55555E]">
        {breakdown.lines.map((line) => (
          <div key={line.label} className="flex items-baseline justify-between gap-6" data-testid="pnl-breakdown-line">
            <dt className="whitespace-nowrap">{line.label}</dt>
            <dd className="whitespace-nowrap text-right tabular-nums text-[#111114]">
              {money(line.cents)}
              {/* A part-period share names the monthly amount it is a share of. */}
              {line.monthlyCents !== undefined && line.monthlyCents !== line.cents ? <span className="text-[#6B6B74]" data-testid="pnl-breakdown-monthly"> of {money(line.monthlyCents)}/mo</span> : null}
            </dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-6 border-t border-[#EDEDF0] pt-1 font-semibold text-[#111114]" data-testid="pnl-breakdown-total">
          <dt className="whitespace-nowrap">Total</dt>
          <dd className="whitespace-nowrap text-right tabular-nums">{money(breakdown.totalCents)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** "+$219.41" at or above the goal, "$25.78 short" below it. Null when there is no projection. */
export function goalGap(projected: Pick<ProjectedCarNet, "netCents" | "goalCents">): { text: string; met: boolean } | null {
  if (projected.netCents === null) return null;
  const gap = projected.netCents - projected.goalCents;
  return gap >= 0 ? { text: `+${money(gap)}`, met: true } : { text: `${money(-gap)} short`, met: false };
}

/**
 * The soft band behind a whole column (header cell and every body cell): Actual Net green, Projected
 * Net yellow. It is painted as a background image, so it sits on top of whatever the cell already has
 * (the pinned header's solid fill, a row's own background) and runs unbroken from top to bottom.
 */
export function columnBand(tone: keyof typeof STATUS_BAND): CSSProperties {
  return { backgroundImage: `linear-gradient(${STATUS_BAND[tone]}, ${STATUS_BAND[tone]})` };
}

/** Amounts in a band are dark; only a loss is red. */
const AMOUNT_TEXT = STATUS_ON_FILL;

/** Actual Net in dark text (red when it is a loss), with a gray "so far" under it while the period is still running. Centered. */
export function ActualNetCell({ cents, period }: { cents: number | null; period?: VehiclePeriodInfo | null | undefined }) {
  const [open, setOpen] = useState(false);
  if (cents === null) return <span className="text-[#55555E]">-</span>;
  const amount = <span style={{ color: cents < 0 ? STATUS_TEXT.red : AMOUNT_TEXT }} data-testid="pnl-car-net-amount">{money(cents)}</span>;
  if (!period?.soFar || !period.toDate) return amount;
  return (
    <span className="inline-flex flex-col items-center leading-tight">
      {amount}
      <TooltipProvider delayDuration={150}>
        <Tooltip open={open} onOpenChange={setOpen}>
          <TooltipTrigger asChild>
            <button type="button" aria-label={`So Far: ${period.toDate}`} onClick={() => setOpen((value) => !value)} className="cursor-help text-[11px] font-medium" style={{ color: STATUS_TEXT.gray }} data-testid="pnl-car-so-far">so far</button>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="center" className="max-w-[240px] rounded-xl border-[#D6D6DB] px-3 py-2 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">{period.toDate}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </span>
  );
}

/** Swap hover for one car: the other car's nets come from the same statement rows. */
export function swapTipFor(
  row: { id: string; periodSwap?: PeriodSwapMark | null; metrics: EarningsMetrics },
  cars: readonly { car: { id: string; plate?: string | null; label?: string | null }; metrics: EarningsMetrics }[],
): string | null {
  const mark = row.periodSwap;
  if (!mark) return null;
  const other = cars.find((item) => item.car.id === mark.otherVehicleId);
  return swapProjectedTip({
    mark,
    vehicleId: row.id,
    cars: cars.map((item) => item.car),
    actualNetCents: row.metrics.actualNetCents,
    projectedNetCents: row.metrics.projectedNetCents,
    otherActualNetCents: other?.metrics.actualNetCents,
    otherProjectedNetCents: other?.metrics.projectedNetCents,
  });
}

/** Projected Net in dark text (red when it is a loss), with the gap to the car's scaled net goal under it. Centered. */
export function ProjectedNetCell({ projected, period, fleet = false, metrics, firstRentedDay, createdAt, periodSwap, swapTip }: { /** The statement's figures for the row: the tooltip says how the amount adds up. */ metrics?: EarningsMetrics | undefined; /** The car's first day out on a rental in the period (PnlCarRow firstRentedDayInRange). Month view: a mid-month start explains a partial month. */ firstRentedDay?: string | null | undefined; /** vehicles.created_at. A mid-month add is a partial month even with no rental yet. */ createdAt?: string | null | undefined; /** Completed swap in this period. Month view: Returned or Swapped replaces Started. */ periodSwap?: PeriodSwapMark | null | undefined; /** Swap hover sentence, including combined nets across both cars. */ swapTip?: string | null | undefined; projected: ProjectedCarNet | ScaledProjected | undefined; period?: VehiclePeriodInfo | null | undefined; /** The Total row: the figures are sums across the cars shown, so the tooltip says so instead of quoting one car's monthly rate. */ fleet?: boolean }) {
  if (!projected || projected.netCents === null) return <span className="text-[#55555E]">-</span>;
  const gap = goalGap(projected);
  if (fleet) {
    const fleetTip = `${metrics ? `${projectedNetBreakdown(metrics)} ` : ""}Combined ${FIXED_COSTS_COPY.netGoal}${period ? ` for ${period.label}` : ""}: ${money(projected.goalCents)}, each car's monthly goal scaled to the period and added up.${gap ? ` ${gap.met ? `${gap.text} over the combined goal` : `${gap.text} of the combined goal`}.` : ""}`;
    return (
      <span className="inline-flex flex-col items-center leading-tight" title={fleetTip}>
        <span style={{ color: projected.netCents < 0 ? STATUS_TEXT.red : AMOUNT_TEXT }} data-testid="pnl-total-projected-amount">{money(projected.netCents)}</span>
        {gap ? <span className="text-[11px] font-medium" style={{ color: gap.met ? STATUS_TEXT.green : STATUS_TEXT.red }} data-testid="pnl-total-goal" data-goal={gap.met ? "met" : "below"}>{gap.text}</span> : null}
      </span>
    );
  }
  const scaled = "factor" in projected ? projected : null;
  const how = scaled && scaled.factor !== 1 ? ` (${money(scaled.monthlyGoalCents)} a month × ${monthsText(scaled.factor)})` : " a month";
  const projectedHow = metrics ? projectedNetBreakdown(metrics) : scaled && scaled.factor !== 1 ? `Projected: ${money(scaled.monthlyNetCents)} a month × ${monthsText(scaled.factor)}.` : "Projected: monthly rent minus fixed monthly costs.";
  const swapLine = period?.kind === "month" && periodSwap ? swapCellText(periodSwap) : null;
  const partial = swapLine ? null : partialMonthGoalReason({ period, firstRentedDay, createdAt, netCents: projected.netCents, goalCents: projected.goalCents });
  const reasonTip = swapLine && swapTip ? swapTip : partial?.tip;
  const goalTip = `${FIXED_COSTS_COPY.netGoal}${period ? ` for ${period.label}` : ""}: ${money(projected.goalCents)}${how}${projected.goalOverridden ? " (override)" : ""}.${gap ? ` ${gap.met ? `${gap.text} over the goal` : `${gap.text} of the goal`}.` : ""}${reasonTip ? ` ${reasonTip}` : ""} ${projectedHow}`;
  return (
    <span className="inline-flex flex-col items-center leading-tight" title={goalTip}>
      <span style={{ color: projected.netCents < 0 ? STATUS_TEXT.red : AMOUNT_TEXT }} data-testid="pnl-car-projected-amount">{money(projected.netCents)}</span>
      {gap ? <span className="text-[11px] font-medium" style={{ color: gap.met ? STATUS_TEXT.green : STATUS_TEXT.red }} data-testid="pnl-car-goal" data-goal={gap.met ? "met" : "below"}>{gap.text}</span> : null}
      {swapLine ? <span className="whitespace-nowrap text-[11px] font-medium" style={{ color: STATUS_TEXT.gray }} data-testid="pnl-car-goal-reason">{swapLine}</span> : partial ? <span className="whitespace-nowrap text-[11px] font-medium" style={{ color: STATUS_TEXT.gray }} data-testid="pnl-car-goal-reason">{partial.cellText}</span> : null}
    </span>
  );
}

function Section({ title, help, children, testId }: { title: string; help?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-3" data-testid={testId}>
      <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-[#111114]">
        {title}
        {help ? <HelpTip label={title} help={help} /> : null}
      </h3>
      {children}
    </section>
  );
}

function PnlStatement({ rows, onShown }: { rows: readonly StatementRow[]; /** The lines on screen, in the order on screen, for Export CSV. */ onShown?: (rows: StatementRow[]) => void }) {
  const [showZeros, setShowZeros] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const parents = new Set(rows.flatMap((row) => (row.parentId ? [row.parentId] : [])));
  const top = rows.filter((row) => !row.parentId);
  const sorted = useTableSort(top, {
    line: { kind: "text", get: (row) => row.label },
    current: { kind: "number", firstDir: "desc", get: (row) => row.current },
    previous: { kind: "number", firstDir: "desc", get: (row) => row.previous },
    change: { kind: "number", firstDir: "desc", get: (row) => row.change },
  });
  const visible = new Set(visibleStatementRows(rows, { showZeros, expandedIds: expanded }).map((row) => row.id));
  const children = new Map<string, StatementRow[]>();
  for (const row of rows) {
    if (!row.parentId) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row);
    children.set(row.parentId, list);
  }
  const ordered: StatementRow[] = [];
  const append = (row: StatementRow) => {
    ordered.push(row);
    for (const child of children.get(row.id) ?? []) append(child);
  };
  for (const row of sorted.rows) append(row);
  // Reported after every render: the callback only stores the rows for Export CSV.
  useEffect(() => { onShown?.(ordered.filter((row) => visible.has(row.id))); });
  const depthOf = (row: StatementRow) => {
    let depth = 0;
    let parentId = row.parentId;
    while (parentId) {
      depth += 1;
      parentId = rows.find((item) => item.id === parentId)?.parentId ?? null;
    }
    return depth;
  };
  const hasZero = rows.some((row) => !row.always && rowIsZero(row));
  return (
    <section className="space-y-3" data-testid="pnl-statement">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-[#111114]">
          P&L Statement
          <HelpTip label="P&L Statement" help="This period next to the one before." />
        </h3>
        {hasZero ? (
          <button type="button" data-testid="pnl-show-zeros" onClick={() => setShowZeros((value) => !value)} className="text-[13px] font-semibold text-[#D03020]">
            {showZeros ? "Hide Zero Lines" : "Show Zero Lines"}
          </button>
        ) : null}
      </div>
      <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
        <table className="w-full text-sm">
          <thead className="bg-[#FAFAFB] text-left">
            <tr>
              <HeaderCell label="Line" {...sorted.header("line")} />
              <HeaderCell label="This Period" align="right" {...sorted.header("current")} />
              <HeaderCell label="Prior Period" align="right" {...sorted.header("previous")} />
              <HeaderCell label="Change" align="right" {...sorted.header("change")} />
            </tr>
          </thead>
          <tbody>
            {ordered.map((row) => {
              const shown = visible.has(row.id);
              const open = expanded.includes(row.id);
              const depth = depthOf(row);
              const pad = depth === 1 ? "pl-10" : depth >= 2 ? "pl-16" : "";
              return (
                <tr key={row.id} className={`${shown ? "" : "pnl-fold hidden"} border-t border-[#EDEDF0]`} data-fold={shown ? undefined : "1"} data-testid={`pnl-line-${row.id}`}>
                  <td className={`px-4 py-3 ${pad}`}>
                    <span className="inline-flex items-center gap-1.5">
                      {parents.has(row.id) ? (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={open ? `Hide ${row.label}` : `Show ${row.label}`}
                          data-testid={`pnl-expand-${row.id}`}
                          onClick={() => setExpanded((cur) => (open ? cur.filter((id) => id !== row.id) : [...cur, row.id]))}
                          className="grid h-5 w-5 place-items-center rounded text-[#55555E] hover:bg-[#F4F4F6]"
                        >
                          <ChevronRight className={`h-3.5 w-3.5 ${open ? "rotate-90" : ""}`} />
                        </button>
                      ) : null}
                      <span className={row.id === "net" ? "font-semibold" : "font-medium"}>{row.label}</span>
                      <HelpTip label={row.label} help={row.help} />
                    </span>
                  </td>
                  <td className={`px-4 py-3 text-right tabular-nums ${row.id === "net" ? "font-semibold" : ""}`}>{statementText(row.current)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{statementText(row.previous)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{statementText(row.change)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </AdminTableScroll>
    </section>
  );
}

function NeedsAttention({ view, items }: { view: OwnerPnlView; items: readonly AttentionItem[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-3" data-testid="pnl-attention">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#111114]">
          Needs Attention
          <HelpTip label="Needs Attention" help="Open charges, held funds and unmatched payments." />
        </span>
        {items.map((item) => (
          <span key={item.id} className="text-[13px] text-[#55555E]" data-testid={`pnl-attention-${item.id}`}>
            {item.label} <span className="font-semibold tabular-nums text-[#111114]">{money(item.cents)}</span>
            {item.detail ? <span className="text-[#8A8A93]"> · {item.detail}</span> : null}
          </span>
        ))}
        {view.unattributed.length > 0 ? (
          <button type="button" data-testid="pnl-attention-payments" onClick={() => setOpen((value) => !value)} className="text-[13px] font-semibold text-[#D03020]">
            {open ? "Hide Payments" : "Show Payments"}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-3">
          <SimpleTable
            columns={[
              { key: "date", header: "Date", kind: "date", get: (row) => row.date, cell: (row) => formatDateUs(row.date) },
              { key: "amount", header: "Amount", kind: "number", firstDir: "desc", align: "right", get: (row) => row.amountCents, cell: (row) => money(row.amountCents) },
              { key: "source", header: "Source", kind: "text", align: "right", get: (row) => row.source, cell: (row) => row.source },
              { key: "reference", header: "Reference", kind: "text", align: "right", get: (row) => row.reference, cell: (row) => row.reference },
            ]}
            rows={view.unattributed}
            rowKey={(row, index) => `${row.date}-${row.reference}-${index}`}
          />
        </div>
      ) : null}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-[#55555E]">{children}</p>;
}

function statementText(value: number | string | null): string {
  if (typeof value === "string") return value;
  return money(value);
}

type SimpleColumn<T> = {
  key: string;
  header: string;
  help?: string;
  kind: "text" | "number" | "date" | "status";
  firstDir?: "asc" | "desc";
  align?: "left" | "right";
  get: (row: T) => unknown;
  cell: (row: T) => ReactNode;
};

/** By Renter: the renter name, underlined and opening the renter profile when the application is known. */
function ByRenterName({ row }: { row: PnlRenterRow }) {
  if (!row.applicationId) return <>{row.name}</>;
  return (
    <a
      href={`/admin?tab=drivers&id=${encodeURIComponent(row.applicationId)}`}
      className="underline decoration-[#C8C8CE] underline-offset-2 hover:text-[#111114] hover:decoration-[#111114]"
      data-testid="pnl-by-renter-link"
    >
      {row.name}
    </a>
  );
}

function SimpleTable<T>({ columns, rows, rowKey, limit, total, onOrder, initialSort }: { /** The rows in the order on screen (folded ones included, as the Total row counts them), for Export CSV. */ onOrder?: (rows: T[]) => void; columns: SimpleColumn<T>[]; rows: readonly T[]; rowKey: (row: T, index: number) => string; limit?: number; /** The column the table opens sorted by, descending. Defaults to the first number column. */ initialSort?: string; /** A Total row: one cell per column key. It is the sum of every row, folded ones included. */ total?: Record<string, ReactNode> }) {
  const spec = Object.fromEntries(columns.map((column) => [column.key, { kind: column.kind, get: column.get, firstDir: column.firstDir }]));
  const amountKey = columns.find((column) => column.kind === "number")?.key;
  const sorted = useTableSort(rows, spec, limit && (initialSort ?? amountKey) ? { initial: { key: initialSort ?? amountKey!, dir: "desc" } } : undefined);
  const [showAll, setShowAll] = useState(false);
  // Reported after every render: the callback only stores the rows for Export CSV.
  useEffect(() => { onOrder?.(sorted.rows); });
  const capped = limit != null && sorted.rows.length > limit;
  return (
    <div className="space-y-2">
      <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
        <table className="w-full text-sm">
          <thead className="bg-[#FAFAFB] text-left">
            <tr>
              {columns.map((column) => (
                <HeaderCell
                  key={column.key}
                  label={column.header}
                  help={column.help}
                  align={column.align === "right" ? "right" : "left"}
                  {...sorted.header(column.key)}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.rows.map((row, index) => {
              const folded = capped && !showAll && index >= (limit ?? 0);
              return (
                <tr key={rowKey(row, index)} className={`${folded ? "pnl-fold hidden" : ""} border-t border-[#EDEDF0]`} data-fold={folded ? "1" : undefined}>
                  {columns.map((column) => (
                    <td key={column.key} className={`px-4 py-3 ${column.align === "right" ? "text-right tabular-nums" : "font-medium"}`}>{column.cell(row)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {total && rows.length > 0 ? (
            <tfoot data-testid="pnl-pill-total">
              <tr className="border-t border-[#D6D6DB] font-semibold">
                {columns.map((column) => (
                  <td key={column.key} className={`px-4 py-3 ${column.align === "right" ? "text-right tabular-nums" : ""}`} data-testid={`pnl-pill-total-${column.key}`}>{total[column.key] ?? ""}</td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </AdminTableScroll>
      {capped ? (
        <button type="button" data-testid="pnl-show-all" onClick={() => setShowAll((value) => !value)} className="text-[13px] font-semibold text-[#D03020]">
          {showAll ? "Show Less" : "Show All"}
        </button>
      ) : null}
    </div>
  );
}

function HeaderCell({ label, help, onClick, active, dir, align = "left" }: { label: string; help?: string; onClick: () => void; active: boolean; dir?: "asc" | "desc"; align?: "left" | "right" }) {
  return (
    <th scope="col" aria-sort={ariaSortValue(active, dir)} className={`px-4 py-2.5 font-medium ${align === "right" ? "text-right" : ""}`}>
      <span className={`inline-flex items-center gap-1 print:hidden ${align === "right" ? "justify-end" : ""}`}>
        <SortHeaderButton label={label} active={active} dir={active ? dir : undefined} align="left" onClick={onClick} />
        {help ? <HelpTip label={label} help={help} /> : null}
      </span>
      <span className="hidden print:inline">{label}</span>
    </th>
  );
}

/**
 * By Vehicle column head. `wrap` lets a two-word label take two lines, so every column fits a 1280px
 * screen without scrolling. `center` puts the label, its sort arrow and its (?) together under the
 * middle of the column. `band` tints the cell like the column under it and darkens the label and the
 * (?) so they keep their contrast on the tint.
 */
function SortHead({ label, help, title, onClick, active, dir, align = "left", wrap = false, pad = "px-1.5", band, sub }: { pad?: string; label: string; help?: string; title?: string; onClick: () => void; active: boolean; dir?: "asc" | "desc"; align?: "left" | "center"; wrap?: boolean; band?: keyof typeof STATUS_BAND; sub?: string | null }) {
  const center = align === "center";
  const button = [wrap ? `[&>span]:whitespace-normal [&>span]:leading-tight ${center ? "[&>span]:text-center" : ""}` : "", band && !active ? "text-[#55555E] hover:text-[#111114]" : ""].filter(Boolean).join(" ");
  return (
    <th scope="col" aria-sort={ariaSortValue(active, dir)} title={title} className={`${pad} py-2.5 font-medium ${center ? "text-center" : ""}`} {...(band ? { style: columnBand(band), "data-band": band } : {})}>
      <span className={`inline-flex items-center gap-0.5 print:hidden ${center ? "w-full justify-center" : ""}`}>
        <SortHeaderButton label={label} active={active} dir={active ? dir : undefined} align="left" onClick={onClick} {...(button ? { className: button } : {})} />
        {help ? <HelpTip label={label} help={help} {...(band ? { color: STATUS_TEXT.gray } : {})} /> : null}
      </span>
      {sub ? <div className="text-[10px] font-medium text-[#8A8A93]">{sub}</div> : null}
      <span className="hidden print:inline">{label}</span>
    </th>
  );
}

function sortCars<T extends PnlCarRow>(rows: T[], sort: CarSort, desc: boolean): T[] {
  if (sort === "label") {
    return sortRows(
      rows,
      (row) => vehicleSortText({ year: row.year, make: row.make, model: row.model, label: row.label, plate: row.plate, vinLast6: row.vinLast6 }),
      "text",
      desc ? "desc" : "asc",
    );
  }
  const copy = [...rows];
  copy.sort((a, b) => {
    const left = a[sort];
    const right = b[sort];
    const av = typeof left === "number" ? left : Number.NEGATIVE_INFINITY;
    const bv = typeof right === "number" ? right : Number.NEGATIVE_INFINITY;
    return av - bv;
  });
  if (desc) copy.reverse();
  return copy;
}

/**
 * Swap units in By Vehicle: a soft slate rail down the left edge of the linked
 * rows, a faint tint across the plain columns, and a light dashed divider
 * between the linked rows instead of the normal row border.
 */
const SWAP_GROUP_CSS = `
  .owner-pnl tr.pnl-swap-row > td { background-color: #F6F8FC; }
  .owner-pnl tr.pnl-swap-row > td:first-child { box-shadow: inset 3px 0 0 #94A3C7; }
  .owner-pnl tr.pnl-swap-row:not(.pnl-swap-first) { border-top: 1px dashed #C9D1E3; }
  .owner-pnl tr.pnl-swap-hover > td { background-color: #E9EEF8; }
  .owner-pnl tr.pnl-swap-hover > td:first-child { box-shadow: inset 3px 0 0 #5B6FA6; }
`;

const PRINT_CSS = `@media print {
  .owner-pnl, .owner-pnl * { color: #000 !important; background: #fff !important; }
  .owner-pnl table { width: 100%; border-collapse: collapse; }
  .owner-pnl th, .owner-pnl td { border-bottom: 1px solid #000; padding: 4px 8px 4px 0; }
  .owner-pnl section, .owner-pnl table { break-inside: avoid; }
  .owner-pnl tr.pnl-fold { display: table-row !important; }
}`;
