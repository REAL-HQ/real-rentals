/**
 * Overview, Payments and Earnings read one owed/overdue rule (shared fixture).
 * Run: bun test scripts/receivables-cross-page.test.ts
 */
import { describe, expect, test } from "bun:test";
import { buildLedgerSnapshot, coveredRentIds, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { buildPaymentsSummary } from "../src/lib/payments-summary";
import { receivablesSnapshot } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";

const TODAY = "2026-12-04";
const NOW = new Date("2026-12-04T17:00:00Z");
const plans = new Map([["r1", { dailyRate: 50, startsOn: "2026-11-30" }]]);
const rentalRows = [
  { id: "r1", status: "active", driver_id: "d1", application_id: null, vehicle_id: "car-a", start_date: "2026-11-30", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-05", autopay_active: false, stripe_subscription_id: null, balance_due_cents: null },
  { id: "r2", status: "active", driver_id: "d2", application_id: null, vehicle_id: "car-b", start_date: "2026-10-01", end_date: null, weekly_rate: 400, next_payment_due: "2026-12-07", autopay_active: false, stripe_subscription_id: null, balance_due_cents: null },
];
const row = (id: string, rental: string, extra: Record<string, unknown>) => ({
  id, rental_id: rental, driver_id: `d-${rental}`, type: "rent", reason: null, notes: null, status: "paid", amount: 50, balance_due: 0,
  late_fees: 0, net_collected: 50, refunded_amount: 0, due_date: "2026-11-30", paid_date: null, stripe_paid_at: null,
  created_at: "2026-11-30T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, stripe_subscription_id: null, vehicle_id: null, ...extra,
});
const payments = [
  // Daily plan: one paid $100 covers the failed Nov 30 and Dec 1 day rows.
  row("paid-100", "r1", { amount: 100, net_collected: 100, due_date: "2026-11-30", paid_date: "2026-12-03" }),
  row("fail-nov30", "r1", { status: "failed", balance_due: 50, net_collected: 0, due_date: "2026-11-30" }),
  row("fail-dec1", "r1", { status: "failed", balance_due: 50, net_collected: 0, due_date: "2026-12-01" }),
  // Not covered: still overdue everywhere.
  row("fail-dec2", "r1", { status: "failed", balance_due: 50, net_collected: 0, due_date: "2026-12-02" }),
  // A void row owes nothing anywhere.
  row("void-1", "r1", { status: "void", type: "fee", amount: 75, balance_due: 75, net_collected: 0, due_date: "2026-11-20" }),
  row("over-r2", "r2", { status: "overdue", amount: 400, balance_due: 400, net_collected: 0, due_date: "2026-11-26" }),
];

function directory(): OwnerPnlDirectory {
  return {
    expenses: [], maintenance: [], refunds: [], dailyPlans: plans,
    rentals: rentalRows.map((r) => ({ id: r.id, vehicleId: r.vehicle_id, customerId: null, subscriptionId: null, driverId: r.driver_id, applicationId: null, startDate: r.start_date, endDate: null, status: r.status, weeklyRate: r.weekly_rate, nextPaymentDue: r.next_payment_due, autopayActive: r.autopay_active })),
    payments: payments.map((p) => ({
      id: p.id, vehicleId: null, rentalId: p.rental_id, driverId: p.driver_id, type: p.type, status: p.status, amount: p.amount, balanceDue: p.balance_due,
      lateFees: p.late_fees, dueDate: p.due_date, refundedAmount: 0, paidDate: p.paid_date, paymentIntentId: null, invoiceId: null, subscriptionId: null,
      reason: null, notes: null, netCollected: p.net_collected,
    })),
  };
}

describe("one owed/overdue rule across Overview, Payments and Earnings", () => {
  const ledgerPayments = payments.map((p) => ledgerPaymentFromRow(p));
  const covered = coveredRentIds(ledgerPayments, plans);
  const overview = buildLedgerSnapshot({ today: TODAY, rentals: rentalRows.map((r) => ledgerRentalFromRow(r)), payments: ledgerPayments, dailyPlans: plans });
  const pay = buildPaymentsSummary({ payments, coveredIds: covered, rentals: rentalRows, now: NOW, dailyPlans: plans });
  const earn = receivablesSnapshot(directory(), {} as never, TODAY);

  test("the paid multi-day payment covers the failed day rows", () => {
    expect(covered.has("fail-nov30")).toBe(true);
    expect(covered.has("fail-dec1")).toBe(true);
    expect(covered.has("fail-dec2")).toBe(false);
  });

  test("Earnings overdue equals Payments and Overview; covered days and the void row are excluded", () => {
    // Daily days Dec 2 and Dec 3 are unpaid ($100); the r2 week is overdue ($400).
    expect(pay.overdue.total).toBe(500);
    expect(overview.overdue.total).toBe(pay.overdue.total);
    expect(earn.overdueCents).toBe(Math.round(pay.overdue.total * 100));
    expect(earn.overdueCount).toBe(pay.overdue.rows);
  });
});

describe("Earnings filters stay on the same rule", () => {
  test("filtering to car-b leaves only the $400 overdue week", () => {
    const earn = receivablesSnapshot(directory(), { vehicleId: "car-b" } as never, TODAY);
    expect(earn.overdueCents).toBe(40000);
  });
});
