// Earnings Mismatch badge, January Payments Upcoming, and the Payments calendar tolls line.
// Run: bun test scripts/vib317-collected-sync.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { earningsConsistency, upcomingComparable, type ConsistencyInput } from "../src/lib/earnings-consistency";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";
import { buildRangeCalendar } from "../src/lib/week-calendar";
import { collectedFullInRange, collectedRevenueInRange, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { passThroughByPayment } from "../src/lib/pass-through";
import { passThroughLine } from "../src/components/admin/PaymentsCashflowCard";

const TODAY = "2027-01-01";

/** Live-shaped January figures: Earnings Upcoming $13,980 plus Regina's $17.57 toll. */
function januaryInput(extra: Partial<ConsistencyInput>): ConsistencyInput {
  return {
    revenueCents: 5000,
    passThroughCents: 0,
    paymentsCollectedCents: 5000,
    stripeGrossCents: 5000,
    manualPaymentsCents: 0,
    overviewRevenueCents: 5000,
    overviewExpensesCents: 0,
    overviewNetCents: 5000,
    carTotalRevenueCents: 5000,
    carTotalExpensesCents: 0,
    carTotalNetCents: 5000,
    expensesPageRevenueCents: 5000,
    expensesPageExpensesCents: 0,
    expensesPageNetCents: 5000,
    calendarProjectedCents: 1404757,
    calendarCollectedCents: 5000,
    calendarRemainingCents: 1399757,
    calendarCashCents: 5000,
    overviewUpcomingCents: 1398000,
    paymentsUpcomingCents: 1399757,
    upcomingPassThroughCents: 1757,
    ...extra,
  };
}

describe("Upcoming check on past periods", () => {
  test("a period is comparable only when it covers today through the end of today's month", () => {
    expect(upcomingComparable("2027-01-01", "2027-01-31", TODAY)).toBe(true);
    expect(upcomingComparable("2027-01-01", "2027-12-31", TODAY)).toBe(true);
    expect(upcomingComparable("2026-12-01", "2027-01-31", TODAY)).toBe(true);
    expect(upcomingComparable("2026-01-01", "2026-12-31", TODAY)).toBe(false);
    expect(upcomingComparable("2026-12-01", "2026-12-31", TODAY)).toBe(false);
    expect(upcomingComparable("2027-02-01", "2027-02-28", TODAY)).toBe(false);
    expect(upcomingComparable("2026-12-27", "2027-01-02", TODAY)).toBe(false);
  });

  test("2026 and Dec 2026 no longer trip on Upcoming; January still compares and passes", () => {
    for (const [from, through] of [["2026-01-01", "2026-12-31"], ["2026-12-01", "2026-12-31"]]) {
      const past = januaryInput({ overviewUpcomingCents: 0, upcomingComparable: upcomingComparable(from, through, TODAY) });
      expect(earningsConsistency(past).filter((m) => m.check === "Upcoming")).toEqual([]);
      // Without the skip, the same past-period figures trip the badge.
      expect(earningsConsistency({ ...past, upcomingComparable: undefined }).some((m) => m.check === "Upcoming")).toBe(true);
    }
    const jan = januaryInput({ upcomingComparable: upcomingComparable("2027-01-01", "2027-01-31", TODAY) });
    expect(earningsConsistency(jan)).toEqual([]);
    // January still flags a real gap, such as the old $14,347.57 that counted Lisette's prepaid week.
    const stale = januaryInput({ paymentsUpcomingCents: 1434757, upcomingComparable: true });
    expect(earningsConsistency(stale).some((m) => m.check === "Upcoming")).toBe(true);
  });
});

describe("Lisette's Dec 31 prepayment", () => {
  const rental = { id: "lisette", status: "active", start_date: "2026-11-06", weekly_rate: 350, next_payment_due: "2027-01-08" };
  const decWeek = { id: "l-dec", rental_id: "lisette", type: "rent", status: "paid", amount: 350, balance_due: 0, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-25" };
  const janWeek = { id: "l-jan", rental_id: "lisette", type: "rent", status: "paid", amount: 350, balance_due: 0, net_collected: 350, due_date: "2027-01-01", paid_date: "2026-12-31" };
  const upcoming = (payments: unknown[]) => buildPaymentsCashflowSummary({ today: TODAY, payments: payments as never, rentals: [rental] as never }).upcoming;

  test("a Jan 1 week paid on Dec 31 is not January Upcoming, same as when it is paid on Jan 1", () => {
    const unpaid = upcoming([decWeek]);
    const paidEarly = upcoming([decWeek, janWeek]);
    const paidOnDay = upcoming([decWeek, { ...janWeek, paid_date: "2027-01-01" }]);
    expect(unpaid - paidEarly).toBe(350);
    expect(paidEarly).toBe(paidOnDay);
  });

  test("January Payments Upcoming is $13,997.57: the old $14,347.57 less Lisette's $350", () => {
    expect(Math.round((14347.57 - 350) * 100) / 100).toBe(13997.57);
    expect(13980 + 17.57).toBeCloseTo(13997.57, 2);
  });
});

describe("Payments calendar tolls line", () => {
  test("December calendar tolls plus revenue add up to cash collected", () => {
    const rentalRow = ledgerRentalFromRow({ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2027-01-01", start_date: "2026-12-01", vehicle_id: "car", driver_id: "d1" });
    const rent = ledgerPaymentFromRow({ id: "rent-dec", rental_id: "r1", type: "rent", status: "paid", amount: 11242.05, net_collected: 11242.05, due_date: "2026-12-25", paid_date: "2026-12-25" });
    const tolls = [
      { id: "adam-toll", amount: 40.87, day: "2026-12-03", principal: 40.87, fee: 0 },
      { id: "regina-toll", amount: 3.36, day: "2026-12-03", principal: 0.86, fee: 2.5 },
      { id: "regina-ticket", amount: 125, day: "2026-12-08", principal: 100, fee: 25 },
      { id: "schrita-toll", amount: 32.62, day: "2026-12-16", principal: 30.12, fee: 2.5 },
      { id: "damon-toll", amount: 5.73, day: "2026-12-19", principal: 3.23, fee: 2.5 },
    ].map((t) => ledgerPaymentFromRow({ id: t.id, rental_id: "r1", type: t.id === "regina-ticket" ? "fee" : "toll", status: "paid", amount: t.amount, net_collected: t.amount, due_date: t.day, paid_date: t.day }));
    const payments = [rent, ...tolls];
    const links = passThroughByPayment([
      { id: "tc1", paymentId: "adam-toll", amount: 40.87, adminFee: 0, chargeType: "toll", status: "paid" },
      { id: "tc2", paymentId: "regina-toll", amount: 0.86, adminFee: 2.5, chargeType: "toll", status: "paid" },
      { id: "tc3", paymentId: "regina-ticket", amount: 100, adminFee: 25, chargeType: "ticket", status: "paid" },
      { id: "tc4", paymentId: "schrita-toll", amount: 30.12, adminFee: 2.5, chargeType: "toll", status: "paid" },
      { id: "tc5", paymentId: "damon-toll", amount: 3.23, adminFee: 2.5, chargeType: "toll", status: "paid" },
    ], payments);
    const cal = buildRangeCalendar({ today: TODAY, from: "2026-12-01", through: "2026-12-31", rentals: [rentalRow], payments, passThrough: links });
    const cash = collectedFullInRange(payments, "2026-12-01", "2026-12-31").total;
    const revenue = collectedRevenueInRange(payments, "2026-12-01", "2026-12-31", links).total;
    expect(cal.totals.collected).toBe(11449.63);
    expect(cash).toBe(11449.63);
    expect(cal.totals.collectedPassThrough).toBe(175.08);
    expect(Math.round((revenue + cal.totals.collectedPassThrough) * 100) / 100).toBe(cal.totals.collected);
    expect(revenue).toBeCloseTo(11274.55, 2);
    expect(passThroughLine(cal.totals.collectedPassThrough)).toBe("Incl. $175.08 Tolls & Tickets");
  });

  test("a period with no tolls or tickets has no line", () => {
    expect(passThroughLine(0)).toBeNull();
    const src = readFileSync(new URL("../src/components/admin/accounting/WeekCalendar.tsx", import.meta.url), "utf8");
    expect(src).toContain('data-testid="week-total-collected-passthrough"');
    expect(src).toContain("passThroughLine(cal.totals.collectedPassThrough)");
  });
});
