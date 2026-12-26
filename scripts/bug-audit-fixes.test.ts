// Focused coverage for the Dec 2026 bug-audit fixes. Synthetic fixtures only.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { calendarDayNoonUtcUnix, etToday } from "../src/lib/money-rules";
import { paymentStatusLabel } from "../src/components/admin/PaymentsPanel";
import { driverOverview } from "../src/lib/driver-overview";
import { projectedRentCents } from "../src/lib/projected-revenue";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import type { DealLine, DealRecord } from "../src/lib/deal-schedule";
import { COLLECTION_FILL } from "../src/components/admin/CollectionProgressBar";
import { leadToday } from "../src/lib/lead-priorities";
import { contactToday } from "../src/lib/contact-status";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("due today stays Due Today", () => {
  test("a failed Payments row due today is Due Today, not Failed", () => {
    const today = etToday();
    expect(paymentStatusLabel({ id: "p1", status: "failed", type: "rent", due_date: today })).toBe("Due Today");
    expect(paymentStatusLabel({ id: "p2", status: "overdue", type: "fee", due_date: today })).toBe("Due Today");
  });
  test("a failed Payments row after its due day is Overdue, not Failed", () => {
    expect(paymentStatusLabel({ id: "p3", status: "failed", type: "rent", due_date: "2026-12-24" })).toBe("Overdue");
    expect(paymentStatusLabel({ id: "p4", status: "overdue", type: "toll", due_date: "2026-12-23" })).toBe("Overdue");
  });
  test("portal Past Due requires ledger pastDue true", () => {
    const dash = { rental: { owed_now: 50 }, vehicle: null } as never;
    const base = { rentalId: "r1", weeklyRate: 350, autopayActive: true, paymentStatus: "past_due", card: null, nextChargeDate: null, outstandingCents: 5000, processing: false };
    expect(driverOverview(dash, { ...base } as never, []).balance.status).toBe("Due Today");
    expect(driverOverview(dash, { ...base, pastDue: false } as never, []).balance.status).toBe("Due Today");
    expect(driverOverview(dash, { ...base, pastDue: true } as never, []).balance.status).toBe("Past Due");
    expect(read("src/routes/portal.tsx")).toContain("billing.pastDue === true");
    expect(read("src/routes/portal.tsx")).not.toContain("billing.pastDue ?? billing.paymentStatus");
  });
});

describe("calendar-day anchors stay on the Eastern date", () => {
  test("noon UTC on a date-only start is the same Eastern day", () => {
    const unix = calendarDayNoonUtcUnix("2026-12-20");
    expect(unix).toBe(Math.floor(Date.parse("2026-12-20T12:00:00Z") / 1000));
    expect(etToday(new Date(unix! * 1000))).toBe("2026-12-20");
    expect(etToday(new Date("2026-12-20T00:00:00Z"))).toBe("2026-12-19");
  });
  test("autopay start uses the noon helper, not new Date(start_date)", () => {
    const src = read("src/lib/rental-payments.functions.ts");
    expect(src).toContain("calendarDayNoonUtcUnix");
    expect(src).not.toContain("new Date(rental.start_date");
  });
  test("portal weeks rented uses Eastern calendar days", () => {
    const src = read("src/lib/portal.functions.ts");
    expect(src).toContain("daysBetween(start, etToday())");
    expect(src).not.toContain("new Date(rental.start_date)");
  });
});

describe("deals reshape Overview projected rent and Payments cash flow", () => {
  const rental = { id: "r1", vehicleId: "v1", status: "active", weeklyRate: 350, nextPaymentDue: "2026-12-17", startDate: "2026-11-01", endDate: null };
  const payment = ledgerPaymentFromRow({
    id: "pay-1", rental_id: "r1", driver_id: "d1", vehicle_id: "v1", type: "rent", reason: "rent", notes: null,
    status: "pending", amount: 350, balance_due: 350, late_fees: 0, net_collected: 0, refunded_amount: 0,
    due_date: "2026-12-17", paid_date: null, stripe_paid_at: null, created_at: "2026-12-10T15:00:00Z",
    stripe_invoice_id: null, stripe_payment_intent_id: null,
  });
  const line = (o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine => ({
    dealId: "deal-r1", rentalId: "r1", chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null,
    targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null,
    days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o,
  });
  const deal: DealRecord = {
    id: "deal-r1", rentalId: "r1", title: "Move", status: "active", agreedOn: "2026-12-15", effectiveFrom: null, effectiveThrough: null,
    approvedBy: "Owner", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed",
    allocations: [], lines: [line({ id: "m1", kind: "move_due", targetPaymentId: "pay-1", dueOn: "2026-12-24" })],
  };

  test("projected rent follows a Move Due deal out of the original week", () => {
    const without = projectedRentCents([rental], "2026-12-14", "2026-12-20", null, [payment], null, "2026-12-16");
    const withDeal = projectedRentCents([rental], "2026-12-14", "2026-12-20", null, [payment], [deal], "2026-12-16");
    expect(without.cents).toBeGreaterThan(0);
    expect(withDeal.cents).toBeLessThan(without.cents);
  });

  test("Payments cash-flow upcoming drops a week a deal moved out of this month window", () => {
    const rentals = [{ id: "r1", status: "active", next_payment_due: "2026-12-17", weekly_rate: 350, start_date: "2026-11-01", end_date: null }];
    const payments = [{
      id: "pay-1", rental_id: "r1", driver_id: "d1", vehicle_id: "v1", type: "rent", reason: "rent", notes: null,
      status: "pending", amount: 350, balance_due: 350, late_fees: 0, net_collected: 0, refunded_amount: 0,
      due_date: "2026-12-17", paid_date: null, created_at: "2026-12-10T15:00:00Z",
    }];
    const plain = buildPaymentsCashflowSummary({ today: "2026-12-16", payments: payments as never, rentals });
    const moved = buildPaymentsCashflowSummary({ today: "2026-12-16", payments: payments as never, rentals, deals: [deal] });
    expect(moved.upcoming).toBeLessThanOrEqual(plain.upcoming);
  });
});

describe("Payments Collected legend matches the progress bar", () => {
  test("the Collected dot and paid check use #3AD35C", () => {
    expect(COLLECTION_FILL).toBe("#3AD35C");
    const calendar = read("src/components/admin/accounting/WeekCalendar.tsx");
    expect(calendar).toContain("COLLECTION_FILL");
    expect(calendar).toContain("payments-collected-legend-dot");
    expect(calendar).toContain("week-paid-check");
    expect(calendar).not.toContain('bg-[#1F7F36]" /> Collected');
  });
});

describe("leadToday stays on the Eastern calendar", () => {
  test("leadToday matches contactToday", () => {
    const now = new Date("2026-12-16T04:30:00Z");
    expect(leadToday(now)).toBe(contactToday(now));
    expect(leadToday(now)).toBe("2026-12-15");
  });
});

describe("webhook processing errors are retryable", () => {
  test("handler failures return 500; signature failures stay 400", () => {
    const src = read("src/routes/api/public/payments/webhook.ts");
    expect(src).toContain("return new Response('Webhook error', { status: 500 });");
    expect(src).toContain("return new Response('Webhook error', { status: 400 });");
  });
});
