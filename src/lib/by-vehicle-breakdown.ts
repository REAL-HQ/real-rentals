/**
 * Earnings > Overview > By Vehicle: the lines behind a row's Fixed Costs and Expenses cells.
 * Pure. Every list adds up to the cell it explains. The Fixed Costs lines are full monthly amounts; the reserve set-aside has its own column and is never shown here.
 */
import type { PnlCarRow } from "@/lib/owner-pnl-range";
import { ACTIVE_GPS_TRACKERS, FLEET_INSURANCE, RENTERS_INSURANCE } from "@/lib/insurance-labels";

export type BreakdownLine = {
  label: string;
  cents: number;
  /** The configured monthly amount this line is a share of. Shown as "of $13.95/mo" when it differs from `cents`. */
  monthlyCents?: number;
};
export type CellBreakdown = {
  lines: BreakdownLine[];
  /** The cell's own amount. Equal to the sum of `lines`. */
  totalCents: number;
  /** How many months the lines hold, e.g. "Nov – Dec 2026 (2 Months)". Absent for one month. */
  shareLabel?: string;
};

export const sumLines = (lines: readonly BreakdownLine[]): number => lines.reduce((acc, line) => acc + line.cents, 0);

/** The days Fixed Costs count for a period: clamped to the day they start counting and to today. */
export type FixedShareSpan = {
  /** First and last day of the period. Null for All Time. */
  from: string | null;
  end: string | null;
  /** The day Fixed Costs start counting (YYYY-MM-DD). */
  since?: string | null | undefined;
  /** Eastern Time today (YYYY-MM-DD). */
  today?: string | null | undefined;
};

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: string | null | undefined): string | null => (value && DAY.test(value) ? value : null);

/**
 * The header line for the Fixed Costs popover. Fixed costs are flat monthly fees counted in full
 * on the 1st of their month, so there is no day-share to explain.
 *   One month, or any part of one:  null (the lines are the full monthly amounts)
 *   More than one month counted:    "Nov – Dec 2026 (2 Months)"
 * Null when the period counts nothing or the days are not known.
 */
export function fixedShareLabel(span: FixedShareSpan | null | undefined): string | null {
  if (!span) return null;
  const today = day(span.today);
  const since = day(span.since);
  let from = day(span.from) ?? since;
  let through = day(span.end) ?? today;
  if (!from || !through) return null;
  if (since && since > from) from = since;
  if (today && today < through) through = today;
  if (from > through) return null;
  // The months whose booking day (the 1st, or the day Fixed Costs start) is inside the span.
  const counted: string[] = [];
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  for (let guard = 0; guard < 600; guard++) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const first = `${key}-01`;
    if (first > through) break;
    const booked = since && since > first ? since : first;
    if (booked >= from && booked <= through) counted.push(key);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  if (counted.length < 2) return null;
  const head = counted[0]!;
  const tail = counted[counted.length - 1]!;
  const name = (key: string) => MONTHS_SHORT[Number(key.slice(5, 7)) - 1] ?? "";
  const fromText = head.slice(0, 4) === tail.slice(0, 4) ? name(head) : `${name(head)} ${head.slice(0, 4)}`;
  return `${fromText} – ${name(tail)} ${tail.slice(0, 4)} (${counted.length} Months)`;
}

/**
 * GPS + Commercial Insurance + Renter Insurance = the Fixed Costs cell. Each line carries the car's
 * configured monthly amount (the one on Expenses > Fixed > Vehicles) so a period of several months is
 * never read as the monthly cost. Null when Fixed Costs are not on this read.
 */
export function fixedCostBreakdown(row: Pick<PnlCarRow, "fixedCents" | "fixedParts" | "fixedMonthly">, span?: FixedShareSpan | null): CellBreakdown | null {
  if (!row.fixedParts) return null;
  const monthly = row.fixedMonthly;
  const line = (label: string, cents: number, monthlyCents: number | undefined): BreakdownLine => (monthlyCents === undefined ? { label, cents } : { label, cents, monthlyCents });
  const lines: BreakdownLine[] = [
    line(ACTIVE_GPS_TRACKERS, row.fixedParts.gpsCents, monthly?.gpsCents),
    line(FLEET_INSURANCE, row.fixedParts.commercialCents, monthly?.commercialCents),
    line(RENTERS_INSURANCE, row.fixedParts.renterCents, monthly?.renterCents),
  ];
  const shareLabel = fixedShareLabel(span);
  return { lines, totalCents: row.fixedCents ?? 0, ...(shareLabel ? { shareLabel } : {}) };
}

/** The Expenses cell by category, largest first. Null when the car had no expense in the period. */
export function expenseBreakdown(row: Pick<PnlCarRow, "expenseCents" | "expenseParts">): CellBreakdown | null {
  if (!row.expenseParts || row.expenseParts.length === 0) return null;
  return { lines: row.expenseParts.map((part) => ({ label: part.label, cents: part.cents })), totalCents: row.expenseCents };
}
