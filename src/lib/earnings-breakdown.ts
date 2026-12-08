/**
 * The "By Month" pill's rows (Dolmar, Dec 8 2026): the period the page's filter bar selects, broken
 * down by day, by business week (Sunday through Saturday) or by month. The figures are the Owner
 * P&L's own: a month is a trend month, and a day or a week is built on the server exactly like one.
 * Pure: this only picks and labels rows.
 */
import { dayRangeLabel } from "@/lib/by-vehicle-period";
import type { BreakdownGrain } from "@/lib/earnings-page-scope";
import type { OwnerPnlView } from "@/lib/owner-pnl-range";

export type BreakdownRow = {
  key: string;
  label: string;
  revenueCents: number | null;
  expenseCents: number | null;
  fixedCents?: number;
  netCents: number | null;
};

const empty = (row: { revenueCents: number | null; expenseCents: number | null; fixedCents?: number; netCents: number | null }) => !row.revenueCents && !row.expenseCents && !row.fixedCents && !row.netCents;

export function breakdownRows(view: Pick<OwnerPnlView, "preset" | "from" | "through" | "trend" | "breakdown">, grain: BreakdownGrain): BreakdownRow[] {
  if (grain === "day" || grain === "week") {
    const points = grain === "day" ? view.breakdown?.days : view.breakdown?.weeks;
    return (points ?? []).map((point) => ({
      key: `${point.from}:${point.through}`,
      label: dayRangeLabel(point.from, point.through),
      revenueCents: point.revenueCents,
      expenseCents: point.expenseCents,
      ...(point.fixedCents !== undefined ? { fixedCents: point.fixedCents } : {}),
      netCents: point.netCents,
    }));
  }
  // By month: the trend months inside the period. All Years starts at the first month with anything in it.
  const allTime = view.preset === "all_time";
  const first = view.from.slice(0, 7);
  const last = view.through.slice(0, 7);
  const months = view.trend.filter((point) => allTime || (point.month >= first && point.month <= last));
  const start = allTime ? months.findIndex((point) => !empty(point)) : 0;
  return (start < 0 ? [] : months.slice(start)).map((point) => ({
    key: point.month,
    label: point.label,
    revenueCents: point.revenueCents,
    expenseCents: point.expenseCents,
    ...(point.fixedCents !== undefined ? { fixedCents: point.fixedCents } : {}),
    netCents: point.netCents,
  }));
}

/** "Day" / "Days", "Week" / "Weeks", "Month" / "Months" for the count beside the table. */
export function breakdownNoun(grain: BreakdownGrain): [string, string] {
  return grain === "day" ? ["Day", "Days"] : grain === "week" ? ["Week", "Weeks"] : ["Month", "Months"];
}
