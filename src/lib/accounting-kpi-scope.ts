// Accounting cards follow the list (Dolmar, Nov 30 2026): the tabs, Search and
// Filters sit above the three cards, so the cards must cover the same rows the
// list below shows. Pure so the filtered totals are tested without React.
//
// Filters the Owner P&L already takes (period, car, renter, source, category)
// reach the cards through the P&L read itself. Anything the P&L cannot take
// (search, vendor, receipt or revenue status, reimbursement method) narrows
// only the list, so the side of the cards that list covers is replaced with the
// list's own total for the same rows. With nothing list-only on, the cards are
// the P&L figures, unchanged.
import type { AccountingKpis } from "./accounting-kpis";
import { isActive, type AccountingFilterKey, type AccountingFilters } from "./accounting-filters";

/** The filtered list's own total (cents), from the same server read that drew the list. */
export type ListTotals =
  | { kind: "expenses"; cents: number | null; count: number }
  | { kind: "revenue"; cents: number | null; count: number }
  | { kind: "reimbursements"; cents: number | null; count: number };

export type ScopedKpis = AccountingKpis & {
  /** Which card the list total replaced, or null when the cards are the P&L figures. */
  listScope: ListTotals["kind"] | null;
  listCount: number | null;
};

const asScoped = (k: AccountingKpis): ScopedKpis => ({ ...k, listScope: null, listCount: null });

function profit(k: Pick<AccountingKpis, "revenueCents" | "refundsCents" | "expensesCents">): number | null {
  if (k.revenueCents === null || k.refundsCents === null || k.expensesCents === null) return null;
  return k.revenueCents - k.refundsCents - k.expensesCents;
}

/**
 * The three card figures for what is on screen. `listOnly` is true when a
 * search or a filter the P&L cannot take is on (listOnlyScope). Without it,
 * or without a list total yet, the P&L figures come back untouched, so the
 * default page totals never change.
 */
export function scopedKpis(base: AccountingKpis | null, list: ListTotals | null, listOnly: boolean): ScopedKpis | null {
  if (!base) return null;
  if (!listOnly || !list || list.cents === null) return asScoped(base);
  if (list.kind === "revenue") {
    // Revenue lines carry no refunds of their own; the P&L refunds cover rows
    // the search did not pick, so they are left out of a filtered Profit.
    const next = { ...base, revenueCents: list.cents, refundsCents: 0 };
    return { ...next, profitCents: profit(next), listScope: "revenue", listCount: list.count };
  }
  // A filtered Expenses total already includes whatever toll, ticket and Stripe
  // fee rows the list is showing. Fixed stays off that list. Zero the separate
  // Fees and Tolls lines so those cents are not added a second time.
  const next = { ...base, operatingCents: list.cents, fixedCents: 0, reserveCents: 0, feesCents: 0, tollsCents: 0, expensesCents: list.cents };
  return { ...next, profitCents: profit(next), listScope: list.kind, listCount: list.count };
}

/**
 * Labels for the muted "Filtered" line on the cards: the search, then each
 * active non-period filter this section shows. Empty when nothing is on (the
 * period already shows under each card).
 */
export function activeFilterLabels(
  f: AccountingFilters,
  keys: readonly AccountingFilterKey[],
  labels: Partial<Record<AccountingFilterKey, string>>,
  q: string,
): string[] {
  const out: string[] = [];
  const search = q.trim();
  if (search) out.push(`"${search}"`);
  for (const key of keys) {
    if (key === "period" || !isActive(f, key)) continue;
    out.push(labels[key] || "Filtered");
  }
  return out;
}

/** A list total tagged with the filters it was read for (sort and page left out). */
export type TaggedTotal = { key: string; totals: ListTotals | null };

/**
 * The list total for the list on screen, or null while that list's read for
 * the CURRENT filters is still out. A total read for other filters (for
 * example the search that was just cleared) is never paired with the cards.
 */
export function pickListTotals(section: ListTotals["kind"] | null, tagged: TaggedTotal | null, currentKey: string): ListTotals | null {
  if (!section || !tagged || tagged.key !== currentKey || !tagged.totals) return null;
  return tagged.totals.kind === section ? tagged.totals : null;
}

export type KpiCardStatus = "loading" | "ready" | "error";

/**
 * What the three cards show, recomputed on every render from whatever has
 * arrived so far, in any order:
 * - loading: the P&L read (or, with a search or list-only filter on, the
 *   filtered list's total) is still out. Shown as Loading, never as "-".
 * - error: the P&L read failed. Shown with Retry, never as a silent "-".
 * - ready: figures are in.
 */
export function kpiCardStatus(input: {
  base: AccountingKpis | null;
  baseLoading: boolean;
  baseProblem: string | null;
  listOnly: boolean;
  /** A list section that can narrow the cards is on screen. */
  listSection: boolean;
  list: ListTotals | null;
}): KpiCardStatus {
  if (!input.base) {
    if (input.baseProblem && !input.baseLoading) return "error";
    return "loading";
  }
  if (input.listOnly && input.listSection && !input.list) return "loading";
  return "ready";
}
