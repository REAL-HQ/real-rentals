// Pass-through tolls are never Collected revenue. Only our fee counts.
// Run: bun test scripts/pass-through-collected.test.ts
import { describe, expect, test } from "bun:test";
import { collectedRevenueDollars, passThroughByPayment } from "../src/lib/pass-through";
import { collectedInRange, collectedRevenueInRange, ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { buildWeeklyBilledCollected } from "../src/lib/overview-weekly-revenue";
import { buildRangeCalendar, cashItemsInRange, collectedItemsInRange } from "../src/lib/week-calendar";
import { sumDriverRevenue } from "../src/lib/driver-revenue";
import { buildPaymentsSummary } from "../src/lib/payments-summary";

const TODAY = "2026-12-19";
const tollPay = {
  id: "p-toll",
  rental_id: "r1",
  driver_id: "d1",
  type: "toll",
  status: "paid",
  amount: 32.62,
  net_collected: 32.62,
  refunded_amount: 0,
  paid_date: "2026-12-16",
  due_date: "2026-12-16",
  notes: "Toll: FDOT $30.12 + $2.50 FDOT fee",
};
const rentPay = {
  id: "p-rent",
  rental_id: "r1",
  driver_id: "d1",
  type: "rent",
  status: "paid",
  amount: 350,
  net_collected: 350,
  refunded_amount: 0,
  paid_date: "2026-12-16",
  due_date: "2026-12-16",
  notes: null,
};
const links = passThroughByPayment(
  [{ id: "t1", paymentId: "p-toll", vehicleId: "v1", chargeType: "toll", amount: 30.12, adminFee: 2.5, notes: "FDOT $2.50 admin charge" }],
  [tollPay],
);

describe("pass-through Collected", () => {
  test("a $32.62 FDOT toll with $0 of our fee is $0 revenue and $32.62 cash", () => {
    expect(collectedRevenueDollars({ id: "p-toll", type: "toll", notes: tollPay.notes, amount: 32.62 }, 32.62, links)).toBe(0);
    const rows = [tollPay, rentPay].map((r) => ledgerPaymentFromRow(r as never));
    expect(collectedInRange(rows, "2026-12-13", TODAY, links).total).toBe(350);
    expect(collectedRevenueInRange(rows, "2026-12-13", TODAY, links).total).toBe(350);
  });

  test("Overview weekly Collected, Payments This Week, week calendar Collected and driver revenue all leave the toll principal out", () => {
    const chart = buildWeeklyBilledCollected({
      now: new Date("2026-12-19T17:00:00Z"),
      collected: [tollPay, rentPay],
      billed: [],
      label: (d) => d.toISOString().slice(0, 10),
      passThrough: links,
    });
    expect(chart.at(-1)!.collected).toBe(350);

    const summary = buildPaymentsSummary({
      payments: [tollPay, rentPay] as never,
      coveredIds: new Set(),
      rentals: [{ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2026-12-23", start_date: "2026-12-01" }] as never,
      passThrough: links,
      now: new Date("2026-12-19T17:00:00Z"),
    });
    expect(summary.collectedThisWeek.collected).toBe(350);

    const ledger = [tollPay, rentPay].map((r) => ledgerPaymentFromRow(r as never));
    expect(collectedItemsInRange(ledger, "2026-12-13", TODAY, links).reduce((s, i) => s + i.amount, 0)).toBe(350);
    expect(cashItemsInRange(ledger, "2026-12-13", TODAY).reduce((s, i) => s + i.amount, 0)).toBe(382.62);
    const cal = buildRangeCalendar({
      today: TODAY,
      from: "2026-12-13",
      through: "2026-12-19",
      rentals: [{ id: "r1", status: "active", weeklyRate: 350, nextPaymentDue: "2026-12-23", startDate: "2026-12-01" }],
      payments: ledger,
      passThrough: links,
    });
    expect(cal.totals.collected).toBe(350);
    expect(cal.totals.cashReceived).toBe(382.62);

    expect(sumDriverRevenue([tollPay, rentPay], new Map(), links).d1).toBe(350);
  });

  test("our $2.50 processing fee still counts", () => {
    const paid = { ...tollPay, notes: "Toll $30.12 + $2.50 processing fee", amount: 32.62 };
    const feeLinks = passThroughByPayment(
      [{ id: "t2", paymentId: "p-toll", vehicleId: "v1", chargeType: "toll", amount: 30.12, adminFee: 2.5, notes: "processing fee" }],
      [paid],
    );
    expect(collectedRevenueDollars({ id: "p-toll", type: "toll", notes: paid.notes, amount: 32.62 }, 32.62, feeLinks)).toBe(2.5);
  });
});
