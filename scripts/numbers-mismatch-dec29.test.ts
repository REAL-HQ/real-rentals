// Dec 29 2026 numbers mismatches (one PR):
//  1. Booking > Payments tab settles a daily-plan row by its own day (Regina's failed Dec 28 $50 is not "Covered").
//  2. A standing fee_waiver deal line covering late_fee waives every late fee from its From date, once,
//     with or without the staff rent_late_fee_waivers rows for the same days.
//  3. The calendar's Remaining never counts a closed rental's Collections fee.
//  4. By Vehicle fixed costs charge a renter policy every day of the month, the days with no car as overhead.
// Run: bun test scripts/numbers-mismatch-dec29.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { coveredRentDisplay, standingFromPayment } from "../src/lib/payments-covered-label";
import { dealsFromRows } from "../src/lib/deal-schedule";
import { lateFeeRulesFromDeals, mergeLateFeeRules, OPEN_ENDED } from "../src/lib/deal-late-fees";
import { buildLedger, type LedgerWaiver } from "../src/lib/late-fee-ledger";
import { lateFeeDealChips } from "../src/lib/late-fee-deals";
import { forgivableFees } from "../src/lib/late-fee-ledger";
import { buildRangeCalendar } from "../src/lib/week-calendar";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { periodFixedCosts } from "../src/lib/fixed-cost-period";

const REGINA = "d8fbb519-db84-4b33-8669-7c62474d6bfd";
// app_settings.daily_rent_plans[REGINA] as read Dec 29 2026.
const PLAN = { dailyRate: 50, startsOn: "2026-11-30", endsOn: null };
// Her payments rows Dec 24-28 as read Dec 29 2026 (amounts, dates, statuses only).
const ROWS = [
  { id: "529a2aea", type: "rent", status: "paid", amount: 50, balanceDue: 0, lateFees: 0, dueDate: "2026-12-24", paidDate: "2026-12-27" },
  { id: "e5716daa", type: "rent", status: "paid", amount: 50, balanceDue: 0, lateFees: 0, dueDate: "2026-12-25", paidDate: "2026-12-27" },
  { id: "41574824", type: "rent", status: "paid", amount: 50, balanceDue: 0, lateFees: 0, dueDate: "2026-12-26", paidDate: "2026-12-29" },
  { id: "76099501", type: "rent", status: "paid", amount: 50, balanceDue: 0, lateFees: 0, dueDate: "2026-12-27", paidDate: "2026-12-29" },
  { id: "6d3ef703", type: "rent", status: "failed", amount: 50, balanceDue: 50, lateFees: 0, dueDate: "2026-12-28", paidDate: null },
];

describe("1. booking Payments tab, daily plan", () => {
  const peers = ROWS.map((r) => standingFromPayment(r));
  const dec28 = standingFromPayment(ROWS[4]!);
  test("without the plan the weekly window marks the failed Dec 28 row Paid, Covered Dec 29 (the bug)", () => {
    const c = coveredRentDisplay(dec28, peers);
    expect(c.statusLabel).toBe("Paid");
    expect(c.coveredOn).toBe("2026-12-29");
  });
  test("with her $50/day plan the Dec 28 row stays Failed and owed", () => {
    const c = coveredRentDisplay(dec28, peers, { dailyPlan: PLAN });
    expect(c.coveredByPayment).toBe(false);
    expect(c.statusLabel).toBeNull();
    expect(c.coveredOn).toBeNull();
  });
  test("the paid Dec 24-27 rows are unchanged", () => {
    for (const r of ROWS.slice(0, 4)) expect(coveredRentDisplay(standingFromPayment(r), peers, { dailyPlan: PLAN }).coveredByPayment).toBe(false);
  });
  test("every coveredRentDisplay call in Money() passes the plan, and getBooking sends it", () => {
    const src = readFileSync(new URL("../src/components/admin/BookingDetails.tsx", import.meta.url), "utf8");
    const calls = src.match(/coveredRentDisplay\([^)]*\)[^)]*\)/g) ?? [];
    expect(calls.length).toBe(4);
    for (const c of calls) expect(c).toContain("coverOpts");
    const fn = readFileSync(new URL("../src/lib/bookings.functions.ts", import.meta.url), "utf8");
    expect(fn).toContain("dailyPlan,");
  });
});

// Regina's deal e217dbed, line 746e11c4, as read Dec 29 2026.
const DEAL = dealsFromRows(
  [{ id: "e217dbed", rental_id: REGINA, title: "Waiver", status: "active", agreed_on: "2026-12-25", effective_from: "2026-12-25", effective_through: null, approved_by: "Dolmar", reason: "Standing late-fee waiver per Dolmar Dec 25 2026 (open-ended).", source: "vibe_api", created_by_actor: "vibe", stripe_sync: "not_needed" }],
  [{ id: "746e11c4", deal_id: "e217dbed", rental_id: REGINA, kind: "fee_waiver", label: "Waiver", sort: 0, applies_from: "2026-12-25", applies_through: null, fee_types: ["late_fee"], waiver_scope: "standing", waiver_mode: "full", waiver_percent: 100 }],
  [],
);
const POLICY = { daily: 50, flat: 0, grace: 0, cap: 0 };
// The teammate's stopgap: whole-week rent_late_fee_waivers rows, Dec 25 2026 through Mar 31 2027.
const STOPGAP: LedgerWaiver[] = [];
for (let d = "2026-12-25"; d <= "2027-03-31"; d = new Date(Date.parse(d + "T12:00:00Z") + 86400000).toISOString().slice(0, 10)) STOPGAP.push({ dueDate: d, waivedThrough: null });

describe("2. standing fee_waiver deal line", () => {
  const rules = lateFeeRulesFromDeals(DEAL).get(REGINA)!;
  test("becomes an open-ended waiver window from Dec 25", () => {
    expect(rules.windows).toEqual([{ from: "2026-12-25", through: OPEN_ENDED, waiver: { reason: "Standing late-fee waiver per Dolmar Dec 25 2026 (open-ended)." } }]);
    expect(rules.caps).toEqual([]);
  });
  const weeks = [{ dueDate: "2026-12-28", asOf: "2026-12-29", owing: true }];
  const card = (waivers: LedgerWaiver[], withDeal: boolean) => {
    const merged = mergeLateFeeRules([], [], withDeal ? rules : undefined);
    const ledger = buildLedger({ policy: POLICY, weeks, waivers, deals: merged.windows, caps: merged.caps });
    return { unpaid: forgivableFees(ledger).reduce((t, f) => t + f.open, 0), forgiven: ledger.totalForgiven + ledger.totalWaived, open: ledger.totalOpen };
  };
  test("before: with neither, the Dec 29 late day on the Dec 28 row is $50 unpaid", () => {
    expect(card([], false)).toEqual({ unpaid: 50, forgiven: 0, open: 50 });
  });
  test("deal line only: $0 unpaid", () => {
    expect(card([], true)).toEqual({ unpaid: 0, forgiven: 50, open: 0 });
  });
  test("stopgap rows only: $0 unpaid", () => {
    expect(card(STOPGAP, false)).toEqual({ unpaid: 0, forgiven: 50, open: 0 });
  });
  test("both: still $0 and the day is waived once (no double subtraction)", () => {
    expect(card(STOPGAP, true)).toEqual({ unpaid: 0, forgiven: 50, open: 0 });
  });
  test("fees on days before the From date still count", () => {
    const merged = mergeLateFeeRules([], [], rules);
    const ledger = buildLedger({ policy: POLICY, weeks: [{ dueDate: "2026-12-22", asOf: "2026-12-26", owing: true }], deals: merged.windows });
    expect(ledger.totalOpen).toBe(100); // Dec 23 and 24; Dec 25 and 26 waived
    expect(ledger.totalWaived).toBe(100);
  });
  test("a partial waiver or one ended by the deal is not a whole waiver", () => {
    const partial = dealsFromRows([{ id: "d", rental_id: "r", status: "active", effective_from: "2026-12-01" }], [{ id: "l", deal_id: "d", rental_id: "r", kind: "fee_waiver", applies_from: "2026-12-01", fee_types: ["late_fee"], waiver_scope: "standing", waiver_mode: "percent", waiver_percent: 50 }], []);
    expect(lateFeeRulesFromDeals(partial).get("r")).toBeUndefined();
    const ended = dealsFromRows([{ id: "d", rental_id: "r", status: "active", effective_from: "2026-12-01", effective_through: "2026-12-10" }], [{ id: "l", deal_id: "d", rental_id: "r", kind: "fee_waiver", applies_from: "2026-12-01", fee_types: ["all"], waiver_scope: "standing", waiver_mode: "full" }], []);
    expect(lateFeeRulesFromDeals(ended).get("r")!.windows[0]).toMatchObject({ from: "2026-12-01", through: "2026-12-10" });
    const tolls = dealsFromRows([{ id: "d", rental_id: "r", status: "active" }], [{ id: "l", deal_id: "d", rental_id: "r", kind: "fee_waiver", applies_from: "2026-12-01", fee_types: ["toll_fee"], waiver_scope: "standing", waiver_mode: "full" }], []);
    expect(lateFeeRulesFromDeals(tolls).get("r")).toBeUndefined();
  });
  test("the Status column reads Waived All, not Paused Until", () => {
    const chips = lateFeeDealChips({ today: "2026-12-29", dueDates: ["2026-12-28"], policy: POLICY, waivers: [], deals: rules.windows, caps: [] });
    expect(chips.map((c) => c.label)).toEqual(["Waived All"]);
  });
});

describe("3. calendar Remaining skips Collections fees", () => {
  const rentals = [ledgerRentalFromRow({ id: "active-1", status: "active", start_date: "2026-11-01", next_payment_due: "2027-01-04", weekly_rate: 350 })];
  const payments = [
    // Heather Bell's $150 key fee and Schrita Thomas's $250 recovery fee (closed rentals, sent to Collections).
    { id: "0f1612d8", rental_id: "closed-a", type: "fee", status: "collections", amount: 150, balance_due: 150, due_date: "2026-12-16", reason: "Replacement key" },
    { id: "001b27b1", rental_id: "closed-b", type: "fee", status: "collections", amount: 250, balance_due: 250, due_date: "2026-12-16", reason: "vehicle_recovery_fee" },
    // A closed rental's open toll still counts.
    { id: "toll-1", rental_id: "closed-c", type: "toll", status: "overdue", amount: 12.5, balance_due: 12.5, due_date: "2026-12-16", reason: "toll" },
  ].map((r) => ledgerPaymentFromRow(r));
  const cal = buildRangeCalendar({ today: "2026-12-29", from: "2026-12-01", through: "2026-12-31", rentals: [], payments });
  test("only the open toll is Remaining", () => {
    expect(cal.totals.remaining).toBe(12.5);
    expect(cal.days.flatMap((d) => d.scheduled).map((s) => s.paymentId)).toEqual(["toll-1"]);
  });
  void rentals;
});

describe("4. By Vehicle fixed costs, renter policy before the rental starts", () => {
  // Kameron: rental cfbfc3c8 starts Dec 15 on SIVZ89, swapped to EP79AY Dec 23; policy $202.22/mo (down paid Dec 11).
  const base = {
    month: "2026-12", from: "2026-12-01", through: "2026-12-31",
    vehicles: [
      { id: "sivz", year: 2013, make: "Ford", model: "Fusion", license_plate: "SIVZ89", vin: "V1", status: "available", archived_at: null, created_at: "2026-10-06T12:00:00Z" },
      { id: "ep79", year: 2016, make: "Ford", model: "Explorer", license_plate: "EP79AY", vin: "V2", status: "rented", archived_at: null, created_at: "2026-12-22T20:00:00Z" },
    ],
    cars: [{ vehicleId: "sivz", gps: null, status: "available" }, { vehicleId: "ep79", gps: null, status: "rented" }],
    fleetMonthly: 0, fleetNotes: null,
    renterPolicies: [{ rentalId: "kam", monthly: 202.22 }],
    rentals: [{ id: "kam", vehicleId: "ep79", startDate: "2026-12-15", endDate: null, status: "active" }],
    swaps: [{ rentalId: "kam", fromVehicleId: "sivz", toVehicleId: "ep79", completedAt: "2026-12-23T19:09:43Z" }],
    spareMonthly: 0,
  } as Parameters<typeof periodFixedCosts>[0];
  test("cars plus overhead equal the full monthly bill; Dec 1-14 is overhead", () => {
    const r = periodFixedCosts(base);
    const onCars = r.byCar.sivz!.renter + r.byCar.ep79!.renter;
    expect(Math.round((onCars + r.overheadCommercial) * 100)).toBe(20222);
    expect(r.overheadCommercial).toBe(91.32);
    expect(r.byCar.sivz!.renter).toBe(52.19); // Dec 15-22
    expect(r.byCar.ep79!.renter).toBe(58.71); // Dec 23-31
  });
  test("a rental starting next month is not charged this month", () => {
    const r = periodFixedCosts({ ...base, rentals: [{ ...base.rentals[0]!, startDate: "2027-01-05" }] });
    expect(r.byCar.sivz!.renter + r.byCar.ep79!.renter + r.overheadCommercial).toBe(0);
  });
  test("an onboarding car's days stay overhead", () => {
    const r = periodFixedCosts({ ...base, cars: [{ vehicleId: "sivz", gps: null, status: "available" }, { vehicleId: "ep79", gps: null, status: "onboarding" }] });
    expect(r.byCar.ep79!.renter).toBe(0);
    expect(Math.round((r.byCar.sivz!.renter + r.overheadCommercial) * 100)).toBe(20222);
  });
  test("a rental that ended mid-month bills through that month only", () => {
    const r = periodFixedCosts({ ...base, month: "2026-12", rentals: [{ id: "kam", vehicleId: "sivz", startDate: "2026-11-01", endDate: "2026-12-10", status: "completed" }], swaps: [] });
    expect(Math.round((r.byCar.sivz!.renter + r.overheadCommercial) * 100)).toBe(20222);
    const jan = periodFixedCosts({ ...base, month: "2027-01", from: "2027-01-01", through: "2027-01-31", rentals: [{ id: "kam", vehicleId: "sivz", startDate: "2026-11-01", endDate: "2026-12-10", status: "completed" }], swaps: [] });
    expect(jan.byCar.sivz!.renter + jan.overheadCommercial).toBe(0);
  });
});
