// Markup for Accounting > Revenue Month | Week | Day. Fixture names only.
// Run: bun test scripts/revenue-period-view.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LedgerPayment, LedgerRental } from "../src/lib/rental-ledger";
import { buildRangeCalendar, revenueRange, type RevenueSpan } from "../src/lib/week-calendar";
import { WEEK_DAY_MODAL_CLASS, WeekCalendarView } from "../src/components/admin/accounting/WeekCalendar";
import { cn } from "../src/lib/utils";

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

function view(span: RevenueSpan, anchor: string, initialOpenDay: string | null = null) {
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
    initialOpenDay,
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
    expect(html).toContain("Today");
    expect(html).toContain("‹ Prev");
    expect(html).toContain("Next ›");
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
    expect(html).toContain("Today");
    expect(html).toContain("‹ Prev");
    expect(html).toContain("Next ›");
    expect(html).toContain('data-span="month"');
    expect(html).toContain("Dec 1 – Dec 31, 2026");
    expect(html).toContain('data-testid="revenue-month-grid"');
    // December 1 2026 is a Tuesday, so Sunday and Monday are padding.
    expect(html.match(/data-testid="revenue-month-pad"/g)?.length).toBe(2);
    expect(html.match(/data-testid="week-day-2026-12-/g)?.length).toBe(31);
    expect(html).toContain("Projected");
    expect(html.includes("gradient")).toBe(false);
  });

  test("Day titles the date and lists that day's scheduled dues and receipts", () => {
    const html = view("day", "2026-12-03");
    expect(html).toContain("Today");
    expect(html).toContain("‹ Prev");
    expect(html).toContain(">Today<");
    expect(html).toContain("Next ›");
    expect(html).toContain('data-span="day"');
    expect(html).toContain('data-testid="revenue-day-detail"');
    expect(html).toContain("Scheduled");
    expect(html).toContain("Received");
    expect(html).toContain("Avery Cole");
    expect(html).toContain("Blake Nguyen");
    expect(html).toContain("Projected");
    expect(html.includes("data-testid=\"revenue-month-grid\"")).toBe(false);
    expect(html.match(/data-testid="week-day-2026-12-/g)).toBeNull();
    expect(html.includes('data-testid="week-day-modal"')).toBe(false);
  });

  test("a week or month day opens a wide centered dialog with every column", () => {
    const src = readFileSync(new URL("../src/components/admin/accounting/WeekCalendar.tsx", import.meta.url), "utf8");
    const dialogSrc = readFileSync(new URL("../src/components/ui/dialog.tsx", import.meta.url), "utf8");
    expect(src).toContain('from "@/components/ui/dialog"');
    expect(src.includes("SheetContent")).toBe(false);
    expect(src.includes("week-day-drawer")).toBe(false);
    expect(src).toContain('data-testid="week-day-modal"');
    expect(src).toContain("<DialogTitle");
    expect(src).toContain("onOpenChange={(v) => { if (!v) setOpenDay(null); }}");
    expect(src).toContain('label="Status"');
    expect(src).toContain('label="Pays By"');
    expect(src).toContain('label="Paid On"');
    // Week and month entries open the payment drawer. Day keeps the lists inline.
    expect(src).toContain("onOpenPayment?.(item.paymentId, item.rentalId)");
    expect(src).toContain('span === "day" ? null');

    const base = dialogSrc.match(/"fixed left-\[50%\].*sm:rounded-lg"/)?.[0]?.slice(1, -1) ?? "";
    expect(base.length).toBeGreaterThan(0);
    expect(src).toContain('aria-label="Close"');
    expect(src).toContain("bottom-full");
    expect(src).toContain("mb-2.5");
    expect(src).toContain("sm:mb-3");
    expect(src).toContain("sm:rounded-[12px]");
    const closeButton = src.slice(src.indexOf('aria-label="Close"'), src.indexOf('aria-label="Close"') + 900);
    expect(closeButton.includes("rounded-full")).toBe(false);
    expect(closeButton).toContain("border-0");
    expect(closeButton).toContain("bg-transparent");
    expect(closeButton).toContain("text-white");
    expect(closeButton).toContain("h-6 w-6");
    expect(closeButton).toContain("cursor-pointer");
    expect(closeButton).toContain("focus-visible:opacity-80");
    expect(closeButton.includes("ring-white")).toBe(false);
    expect(closeButton.includes("ring-2")).toBe(false);
    expect(closeButton.includes("ring-offset")).toBe(false);
    expect(src).toContain("onOpenAutoFocus");
    expect(src).toContain("tabIndex={-1}");
    expect(src).toContain("data-week-day-title");
    expect(src).toContain("pl-10 pr-4");
    expect(src).toContain("table-fixed");
    expect(src).toContain('["18%", "20%", "10%", "10%", "12%", "12%", "18%"]');
    expect(src).toContain('["18%", "20%", "10%", "34%", "18%"]');

    const merged = cn(base, WEEK_DAY_MODAL_CLASS);
    expect(merged).toContain("left-0");
    expect(merged).toContain("right-0");
    expect(merged).toContain("top-11");
    expect(merged).toContain("bottom-0");
    expect(merged).toContain("sm:top-12");
    expect(merged).toContain("sm:left-3");
    expect(merged).toContain("sm:right-3");
    expect(merged).toContain("sm:bottom-3");
    expect(merged).toContain("max-w-none");
    expect(merged).toContain("translate-x-0");
    expect(merged).toContain("translate-y-0");
    expect(merged).toContain("bg-white");
    expect(merged).toContain("[&>button.top-4]:hidden");
    expect(merged).toContain("rounded-none");
    expect(merged).toContain("sm:rounded-[12px]");
    expect(merged).toContain("flex");
    expect(merged).toContain("flex-col");
    expect(merged).toContain("p-0");
    expect(merged.includes("max-w-lg")).toBe(false);
    expect(merged.includes("left-[50%]")).toBe(false);
    expect(merged.includes("top-[50%]")).toBe(false);
    expect(merged.includes("sm:rounded-lg")).toBe(false);
    expect(merged.includes("bg-background")).toBe(false);
    expect(merged.includes("h-[100dvh]")).toBe(false);
    expect(merged.includes("gradient")).toBe(false);
    expect(merged.includes("border-l")).toBe(false);
    expect(merged.includes("border-r")).toBe(false);
    expect(/\bgrid\b/.test(merged)).toBe(false);
    expect(/\bp-6\b/.test(merged)).toBe(false);

    // The dialog portal mounts on the client, so static markup keeps the day buttons that open it.
    for (const span of ["week", "month"] as const) {
      const html = view(span, "2026-12-03", "2026-12-03");
      expect(html).toContain('data-testid="week-day-2026-12-03"');
      expect(html.includes("week-day-drawer")).toBe(false);
    }
  });

  test("the first summary card names the period total and the day cards say Upcoming", () => {
    const week = view("week", "2026-12-03");
    expect(week).toContain("Projected");
    expect(week).toContain('data-testid="week-total-projected"');
    expect(week).toContain("Collected");
    expect(week).toContain("Remaining");

    const month = view("month", "2026-12-03");
    expect(month).toContain("Projected");

    const day = view("day", "2026-12-03");
    expect(day).toContain("Projected");

    // The Today outline is a 2px inset brand-red border so nothing clips it.
    const src = readFileSync(new URL("../src/components/admin/accounting/WeekCalendar.tsx", import.meta.url), "utf8");
    expect(src).toContain("inset 0 0 0 2px #D03020");
    expect(src).toContain("borderBottomLeftRadius");
    expect(src).toContain("borderBottomRightRadius");
  });

  test("a busy week caps names at 3 and +N More is Title Case", () => {
    const manyRentals: LedgerRental[] = [];
    const manyPayments: LedgerPayment[] = [];
    const manyPeople: Record<string, { name: string; applicationId: null; vehicleId: null }> = {};
    for (let i = 0; i < 6; i++) {
      const id = `aaaaaaaa-0000-4000-8000-0000000000${(10 + i).toString(16).padStart(2, "0")}`;
      manyRentals.push({ id, status: "active", startDate: "2026-01-01", endDate: null, weeklyRate: 350 + i, nextPaymentDue: "2026-12-03", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0 });
      manyPayments.push(pay({ id: `busy-${i}`, rentalId: id, amount: 350 + i, netCollected: 350 + i, dueDate: "2026-12-03", paidDate: "2026-12-03" }));
      manyPeople[id] = { name: `Renter ${i + 1}`, applicationId: null, vehicleId: null };
    }
    const { from, through } = revenueRange("week", "2026-12-03");
    const calendar = buildRangeCalendar({ today: "2026-12-03", from, through, rentals: manyRentals, payments: manyPayments, dailyPlans: new Map() });
    const html = renderToStaticMarkup(createElement(WeekCalendarView, {
      state: { status: "ready", data: { calendar, rentals: manyPeople, payers: {} } },
      span: "week",
      anchor: null,
      today: "2026-12-03",
      onSpan: () => {},
      onPrev: () => {},
      onNext: () => {},
      onThisWeek: () => {},
      onRetry: () => {},
      renderVehicle: () => createElement("span", null, "2019 Toyota Camry"),
      renderRenter: (renter) => createElement("span", null, renter.name),
    }));
    const thu = html.slice(html.indexOf('data-testid="week-day-2026-12-03"'), html.indexOf('data-testid="week-day-2026-12-04"'));
    expect(thu.match(/Renter \d/g)?.length).toBe(3);
    expect(thu).toContain("+3 More");
    expect(thu).toContain('data-testid="week-day-more-2026-12-03"');
    expect(html).toContain("Projected");
    expect(html).toContain("Collected");
    expect(html).toContain("Remaining");
    expect(html.includes("+3 more")).toBe(false);
    expect(html.includes("—")).toBe(false);
  });

  test("month view caps names at 2", () => {
    const manyRentals: LedgerRental[] = [];
    const manyPayments: LedgerPayment[] = [];
    const manyPeople: Record<string, { name: string; applicationId: null; vehicleId: null }> = {};
    for (let i = 0; i < 5; i++) {
      const id = `bbbbbbbb-0000-4000-8000-0000000000${(10 + i).toString(16).padStart(2, "0")}`;
      manyRentals.push({ id, status: "active", startDate: "2026-01-01", endDate: null, weeklyRate: 350, nextPaymentDue: "2026-12-03", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0 });
      manyPayments.push(pay({ id: `month-${i}`, rentalId: id, amount: 350, netCollected: 350, dueDate: "2026-12-03", paidDate: "2026-12-03" }));
      manyPeople[id] = { name: `Month ${i + 1}`, applicationId: null, vehicleId: null };
    }
    const { from, through } = revenueRange("month", "2026-12-03");
    const calendar = buildRangeCalendar({ today: "2026-12-03", from, through, rentals: manyRentals, payments: manyPayments, dailyPlans: new Map() });
    const html = renderToStaticMarkup(createElement(WeekCalendarView, {
      state: { status: "ready", data: { calendar, rentals: manyPeople, payers: {} } },
      span: "month",
      anchor: null,
      today: "2026-12-03",
      onSpan: () => {},
      onPrev: () => {},
      onNext: () => {},
      onThisWeek: () => {},
      onRetry: () => {},
      renderVehicle: () => createElement("span", null, "2019 Toyota Camry"),
      renderRenter: (renter) => createElement("span", null, renter.name),
    }));
    const day = html.slice(html.indexOf('data-testid="week-day-2026-12-03"'), html.indexOf('data-testid="week-day-2026-12-04"'));
    expect(day.match(/Month \d/g)?.length).toBe(2);
    expect(day).toContain("+3 More");
  });
});
