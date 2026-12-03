import type { OwnerPnlView, PnlRevenueRow } from "@/lib/owner-pnl-range";
import type { OwnerRevenueLine } from "@/lib/owner-pnl";

/**
 * Accounting > Revenue ledger paging (t870u). Pure and client safe.
 * The rows are the income lines Owner P&L itself decided, so the Counted
 * total equals the Revenue card for the same period and filters. Search,
 * sort and paging run in memory on those lines.
 */

export const REVENUE_SORTS = ["date", "amount", "vehicle", "renter", "category", "source"] as const;
export type RevenueSort = (typeof REVENUE_SORTS)[number];
export const REVENUE_PAGE_SIZE = 25;

export type RevenueQuery = {
  q?: string | null;
  status?: OwnerRevenueLine["status"] | "all" | null;
  sort?: RevenueSort | null;
  dir?: "asc" | "desc" | null;
  page?: number | null;
  pageSize?: number | null;
  /** vehicle id -> searchable text (year make model, plate, VIN, car number). */
  vehicleText?: Map<string, string>;
};

export type RevenueTotals = {
  count: number;
  countedCount: number;
  /** Sum of Counted rows. Equals view.current.revenueCents. */
  countedCents: number;
  /** Stripe fees on Counted rows that Stripe named. */
  feesCents: number;
  netCents: number;
  excludedCents: number;
};

export type RevenuePage = {
  rows: PnlRevenueRow[];
  total: number;
  page: number;
  pageSize: number;
  totals: RevenueTotals;
};

export function revenueTotals(rows: readonly PnlRevenueRow[]): RevenueTotals {
  let countedCents = 0;
  let countedCount = 0;
  let feesCents = 0;
  let excludedCents = 0;
  for (const row of rows) {
    if (row.status === "counted") {
      countedCents += row.amountCents;
      countedCount += 1;
      feesCents += row.feesCents ?? 0;
    } else {
      // No Car Stripe charges, held funds and unmatched rows are shown but are
      // not in Revenue, exactly as the P&L treats them.
      excludedCents += row.amountCents;
    }
  }
  return { count: rows.length, countedCount, countedCents, feesCents, netCents: countedCents - feesCents, excludedCents };
}

function norm(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function revenueMatches(row: PnlRevenueRow, q: string, vehicleText?: Map<string, string>): boolean {
  const needle = norm(q);
  if (!needle) return true;
  const hay = [
    row.renterName,
    row.reference,
    row.sourceLabel,
    row.categoryLabel,
    row.statusLabel,
    row.vehicleLabel,
    row.vehicleId ? vehicleText?.get(row.vehicleId) : "",
    (row.amountCents / 100).toFixed(2),
  ].map(norm).join(" | ");
  return hay.includes(needle);
}

/** Filter and sort, with no page slice. Export uses every matching row. */
export function selectRevenue(rows: readonly PnlRevenueRow[], query: RevenueQuery): { rows: PnlRevenueRow[]; totals: RevenueTotals } {
  const status = query.status && query.status !== "all" ? query.status : null;
  const filtered = rows.filter((row) => (!status || row.status === status) && revenueMatches(row, query.q ?? "", query.vehicleText));
  const dir = query.dir === "asc" ? 1 : -1;
  const sort = query.sort ?? "date";
  const vehicleKey = (row: PnlRevenueRow) => (row.vehicleId ? query.vehicleText?.get(row.vehicleId) ?? row.vehicleId : "~");
  const key = (row: PnlRevenueRow): string | number => {
    switch (sort) {
      case "amount": return row.amountCents;
      case "vehicle": return vehicleKey(row);
      case "renter": return norm(row.renterName) || "~";
      case "category": return row.categoryLabel;
      case "source": return row.sourceLabel;
      default: return row.date;
    }
  };
  const sorted = [...filtered].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    const cmp = typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb));
    return cmp * dir || b.date.localeCompare(a.date) || a.id.localeCompare(b.id);
  });
  return { rows: sorted, totals: revenueTotals(filtered) };
}

export function pageRevenue(rows: readonly PnlRevenueRow[], query: RevenueQuery): RevenuePage {
  const selected = selectRevenue(rows, query);
  const pageSize = Math.min(100, Math.max(5, query.pageSize ?? REVENUE_PAGE_SIZE));
  const pages = Math.max(1, Math.ceil(selected.rows.length / pageSize));
  const page = Math.min(pages, Math.max(1, query.page ?? 1));
  return {
    rows: selected.rows.slice((page - 1) * pageSize, page * pageSize),
    total: selected.rows.length,
    page,
    pageSize,
    totals: selected.totals,
  };
}

/** Counted rows must add to the P&L Revenue. Used by tests and a dev assertion. */
export function revenueReconciles(view: Pick<OwnerPnlView, "current" | "revenueLines">): boolean {
  if (view.current.revenueCents === null || !view.revenueLines) return false;
  return revenueTotals(view.revenueLines).countedCents === view.current.revenueCents;
}
