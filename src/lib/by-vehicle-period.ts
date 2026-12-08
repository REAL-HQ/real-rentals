/**
 * Earnings > Overview > By Vehicle has its own period (Dolmar, Dec 8 2026): Month, Week or Day,
 * stepped with arrows. It replaces the page's top date filter for that one table. Pure, so the
 * URL round trip and the ranges can be tested without React. Weeks are the business week
 * (Sunday through Saturday), the same one Earnings > History uses.
 */
import { revenueRange, shiftRevenueAnchor, type RevenueSpan } from "@/lib/week-calendar";

export const VEHICLE_SPANS = [
  { id: "month", label: "Month" },
  { id: "week", label: "Week" },
  { id: "day", label: "Day" },
] as const;
export type VehicleSpan = RevenueSpan;
/** Month is the default and is left out of the URL. */
export const DEFAULT_VEHICLE_SPAN: VehicleSpan = "month";

export function vehicleSpanOf(value: unknown): VehicleSpan {
  return value === "week" || value === "day" ? value : DEFAULT_VEHICLE_SPAN;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !YMD.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

function shortDay(ymd: string, withYear: boolean): string {
  const month = MONTHS[Number(ymd.slice(5, 7)) - 1] ?? "";
  return `${month} ${Number(ymd.slice(8, 10))}${withYear ? `, ${ymd.slice(0, 4)}` : ""}`;
}

/** "Dec 1 – Dec 31, 2026", "Dec 28, 2026 – Jan 3, 2027", or "Dec 8, 2026" for one day. */
export function vehiclePeriodLabel(from: string, through: string): string {
  if (from === through) return shortDay(from, true);
  const sameYear = from.slice(0, 4) === through.slice(0, 4);
  return `${shortDay(from, !sameYear)} – ${shortDay(through, true)}`;
}

export type VehiclePeriod = {
  span: VehicleSpan;
  /** A day inside the period. Never after today. */
  anchor: string;
  /** The whole calendar period, as labelled. */
  from: string;
  through: string;
  /** The last day the read covers: the period's end, or today while it is still running. */
  readThrough: string;
  label: string;
  /** True when today is inside the period. */
  current: boolean;
};

/** The period the URL names. A missing, unreadable or future day means the period holding today. */
export function vehiclePeriod(spanRaw: unknown, dayRaw: unknown, today: string): VehiclePeriod {
  const span = vehicleSpanOf(spanRaw);
  const anchor = validDay(dayRaw) && dayRaw <= today ? dayRaw : today;
  const { from, through } = revenueRange(span, anchor);
  const current = today >= from && today <= through;
  return { span, anchor, from, through, readThrough: through > today ? today : through, label: vehiclePeriodLabel(from, through), current };
}

/** One period back or forward. Null when the next period has not started yet. */
export function shiftVehiclePeriod(period: Pick<VehiclePeriod, "span" | "anchor">, direction: -1 | 1, today: string): string | null {
  const next = shiftRevenueAnchor(period.span, period.anchor, direction);
  const { from } = revenueRange(period.span, next);
  if (from > today) return null;
  return next > today ? today : next;
}

/** URL search for a period: Month and the period holding today are the defaults and stay out of the address. */
export function vehiclePeriodSearch(span: VehicleSpan, anchor: string, today: string): { vspan: string | undefined; vday: string | undefined } {
  const { from, through } = revenueRange(span, anchor);
  const current = today >= from && today <= through;
  return { vspan: span === DEFAULT_VEHICLE_SPAN ? undefined : span, vday: current ? undefined : from };
}
