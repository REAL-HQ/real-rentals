/**
 * Earnings > Overview > By Vehicle: the lines behind a row's Fixed Costs and Expenses cells.
 * Pure. Every list adds up to the cell it explains. The Fixed Costs lines say which share of the
 * monthly cost the period counts; the reserve set-aside has its own column and is never shown here.
 */
import type { PnlCarRow } from "@/lib/owner-pnl-range";
import { monthShare } from "@/lib/by-vehicle-period";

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
  /** Which share of the monthly cost the lines are, e.g. "Dec 1–8 Share (8 of 31 Days)". Absent for one whole month. */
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
const monthDay = (ymd: string) => `${MONTHS_SHORT[Number(ymd.slice(5, 7)) - 1] ?? ""} ${Number(ymd.slice(8, 10))}`;
const monthLength = (ymd: string) => new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)), 0)).getUTCDate();

/**
 * The header line for the Fixed Costs popover.
 *   Part of one month:  "Dec 1–8 Share (8 of 31 Days)", "Dec 8 Share (1 of 31 Days)"
 *   One whole month:    null (the lines are the monthly amounts)
 *   More than a month:  "Nov 1 – Dec 8, 2026 Share (1.26 Months)"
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
  if (from.slice(0, 7) === through.slice(0, 7)) {
    const days = Number(through.slice(8, 10)) - Number(from.slice(8, 10)) + 1;
    const length = monthLength(from);
    if (days === length) return null;
    const range = from === through ? monthDay(from) : `${monthDay(from)}–${Number(through.slice(8, 10))}`;
    return `${range} Share (${days} of ${length} Days)`;
  }
  const months = Math.round(monthShare(from, through) * 100) / 100;
  const fromText = from.slice(0, 4) === through.slice(0, 4) ? monthDay(from) : `${monthDay(from)}, ${from.slice(0, 4)}`;
  return `${fromText} – ${monthDay(through)}, ${through.slice(0, 4)} Share (${months.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${months === 1 ? "Month" : "Months"})`;
}

/**
 * GPS + Commercial Insurance + Renter Insurance = the Fixed Costs cell. Each line carries the car's
 * configured monthly amount (the one on Expenses > Fixed > Vehicles) so a part-period share is
 * never read as the monthly cost. Null when Fixed Costs are not on this read.
 */
export function fixedCostBreakdown(row: Pick<PnlCarRow, "fixedCents" | "fixedParts" | "fixedMonthly">, span?: FixedShareSpan | null): CellBreakdown | null {
  if (!row.fixedParts) return null;
  const monthly = row.fixedMonthly;
  const line = (label: string, cents: number, monthlyCents: number | undefined): BreakdownLine => (monthlyCents === undefined ? { label, cents } : { label, cents, monthlyCents });
  const lines: BreakdownLine[] = [
    line("GPS", row.fixedParts.gpsCents, monthly?.gpsCents),
    line("Commercial Insurance", row.fixedParts.commercialCents, monthly?.commercialCents),
    line("Renter Insurance", row.fixedParts.renterCents, monthly?.renterCents),
  ];
  const shareLabel = fixedShareLabel(span);
  return { lines, totalCents: row.fixedCents ?? 0, ...(shareLabel ? { shareLabel } : {}) };
}

/** The Expenses cell by category, largest first. Null when the car had no expense in the period. */
export function expenseBreakdown(row: Pick<PnlCarRow, "expenseCents" | "expenseParts">): CellBreakdown | null {
  if (!row.expenseParts || row.expenseParts.length === 0) return null;
  return { lines: row.expenseParts.map((part) => ({ label: part.label, cents: part.cents })), totalCents: row.expenseCents };
}
