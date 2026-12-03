// Markup for Accounting > Revenue Month | Week | Day. Fixture names only.
// Run: bun test scripts/revenue-period-view.test.ts
import { describe, expect, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LedgerPayment, LedgerRental } from "../src/lib/rental-ledger";
import { buildRangeCalendar, revenueRange, type RevenueSpan } from "../src/lib/week-calendar";
import { WeekCalendarView } from "../src/components/admin/accounting/WeekCalendar";

const AVERY = "aaaaaaaa-0000-4000-8000-0000000000a1";
const BLAKE = "bbbbbbbb-0000-4000-8000-0000000000b2";

const rentals: LedgerRental[] = [
  { id: AVERY, status: "active", startDate: "2026-01-01", endDate: null, weeklyRate: 350, nextPaymentDue: "2026-12-03", autopayActive: true, stripeSubscriptionId: "sub", balanceDueCents: 0 },
  { id: BLAKE, status: "active", startDate: "2026-01-01", endDate: null, weeklyRate: 400, nextPaymentDue: "2026-12-05", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0 },
];

function pay(partial: Partial<LedgerPayment> & { id: string; rentalId: string }): LedgerPayment {
  return {
    driverId: "drv", type: "rent", reason: null, notes: null, status: "paid", amount: 0, balanceDue: 0, lateFees: 0,
    netCollected: 0, refundedAmount: 0, dueDate: null, paidDate: null, createdAt: "2026-12-01T12:00:00Z",
    stripeInvoiceId: null, stripePaymentIntentId: null, ...partial,
  };
}

const payments: LedgerPayment[] = [
  pay({ id: "avery-rent", rentalId: AVERY, amount: 350, netCollected: 350, dueDate: "2026-12-03", paidDate: "2026-12-04", stripePaidAt: "2026-12-04T15:20:00Z" }),
  pay({ id: "blake-toll", rentalId: BLAKE, type: "toll", reason: "Toll", status: "pending", amount: 18, netCollected: 0, balanceDue: 18, dueDate: "2026-12-03", paidDate: null }),
  pay({ id: "counter", rentalId: AVERY, type: "other", reason: "Counter", amount: 20, netCollected: 20, dueDate: null, paidDate: "2026-12-01" }),
];

const people = {
  [AVERY]: { name: "Avery Cole", applicationId: null, vehicleId: null },
  [BLAKE]: { name: "Blake Nguyen", applicationId: null, vehicleId: null },
};

function view(span: RevenueSpan, anchor: string) {
  const { from, through } = revenueRange(span, anchor);
  const calendar = buildRangeCalendar({ today: "2026-12-03", from, through, rentals, payments, dailyPlans: new Map() });
  const text = (node: ReactNode) => createElement("span", null, node);
  return renderToStaticMarkup(createElement(WeekCalendarView, {
    state: { status: "ready", data: { calendar, rentals: people, payers: {} } },
    span,
    anchor: null,
    today: "2026-12-03",
    onSpan: () => {},
    onPrev: () => {},
    onNext: () => {},
    onThisWeek: () => {},
    onRetry: () => {},
    renderVehicle: () => text("2019 Toyota Camry"),
    renderRenter: (renter) => text(renter.name),
  }));
}

function periodControl(html: string) {
  const match = html.match(/data-testid="revenue-period" class="([^"]+)"/);
  return match?.[1] ?? "";
}

describe("Month, Week, and Day views", () => {
  test("the control is Month | Week | Day, flat, with Week selected by default", () => {
    const html = view("week", "2026-12-03");
    expect(html).toContain("This Week");
    expect(html).toContain("Prev Week");
    expect(html).toContain("Next Week");
    expect(html).toContain(">Month<");
    expect(html).toContain(">Week<");
    expect(html).toContain(">Day<");
    expect(html).toContain('data-span="week"');
    expect(html).toContain('data-testid="revenue-period-week"');
    expect(html).toContain('aria-selected="true"');
    const control = periodControl(html);
    expect(control.includes("gradient")).toBe(false);
    expect(control.includes("border")).toBe(false);
    expect(html.match(/data-testid="week-day-2026-/g)?.length).toBe(7);
  });

  test("Month titles the month and lays the days out from Sunday", () => {
    const html = view("month", "2026-12-03");
    expect(html).toContain("December 2026");
    expect(html).toContain("Prev Month");
    expect(html).toContain("This Month");
    expect(html).toContain("Next Month");
    expect(html).toContain('data-span="month"');
    expect(html).toContain("Dec 1, 2026 to Dec 31, 2026");
    expect(html).toContain('data-testid="revenue-month-grid"');
    // December 1 2026 is a Tuesday, so Sunday and Monday are padding.
    expect(html.match(/data-testid="revenue-month-pad"/g)?.length).toBe(2);
    expect(html.match(/data-testid="week-day-2026-12-/g)?.length).toBe(31);
    expect(html).toContain("1 Day Late");
    expect(html).toContain("Cash Received This Period");
    expect(html.includes("gradient")).toBe(false);
  });

  test("Day titles the date and lists that day's scheduled dues and receipts", () => {
    const html = view("day", "2026-12-03");
    expect(html).toContain("Thursday, December 3, 2026");
    expect(html).toContain("Prev Day");
    expect(html).toContain(">Today<");
    expect(html).toContain("Next Day");
    expect(html).toContain('data-span="day"');
    expect(html).toContain('data-testid="revenue-day-detail"');
    expect(html).toContain("Scheduled");
    expect(html).toContain("Received");
    expect(html).toContain("Avery Cole");
    expect(html).toContain("Blake Nguyen");
    expect(html).toContain("1 Day Late");
    expect(html).toContain("Cash Received This Period");
    expect(html.includes("data-testid=\"revenue-month-grid\"")).toBe(false);
    expect(html.match(/data-testid="week-day-2026-12-/g)).toBeNull();
  });
});
