// Phase 3: Bookings, Payments and the calendar read the deal record, and On Time reads recorded week covers.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { bookingBalance, buildLedgerSnapshot, ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { buildRangeCalendar } from "@/lib/week-calendar";
import { expectedFromItems, snapshotWithDeals } from "@/lib/deal-resolver";
import { checkDealConsistency } from "@/lib/deal-consistency";
import { coverDueByPayment, paymentCoversFromRows, type DealLine, type DealRecord } from "@/lib/deal-schedule";
import { readDailyPlans } from "@/lib/rent-standing";
import { buildFleetPerformance } from "@/lib/fleet-performance";

const S: any = snap;
const TODAY = "2026-12-15";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";

function line(rentalId: string, o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine {
  return { dealId: "deal-" + rentalId, rentalId, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o };
}
function deal(rentalId: string, lines: DealLine[]): DealRecord {
  return { id: "deal-" + rentalId, rentalId, title: "Deal", status: "active", agreedOn: "2026-12-14", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed", lines, allocations: [] };
}
const adamDeal = deal(ADAM, [
  line(ADAM, { id: "a1", kind: "waive_days", appliesFrom: "2026-12-14", appliesThrough: "2026-12-15" }),
  line(ADAM, { id: "a2", kind: "prorate", appliesFrom: "2026-12-16", appliesThrough: "2026-12-20", dueOn: "2026-12-16", dailyRateCents: 5000, label: "Rent" }),
  line(ADAM, { id: "a3", kind: "credit", amountCents: 10000, creditReason: "Ant Issue", dueOn: "2026-12-16" }),
  line(ADAM, { id: "a4", kind: "credit", amountCents: 5000, creditReason: "Car Wash", dueOn: "2026-12-16" }),
]);
// The $100 row written by hand is what the deal replaces.
const rows = S.payments.filter((p: any) => !p.id.startsWith("4096ec4c"));
const rentals = S.rentals.map(ledgerRentalFromRow);
const payments = rows.map(ledgerPaymentFromRow);
const plans = readDailyPlans(S.plans);
const deals = [adamDeal];

describe("Bookings, Payments and the calendar read the same deal", () => {
  const snapshot = snapshotWithDeals({ today: TODAY, rentals, payments, dailyPlans: plans, deals });
  const adamRental = rentals.find((r: any) => r.id === ADAM)!;
  const adamRows = payments.filter((p: any) => p.rentalId === ADAM);
  test("Payments: owes $0 now, next $100 on Dec 16", () => {
    const a = snapshot.rentals.find((r) => r.rentalId === ADAM)!;
    expect(a.owedNow).toBe(0);
    expect(snapshot.deals?.map((d) => d.id)).toEqual(["deal-" + ADAM]);
  });
  test("Bookings: the same $0", () => {
    expect(bookingBalance({ today: TODAY, rental: adamRental, payments: adamRows, dailyPlan: null, deals })).toBe(0);
  });
  test("Calendar: nothing Dec 14 or 15, $100 Due Dec 16, $350 Dec 21", () => {
    const cal = buildRangeCalendar({ today: TODAY, from: "2026-12-13", through: "2026-12-26", rentals, payments, dailyPlans: plans, deals });
    const mine = cal.days.flatMap((d) => d.scheduled).filter((i) => i.rentalId === ADAM);
    expect(mine.filter((i) => i.date === "2026-12-14" || i.date === "2026-12-15")).toEqual([]);
    expect(mine.filter((i) => i.date === "2026-12-16").map((i) => [i.amount, i.status])).toEqual([[100, "due"]]);
    expect(mine.filter((i) => i.date === "2026-12-21").map((i) => i.amount)).toEqual([350]);
    expect(expectedFromItems(mine.filter((i) => i.date <= "2026-12-19")).rent).toBe(100);
  });
  test("This Week Expected follows the calendar for a rental with a deal", () => {
    const base = buildLedgerSnapshot({ today: TODAY, rentals, payments, dailyPlans: plans });
    const cal = buildRangeCalendar({ today: TODAY, from: base.thisWeek.from, through: base.thisWeek.through, rentals, payments, dailyPlans: plans, deals });
    const calBase = buildRangeCalendar({ today: TODAY, from: base.thisWeek.from, through: base.thisWeek.through, rentals, payments, dailyPlans: plans });
    const adamWith = expectedFromItems(cal.days.flatMap((d) => d.scheduled).filter((i) => i.rentalId === ADAM)).total;
    const adamWithout = expectedFromItems(calBase.days.flatMap((d) => d.scheduled).filter((i) => i.rentalId === ADAM)).total;
    expect(adamWith).toBe(100);
    expect(Math.round((base.thisWeek.expected.total - snapshot.thisWeek.expected.total) * 100) / 100).toBe(Math.round((adamWithout - adamWith) * 100) / 100);
  });
  test("the mismatch check finds no mismatch once the views read the record", () => {
    const input = { today: TODAY, rentals, payments, dailyPlans: plans, deals };
    expect(checkDealConsistency(input).mismatches).toEqual([]);
    // A view that ignored the record would be flagged.
    expect(checkDealConsistency({ ...input, viewDeals: [] }).mismatches.length).toBeGreaterThan(0);
  });
  test("with no deal on record the snapshot is unchanged", () => {
    const { deals: d, ...rest } = snapshotWithDeals({ today: TODAY, rentals, payments, dailyPlans: plans, deals: [] });
    expect(d).toEqual([]);
    expect(rest).toEqual(buildLedgerSnapshot({ today: TODAY, rentals, payments, dailyPlans: plans }) as any);
  });
  test("the loaders pass deals to every view", () => {
    const src = (f: string) => readFileSync(f, "utf8");
    expect(src("src/lib/rental-ledger.functions.ts")).toContain("snapshotWithDeals");
    expect(src("src/lib/week-calendar.functions.ts")).toMatch(/deals,\n/);
    expect(src("src/lib/bookings.functions.ts")).toContain("loadActiveDeals");
    expect(src("src/lib/active-rentals.functions.ts")).toContain("loadActiveDeals");
    expect(src("src/components/admin/PaymentsPanel.tsx")).toContain("deals: ledgerSnapshot.data?.deals");
  });
});

describe("On Time judges a payment against the week it covers", () => {
  // Shaped like Damon's CZO6DA: the Dec 10 row went stale and was voided; row 47b0fbef was paid Dec 14 for that week.
  const rental = { id: "r1", vehicle_id: "v1", status: "active", start_date: "2026-11-26", weekly_rate: 350 };
  const pay = (id: string, o: Record<string, unknown>) => ({ id, vehicle_id: "v1", rental_id: "r1", type: "rent", amount: 350, net_collected: 350, ...o });
  const pays = [
    pay("p-dec03", { status: "paid", due_date: "2026-12-03", paid_date: "2026-12-03" }),
    pay("afd47ea0", { status: "void", due_date: "2026-12-10", paid_date: null, net_collected: null }),
    pay("47b0fbef", { status: "paid", due_date: "2026-12-14", paid_date: "2026-12-14" }),
  ];
  const run = (weekCovers?: Map<string, string>) =>
    buildFleetPerformance({ today: TODAY, period: "last_30", vehicleIds: ["v1"], rentals: [rental], payments: pays, weekCovers }).rows[0]!;
  test("without a recorded cover the Dec 14 payment reads on time", () => {
    const r = run();
    expect([r.paidOnTime, r.rentDue]).toEqual([2, 2]);
  });
  test("with the cover the Dec 10 week counts once, as late", () => {
    const covers = coverDueByPayment(paymentCoversFromRows([{ payment_id: "47b0fbef", rental_id: "r1", covers_due_date: "2026-12-10" }]));
    const r = run(covers);
    expect([r.paidOnTime, r.rentDue]).toEqual([1, 2]);
  });
});
