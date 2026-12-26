// Live check Dec 16 2026, 7:33 AM ET, after PR 795 (screenshots in /workspace/screenshots-live-1216).
// Synthetic ids in the shape of the live rows. Run: bun test scripts/live-crosspage-fixes-2.test.ts
import { describe, expect, test } from "bun:test";
import { buildLedgerSnapshot, expectedInRange, ledgerPaymentFromRow, ledgerRentalFromRow, rentalLedger } from "../src/lib/rental-ledger";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { buildRangeCalendar } from "../src/lib/week-calendar";
import { buildProjectedRevenueSummary } from "../src/lib/projected-revenue";
import { tollLinkFromRow } from "../src/lib/pass-through";

const base = { late_fees: "0.00", refunded_amount: "0", stripe_invoice_id: null, stripe_payment_intent_id: null, vehicle_id: null };
// Schrita: Dec 9 week moved to Dec 16 with $150 late fees ($850 deal), plus a $32.62 toll due Dec 16.
const SR = "rental-schrita";
const schritaRental = { id: SR, driver_id: "d-s", vehicle_id: "v-s", status: "active", start_date: "2026-11-02", end_date: null, weekly_rate: "350", next_payment_due: "2026-12-09", autopay_active: false };
const schritaRows = [
  { ...base, id: "s-dec2", rental_id: SR, type: "rent", reason: "rent", amount: "350.00", balance_due: "0.00", net_collected: "350.00", status: "paid", due_date: "2026-12-02", paid_date: "2026-12-03", notes: null },
  { ...base, id: "s-dec9", rental_id: SR, type: "rent", reason: "rent", amount: "350.00", balance_due: "500.00", late_fees: "150.00", net_collected: "0", status: "overdue", due_date: "2026-12-09", paid_date: null,
    notes: "[late-fee-deal total=500.00 fees=150.00 date=2026-12-13] Deal approved. [payment-deal due=2026-12-16 rent=700.00 fees=150.00 total=850.00]" },
  { ...base, id: "s-toll", rental_id: SR, type: "toll", reason: "Toll", amount: "32.62", balance_due: "32.62", net_collected: "0", status: "unpaid", due_date: "2026-12-16", paid_date: null, notes: "Toll: FDOT $30.12 + $2.50 FDOT fee" },
];
const sRental = ledgerRentalFromRow(schritaRental as any);
const sPays = schritaRows.map((r) => ledgerPaymentFromRow(r as any));
// The toll is a pass-through (FDOT fee, no added fee): never revenue, so never Upcoming.
const sTolls = [tollLinkFromRow({ id: "tc-s", vehicle_id: "v-s", charge_type: "toll", amount: "30.12", admin_fee: "2.50", agency: "FDOT", payment_id: "s-toll", status: "unpaid" } as any)];

describe("Schrita's deal is counted once", () => {
  test("Upcoming on the deal day holds the $850 deal and two later weeks: $1,550, not $1,900", () => {
    const o: any = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [schritaRental], payments: sPays, dailyPlans: new Map(), rentPauses: new Map([[SR, { through: null, behavior: "void" }]]), reservedRows: [], reservedPayments: [], scheduledCharges: [], tollCharges: sTolls } as any);
    expect(o.upcomingCents).toBe(155000);
  });
  test("the day before reads the same $1,550", () => {
    const o: any = buildEarningsOutlook({ today: "2026-12-15", rentalRows: [schritaRental], payments: sPays, dailyPlans: new Map(), rentPauses: new Map([[SR, { through: null, behavior: "void" }]]), reservedRows: [], reservedPayments: [], scheduledCharges: [], tollCharges: sTolls } as any);
    expect(o.upcomingCents).toBe(155000);
  });
  test("Due This Week lists $882.62 once (was $1,765.24)", () => {
    const s = buildLedgerSnapshot({ today: "2026-12-16", rentals: [sRental], payments: sPays });
    expect(s.dueThisWeek.total).toBe(882.62);
    expect(s.dueThisWeek.byKind).toEqual({ rent: 700, fee: 150, toll: 32.62, other: 0 });
  });
  test("expected this week includes the moved week and its fees, like the calendar", () => {
    const e = expectedInRange({ rental: sRental, payments: sPays, from: "2026-12-13", through: "2026-12-19" });
    expect(e.byKind).toEqual({ rent: 700, fee: 150, toll: 32.62, other: 0 });
    const cal = buildRangeCalendar({ today: "2026-12-16", from: "2026-12-13", through: "2026-12-19", rentals: [sRental], payments: sPays });
    expect(cal.totals.projected).toBe(e.total);
    const s = buildLedgerSnapshot({ today: "2026-12-16", rentals: [sRental], payments: sPays });
    expect(s.thisWeek.expected.total).toBe(882.62);
  });
  test("the Dec 9 week is not expected on its own week any more", () => {
    expect(expectedInRange({ rental: sRental, payments: sPays, from: "2026-12-06", through: "2026-12-12" }).rent).toBe(0);
  });
});

describe("Adam on his due day", () => {
  const AR = "rental-adam";
  const rental = ledgerRentalFromRow({ id: AR, driver_id: "d-a", vehicle_id: "v-a", status: "active", start_date: "2026-12-07", end_date: null, weekly_rate: "350", next_payment_due: "2026-12-21", autopay_active: true } as any);
  const rows = [
    { ...base, id: "a-wk1", rental_id: AR, type: "rent", reason: "rent", amount: "300.00", balance_due: "0.00", net_collected: "300.00", status: "paid", due_date: "2026-12-07", paid_date: "2026-12-07", notes: null },
    { ...base, id: "a-wed", rental_id: AR, type: "rent", reason: "rent", amount: "100.00", balance_due: "100.00", net_collected: "0", status: "unpaid", due_date: "2026-12-16", paid_date: null, notes: "[skip-week 2026-12-14] Prorated rent" },
  ].map((r) => ledgerPaymentFromRow(r as any));
  test("Bookings Due reads Dec 16 on Dec 16, like Payments (was Dec 21)", () => {
    const l = rentalLedger({ today: "2026-12-16", rental, payments: rows });
    expect(l.nextRentDue).toBe("2026-12-16");
    expect(l.nextDue).toEqual({ date: "2026-12-16", amount: 100 });
    expect(l.overdueNow).toBe(0);
  });
  test("once paid it moves to Dec 21", () => {
    const paid = rows.map((p) => (p.id === "a-wed" ? { ...p, status: "paid", paidDate: "2026-12-16", netCollected: 100, balanceDue: 0 } : p));
    expect(rentalLedger({ today: "2026-12-16", rental, payments: paid as any }).nextRentDue).toBe("2026-12-21");
  });
});

describe("Week 1 Reservation Fee on the calendar", () => {
  const KR = "rental-kameron";
  const rental = ledgerRentalFromRow({ id: KR, driver_id: "d-k", vehicle_id: "v-k", status: "active", start_date: "2026-12-15", end_date: null, weekly_rate: "350", next_payment_due: "2026-12-22", autopay_active: true } as any);
  const rows = [
    { ...base, id: "k-res", rental_id: KR, type: "reservation", reason: "reservation_fee", amount: "50.00", balance_due: "0.00", net_collected: "50.00", status: "paid", due_date: "2026-12-09", paid_date: "2026-12-09", notes: "reservation_fee:x credited_week1:" + KR },
    { ...base, id: "k-wk1", rental_id: KR, type: "rent", reason: "Week 1 rent balance due at pickup (applied $50 reservation fee)", amount: "300.00", balance_due: "0.00", net_collected: "300.00", status: "paid", due_date: "2026-12-15", paid_date: "2026-12-15", notes: null },
  ].map((r) => ledgerPaymentFromRow(r as any));
  test("Collected plus Remaining equals Week Total: the $50 counts on week 1", () => {
    const cal = buildRangeCalendar({ today: "2026-12-16", from: "2026-12-13", through: "2026-12-19", rentals: [rental], payments: rows });
    expect(cal.totals.collected).toBe(300);
    expect(cal.totals.remaining).toBe(0);
    expect(cal.totals.projected).toBe(cal.totals.collected + cal.totals.remaining);
    expect(cal.totals.cashReceived).toBe(300);
    const before = buildRangeCalendar({ today: "2026-12-16", from: "2026-12-06", through: "2026-12-12", rentals: [rental], payments: rows });
    expect(before.totals.collected).toBe(50);
    expect(before.totals.projected).toBe(before.totals.collected + before.totals.remaining);
  });
});

describe("Overview Rent rows follow the ledger", () => {
  test("Projected counts Schrita's moved week on the deal date when rows are given", () => {
    const rentals = [{ id: SR, vehicleId: "v-s", status: "active", weeklyRate: 350, nextPaymentDue: "2026-12-09", endDate: null, startDate: "2026-11-02" }];
    const old = buildProjectedRevenueSummary({ today: "2026-12-16", rentals, collected: [] })!;
    const now = buildProjectedRevenueSummary({ today: "2026-12-16", rentals, collected: [], rentRows: sPays })!;
    expect(old.week.projectedCents).toBe(35000);
    expect(now.week.projectedCents).toBe(70000);
  });
});
