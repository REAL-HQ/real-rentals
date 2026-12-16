// Replays the money views on a capture of the live data and prints the figures each view shows.
// Usage: TODAY=2026-12-16 bun scripts/overdue-replay.ts [capture.json] [dealsOff]
import cap from "./fixtures/overdue-live-2026-12-16.json";
import { dealsFromRows } from "@/lib/deal-schedule";
import { buildPaymentsSummary, isOverdueRow } from "@/lib/payments-summary";
import { buildEarningsOutlook } from "@/lib/earnings-outlook";
import { coveredRentIds, ledgerPaymentFromRow, ledgerRentalFromRow, fleetOverdue } from "@/lib/rental-ledger";
import { snapshotWithDeals } from "@/lib/deal-resolver";
import { readDailyPlans } from "@/lib/rent-standing";
import { scheduledChargeFromRow } from "@/lib/earnings-expected";

export function replay(C: any, today: string, dealsOn = true) {
  const deals = dealsOn ? dealsFromRows(C.dealRows, C.dealLines, C.dealAllocs) : null;
  const plans = readDailyPlans(C.plans);
  const rentals = (C.rentals as any[]).map(ledgerRentalFromRow);
  const rows = C.payments as any[];
  const now = new Date(today + "T17:00:00Z");
  const summary = buildPaymentsSummary({ payments: rows, coveredIds: coveredRentIds((rows as any[]).map(ledgerPaymentFromRow), plans), rentals: C.rentals, dailyPlans: plans, deals, now });
  const lp = rows.map(ledgerPaymentFromRow);
  const snap = snapshotWithDeals({ today, rentals, payments: lp, dailyPlans: plans, deals });
  const outlook = buildEarningsOutlook({
    today, rentalRows: C.rentals, payments: lp, dailyPlans: plans, deals,
    scheduledCharges: (C.scheduled as any[]).map(scheduledChargeFromRow),
    tollCharges: (C.tolls as any[]).filter((t) => t.status !== "paid").map((r) => ({ id: r.id, paymentId: r.payment_id, vehicleId: r.vehicle_id, chargeType: r.charge_type, amount: r.amount, adminFee: r.admin_fee, notes: r.notes, status: r.status, agencyDueDate: r.agency_due_date, createdOn: String(r.created_at).slice(0, 10) })),
  });
  return { summary, snap, outlook, deals };
}

if (import.meta.main) {
  const today = process.env.TODAY || "2026-12-16";
  const r = replay(cap as any, today, process.argv[2] !== "dealsOff");
  const o: any = r.outlook;
  console.log(JSON.stringify({
    today,
    paymentsOverdueNow: { total: r.summary.overdue.total, renters: r.summary.overdue.renters, oldestDaysLate: r.summary.overdue.oldestDaysLate, rows: r.summary.overdue.rows },
    paymentsDueThisWeek: { total: r.summary.dueThisWeek.total, count: r.summary.dueThisWeek.count },
    overviewCollections: r.snap.overdue,
    snapshotOwed: (r.snap as any).owedNow ?? null,
    earnings: Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== "object")),
    earningsKeys: Object.keys(o),
  }, null, 1));
}
