/**
 * Earnings > Overview has ONE filter bar for the whole page (Dolmar, Dec 8 2026): All Vehicles,
 * Month ("All Months" plus Jan through Dec) and Year ("All Years" plus each year), pinned under the
 * app header. It drives the headline, the chart, the cards and every report below; the By Vehicle
 * table has no period controls of its own. Pure, so the URL round trip, the old-link mapping and
 * the windows can be tested without React.
 *
 * URL: `em` (1 through 12, or "all") and `ey` (a year, or "all"), plus the page's `car`. The
 * default (current month, current year, All Vehicles) writes nothing.
 *
 * Week mode (Dolmar, Dec 16 2026): `ew` is a week's Sunday (YYYY-MM-DD, Sunday through Saturday ET, the
 * Revenue tab's week). With `ew` the Month and Year keys are not written. The scope still carries a
 * year and a month (the month the week's days are mostly read in) so switching back to Month lands on it.
 */
import { periodDays } from "@/lib/accounting-filters";
import { vehicleTablePeriod, vehicleTableScope, type VehicleTablePeriod } from "@/lib/by-vehicle-period";
import { MONTH_LABELS, earningsAccountingWindow, earningsMonthEnd, earningsPeriodWindow, earningsSelectionFromRange, earningsLookaheadEnd, earningsPageYearOptions, formatEarningsDate, formatEarningsSpan } from "@/lib/earnings-hub";
import { PNL_PRESETS, type PnlPreset } from "@/lib/owner-pnl-range";
import { clampWeek, earningsWeekDates, earningsWeekLabel, earningsWeekOptionsForYear, earningsWeekWindow, earningsWeekYear, isDay, weekStartOf } from "@/lib/earnings-week";

export type EarningsPageScope = {
  /** A calendar year, or null for All Years. */
  year: number | null;
  /** 1 through 12, or null for All Months. Always null under All Years. */
  month: number | null;
  /** "" for All Vehicles. */
  vehicleId: string;
  /** Week mode: the week's Sunday (YYYY-MM-DD). Null in Month mode. */
  week?: string | null;
};

/** Every search key that has ever named this page's period or vehicle. */
export type EarningsPageSearchInput = {
  em?: unknown; ey?: unknown; ew?: unknown; car?: unknown;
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

/** Month and year of a week: the month of its last day through today, so the week now running is this month. */
function weekMonthYear(week: string, today: string): { year: number; month: number } {
  const window = earningsWeekWindow(week, today);
  const day = window ? window.through : week;
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
}

/** A scope for one week, by its Sunday (any day in the week, or a later week than this one, is brought to a valid one). */
export function withPageWeek(scope: EarningsPageScope, day: string, today: string): EarningsPageScope {
  const week = clampWeek(isDay(day) ? day : today, today);
  return { ...scope, ...weekMonthYear(week, today), week };
}

/**
 * The Year dropdown in Week mode: the newest week filed under that year (this week for this year, the
 * year's last week for an earlier one), staying in Week mode. The year already shown keeps its week.
 */
export function withPageWeekYear(scope: EarningsPageScope, year: number, today: string): EarningsPageScope {
  if (scope.week && earningsWeekYear(scope.week, today) === year) return scope;
  const week = earningsWeekOptionsForYear(year, today)[0]?.value;
  return week ? withPageWeek(scope, week, today) : scope;
}

/** Month mode or Week mode. Week opens this week; Month opens the month the week was in. */
export function withPageMode(scope: EarningsPageScope, mode: "month" | "week", today: string): EarningsPageScope {
  if (mode === "week") return scope.week ? scope : withPageWeek(scope, today, today);
  return scope.week ? noWeek(scope) : scope;
}

/** The scope without a week: Month mode (the key is left off, so Month scopes keep their original shape). */
function noWeek(scope: EarningsPageScope): EarningsPageScope {
  const { week: _week, ...rest } = scope;
  return rest;
}

/** True in Week mode. */
export function isWeekScope(scope: Pick<EarningsPageScope, "week">): scope is { week: string } {
  return !!scope.week;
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
  const years = earningsPageYearOptions(today);
  const knownYear = (year: number | null) => (year === null ? null : years.includes(year) ? year : base.year);
  const done = (pick: Pick<EarningsPageScope, "year" | "month">): EarningsPageScope => {
    const year = knownYear(pick.year);
    return { year, month: year === null ? null : pick.month, vehicleId };
  };

  // Week mode. `ew` stands only while the period keys beside it still name the same days (the other tabs
  // carry them): a different period typed or picked there wins, so the bar never shows one week over another period.
  if (isDay(search.ew)) {
    const week = clampWeek(search.ew, today);
    const window = earningsWeekWindow(week, today);
    const sameDays = !present(search.from) && !present(search.through) && !present(search.period)
      ? true
      : search.period === "custom" && search.from === window?.from && search.through === window?.through;
    if (window && sameDays) return { vehicleId, ...weekMonthYear(week, today), week };
  }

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
  em: string | undefined; ey: string | undefined; ew: string | undefined; car: string | undefined;
  period: undefined; from: undefined; through: undefined;
  vmonth: undefined; vyear: undefined; vview: undefined; vdate: undefined; vday: undefined; vcar: undefined;
};

/** URL search for a scope. The default stays out of the address, and every retired key is cleared. */
export function earningsPageSearch(scope: EarningsPageScope, today: string): EarningsPageSearch {
  const base = defaultEarningsPageScope(today);
  if (scope.week) {
    return {
      em: undefined, ey: undefined, ew: scope.week, car: scope.vehicleId || undefined,
      period: undefined, from: undefined, through: undefined,
      vmonth: undefined, vyear: undefined, vview: undefined, vdate: undefined, vday: undefined, vcar: undefined,
    };
  }
  const isDefault = scope.year === base.year && scope.month === base.month;
  return {
    ew: undefined,
    em: isDefault || scope.year === null ? undefined : scope.month === null ? "all" : String(scope.month),
    ey: isDefault ? undefined : scope.year === null ? "all" : String(scope.year),
    car: scope.vehicleId || undefined,
    period: undefined, from: undefined, through: undefined,
    vmonth: undefined, vyear: undefined, vview: undefined, vdate: undefined, vday: undefined, vcar: undefined,
  };
}

export type EarningsPageWindow = { preset: "custom"; from: string; through: string } | { preset: "all_time" };

/** What the page reads: the month or year through today (never past it), or All Time. Null when the period has not started. */
export function earningsPageWindow(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }, today: string): EarningsPageWindow | null {
  if (scope.week) {
    const week = earningsWeekWindow(scope.week, today);
    return week ? { preset: "custom", from: week.from, through: week.through } : null;
  }
  if (scope.year === null) return { preset: "all_time" };
  const window = earningsAccountingWindow(earningsPeriodWindow(scope.year, scope.month, today), today);
  return window ? { preset: "custom", from: window.from, through: window.through } : null;
}

/** The same period for the By Vehicle table: its label, whether it is still running ("so far") and what Projected Net is scaled to. */
export function earningsPagePeriod(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }, today: string): VehicleTablePeriod {
  const base = defaultEarningsPageScope(today);
  if (scope.week) return vehicleTablePeriod({ view: "week", allTime: false, year: base.year ?? 0, month: base.month ?? 1, date: scope.week }, today);
  return vehicleTablePeriod({
    view: scope.month === null ? "year" : "month",
    allTime: scope.year === null,
    year: scope.year ?? base.year ?? 0,
    month: scope.month ?? 1,
    date: today,
  }, today);
}

/** The date line under the cards: "Dec 1 – Dec 8, 2026", the whole month for one that has not started, "All Years Through Dec 8, 2026". */
export function earningsPageDates(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }, today: string): string {
  if (scope.week) return earningsWeekDates(scope.week);
  if (scope.year === null) return `All Years Through ${formatEarningsDate(today)}`;
  const window = earningsPageWindow(scope, today);
  if (window && window.preset === "custom") return formatEarningsSpan(window.from, window.through);
  const logical = earningsPeriodWindow(scope.year, scope.month, today);
  if (logical) return formatEarningsSpan(logical.from, logical.through);
  // A look-ahead month or year: all of it.
  if (scope.month === null) return formatEarningsSpan(String(scope.year) + "-01-01", String(scope.year) + "-12-31");
  const end = earningsMonthEnd(scope.year, scope.month);
  return end ? formatEarningsSpan(end.slice(0, 8) + "01", end) : "";
}

/** "Dec 2026", "2026", "All Years". */
export function earningsPageLabel(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }): string {
  if (scope.week) return earningsWeekLabel(scope.week);
  if (scope.year === null) return "All Years";
  return scope.month === null ? String(scope.year) : `${MONTH_LABELS[scope.month - 1] ?? ""} ${scope.year}`;
}

/** The Month dropdown. Picking a month under All Years opens that month of the current year. */
export function withPageMonth(scope: EarningsPageScope, month: number | null, today: string): EarningsPageScope {
  if (month === null) return { ...noWeek(scope), month: null };
  return { ...noWeek(scope), year: scope.year ?? defaultEarningsPageScope(today).year, month };
}

/** The Year dropdown. All Years has no month. */
export function withPageYear(scope: EarningsPageScope, year: number | null): EarningsPageScope {
  return year === null ? { ...noWeek(scope), year: null, month: null } : { ...noWeek(scope), year };
}

/** A chart bar ("YYYY-MM"): sets the Month and the Year. Clicking the month already selected goes back to All Months of that year. */
export function withPageBar(scope: EarningsPageScope, monthKey: string, today: string = new Date().toISOString().slice(0, 10)): EarningsPageScope {
  // A week bar ("YYYY-MM-DD", its Sunday) picks that week.
  if (isDay(monthKey)) return withPageWeek(scope, monthKey, today);
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return scope;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return scope;
  if (scope.year === year && scope.month === month && !scope.week) return { ...scope, month: null };
  return { ...noWeek(scope), year, month };
}

/**
 * The period keys another Earnings tab (History, Expenses) understands, for the same days, so
 * leaving Overview keeps the period and coming back maps it to the same month or year.
 */
export function earningsLeaveSearch(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }, today: string): { em: undefined; ey: undefined; ew: string | undefined; period: string | undefined; from: string | undefined; through: string | undefined } {
  const base = defaultEarningsPageScope(today);
  const none = { em: undefined, ey: undefined, ew: undefined, period: undefined, from: undefined, through: undefined };
  // A week keeps its Sunday (`ew`) and the same days as a custom period, so the other tabs read the week and coming back reopens it.
  if (scope.week) {
    const week = earningsWeekWindow(scope.week, today);
    return week ? { ...none, ew: week.from, period: "custom", from: week.from, through: week.through } : none;
  }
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
export function breakdownGrain(raw: unknown, scope: Pick<EarningsPageScope, "month"> & { week?: string | null }): BreakdownGrain {
  // A week is seven days: only By Day reads.
  if (scope.week) return "day";
  if (scope.month === null) return "month";
  return raw === "week" || raw === "month" || raw === "day" ? raw : "day";
}

/** URL value for a grouping: the default for the period stays out of the address. */
export function breakdownGrainSearch(grain: BreakdownGrain, scope: Pick<EarningsPageScope, "month"> & { week?: string | null }): string | undefined {
  if (scope.week) return undefined;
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
  // The look-ahead years (earningsLookaheadEnd) are always listed: every month of them is a projection.
  const end = earningsLookaheadEnd(today);
  const last = end ? Number(end.slice(0, 4)) : current;
  const years = new Set<number>(activityYears ?? []);
  if (Number.isInteger(current)) for (let year = current; year <= last; year++) years.add(year);
  if (selectedYear !== null && Number.isInteger(selectedYear)) years.add(selectedYear);
  return [...years].filter((year) => Number.isInteger(current) ? year <= last : true).sort((a, b) => b - a);
}


/** Week mode's Year list: only years that have started (a week is never ahead of today). */
export function earningsWeekYearChoices(years: readonly number[], today: string): number[] {
  const current = Number(today.slice(0, 4));
  return years.filter((year) => year <= current);
}

/**
 * A month or a year that has not started (its 1st is after today): a look-ahead period. Nothing is
 * collected or spent in it yet, so its figures are projections only: Upcoming from the schedule and the
 * fixed costs ahead (earnings-lookahead.ts). Never a week, never All Years.
 */
export function isAheadScope(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }, today: string): boolean {
  return !scope.week && scope.year !== null && earningsPageWindow(scope, today) === null;
}

/** What the page reads: the period itself, or for a look-ahead period the current month (its cars, fixed-cost setup and reserve). */
export function earningsPageReadWindow(scope: Pick<EarningsPageScope, "year" | "month"> & { week?: string | null }, today: string): EarningsPageWindow | null {
  const own = earningsPageWindow(scope, today);
  if (own || !isAheadScope(scope, today)) return own;
  return earningsPageWindow(defaultEarningsPageScope(today), today);
}
