/**
 * Earnings > Overview > By Vehicle: the lines behind a row's Fixed Costs and Expenses cells.
 * Pure. Every list adds up to the cell it explains; the reserve set-aside is shown beside the
 * Fixed Costs lines and is never one of them, because Fixed Costs (and Net) leave it out.
 */
import type { PnlCarRow } from "@/lib/owner-pnl-range";

export type BreakdownLine = { label: string; cents: number };
export type CellBreakdown = {
  lines: BreakdownLine[];
  /** The cell's own amount. Equal to the sum of `lines`. */
  totalCents: number;
  /** Shown under the total, outside it. */
  aside?: BreakdownLine & { note: string };
};

export const sumLines = (lines: readonly BreakdownLine[]): number => lines.reduce((acc, line) => acc + line.cents, 0);

/** GPS + Commercial Insurance + Renter Insurance = the Fixed Costs cell. Null when Fixed Costs are not on this read. */
export function fixedCostBreakdown(row: Pick<PnlCarRow, "fixedCents" | "fixedParts">): CellBreakdown | null {
  if (!row.fixedParts) return null;
  const lines: BreakdownLine[] = [
    { label: "GPS", cents: row.fixedParts.gpsCents },
    { label: "Commercial Insurance", cents: row.fixedParts.commercialCents },
    { label: "Renter Insurance", cents: row.fixedParts.renterCents },
  ];
  return {
    lines,
    totalCents: row.fixedCents ?? 0,
    aside: { label: "Reserve", cents: row.fixedParts.reserveCents, note: "Set aside for this period. Not a cost, so it is not in the total." },
  };
}

/** The Expenses cell by category, largest first. Null when the car had no expense in the period. */
export function expenseBreakdown(row: Pick<PnlCarRow, "expenseCents" | "expenseParts">): CellBreakdown | null {
  if (!row.expenseParts || row.expenseParts.length === 0) return null;
  return { lines: row.expenseParts.map((part) => ({ label: part.label, cents: part.cents })), totalCents: row.expenseCents };
}
