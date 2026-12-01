// Driver Portal "Recent Invoices & Receipts" rows. Pure and client-safe.
import { isHiddenFromAll } from "@/lib/payments-quick-tabs";

/** Most rows the dashboard list returns. */
export const PORTAL_RECENT_PAYMENTS_LIMIT = 20;

/**
 * Leaves out Void rows (same rule as the Payments All tab, PR 648): a Void
 * row was replaced or closed by another row, so to a renter it reads as a
 * second bill. Order is kept; at most PORTAL_RECENT_PAYMENTS_LIMIT rows.
 */
export function portalRecentPayments<T extends { status?: string | null }>(rows: readonly T[]): T[] {
  return rows.filter((r) => !isHiddenFromAll(r)).slice(0, PORTAL_RECENT_PAYMENTS_LIMIT);
}
