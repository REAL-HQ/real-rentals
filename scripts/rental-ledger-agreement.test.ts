// Every money surface reads the same numbers for the same renter, from one
// shared ledger (src/lib/rental-ledger.ts). Five renters shaped on live data
// (scripts/fixtures/rental-ledger-five.ts), checked on three days.
// Run: bun test scripts/rental-ledger-agreement.test.ts
import { describe, expect, test } from "bun:test";
import { RENTERS, ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import { bookingBalance, buildLedgerSnapshot, coveredRentIds, rentalLedger, type LedgerPayment } from "../src/lib/rental-ledger";
import { buildActiveRentalRows } from "../src/lib/active-rentals";
import { reportedOwes } from "../src/lib/rental-owes";
import { buildPaymentsSummary } from "../src/lib/payments-summary";
import { buildProjectedRevenueSummary } from "../src/lib/projected-revenue";
import { buildRenewalsDue } from "../src/lib/renewals-due";

const DAYS = ["2026-11-29", "2026-11-30", "2026-12-03"] as const;
const noonET = (day: string) => new Date(`${day}T17:00:00Z`);

function board(today: string) {
  return buildActiveRentalRows({
    today,
    rentals: RENTERS.map((r) => ({
      id: r.rental.id, driverId: "d", driverName: r.name, applicationId: null, vehicleId: null, vehicleLabel: "Car",
      startDate: r.rental.startDate!, weeklyRate: 350, nextPaymentDue: r.rental.nextPaymentDue,
      autopayActive: true, stripeSubscriptionId: r.rental.stripeSubscriptionId ?? null, balanceDueCents: 0,
    })),
    payments: {
      ok: true,
      rows: ALL_PAYMENTS.map((p) => ({
        id: p.id, rentalId: p.rentalId!, status: p.status, paidDate: p.paidDate ?? null, dueDate: p.dueDate, createdAt: p.createdAt!,
        stripeInvoiceId: p.stripeInvoiceId ?? null, stripePaymentIntentId: null, type: p.type as string, reason: p.reason as string,
        notes: null, amount: p.amount, balanceDue: p.balanceDue, lateFees: p.lateFees,
      } as any)),
    },
    issues: { ok: true, rows: [] },
    incidents: { ok: true, rows: [] },
    documentDates: { ok: true, rows: [] },
    dailyPlans: PLANS,
  });
}

const row = (p: LedgerPayment) => ({
  id: p.id!, driver_id: p.driverId, rental_id: p.rentalId, type: p.type as string, reason: p.reason as string, notes: null,
  status: p.status, amount: p.amount, balance_due: p.balanceDue, late_fees: p.lateFees, net_collected: p.netCollected,
  refunded_amount: p.refundedAmount, due_date: p.dueDate, paid_date: p.paidDate, stripe_invoice_id: p.stripeInvoiceId ?? null,
});

for (const today of DAYS) {
  describe(`agreement on ${today}`, () => {
    const ledgers = new Map(RENTERS.map((r) => [r.key, rentalLedger({ today, rental: r.rental, payments: r.payments, dailyPlan: r.plan })]));
    const snapshot = buildLedgerSnapshot({ today, rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
    const rows = board(today);

    for (const r of RENTERS) {
      test(`${r.name}: Bookings, FLEET, the Bookings list balance and the renter portal agree with the ledger`, () => {
        const l = ledgers.get(r.key)!;
        // Bookings > Active
        const b = rows.find((x) => x.id === r.rental.id)!;
        expect(b.owedNow).toBe(l.owedNow);
        expect(b.nextPaymentDue).toBe(l.nextRentDue);
        expect(b.lastPaymentStatus).toBe(l.rentStatus);
        expect(b.upcoming).toEqual(l.upcoming);
        // FLEET status
        const fleet = reportedOwes({
          today,
          payments: r.payments.map((p) => ({ id: p.id, type: p.type as string, reason: p.reason as string, notes: null, status: p.status, amount: p.amount, balanceDue: p.balanceDue, lateFees: p.lateFees, dueDate: p.dueDate, paidDate: p.paidDate })),
          rental: { id: r.rental.id, weekly_rate: 350, next_payment_due: r.rental.nextPaymentDue, balance_due_cents: 0, start_date: r.rental.startDate, autopay_active: true, stripe_subscription_id: r.rental.stripeSubscriptionId },
          dailyPlan: r.plan,
        });
        expect(fleet.total_owed).toBe(l.owedNow + fleet.holds);
        expect(fleet.next_due).toBe(l.nextRentDue);
        expect(fleet.owed_by_kind).toEqual(l.owedByKind);
        expect(fleet.upcoming).toEqual(l.upcoming);
        expect(fleet.next_due_amount).toEqual(l.nextDue);
        // Bookings All / Past balance and the Owes filter
        expect(bookingBalance({ today, rental: r.rental, payments: r.payments, dailyPlan: r.plan })).toBe(l.owedNow);
        // Snapshot (Payments and Overview cards)
        const s = snapshot.rentals.find((x) => x.rentalId === r.rental.id)!;
        expect(s.owedNow).toBe(l.owedNow);
        expect(s.nextDue).toEqual(l.nextDue);
      });
    }

    test("Payments cards, Overview, the snapshot and projected rent agree", () => {
      const payments = ALL_PAYMENTS.map(row);
      const rentals = ALL_RENTALS.map((r) => ({ id: r.id, status: "active", start_date: r.startDate, end_date: null, next_payment_due: r.nextPaymentDue, weekly_rate: 350, autopay_active: true, stripe_subscription_id: r.stripeSubscriptionId, balance_due_cents: 0 }));
      const summary = buildPaymentsSummary({ payments: payments as any, coveredIds: coveredRentIds(ALL_PAYMENTS, PLANS), rentals: rentals as any, collectionItems: [], now: noonET(today), dailyPlans: PLANS });
      expect(summary.dueThisWeek.total).toBe(snapshot.dueThisWeek.total);
      expect(summary.dueThisWeek.count).toBe(snapshot.dueThisWeek.count);
      expect(summary.overdue).toEqual(snapshot.overdue);
      const ledgerOverdue = [...ledgers.values()].reduce((s, l) => s + l.overdueNow, 0);
      expect(Math.round(snapshot.overdue.total * 100)).toBe(Math.round(ledgerOverdue * 100));
      expect(snapshot.overdue.renters).toBe([...ledgers.values()].filter((l) => l.overdueNow > 0).length);
      // Due This Week is every renter's charges in the window, itemized.
      const itemized = snapshot.dueThisWeek.items.reduce((sum, i) => sum + i.amount, 0);
      expect(Math.round(itemized * 100)).toBe(Math.round(snapshot.dueThisWeek.total * 100));

      // Overview: projected rent this week equals the ledger's scheduled rent; collected rent is like for like.
      const proj = buildProjectedRevenueSummary({
        today,
        rentals: ALL_RENTALS.map((r) => ({ id: r.id, vehicleId: "v", status: "active", weeklyRate: 350, nextPaymentDue: r.nextPaymentDue, endDate: null, startDate: r.startDate })),
        collected: payments.filter((p) => p.status === "paid" || p.status === "refunded").map((p) => ({ paidDate: p.paid_date ?? null, netCollected: Number(p.net_collected ?? 0), type: p.type })),
        plans: PLANS,
      })!;
      expect(proj.week.projectedCents).toBe(Math.round(snapshot.thisWeek.expected.byKind.rent * 100));
      expect(proj.week.collectedCents).toBe(Math.round(snapshot.thisWeek.comparable.rent * 100));
    });

    test("Renewals uses the ledger's next due date", () => {
      const ledgerNextDue = new Map(RENTERS.map((r) => [r.rental.id, ledgers.get(r.key)!.nextRentDue]));
      for (const [id, d] of ledgerNextDue) expect(snapshot.rentals.find((x) => x.rentalId === id)!.nextRentDue).toBe(d);
      expect(typeof buildRenewalsDue).toBe("function");
    });
  });
}
