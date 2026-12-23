/**
 * Earnings > Overview > By Vehicle has its own period (Dolmar, Dec 8 2026): ONE control, a
 * Day | Week | Month | Year | All Time toggle plus a single picker that changes with the view (a
 * date for Day, a week with previous / next for Week, month + year for Month, a year for Year,
 * nothing for All Time). It replaces the page's top date filter for that one table. Pure, so the
 * URL round trip, the windows, the labels and the Projected Net scaling can be tested without React.
 *
 * Weeks are the business week (Sunday through Saturday), the one Earnings > History uses. A period
 * still running is read through today ("so far"); Projected Net and the goal are always for the
 * whole period.
 */
import { earningsYearOptions } from "@/lib/earnings-hub";
import { addDays, weekStart } from "@/lib/money-rules";

export const VEHICLE_VIEWS = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
] as const;
export type VehicleTableView = (typeof VEHICLE_VIEWS)[number]["id"];

/** The toggle: the four views plus All Time, which used to be the Year dropdown's last choice. */
export const VEHICLE_PERIOD_TOGGLE = [...VEHICLE_VIEWS, { id: "all", label: "All Time" }] as const;
export type VehiclePeriodToggleId = (typeof VEHICLE_PERIOD_TOGGLE)[number]["id"];

export type VehicleTableScope = {
  view: VehicleTableView;
  /** True for All Time (the toggle's last choice). The view is then Year. */
  allTime: boolean;
  year: number;
  /** 1 through 12. Used by the Month view. */
  month: number;
  /** A day inside the chosen day or week. Never after today. */
  date: string;
  /** "" for All Vehicles. */
  vehicleId: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !YMD.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}
const pad = (n: number) => String(n).padStart(2, "0");
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The current month, the current year, All Vehicles. */
export function defaultVehicleTableScope(today: string): VehicleTableScope {
  return { view: "month", allTime: false, year: Number(today.slice(0, 4)) || 0, month: Number(today.slice(5, 7)) || 1, date: today, vehicleId: "" };
}

/**
 * The period the URL names. Anything missing or unreadable is the default: the Month view on the
 * current month and year, All Vehicles. Old `vspan` / `vday` links carry none of these keys, so
 * they land on the default; an old `vmonth=all` link opens the Year view.
 */
export function vehicleTableScope(search: { vview?: unknown; vdate?: unknown; vmonth?: unknown; vyear?: unknown; vcar?: unknown }, today: string): VehicleTableScope {
  const base = defaultVehicleTableScope(today);
  const vehicleId = typeof search.vcar === "string" && UUID.test(search.vcar) ? search.vcar : "";
  // All Time: `vyear=all` (what the address keeps), or `vview=all`.
  if (search.vyear === "all" || search.vview === "all") return { ...base, view: "year", allTime: true, vehicleId };
  const yearRaw = Number(search.vyear);
  const year = earningsYearOptions(today).includes(yearRaw) ? yearRaw : base.year;
  const monthRaw = Number(search.vmonth);
  const month = Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? monthRaw : base.month;
  const view: VehicleTableView = search.vview === "day" || search.vview === "week" || search.vview === "year" ? search.vview : search.vmonth === "all" ? "year" : "month";
  if (view === "day" || view === "week") {
    const date = validDay(search.vdate) && search.vdate <= today ? search.vdate : today;
    return { view, allTime: false, year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)), date, vehicleId };
  }
  return { view, allTime: false, year, month, date: today, vehicleId };
}

export type VehicleTableSearch = { vview: string | undefined; vdate: string | undefined; vmonth: string | undefined; vyear: string | undefined; vcar: string | undefined };

/** URL search for the period. The defaults (Month view, current month and year, today) stay out of the address. */
export function vehicleTableSearch(scope: VehicleTableScope, today: string): VehicleTableSearch {
  const base = defaultVehicleTableScope(today);
  const vcar = scope.vehicleId || undefined;
  const none = { vview: undefined, vdate: undefined, vmonth: undefined, vyear: undefined, vcar };
  if (scope.allTime) return { ...none, vyear: "all" };
  if (scope.view === "day" || scope.view === "week") return { ...none, vview: scope.view, vdate: scope.date === today ? undefined : scope.date };
  const vyear = scope.year === base.year ? undefined : String(scope.year);
  if (scope.view === "year") return { ...none, vview: "year", vyear };
  return { ...none, vmonth: scope.month === base.month ? undefined : String(scope.month), vyear };
}

/** Switch the view, keeping what makes sense: Day and Week open on today, Month on the month in view, Year on the year in view. */
export function withVehicleView(scope: VehicleTableScope, view: VehicleTableView, today: string): VehicleTableScope {
  const base = defaultVehicleTableScope(today);
  if (view === "day" || view === "week") {
    const date = !scope.allTime && (scope.view === "day" || scope.view === "week") ? scope.date : today;
    return { ...scope, view, allTime: false, date, year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
  }
  const year = scope.allTime ? base.year : scope.year;
  if (view === "year") return { ...scope, view, allTime: false, year, date: today };
  // A month that has not started yet in the current year falls back to the current month.
  const month = year === base.year && scope.month > base.month ? base.month : scope.month;
  return { ...scope, view: "month", allTime: false, year, month, date: today };
}

/** Which toggle segment is on. */
export function vehicleToggleValue(scope: Pick<VehicleTableScope, "view" | "allTime">): VehiclePeriodToggleId {
  return scope.allTime ? "all" : scope.view;
}

/** A toggle click: All Time, or one of the four views (see withVehicleView). */
export function withVehicleToggle(scope: VehicleTableScope, id: VehiclePeriodToggleId, today: string): VehicleTableScope {
  if (id === "all") return { ...scope, view: "year", allTime: true, date: today };
  return withVehicleView(scope, id, today);
}

/** A day picked in the Day or Week calendar. A day after today, or an unreadable one, is today. */
export function withVehicleDate(scope: VehicleTableScope, date: string, today: string): VehicleTableScope {
  const day = validDay(date) && date <= today ? date : today;
  const view: VehicleTableView = scope.view === "week" ? "week" : "day";
  return { ...scope, view, allTime: false, date: day, year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
}

/** The Month picker: a month opens the Month view; null opens the Year view. */
export function withVehicleMonth(scope: VehicleTableScope, month: number | null, today: string): VehicleTableScope {
  const year = scope.allTime ? defaultVehicleTableScope(today).year : scope.year;
  if (month == null) return { ...scope, view: "year", allTime: false, year, date: today };
  return { ...scope, view: "month", allTime: false, year, month, date: today };
}

/** The Year picker: a year keeps the Month or Year view (Day and Week move to Month); null is All Time. */
export function withVehicleYear(scope: VehicleTableScope, year: number | null, today: string): VehicleTableScope {
  if (year == null) return { ...scope, view: "year", allTime: true, date: today };
  const view: VehicleTableView = scope.allTime || scope.view === "year" ? "year" : "month";
  return { ...scope, view, allTime: false, year, date: today };
}

/** One day or week back or forward. Null when that period has not started, or the view has no arrows. */
export function shiftVehicleDate(scope: Pick<VehicleTableScope, "view" | "allTime" | "date">, direction: -1 | 1, today: string): string | null {
  if (scope.allTime || (scope.view !== "day" && scope.view !== "week")) return null;
  const next = scope.view === "day" ? addDays(scope.date, direction) : addDays(weekStart(scope.date), direction * 7);
  if (next > today) return null;
  return next;
}

function shortDay(ymd: string, withYear: boolean): string {
  return `${MONTHS[Number(ymd.slice(5, 7)) - 1] ?? ""} ${Number(ymd.slice(8, 10))}${withYear ? `, ${ymd.slice(0, 4)}` : ""}`;
}

/** "Dec 6–12, 2026", "Nov 29 – Dec 5, 2026", "Dec 27, 2026 – Jan 2, 2027", or "Dec 8, 2026" for one day. */
export function dayRangeLabel(from: string, through: string): string {
  if (from === through) return shortDay(from, true);
  if (from.slice(0, 7) === through.slice(0, 7)) return `${shortDay(from, false)}–${Number(through.slice(8, 10))}, ${through.slice(0, 4)}`;
  return `${shortDay(from, from.slice(0, 4) !== through.slice(0, 4))} – ${shortDay(through, true)}`;
}

export type VehicleTablePeriod = {
  kind: VehicleTableView | "all";
  /** "December 2026", "Week of Dec 6–12, 2026", "Dec 7, 2026", "All of 2026", "All Time". */
  label: string;
  /** The whole calendar period. Null for All Time. */
  from: string | null;
  end: string | null;
  /** What the table reads. Null when the period has not started. */
  read: { preset: "custom"; from: string; through: string } | { preset: "all_time" } | null;
  /** True when the period holds today, so the actual columns run through today only. Never for All Time. */
  soFar: boolean;
  /** "Dec 1–8, 2026 (month to date)". Null unless soFar. */
  toDate: string | null;
};

/** The days a scope covers, its label and whether it is still running. */
export function vehicleTablePeriod(scope: Pick<VehicleTableScope, "view" | "allTime" | "year" | "month" | "date">, today: string): VehicleTablePeriod {
  if (scope.allTime) return { kind: "all", label: "All Time", from: null, end: null, read: { preset: "all_time" }, soFar: false, toDate: null };
  let from: string;
  let end: string;
  let label: string;
  let word: string;
  if (scope.view === "day") {
    from = scope.date; end = scope.date; label = shortDay(scope.date, true); word = "today so far";
  } else if (scope.view === "week") {
    from = weekStart(scope.date); end = addDays(from, 6); label = `Week of ${dayRangeLabel(from, end)}`; word = "week to date";
  } else if (scope.view === "year") {
    from = `${scope.year}-01-01`; end = `${scope.year}-12-31`; label = `All of ${scope.year}`; word = "year to date";
  } else {
    from = `${scope.year}-${pad(scope.month)}-01`; end = `${scope.year}-${pad(scope.month)}-${pad(daysInMonth(scope.year, scope.month))}`;
    label = `${MONTHS_LONG[scope.month - 1] ?? ""} ${scope.year}`; word = "month to date";
  }
  if (from > today) return { kind: scope.view, label, from, end, read: null, soFar: false, toDate: null };
  const soFar = end >= today;
  const through = soFar ? today : end;
  return { kind: scope.view, label, from, end, read: { preset: "custom", from, through }, soFar, toDate: soFar ? `${dayRangeLabel(from, through)} (${word})` : null };
}

/**
 * A range measured in months, by the day: each calendar month counts days covered / days in that
 * month. A whole month is 1, a year is 12, Dec 6 through Dec 12 is 7 / 31. 0 when the range is empty.
 */
export function monthShare(from: string, through: string): number {
  if (!validDay(from) || !validDay(through) || from > through) return 0;
  let total = 0;
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  for (let guard = 0; guard < 2400; guard++) {
    const dim = daysInMonth(year, month);
    const first = `${year}-${pad(month)}-01`;
    const last = `${year}-${pad(month)}-${pad(dim)}`;
    if (first > through) break;
    const left = first > from ? first : from;
    const right = last < through ? last : through;
    if (left <= right) total += (Number(right.slice(8, 10)) - Number(left.slice(8, 10)) + 1) / dim;
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return total;
}

/**
 * How many months of the monthly projection (and of the monthly goal) a period is worth for one car.
 *   Day, Week, Month: the whole period by the day (monthly x days / days in the month; Month is 1).
 *   Year: the whole year, but only from the later of Jan 1, the car's first rental and the day
 *         Fixed Costs start counting (`since`), so a car or data that starts mid-year is not held to 12 months.
 *   All Time: from the later of the car's first rental and `since`, through December 31 of this
 *         year: where the projection itself ends (Upcoming and the fixed costs still ahead run to
 *         the end of the year), so the goal covers the same days as the Projected Net it is compared with.
 * A car that was never rented counts from `since`. 0 when nothing of the period is counted.
 */
export function projectionFactor(period: Pick<VehicleTablePeriod, "kind" | "from" | "end">, car: { firstRentalDate?: string | null | undefined; since?: string | null | undefined; createdAt?: string | null | undefined; vehicleStatus?: string | null | undefined }, today: string): number {
  if ((car.vehicleStatus ?? "").trim().toLowerCase() === "onboarding") return 0;
  const since = validDay(car.since) ? car.since : null;
  const first = validDay(car.firstRentalDate) ? car.firstRentalDate : null;
  const createdRaw = typeof car.createdAt === "string" ? car.createdAt.slice(0, 10) : null;
  const createdDay = validDay(createdRaw) ? createdRaw : null;
  const carStart = [since, first, createdDay].filter((d): d is string => !!d).sort().pop() ?? null;
  if (period.kind === "all") return carStart && validDay(today) ? monthShare(carStart, `${today.slice(0, 4)}-12-31`) : 0;
  if (!period.from || !period.end) return 0;
  if (period.kind !== "year") {
    const start = createdDay && createdDay > period.from ? createdDay : period.from;
    return start > period.end ? 0 : monthShare(start, period.end);
  }
  const start = carStart && carStart > period.from ? carStart : period.from;
  return monthShare(start, period.end);
}

/** A monthly projection and goal scaled to a period. The goal is the car's own monthly goal times the same factor, never a fixed figure. */
export function scaleProjected<T extends { netCents: number | null; goalCents: number }>(projected: T, factor: number): T & { monthlyNetCents: number | null; monthlyGoalCents: number; factor: number } {
  return {
    ...projected,
    monthlyNetCents: projected.netCents,
    monthlyGoalCents: projected.goalCents,
    factor,
    netCents: projected.netCents === null ? null : Math.round(projected.netCents * factor),
    goalCents: Math.round(projected.goalCents * factor),
  };
}

/** "0.23 months", "1 month", "12 months". */
export function monthsText(factor: number): string {
  const rounded = Math.round(factor * 100) / 100;
  return `${rounded.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${rounded === 1 ? "month" : "months"}`;
}
