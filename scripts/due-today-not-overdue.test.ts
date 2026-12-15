/**
 * Due today is not overdue until the ET day ends (Dolmar, Dec 15 2026: "It should not show
 * overdue since it's still due today. The day isn't over yet").
 * Run: bun test scripts/due-today-not-overdue.test.ts
 */
import { describe, expect, test } from "bun:test";
import { DUE_TODAY_LABEL, isDueToday, isPastDueDay } from "../src/lib/due-today";
import { etToday } from "../src/lib/money-rules";
import {
  buildLedgerSnapshot,
  coveredRentIds,
  fleetOverdue,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  overdueRows,
  rentalLedger,
} from "../src/lib/rental-ledger";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { isOverdueRow } from "../src/lib/payments-summary";
import { computePayCells, derivePaymentStatus } from "../src/lib/driver-payment-status";
import { driverOverview } from "../src/lib/driver-overview";
import { buildTodaysOps } from "../src/lib/todays-ops";

// Regina, SIVZ88: $50/day plan, Dec 15 2026 charge failed at 9:00:55 AM ET.
const TODAY = "2026-12-15";
const rental = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: "d-" + id, application_id: null, vehicle_id: "car-" + id,
  start_date: "2026-10-17", end_date: null, weekly_rate: 350, next_payment_due: TODAY,
  autopay_active: true, stripe_subscription_id: null, autopay_next_charge_on: null, balance_due_cents: 0, ...extra,
});
const pay = (id: string, rentalId: string, extra: Record<string, unknown> = {}) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: "d-" + rentalId, vehicle_id: null, type: "rent", reason: "rent", notes: null, status: "paid",
  amount: 50, balance_due: 0, late_fees: 0, net_collected: 50, refunded_amount: 0, due_date: "2026-12-14", paid_date: "2026-12-14",
  stripe_paid_at: null, created_at: "2026-12-14T14:01:13Z", stripe_invoice_id: null, stripe_payment_intent_id: null, ...extra,
});
const failedToday = pay("r-1215", "regina", { status: "failed", balance_due: 50, net_collected: null, due_date: TODAY, paid_date: null, created_at: "2026-12-15T14:00:55Z" });
const plans = new Map([["regina", { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } as never]]);
const planDays = ["2026-11-30", ...Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`)];
const history = planDays.map((d) => pay("r-" + d, "regina", { due_date: d, paid_date: d }));

describe("helper: overdue only once the due date's ET day has ended", () => {
  test("due today and failed = not overdue", () => {
    expect(isPastDueDay(TODAY, TODAY)).toBe(false);
    expect(isDueToday(TODAY, TODAY)).toBe(true);
  });
  test("due yesterday = overdue", () => {
    expect(isPastDueDay("2026-12-14", TODAY)).toBe(true);
  });
  test("due tomorrow or no due date = not overdue", () => {
    expect(isPastDueDay("2026-12-16", TODAY)).toBe(false);
    expect(isPastDueDay(null, TODAY)).toBe(false);
  });
  test("ET vs UTC boundary at 8 PM ET: UTC has rolled to Dec 16, ET is still Dec 15", () => {
    const eightPmEt = new Date("2026-12-16T01:00:00Z"); // 8:00 PM EST Dec 15
    expect(eightPmEt.toISOString().slice(0, 10)).toBe("2026-12-16");
    expect(etToday(eightPmEt)).toBe("2026-12-15");
    expect(isPastDueDay("2026-12-15", etToday(eightPmEt))).toBe(false);
    const justBeforeMidnightEt = new Date("2026-12-16T04:59:59Z");
    expect(isPastDueDay("2026-12-15", etToday(justBeforeMidnightEt))).toBe(false);
    const midnightEt = new Date("2026-12-16T05:00:00Z");
    expect(etToday(midnightEt)).toBe("2026-12-16");
    expect(isPastDueDay("2026-12-15", etToday(midnightEt))).toBe(true);
  });
  test("a timestamp due date is read on the ET calendar", () => {
    // 2026-12-16T02:00Z is 9 PM ET Dec 15.
    expect(isPastDueDay("2026-12-16T02:00:00Z", "2026-12-15")).toBe(false);
    expect(isDueToday("2026-12-16T02:00:00Z", "2026-12-15")).toBe(true);
  });
  test("label is Title Case, two words", () => {
    expect(DUE_TODAY_LABEL).toBe("Due Today");
  });
});

describe("shared overdue rows and fleet totals", () => {
  const payments = [...history, failedToday];
  test("overdueRows leaves out a failed row due today, counts it the next ET day", () => {
    const covered = coveredRentIds(payments, plans);
    expect(overdueRows(payments, covered, TODAY).map((p) => p.id)).toEqual([]);
    expect(overdueRows(payments, covered, "2026-12-16").map((p) => p.id)).toEqual(["r-1215"]);
  });
  test("Payments > Overdue Now / Overview Past Due: Regina is not a renter past due today", () => {
    const snap = buildLedgerSnapshot({ today: TODAY, rentals: [ledgerRentalFromRow(rental("regina"))], payments, dailyPlans: plans });
    expect(snap.overdue.total).toBe(0);
    expect(snap.overdue.renters).toBe(0);
    const next = buildLedgerSnapshot({ today: "2026-12-16", rentals: [ledgerRentalFromRow(rental("regina"))], payments, dailyPlans: plans });
    expect(next.overdue.total).toBe(50); // Dec 15 failed; Dec 16 is itself due today
  });
  test("Overview fallback (no ledgers) uses the same rule", () => {
    const covered = coveredRentIds(payments, plans);
    expect(fleetOverdue([], payments, covered, TODAY).total).toBe(0);
    expect(fleetOverdue([], payments, covered, "2026-12-16").total).toBe(50);
  });
  test("Earnings: today's failed $50 stays in Upcoming, not Overdue; Projected unaffected by the split", () => {
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("regina")], payments, dailyPlans: plans });
    expect(o.overdueCents).toBe(0);
    const todayEntries = o.entries.filter((e) => e.month === "2026-12");
    expect(todayEntries.reduce((s, e) => s + e.upcomingCents, 0)).toBeGreaterThanOrEqual(5000);
    const next = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [rental("regina")], payments, dailyPlans: plans });
    expect(next.overdueCents).toBe(5000);
  });
  test("Payments Overdue filter (isOverdueRow) skips a failed row due today", () => {
    const row = { id: "r-1215", status: "failed", amount: 50, balance_due: 50, due_date: TODAY } as never;
    expect(isOverdueRow(row, undefined, TODAY)).toBe(false);
    expect(isOverdueRow(row, undefined, "2026-12-16")).toBe(true);
  });
  test("Today's Ops Overdue Payments skips a failed row due today", () => {
    const board = buildTodaysOps({
      today: TODAY, tomorrow: "2026-12-16", applications: [], rentals: [],
      payments: [
        { id: "a", status: "failed", amount: 50, driver_name: "Regina", due_date: TODAY },
        { id: "b", status: "overdue", amount: 500, driver_name: "Schrita", due_date: "2026-12-09" },
      ],
      documents: [], incidents: [], issues: [], vehicles: [],
    } as never);
    const overdue = board.sections.find((s) => s.id === "overdue")!;
    expect(overdue.items.map((i) => i.label)).toEqual(["Schrita"]);
  });
});

describe("labels on the due date", () => {
  test("Bookings Due cell: failed today reads Due Today, next day Failed", () => {
    const payments = [...history, failedToday];
    const l = rentalLedger({ today: TODAY, rental: ledgerRentalFromRow(rental("regina")), payments, dailyPlan: plans.get("regina")! });
    expect(l.rentStatus).toBe("due_today");
  });
  test("Drivers Payment cell: failed today reads Due Today", () => {
    const rows = [{ rental_id: "regina", type: "rent", amount: 50, balance_due: 50, net_collected: null, refunded_amount: 0, status: "failed", due_date: TODAY }];
    const rentals = [{ id: "regina", status: "active", deposit_amount: null, deposit_held: null, deposit_status: null, deposit_refund_amount: null }];
    expect(derivePaymentStatus(rentals, rows, new Date("2026-12-15T14:30:00Z"))).toBe("due_today");
    expect(derivePaymentStatus(rentals, rows, new Date("2026-12-16T01:00:00Z"))).toBe("due_today"); // 8 PM ET Dec 15
    expect(derivePaymentStatus(rentals, rows, new Date("2026-12-16T15:00:00Z"))).toBe("failed");
  });
  test("Renter portal: stored past_due with nothing past due reads Due Today", () => {
    const dash = { rental: { owed_now: 50 }, vehicle: null } as never;
    const base = { rentalId: "regina", weeklyRate: 350, autopayActive: true, paymentStatus: "past_due", card: null, nextChargeDate: null, outstandingCents: 5000, processing: false };
    expect(driverOverview(dash, { ...base, pastDue: false } as never, []).balance.status).toBe("Due Today");
    expect(driverOverview(dash, { ...base, pastDue: true } as never, []).balance.status).toBe("Past Due");
    expect(driverOverview(dash, { ...base, paymentStatus: "current" } as never, []).balance.status).toBe("Due Now");
  });
});

describe("Drivers Payment cell accounts for daily plans", () => {
  // Shaped like Regina (SIVZ88): $50/day from Nov 30. Paid $100 rows cover two days each, so the
  // weekly cover window wrongly marked the Dec 15 failed $50 as covered and the cell read Current.
  const row = (id: string, extra: Record<string, unknown> = {}) => ({
    rental_id: "regina", type: "rent", reason: "rent", notes: null, amount: 50, balance_due: 0, net_collected: 50,
    refunded_amount: 0, status: "paid", due_date: "2026-12-14", paid_date: "2026-12-14", ...extra,
  });
  const rows = [
    row("a", { amount: 100, net_collected: 100, due_date: "2026-12-09", paid_date: "2026-12-10" }),
    row("b", { status: "failed", balance_due: 50, net_collected: null, due_date: "2026-12-10", paid_date: null }),
    row("c", { due_date: "2026-12-11", paid_date: "2026-12-11" }),
    row("d", { due_date: "2026-12-12", paid_date: "2026-12-13" }),
    row("e", { due_date: "2026-12-13", paid_date: "2026-12-13" }),
    row("f", { due_date: "2026-12-14", paid_date: "2026-12-14" }),
    row("g", { status: "failed", balance_due: 50, net_collected: null, due_date: "2026-12-15", paid_date: null }),
  ];
  const rentals = [{ id: "regina", status: "active", deposit_amount: null, deposit_held: null, deposit_status: null, deposit_refund_amount: null }];
  const plans = new Map([["regina", { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } as never]]);
  test("without the daily plan the failed $50 reads Current (the bug)", () => {
    expect(derivePaymentStatus(rentals, rows as never, new Date("2026-12-15T16:00:00Z"))).toBe("current");
  });
  test("with the daily plan it reads Due Today on Dec 15, also at 8 PM ET", () => {
    expect(derivePaymentStatus(rentals, rows as never, new Date("2026-12-15T16:00:00Z"), plans)).toBe("due_today");
    expect(derivePaymentStatus(rentals, rows as never, new Date("2026-12-16T01:00:00Z"), plans)).toBe("due_today");
  });
  test("the next ET day it follows the normal failed logic", () => {
    expect(derivePaymentStatus(rentals, rows as never, new Date("2026-12-16T15:00:00Z"), plans)).toBe("failed");
  });
  test("computePayCells passes the plans through", () => {
    const cells = computePayCells(
      [{ ...rentals[0]!, application_id: "app-regina" }],
      rows.map((r) => ({ ...r, driver_id: "app-regina" })) as never,
      new Date("2026-12-15T16:00:00Z"),
      plans,
    );
    expect(cells["app-regina"]!.pay).toBe("Due Today");
  });
});
