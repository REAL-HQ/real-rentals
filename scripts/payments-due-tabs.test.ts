/**
 * Payments: amber Due badge, All / Due / Paid quick tabs, Paid On column and per-tab order.
 * Pure helpers plus source checks. No production data.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { paymentStatusTone, toneFor } from "../src/components/admin/ui";
import {
  DUE_TAB_FILTER,
  PAYMENT_QUICK_TABS,
  isDueTabRow,
  isPaidTabRow,
  isTabFilter,
  quickTabForFilter,
  statusFilterForTab,
} from "../src/lib/payments-quick-tabs";
import { FAILED_RECENT_FILTER } from "../src/lib/payments-summary";
import { compareSortValues, sortRows } from "../src/lib/admin-table-sort";
import { paidOnDate, paidOnSortValue, sortPaymentsByDue } from "../src/lib/payments-list-sort";

const panel = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
const booking = readFileSync(new URL("../src/components/admin/BookingDetails.tsx", import.meta.url), "utf8");

describe("payment status badge tone", () => {
  test("Due (stored as current) is amber; Paid green; Void gray; Overdue and Failed stay red", () => {
    expect(paymentStatusTone("current")).toBe("amber");
    expect(paymentStatusTone("Due")).toBe("amber");
    expect(paymentStatusTone("paid")).toBe("green");
    expect(paymentStatusTone("void")).toBe("neutral");
    for (const s of ["overdue", "late", "past_due", "failed", "unpaid", "collections"]) expect(paymentStatusTone(s)).toBe("red");
  });
  test("current outside payments (insurance, registration) stays green", () => {
    expect(toneFor("current")).toBe("green");
  });
  test("every payment status pill uses the payment tone", () => {
    expect(paymentStatusTone("Due Today")).toBe("amber");
    expect(paymentStatusTone("Due")).toBe("amber");
    expect(panel).toContain("paymentStatusPillStyle");
    expect(readFileSync(new URL("../src/components/admin/ui.tsx", import.meta.url), "utf8")).toContain('backgroundColor: "#FEF9C3", color: "#A16207"');
    expect(paymentStatusTone("Overdue")).toBe("red");
    expect(paymentStatusTone("Failed")).toBe("red");
    expect(panel).toContain('data-testid="payment-status-cell"');
    expect(panel).toContain("flex flex-col items-center justify-center");
    expect(panel).toContain("relative inline-flex items-center justify-center whitespace-nowrap");
    expect(panel).toContain("absolute left-full top-1/2 ml-1 h-3 w-3 -translate-y-1/2");
    expect(panel).toContain("[&>span]:line-clamp-none");
    expect(panel.match(/<StatusPill status=\{cover\.statusLabel \?\? paymentStatusLabel\(p, movedDue\)\} tone=\{paymentStatusTone\(cover\.statusLabel \?\? paymentStatusLabel\(p, movedDue\)\)\} style=\{paymentStatusPillStyle\(cover\.statusLabel \?\? paymentStatusLabel\(p, movedDue\)\)\}>/g)?.length).toBe(2);
    expect(panel).not.toMatch(/<StatusPill status=\{p\.status\}>/);
    expect(booking).toContain("tone={paymentStatusTone(cover.statusLabel ?? p.status)}");
  });
});

describe("quick tabs", () => {
  test("labels are All, Due, Paid in that order", () => {
    expect(PAYMENT_QUICK_TABS.map((t) => t.label)).toEqual(["All", "Due", "Paid"]);
  });
  test("Due holds open rows only; Void, Paid and Upcoming are not Due", () => {
    for (const s of ["current", "overdue", "late", "past_due", "failed", "unpaid", "pending"]) expect(isDueTabRow({ status: s })).toBe(true);
    for (const s of ["paid", "void", "waived", "refunded", "upcoming", null]) expect(isDueTabRow({ status: s })).toBe(false);
  });
  test("tabs and the Filters status stay in step", () => {
    expect(statusFilterForTab("all")).toBe("all");
    expect(statusFilterForTab("paid")).toBe("paid");
    expect(statusFilterForTab("due")).toBe(DUE_TAB_FILTER);
    expect(quickTabForFilter("all")).toBe("all");
    expect(quickTabForFilter("paid")).toBe("paid");
    expect(quickTabForFilter(DUE_TAB_FILTER)).toBe("due");
    expect(quickTabForFilter("overdue")).toBe("due");
    expect(quickTabForFilter(FAILED_RECENT_FILTER)).toBe("due");
    expect(quickTabForFilter("current")).toBe("due");
    expect(quickTabForFilter("void")).toBeNull();
    expect(quickTabForFilter("refunded")).toBeNull();
    expect(isTabFilter("paid")).toBe(true);
    expect(isTabFilter("overdue")).toBe(false);
  });
  test("panel renders the tabs, defaults to All, and keeps Outstanding on the Paid tab", () => {
    expect(panel).toContain('data-testid="payments-quick-tabs"');
    expect(panel).toContain('role="tablist" aria-label="Payment Status"');
    expect(panel).toContain('useAdminSearchState<string>("filter", initialFilter && initialFilter !== COLLECTIONS_TAB_FILTER ? initialFilter : "all")');
    expect(panel).toContain('statusFilter === DUE_TAB_FILTER\n        ? ledgerPayments.filter((p) => isDueTabRow(p, coveredIds))');
    expect(panel).toContain('statusFilter === "overdue"\n        ? ledgerPayments.filter((p) => isOverdueRow(p, coveredIds, etToday(), movedDue))');
    expect(panel).toContain("isRecentFailure(p as any, new Date(), coveredIds, movedDue)");
    expect(panel).toContain("isPaidTabRow(p, coveredIds)");
    expect(panel).toContain('const outstandingBase = statusFilter === "paid"');
    expect(panel).not.toMatch(/<select[\s>]/);
  });
});

describe("Due, Overdue and Paid follow still-owed", () => {
  const failed = { id: "dec2", status: "failed", type: "rent", amount: 50, balance_due: 50, due_date: "2026-12-02" };
  const coveredWeekly = { id: "week", status: "failed", type: "rent", amount: 350, balance_due: 350, due_date: "2026-12-02" };
  const zero = { id: "zero", status: "failed", type: "rent", amount: 50, balance_due: 0, due_date: "2026-12-01" };
  const covered = new Set(["week"]);

  test("a stored-failed row that is not covered stays on Due; a covered row and a $0 balance leave", () => {
    expect(isDueTabRow(failed, covered)).toBe(true);
    expect(isDueTabRow(coveredWeekly, covered)).toBe(false);
    expect(isDueTabRow(zero, covered)).toBe(false);
    expect(isDueTabRow({ status: "paid" })).toBe(false);
  });
  test("covered and $0-owed rows stay on Paid; the open failure does not", () => {
    expect(isPaidTabRow(failed, covered)).toBe(false);
    expect(isPaidTabRow(coveredWeekly, covered)).toBe(true);
    expect(isPaidTabRow(zero)).toBe(true);
    expect(isPaidTabRow({ id: "cash", status: "paid", amount: 100, balance_due: 0 })).toBe(true);
  });
  test("status-only checks still treat open statuses as Due", () => {
    for (const s of ["current", "overdue", "late", "past_due", "failed", "unpaid", "pending"]) expect(isDueTabRow({ status: s })).toBe(true);
  });
});

describe("Paid On", () => {
  const damon = { id: "d", status: "paid", due_date: "2026-11-26", paid_date: "2026-11-29", stripe_paid_at: "2026-11-29T14:02:00Z", created_at: "2026-11-19T10:00:00Z" };
  const older = { id: "o", status: "paid", due_date: "2026-11-27", paid_date: "2026-11-27", stripe_paid_at: null, created_at: "2026-11-20T10:00:00Z" };
  const due = { id: "u", status: "current", due_date: "2026-11-30", paid_date: null, stripe_paid_at: null, created_at: "2026-11-23T10:00:00Z" };
  const voided = { id: "v", status: "void", due_date: "2026-11-25", paid_date: "2026-11-25", stripe_paid_at: null, created_at: "2026-11-18T10:00:00Z" };

  test("date comes from stripe_paid_at in ET, else paid_date; blank when unpaid or void", () => {
    expect(paidOnDate(damon)).toBe("2026-11-29");
    expect(paidOnDate({ status: "paid", stripe_paid_at: "2026-11-30T03:30:00Z" })).toBe("2026-11-29");
    expect(paidOnDate(older)).toBe("2026-11-27");
    expect(paidOnDate(due)).toBe("");
    expect(paidOnDate(voided)).toBe("");
  });
  test("Paid tab order: newest Paid On first, today's payment on top", () => {
    const value = (p: any) => (paidOnDate(p) ? paidOnSortValue(p) : "");
    const rows = sortRows([older, due, damon], value, "date", "desc");
    expect(rows.map((r) => r.id)).toEqual(["d", "o", "u"]);
  });
  test("All tab order: newest Due date first, regardless of activity", () => {
    expect(sortPaymentsByDue([older, due, damon, voided], "desc").map((r) => r.id)).toEqual(["u", "o", "d", "v"]);
  });
  test("Due tab order: due date soonest first", () => {
    const rows = sortRows([{ due_date: "2026-12-02" }, { due_date: "2026-11-26" }, { due_date: "2026-11-30" }], (r) => r.due_date, "date", "asc");
    expect(rows.map((r) => r.due_date)).toEqual(["2026-11-26", "2026-11-30", "2026-12-02"]);
    expect(compareSortValues("", "2026-11-26", "date", "asc")).toBe(1);
  });
  test("panel shows a Paid On column next to Due and each tab sets its order", () => {
    expect(panel).toContain('["due", "Due", "center"]');
    expect(panel).toContain('["paid_on", "Paid On", "center"]');
    expect(panel).toContain('data-testid="payment-paid-on-cell"');
    expect(panel).toContain('statusFilter === DUE_TAB_FILTER ? "due:asc" : statusFilter === "paid" ? "paid_on:desc" : "due:desc"');
    expect(panel).toContain('filter: tab === "all" ? undefined : statusFilterForTab(tab), sort: undefined');
    expect(panel).toContain("colSpan={8}");
  });
});
