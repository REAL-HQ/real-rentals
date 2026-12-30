/**
 * Bookings Due cell judges the due date it shows (Dolmar, Dec 15 2026: a payment due today is not
 * overdue until the ET day ends). A standing late-fee waiver deal must not move the Due date onto
 * today while an earlier day is still owed, and must not relabel that earlier day.
 * Run: bun test scripts/bookings-due-per-date.test.ts
 */
import { describe, expect, test } from "bun:test";
import type { DealLine, DealRecord } from "@/lib/deal-schedule";
import { rentalLedger, ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { buildActiveRentalRows } from "@/lib/active-rentals";

const RENTAL = "daily-waiver-rental";
const plan = { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } as never;

const rental = ledgerRentalFromRow({
  id: RENTAL, status: "active", driver_id: "d1", application_id: null, vehicle_id: "v1",
  start_date: "2026-10-17", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-24",
  autopay_active: true, stripe_subscription_id: "sub_x", autopay_next_charge_on: "2026-12-30", balance_due_cents: 0,
});

const pay = (due: string, status: string, extra: Record<string, unknown> = {}) => ledgerPaymentFromRow({
  id: "p-" + due, rental_id: RENTAL, driver_id: "d1", vehicle_id: "v1", type: "rent", reason: "rent", notes: null,
  status, amount: 50, balance_due: status === "paid" ? 0 : 50, late_fees: 0, net_collected: status === "paid" ? 50 : null,
  refunded_amount: 0, due_date: due, paid_date: status === "paid" ? due : null, stripe_paid_at: null,
  created_at: due + "T14:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: "pi_" + due, ...extra,
});

const days: string[] = [];
for (let d = "2026-11-30"; d <= "2026-12-27"; ) {
  days.push(d);
  const x = new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + 1);
  d = x.toISOString().slice(0, 10);
}
const payments = [...days.map((d) => pay(d, "paid")), pay("2026-12-28", "failed"), pay("2026-12-29", "failed")];

const waiverLine: DealLine = {
  id: "wl", dealId: "dw", rentalId: RENTAL, kind: "fee_waiver", chargeKind: null, appliesFrom: "2026-12-25", appliesThrough: null,
  dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null,
  days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null,
  label: "Waiver", sort: 0, feeTypes: ["late_fee"], waiverScope: "standing", waiverMode: "full", waiverPercent: 100,
};
const standingWaiver: DealRecord = {
  id: "dw", rentalId: RENTAL, title: "Waiver", status: "active", agreedOn: "2026-12-25", effectiveFrom: "2026-12-25",
  effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null,
  renterNote: null, stripeSync: "not_needed", lines: [waiverLine], allocations: [],
};

const ledger = (today: string, deals: DealRecord[] | null) =>
  rentalLedger({ today, rental, payments, dailyPlan: plan, ...(deals ? { deals } : {}) });

function bookingsRow(today: string) {
  const rows = buildActiveRentalRows({
    today,
    rentals: [{
      id: RENTAL, driverId: "d1", driverName: "Daily Renter", applicationId: null, vehicleId: "v1",
      vehicleLabel: "2013 Ford Fusion · TEST01", startDate: "2026-10-17", weeklyRate: 350, nextPaymentDue: "2026-12-24",
      autopayActive: true, stripeSubscriptionId: "sub_x", autopayNextChargeOn: "2026-12-30", balanceDueCents: 0,
    }],
    payments: { ok: true, rows: payments.map((p) => ({ ...p, rentalId: RENTAL })) as never },
    dailyPlans: new Map([[RENTAL, plan]]),
    deals: [standingWaiver],
    issues: { ok: true, rows: [] }, incidents: { ok: true, rows: [] }, documentDates: { ok: true, rows: [] },
  } as never);
  return rows[0]!;
}

describe("Bookings Due cell with a standing late-fee waiver", () => {
  test("Dec 28 (due today): reads Dec 28, Due Today, same with or without the waiver", () => {
    for (const deals of [null, [standingWaiver]]) {
      const l = ledger("2026-12-28", deals);
      expect(l.nextRentDue).toBe("2026-12-28");
      expect(l.rentStatus).toBe("due_today");
      expect(l.overdueNow).toBe(0);
    }
  });

  test("Dec 29: the earlier Dec 28 day stays the Due date and keeps its own status", () => {
    const base = ledger("2026-12-29", null);
    const waived = ledger("2026-12-29", [standingWaiver]);
    expect(base.nextRentDue).toBe("2026-12-28");
    expect(waived.nextRentDue).toBe("2026-12-28");
    expect(waived.rentStatus).toBe(base.rentStatus);
    expect(waived.rentStatus).toBe("failed");
    // The ledger still splits the $50 overdue (Dec 28) from the $50 due today (Dec 29).
    expect(waived.owedNow).toBe(100);
    expect(waived.overdueNow).toBe(50);
    expect(waived.charges.find((c) => c.dueDate === "2026-12-29")?.overdue).toBe(false);
    expect(waived.charges.find((c) => c.dueDate === "2026-12-28")?.overdue).toBe(true);
    expect(waived.overdueDays).toBe(1);
  });

  test("Bookings row on Dec 29: Due Dec 28 with the earlier day's status, Status 1 Day", () => {
    const row = bookingsRow("2026-12-29");
    expect(row.nextPaymentDue).toBe("2026-12-28");
    expect(row.lastPaymentStatus).toBe(ledger("2026-12-29", null).rentStatus);
    expect(row.overdueDays).toBe(1);
    expect(row.owedNow).toBe(100);
  });

});
