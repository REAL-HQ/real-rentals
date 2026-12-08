/**
 * Earnings > Overview > By Vehicle has its own Vehicle, Month and Year (Dolmar, Dec 8 2026): the
 * same three filters the chart uses, defaulting to the current month and year. They replace the
 * page's top date filter for that one table. Pure, so the URL round trip and the windows can be
 * tested without React. The window is the Earnings hub's own (earnings-hub earningsPeriodWindow
 * capped by earningsAccountingWindow), so a month or a year means the same days in both places.
 */
import { earningsAccountingWindow, earningsPeriodWindow, earningsYearOptions } from "@/lib/earnings-hub";

export type VehicleTableScope = {
  year: number;
  /** 1 through 12, or null for All Months. */
  month: number | null;
  /** "" for All Vehicles. */
  vehicleId: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The current month and year, All Vehicles. */
export function defaultVehicleTableScope(today: string): VehicleTableScope {
  return { year: Number(today.slice(0, 4)) || 0, month: Number(today.slice(5, 7)) || null, vehicleId: "" };
}

/**
 * The filters the URL names. Anything missing or unreadable is the default: the current month,
 * the current year, All Vehicles. Old `vspan` / `vday` links carry none of these keys, so they
 * land on the default.
 */
export function vehicleTableScope(search: { vmonth?: unknown; vyear?: unknown; vcar?: unknown }, today: string): VehicleTableScope {
  const base = defaultVehicleTableScope(today);
  const yearRaw = Number(search.vyear);
  const year = earningsYearOptions(today).includes(yearRaw) ? yearRaw : base.year;
  const monthRaw = Number(search.vmonth);
  const month = search.vmonth === "all" ? null : Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? monthRaw : base.month;
  const vehicleId = typeof search.vcar === "string" && UUID.test(search.vcar) ? search.vcar : "";
  return { year, month, vehicleId };
}

/** URL search for the filters. The defaults stay out of the address. */
export function vehicleTableSearch(scope: VehicleTableScope, today: string): { vmonth: string | undefined; vyear: string | undefined; vcar: string | undefined } {
  const base = defaultVehicleTableScope(today);
  return {
    vmonth: scope.month === null ? "all" : scope.month === base.month ? undefined : String(scope.month),
    vyear: scope.year === base.year ? undefined : String(scope.year),
    vcar: scope.vehicleId || undefined,
  };
}

/**
 * The days the table reads. A month is the whole month, or the 1st through today while it is
 * still running; All Months is the year through today. Null when the month has not started.
 */
export function vehicleTableWindow(scope: Pick<VehicleTableScope, "year" | "month">, today: string): { from: string; through: string } | null {
  return earningsAccountingWindow(earningsPeriodWindow(scope.year, scope.month, today), today);
}
