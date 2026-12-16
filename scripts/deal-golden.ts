// Prints the money figures every phase 3 view reads, for each rental in the live snapshot, as JSON.
// Run on the base commit and on this branch; the outputs must match (scripts/deal-live-replay.test.ts).
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow, rentalLedger } from "@/lib/rental-ledger";
import { buildRangeCalendar } from "@/lib/week-calendar";
import { readDailyPlans } from "@/lib/rent-standing";
import { snapshotWithDeals } from "@/lib/deal-resolver";
import type { DealRecord } from "@/lib/deal-schedule";

/** source: a snapshot file shaped like scripts/fixtures/deal-live-snapshot-*.json (default: the Dec 15 one). */
export function goldenFigures(today = "2026-12-15", deals?: readonly DealRecord[], source?: unknown) {
  const S: any = source ?? snap;
  const plans = readDailyPlans(S.plans);
  const rentals = (S.rentals as any[]).map(ledgerRentalFromRow);
  const payments = (S.payments as any[]).map(ledgerPaymentFromRow);
  const per: Record<string, unknown> = {};
  for (const r of rentals) {
    const rows = payments.filter((p) => p.rentalId === r.id);
    const plan = plans.get(r.id) ?? null;
    const l = rentalLedger({ today, rental: r, payments: rows, dailyPlan: plan, deals });
    per[r.id] = {
      owedNow: l.owedNow, overdueNow: l.overdueNow, overdueLateFees: l.overdueLateFees, overdueDays: l.overdueDays,
      nextRentDue: l.nextRentDue, upcoming: l.upcoming, nextDue: l.nextDue, rentStatus: l.rentStatus,
      charges: l.charges.map((c) => [c.kind, c.label, c.amount, c.dueDate, c.overdue, c.paymentId]),
      booking: bookingBalance({ today, rental: r, payments: rows, dailyPlan: plan, deals }),
    };
  }
  const snapshot = snapshotWithDeals({ today, rentals, payments, dailyPlans: plans, deals });
  const cal = (from: string, through: string) => {
    const c = buildRangeCalendar({ today, from, through, rentals, payments, dailyPlans: plans, deals });
    return { totals: c.totals, days: c.days.map((d) => ({ date: d.date, projected: d.projected, collected: d.collected, remaining: d.remaining, items: d.scheduled.map((x) => [x.key, x.amount, x.status, x.autopay]) })) };
  };
  const { rentals: _r, ...snapTotals } = snapshot as any;
  return { per, snapshot: JSON.parse(JSON.stringify(snapTotals)), week: cal("2026-12-13", "2026-12-19"), nextWeek: cal("2026-12-20", "2026-12-26"), month: cal("2026-12-01", "2026-12-31") };
}

if (import.meta.main) {
  // SNAPSHOT=<path to a snapshot json> picks another capture (scripts/fixtures/deal-live-snapshot-2026-12-16.json).
  const src = process.env.SNAPSHOT ? (await import(process.env.SNAPSHOT, { with: { type: "json" } })).default : undefined;
  console.log(JSON.stringify(goldenFigures(process.env.TODAY || "2026-12-15", undefined, src)));
}
