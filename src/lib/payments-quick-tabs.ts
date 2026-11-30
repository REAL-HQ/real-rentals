// Quick status tabs above the Payments table (All, Due, Paid). Pure. The tabs drive the
// same status filter the Filters menu uses, so the two always agree: picking a tab sets
// the filter, and picking a status in Filters lights the tab that contains it.
import { FAILED_RECENT_FILTER, OVERDUE_STATUSES, OWED_STATUSES } from "@/lib/payments-summary";

export type PaymentQuickTab = "all" | "due" | "paid";

export const PAYMENT_QUICK_TABS: readonly { value: PaymentQuickTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "due", label: "Due" },
  { value: "paid", label: "Paid" },
];

/** Status filter value the Due tab applies: every open row. */
export const DUE_TAB_FILTER = "due_tab";

/** Open rows: owed now (Due, Processing, Failed, Unpaid, partly paid) or overdue. Upcoming,
 *  Paid, Refunded, Waived and Void are not open, so Void only shows under All. */
export const DUE_TAB_STATUSES: ReadonlySet<string> = new Set<string>([...OWED_STATUSES, ...OVERDUE_STATUSES]);

export function isDueTabRow(p: { status?: string | null }): boolean {
  return DUE_TAB_STATUSES.has(String(p.status ?? "").trim().toLowerCase());
}

export function statusFilterForTab(tab: PaymentQuickTab): string {
  return tab === "due" ? DUE_TAB_FILTER : tab;
}

/** The tab a status filter belongs to. A narrower open filter (Overdue, Failed, Due) lights
 *  Due; a status outside every tab (Upcoming, Refunded, Waived, Void) lights none. */
export function quickTabForFilter(statusFilter: string): PaymentQuickTab | null {
  if (statusFilter === "all") return "all";
  if (statusFilter === "paid") return "paid";
  if (statusFilter === DUE_TAB_FILTER || statusFilter === "overdue" || statusFilter === FAILED_RECENT_FILTER) return "due";
  return DUE_TAB_STATUSES.has(statusFilter) ? "due" : null;
}

/**
 * Statuses the All tab leaves out (t893u): a Void row was replaced or closed by
 * another row, so under All it read as a second charge next to the payment.
 * Filters > Void still lists them.
 */
export const HIDDEN_FROM_ALL_STATUSES: ReadonlySet<string> = new Set<string>(["void", "voided"]);

export function isHiddenFromAll(p: { status?: string | null }): boolean {
  return HIDDEN_FROM_ALL_STATUSES.has(String(p.status ?? "").trim().toLowerCase());
}

/** Filter values a tab shows exactly, so the Filters button does not repeat them. */
export function isTabFilter(statusFilter: string): boolean {
  return statusFilter === "all" || statusFilter === "paid" || statusFilter === DUE_TAB_FILTER;
}
