/**
 * The "By Month" pill's rows (Dolmar, Dec 8 2026): the period the page's filter bar selects, broken
 * down by day, by business week (Sunday through Saturday) or by month. The figures are the Owner
 * P&L's own: a month is a trend month, and a day or a week is built on the server exactly like one.
 * Toll and ticket bills (the Expenses ledger) are added by their day, so the rows add up to the
 * cards: Revenue - Refunds = the Revenue card, and Expenses + Fixed Costs + Fees And Tolls = the
 * Expenses card.
 * Pure: this only picks, labels and adds rows.
 */
import { dayRangeLabel } from "@/lib/by-vehicle-period";
import type { BreakdownGrain } from "@/lib/earnings-page-scope";
import { reserveSetAside } from "@/lib/owner-pnl-fixed";
import type { OwnerPnlView } from "@/lib/owner-pnl-range";

export type BreakdownRow = {
  key: string;
  label: string;
  revenueCents: number | null;
  expenseCents: number | null;
  /** Refunds for the row's days: what the row's Net takes off its Revenue beyond the costs. 0 when a part did not load. The Revenue column is before refunds, so Revenue - Refunds adds up to the Revenue card. */
  refundsCents?: number;
  fixedCents?: number;
  /** Stripe fees plus toll and ticket bills for the row's days. */
  companyCents?: number;
  netCents: number | null;
};

/** Toll and ticket cents by day (YYYY-MM-DD) and by month (YYYY-MM). Null or missing counts as none. */
export type BreakdownTolls = { byDay?: Readonly<Record<string, number>> | null; byMonth?: Readonly<Record<string, number>> | null } | null;

const empty = (row: { revenueCents: number | null; expenseCents: number | null; fixedCents?: number; netCents: number | null }) => !row.revenueCents && !row.expenseCents && !row.fixedCents && !row.netCents;

function tollsBetween(byDay: Readonly<Record<string, number>> | null | undefined, from: string, through: string): number {
  let total = 0;
  for (const [day, cents] of Object.entries(byDay ?? {})) if (day >= from && day <= through && Number.isSafeInteger(cents)) total += cents;
  return total;
}

type Point = { revenueCents: number | null; expenseCents: number | null; fixedCents?: number; feesCents?: number | null; netCents: number | null };

function row(key: string, label: string, point: Point, tollsCents: number): BreakdownRow {
  const companyCents = (point.feesCents ?? 0) + tollsCents;
  // The P&L net is revenue - refunds - expenses - fixed costs - fees, so the refunds are what is left.
  const refundsCents = point.revenueCents === null || point.expenseCents === null || point.netCents === null || point.feesCents == null
    ? 0
    : point.revenueCents - point.expenseCents - (point.fixedCents ?? 0) - point.feesCents - point.netCents;
  return {
    key,
    label,
    revenueCents: point.revenueCents,
    expenseCents: point.expenseCents,
    refundsCents,
    ...(point.fixedCents !== undefined ? { fixedCents: point.fixedCents } : {}),
    companyCents,
    // The P&L net already has expenses, fixed costs and fees taken off; tolls and tickets come off here.
    netCents: point.netCents === null ? null : point.netCents - tollsCents,
  };
}

export function breakdownRows(view: Pick<OwnerPnlView, "preset" | "from" | "through" | "trend" | "breakdown"> & Partial<Pick<OwnerPnlView, "fixed">>, grain: BreakdownGrain, tolls: BreakdownTolls = null): BreakdownRow[] {
  if (grain === "day" || grain === "week") {
    const points = grain === "day" ? view.breakdown?.days : view.breakdown?.weeks;
    const rows = (points ?? []).map((point) => row(`${point.from}:${point.through}`, dayRangeLabel(point.from, point.through), point, tollsBetween(tolls?.byDay, point.from, point.through)));
    // Each day's fixed cost is rounded to the cent on its own. Whatever that rounding leaves over
    // (a few cents at most) goes on the last row, so the column adds up to the period's Fixed Costs.
    const periodFixed = view.fixed?.current ? reserveSetAside(view.fixed.current).expenseCents : null;
    const last = rows[rows.length - 1];
    if (periodFixed !== null && last && last.fixedCents !== undefined) {
      const drift = periodFixed - rows.reduce((sum, r) => sum + (r.fixedCents ?? 0), 0);
      if (drift !== 0) {
        last.fixedCents += drift;
        if (last.netCents !== null) last.netCents -= drift;
      }
    }
    return rows;
  }
  // By month: the trend months inside the period. All Years starts at the first month with anything in it.
  const allTime = view.preset === "all_time";
  const first = view.from.slice(0, 7);
  const last = view.through.slice(0, 7);
  const months = view.trend.filter((point) => allTime || (point.month >= first && point.month <= last));
  const start = allTime ? months.findIndex((point) => !empty(point)) : 0;
  return (start < 0 ? [] : months.slice(start)).map((point) => {
    const cents = tolls?.byMonth?.[point.month];
    return row(point.month, point.label, point, cents != null && Number.isSafeInteger(cents) ? cents : 0);
  });
}

/** "Day" / "Days", "Week" / "Weeks", "Month" / "Months" for the count beside the table. */
export function breakdownNoun(grain: BreakdownGrain): [string, string] {
  return grain === "day" ? ["Day", "Days"] : grain === "week" ? ["Week", "Weeks"] : ["Month", "Months"];
}
