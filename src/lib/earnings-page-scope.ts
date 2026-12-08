/**
 * Earnings > Overview has ONE filter bar for the whole page (Dolmar, Dec 8 2026): All Vehicles,
 * Month ("All Months" plus Jan through Dec) and Year ("All Years" plus each year), pinned under the
 * app header. It drives the headline, the chart, the cards and every report below; the By Vehicle
 * table has no period controls of its own. Pure, so the URL round trip, the old-link mapping and
 * the windows can be tested without React.
 *
 * URL: `em` (1 through 12, or "all") and `ey` (a year, or "all"), plus the page's `car`. The
 * default (current month, current year, All Vehicles) writes nothing.
 */
import { periodDays } from "@/lib/accounting-filters";
import { vehicleTablePeriod, vehicleTableScope, type VehicleTablePeriod } from "@/lib/by-vehicle-period";
import { MONTH_LABELS, earningsAccountingWindow, earningsPeriodWindow, earningsSelectionFromRange, earningsYearOptions, formatEarningsDate, formatEarningsSpan } from "@/lib/earnings-hub";
import { PNL_PRESETS, type PnlPreset } from "@/lib/owner-pnl-range";

export type EarningsPageScope = {
  /** A calendar year, or null for All Years. */
  year: number | null;
  /** 1 through 12, or null for All Months. Always null under All Years. */
  month: number | null;
  /** "" for All Vehicles. */
  vehicleId: string;
};

/** Every search key that has ever named this page's period or vehicle. */
export type EarningsPageSearchInput = {
  em?: unknown; ey?: unknown; car?: unknown;
  period?: unknown; from?: unknown; through?: unknown;
  vmonth?: unknown; vyear?: unknown; vview?: unknown; vdate?: unknown; vday?: unknown; vcar?: unknown;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const uuid = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value : "");
const present = (value: unknown) => value !== undefined && value !== null && value !== "";

/** The current month, the current year, All Vehicles. */
export function defaultEarningsPageScope(today: string): EarningsPageScope {
  return { year: Number(today.slice(0, 4)) || 0, month: Number(today.slice(5, 7)) || 1, vehicleId: "" };
}

/**
 * A from / through pair as a month or a year:
 *   one calendar month, or days inside one month (an old Day or Week link, Last 7 Days) -> that month;
 *   a calendar year, or days inside one year that cross months (YTD, a quarter, Last 30 Days) -> All Months of that year;
 *   days that cross years -> All Years.
 */
export function earningsScopeFromRange(from: string, through: string, today: string): Pick<EarningsPageScope, "year" | "month"> | null {
  if (!YMD.test(from) || !YMD.test(through) || from > through) return null;
  const exact = earningsSelectionFromRange(from, through, today);
  if (exact) return exact;
  if (from.slice(0, 7) === through.slice(0, 7)) return { year: Number(from.slice(0, 4)), month: Number(from.slice(5, 7)) };
  if (from.slice(0, 4) === through.slice(0, 4)) return { year: Number(from.slice(0, 4)), month: null };
  return { year: null, month: null };
}

/**
 * The scope the URL names. In order:
 *   1. `em` / `ey`, the bar's own keys.
 *   2. The By Vehicle table's retired keys (vview, vdate, vmonth, vyear, vday): they were the more
 *      specific choice on the old page, so they win over the old page period. A Day or Week link
 *      opens the month that day is in; the Year view opens All Months; All Time opens All Years.
 *   3. The old page period (period, from, through): see earningsScopeFromRange.
 *   4. Nothing: the current month and year.
 * A year outside the Year list falls back to the current year.
 */
export function earningsPageScope(search: EarningsPageSearchInput, today: string): EarningsPageScope {
  const base = defaultEarningsPageScope(today);
  const vehicleId = uuid(search.car) || uuid(search.vcar);
  const years = earningsYearOptions(today);
  const knownYear = (year: number | null) => (year === null ? null : years.includes(year) ? year : base.year);
  const done = (pick: Pick<EarningsPageScope, "year" | "month">): EarningsPageScope => {
    const year = knownYear(pick.year);
    return { year, month: year === null ? null : pick.month, vehicleId };
  };

  if (present(search.em) || present(search.ey)) {
    if (search.ey === "all") return done({ year: null, month: null });
    const yearRaw = Number(search.ey);
    const year = present(search.ey) && Number.isInteger(yearRaw) ? yearRaw : base.year;
    const monthRaw = Number(search.em);
    const month = search.em === "all" ? null
      : Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? monthRaw
      : present(search.em) ? base.month
      : null;
    return done({ year, month });
  }

  if (present(search.vview) || present(search.vdate) || present(search.vmonth) || present(search.vyear) || present(search.vday)) {
    // An old `vday` link (the first Month | Week | Day control) carries only the day.
    const vdate = present(search.vdate) ? search.vdate : search.vday;
    const vview = present(search.vview) ? search.vview : present(search.vday) && !present(search.vmonth) && !present(search.vyear) ? "day" : undefined;
    const old = vehicleTableScope({ vview, vdate, vmonth: search.vmonth, vyear: search.vyear }, today);
    if (old.allTime) return done({ year: null, month: null });
    if (old.view === "year") return done({ year: old.year, month: null });
    return done({ year: old.year, month: old.month });
  }

  if (present(search.period) || (present(search.from) && present(search.through))) {
    const preset: PnlPreset = (PNL_PRESETS as readonly string[]).includes(String(search.period)) ? (search.period as PnlPreset) : "custom";
    if (preset === "all_time") return done({ year: null, month: null });
    const days = periodDays({ period: preset, from: typeof search.from === "string" ? search.from : "", through: typeof search.through === "string" ? search.through : "" }, new Date(`${today}T12:00:00-05:00`));
    const picked = days?.from && days.through ? earningsScopeFromRange(days.from, days.through, today) : null;
    if (picked) return done(picked);
  }
  return { ...base, vehicleId };
}

export type EarningsPageSearch = {
  em: string | undefined; ey: string | undefined; car: string | undefined;
  period: undefined; from: undefined; through: undefined;
  vmonth: undefined; vyear: undefined; vview: undefined; vdate: undefined; vday: undefined; vcar: undefined;
};

/** URL search for a scope. The default stays out of the address, and every retired key is cleared. */
export function earningsPageSearch(scope: EarningsPageScope, today: string): EarningsPageSearch {
  const base = defaultEarningsPageScope(today);
  const isDefault = scope.year === base.year && scope.month === base.month;
  return {
    em: isDefault || scope.year === null ? undefined : scope.month === null ? "all" : String(scope.month),
    ey: isDefault ? undefined : scope.year === null ? "all" : String(scope.year),
    car: scope.vehicleId || undefined,
    period: undefined, from: undefined, through: undefined,
    vmonth: undefined, vyear: undefined, vview: undefined, vdate: undefined, vday: undefined, vcar: undefined,
  };
}

export type EarningsPageWindow = { preset: "custom"; from: string; through: string } | { preset: "all_time" };

/** What the page reads: the month or year through today (never past it), or All Time. Null when the period has not started. */
export function earningsPageWindow(scope: Pick<EarningsPageScope, "year" | "month">, today: string): EarningsPageWindow | null {
  if (scope.year === null) return { preset: "all_time" };
  const window = earningsAccountingWindow(earningsPeriodWindow(scope.year, scope.month, today), today);
  return window ? { preset: "custom", from: window.from, through: window.through } : null;
}

/** The same period for the By Vehicle table: its label, whether it is still running ("so far") and what Projected Net is scaled to. */
export function earningsPagePeriod(scope: Pick<EarningsPageScope, "year" | "month">, today: string): VehicleTablePeriod {
  const base = defaultEarningsPageScope(today);
  return vehicleTablePeriod({
    view: scope.month === null ? "year" : "month",
    allTime: scope.year === null,
    year: scope.year ?? base.year ?? 0,
    month: scope.month ?? 1,
    date: today,
  }, today);
}

/** The date line under the cards: "Dec 1 to Dec 8, 2026", the whole month for one that has not started, "All Years Through Dec 8, 2026". */
export function earningsPageDates(scope: Pick<EarningsPageScope, "year" | "month">, today: string): string {
  if (scope.year === null) return `All Years Through ${formatEarningsDate(today)}`;
  const window = earningsPageWindow(scope, today);
  if (window && window.preset === "custom") return formatEarningsSpan(window.from, window.through);
  const logical = earningsPeriodWindow(scope.year, scope.month, today);
  return logical ? formatEarningsSpan(logical.from, logical.through) : "";
}

/** "Dec 2026", "2026", "All Years". */
export function earningsPageLabel(scope: Pick<EarningsPageScope, "year" | "month">): string {
  if (scope.year === null) return "All Years";
  return scope.month === null ? String(scope.year) : `${MONTH_LABELS[scope.month - 1] ?? ""} ${scope.year}`;
}

/** The Month dropdown. Picking a month under All Years opens that month of the current year. */
export function withPageMonth(scope: EarningsPageScope, month: number | null, today: string): EarningsPageScope {
  if (month === null) return { ...scope, month: null };
  return { ...scope, year: scope.year ?? defaultEarningsPageScope(today).year, month };
}

/** The Year dropdown. All Years has no month. */
export function withPageYear(scope: EarningsPageScope, year: number | null): EarningsPageScope {
  return year === null ? { ...scope, year: null, month: null } : { ...scope, year };
}

/** A chart bar ("YYYY-MM"): sets the Month and the Year. Clicking the month already selected goes back to All Months of that year. */
export function withPageBar(scope: EarningsPageScope, monthKey: string): EarningsPageScope {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return scope;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return scope;
  if (scope.year === year && scope.month === month) return { ...scope, month: null };
  return { ...scope, year, month };
}

/**
 * The period keys another Earnings tab (History, Expenses) understands, for the same days, so
 * leaving Overview keeps the period and coming back maps it to the same month or year.
 */
export function earningsLeaveSearch(scope: Pick<EarningsPageScope, "year" | "month">, today: string): { em: undefined; ey: undefined; period: string | undefined; from: string | undefined; through: string | undefined } {
  const base = defaultEarningsPageScope(today);
  const none = { em: undefined, ey: undefined, period: undefined, from: undefined, through: undefined };
  if (scope.year === null) return { ...none, period: "all_time" };
  if (scope.year === base.year && scope.month === base.month) return none;
  if (scope.year === base.year && scope.month === null) return { ...none, period: "ytd" };
  const window = earningsPageWindow(scope, today);
  return window && window.preset === "custom" ? { ...none, period: "custom", from: window.from, through: window.through } : none;
}

export const BREAKDOWN_GRAINS = [
  { id: "day", label: "By Day" },
  { id: "week", label: "By Week" },
  { id: "month", label: "By Month" },
] as const;
export type BreakdownGrain = (typeof BREAKDOWN_GRAINS)[number]["id"];

/**
 * The "By Month" pill's grouping. One month breaks down by day (the default) or by week; a year
 * or All Years is by month, whatever the URL says, because days and weeks are only read for one month.
 */
export function breakdownGrain(raw: unknown, scope: Pick<EarningsPageScope, "month">): BreakdownGrain {
  if (scope.month === null) return "month";
  return raw === "week" || raw === "month" || raw === "day" ? raw : "day";
}

/** URL value for a grouping: the default for the period stays out of the address. */
export function breakdownGrainSearch(grain: BreakdownGrain, scope: Pick<EarningsPageScope, "month">): string | undefined {
  return grain === (scope.month === null ? "month" : "day") ? undefined : grain;
}

export function breakdownGrainLabel(grain: BreakdownGrain): string {
  return BREAKDOWN_GRAINS.find((item) => item.id === grain)?.label ?? "By Month";
}

/**
 * The Year dropdown, newest first: only years with payments, expenses or fixed-cost activity
 * (OwnerPnlView.activityYears), plus the current year and the year already selected so the control
 * always shows its own value. Before the read arrives it is the current year (and the selection).
 */
export function earningsYearChoices(activityYears: readonly number[] | null | undefined, selectedYear: number | null, today: string): number[] {
  const current = Number(today.slice(0, 4));
  const years = new Set<number>(activityYears ?? []);
  if (Number.isInteger(current)) years.add(current);
  if (selectedYear !== null && Number.isInteger(selectedYear)) years.add(selectedYear);
  return [...years].filter((year) => Number.isInteger(current) ? year <= current : true).sort((a, b) => b - a);
}
