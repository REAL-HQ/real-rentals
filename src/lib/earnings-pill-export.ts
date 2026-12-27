/**
 * Earnings > Overview pills other than By Vehicle: the rows each pill shows, its Total row, and
 * Export CSV for it (Dolmar, Dec 8 2026). The screen and the export read the SAME rows and the SAME
 * totals from this file, so the file a pill exports is the table on screen: same rows, same
 * columns, same Total row. Pure. CSV amounts are dollars with cents, no symbols.
 *
 * By Vehicle has its own export (lib/by-vehicle-export.ts).
 */
import { searchRows } from "./accounting-overview";
import type { BreakdownRow } from "./earnings-breakdown";
import { categoryRows, withRemainder, type CategoryRow, type MetricsScope } from "./earnings-metrics";
import type { StatementRow } from "./earnings-overview";
import type { BreakdownGrain } from "./earnings-page-scope";
import type { OwnerPnlView, PnlRenterRow } from "./owner-pnl-range";
import { renterLengthLabel } from "./renter-tenure";

export type PillRows = (string | number)[][];
export type SourcePillRow = OwnerPnlView["current"]["sources"][number];

const d = (cents: number | null | undefined) => (cents == null ? "" : (cents / 100).toFixed(2));
const sum = <T,>(rows: readonly T[], pick: (row: T) => number | null | undefined) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0);

/** By Source rows: each source with money, then a row for whatever they do not hold (refunds), so the pill adds up to the Revenue card. A search shows only the matches. */
export function sourcePillRows(view: Pick<OwnerPnlView, "current">, q: string | null | undefined, periodRevenueCents: number | null): SourcePillRow[] {
  const listed = searchRows(view.current.sources, q, (row) => row.label).filter((row) => row.cents !== 0);
  if ((q ?? "").trim() !== "") return listed;
  return withRemainder(listed, (row) => row.cents, periodRevenueCents, (cents) => ({ source: "other" as const, label: cents < 0 ? "Refunds" : "Not Listed Above", cents }));
}

/** By Renter rows: each renter with money, then a row for refunds or income with no renter, so the pill adds up to the Revenue card. */
export function renterPillRows(view: Pick<OwnerPnlView, "renters">, q: string | null | undefined, periodRevenueCents: number | null): PnlRenterRow[] {
  const listed = searchRows(view.renters, q, (row) => row.name).filter((row) => row.revenueCents !== 0);
  if ((q ?? "").trim() !== "") return listed;
  return withRemainder(listed, (row) => row.revenueCents, periodRevenueCents, (cents) => ({ id: "remainder", name: cents < 0 ? "Refunds" : "No Renter", revenueCents: cents }));
}

/** By Category rows: every expense in the period (recorded categories, fixed-cost lines, Stripe fees, tolls and tickets). */
export function categoryPillRows(view: Pick<OwnerPnlView, "current" | "fixed">, tollsCents: number | null | undefined, scope: MetricsScope, q: string | null | undefined): CategoryRow[] {
  return searchRows(categoryRows(view, tollsCents, scope), q, (row) => row.label);
}

export const sourceTotalCents = (rows: readonly Pick<SourcePillRow, "cents">[]) => sum(rows, (row) => row.cents);
export const renterTotalCents = (rows: readonly Pick<PnlRenterRow, "revenueCents">[]) => sum(rows, (row) => row.revenueCents);
export const categoryTotalCents = (rows: readonly Pick<CategoryRow, "cents">[]) => sum(rows, (row) => row.cents);

export type BreakdownTotals = { revenueCents: number; refundsCents: number; expenseCents: number; fixedCents: number; companyCents: number; netCents: number };
/** The Total row of By Day / By Week / By Month: each column added up. */
export function breakdownTotals(rows: readonly BreakdownRow[]): BreakdownTotals {
  return {
    revenueCents: sum(rows, (row) => row.revenueCents),
    refundsCents: sum(rows, (row) => row.refundsCents),
    expenseCents: sum(rows, (row) => row.expenseCents),
    fixedCents: sum(rows, (row) => row.fixedCents),
    companyCents: sum(rows, (row) => row.companyCents),
    netCents: sum(rows, (row) => row.netCents),
  };
}

export const BREAKDOWN_FIRST_HEAD: Record<BreakdownGrain, string> = { day: "Day", week: "Week", month: "Month" };

/** Export CSV for By Source: the rows in the order on screen, then Total. */
export function sourceExportRows(rows: readonly SourcePillRow[]): PillRows {
  return [["Source", "This Range"], ...rows.map((row) => [row.label, d(row.cents)]), ["Total", d(sourceTotalCents(rows))]];
}

export function renterExportRows(rows: readonly PnlRenterRow[]): PillRows {
  return [
    ["Renter", "Rental Length", "Revenue"],
    ...rows.map((row) => [row.name, row.id === "remainder" ? "" : renterLengthLabel(row.rentalLengthDays ?? null), d(row.revenueCents)]),
    ["Total", "", d(renterTotalCents(rows))],
  ];
}

export function categoryExportRows(rows: readonly CategoryRow[]): PillRows {
  return [["Category", "This Range"], ...rows.map((row) => [row.label, d(row.cents)]), ["Total", d(categoryTotalCents(rows))]];
}

/** The Refunds column of By Day / By Week / By Month is on screen (and in the file) only when the period has refunds. */
export const breakdownShowsRefunds = (rows: readonly BreakdownRow[]) => breakdownTotals(rows).refundsCents !== 0;

/** Export CSV for By Day / By Week / By Month. The Refunds and Fixed Costs columns are there only when the screen shows them. */
export function breakdownExportRows(rows: readonly BreakdownRow[], grain: BreakdownGrain, showFixed: boolean): PillRows {
  const total = breakdownTotals(rows);
  const showRefunds = total.refundsCents !== 0;
  const line = (label: string, r: { revenueCents: number | null; refundsCents?: number | undefined; expenseCents: number | null; fixedCents?: number | undefined; companyCents?: number | undefined; netCents: number | null }) =>
    [label, d(r.revenueCents ?? 0), ...(showRefunds ? [d(r.refundsCents ?? 0)] : []), d(r.expenseCents ?? 0), ...(showFixed ? [d(r.fixedCents ?? 0)] : []), d(r.companyCents ?? 0), d(r.netCents ?? 0)];
  return [
    [BREAKDOWN_FIRST_HEAD[grain], "Revenue", ...(showRefunds ? ["Refunds"] : []), "Expenses", ...(showFixed ? ["Fixed Costs"] : []), "Fees And Tolls", "Net"],
    ...rows.map((row) => line(row.label, row)),
    line("Total", total),
  ];
}

const cell = (value: number | string | null) => (typeof value === "string" ? value : d(value));

/**
 * Export CSV for Summary: the P&L Statement lines on screen, in the order on screen (hidden zero
 * lines and closed groups left out, as on screen). The statement's own bottom line is Net.
 */
export function summaryExportRows(rows: readonly Pick<StatementRow, "label" | "current" | "previous" | "change">[]): PillRows {
  return [["Line", "This Period", "Prior Period", "Change"], ...rows.map((row) => [row.label, cell(row.current), cell(row.previous), cell(row.change)])];
}

/** The file name part for a pill's export. */
export function pillExportName(pill: string, grain: BreakdownGrain): string {
  if (pill === "by_month") return `by-${grain}`;
  if (pill === "by_car") return "by-vehicle";
  return pill.replace(/_/g, "-");
}
