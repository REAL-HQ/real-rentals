// Per-car running Reserve balance (Earnings). Run: bun test scripts/reserve-balance.test.tsx
import { describe, expect, test } from "bun:test";
import { RESERVE_COLUMN_HELP } from "../src/lib/reserve-balance";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  buildReserveBalance,
  countsAgainstReserve,
  RESERVE_EXCLUDED_CATEGORIES,
  reserveAccruedThrough,
  reserveCardDetail,
  reserveFor,
  reserveRowTip,
  type ReserveCost,
  type ReserveSegment,
} from "../src/lib/reserve-balance";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { actualNetHelp, EarningsHubView, reservesCardHelp } from "../src/components/admin/accounting/EarningsHubHeader";

const cost = (vehicleId: string, date: string, dollars: number, category = "repair", service = false): ReserveCost => ({ vehicleId, date, cents: Math.round(dollars * 100), category, service });
// November: $300 set aside for car a, $90 for car b ($10 and $3 a day).
const NOV: ReserveSegment = { from: "2026-11-01", through: "2026-11-30", reserveByCar: { a: 30_000, b: 9_000 } };
const DEC: ReserveSegment = { from: "2026-12-01", through: "2026-12-07", reserveByCar: { a: 7_000, b: 0 } };
const build = (costs: ReserveCost[], segments: ReserveSegment[] = [NOV, DEC]) => buildReserveBalance({ since: "2026-11-01", through: "2026-12-07", segments, costs });

describe("reserve balance rules", () => {
  test("set-aside accrues by the day inside a month", () => {
    expect(reserveAccruedThrough([NOV, DEC], "a", "2026-10-31")).toBe(0);
    expect(reserveAccruedThrough([NOV, DEC], "a", "2026-11-01")).toBe(1_000);
    expect(reserveAccruedThrough([NOV, DEC], "a", "2026-11-15")).toBe(15_000);
    expect(reserveAccruedThrough([NOV, DEC], "a", "2026-11-30")).toBe(30_000);
    expect(reserveAccruedThrough([NOV, DEC], "a", "2026-12-03")).toBe(33_000);
  });

  test("each car has its own reserve", () => {
    const out = build([cost("a", "2026-11-30", 100)]);
    expect(out.byCar.a).toEqual({ setAsideCents: 37_000, spentCents: 10_000, paidFromRevenueCents: 0, balanceCents: 27_000 });
    expect(out.byCar.b).toEqual({ setAsideCents: 9_000, spentCents: 0, paidFromRevenueCents: 0, balanceCents: 9_000 });
    expect(out.total).toEqual({ setAsideCents: 46_000, spentCents: 10_000, paidFromRevenueCents: 0, balanceCents: 36_000 });
  });

  test("a car's repair never draws on another car's reserve, and the balance stops at $0", () => {
    const out = build([cost("b", "2026-11-30", 500)]);
    expect(out.byCar.b).toEqual({ setAsideCents: 9_000, spentCents: 9_000, paidFromRevenueCents: 41_000, balanceCents: 0 });
    expect(out.byCar.a.balanceCents).toBe(37_000);
    expect(out.total.balanceCents).toBe(37_000);
  });

  test("overflow goes to Paid From Revenue", () => {
    const out = build([cost("a", "2026-11-10", 250)]);
    expect(out.byCar.a.spentCents).toBe(10_000);
    expect(out.byCar.a.paidFromRevenueCents).toBe(15_000);
    expect(out.byCar.a.balanceCents).toBe(27_000);
  });

  test("chronology: $200 spent before any reserve, then $300 set aside, leaves $300 and $200 Paid From Revenue", () => {
    const out = buildReserveBalance({
      since: "2026-11-01", through: "2026-11-30",
      segments: [{ from: "2026-11-01", through: "2026-11-30", reserveByCar: { a: 30_000 } }],
      costs: [cost("a", "2026-10-20", 200)],
    });
    expect(out.byCar.a).toEqual({ setAsideCents: 30_000, spentCents: 0, paidFromRevenueCents: 20_000, balanceCents: 30_000 });
  });

  test("costs are processed in date order, whatever order they arrive in", () => {
    const out = build([cost("a", "2026-11-20", 150), cost("a", "2026-11-05", 100)]);
    // Nov 5: $50 built up, so $50 covered and $50 from revenue. Nov 20: $200 built up less $50 spent = $150 covered.
    expect(out.byCar.a.spentCents).toBe(20_000);
    expect(out.byCar.a.paidFromRevenueCents).toBe(5_000);
    expect(out.byCar.a.setAsideCents - out.byCar.a.spentCents).toBe(out.byCar.a.balanceCents);
  });

  test("every expense category and reimbursements count except finance and purchase (Dolmar, Dec 9 2026)", () => {
    for (const category of ["maintenance", "repair", "tires", "towing", "cleaning", "registration", "insurance", "gps", "fuel", "parking", "tolls", "other", "reimbursement", null]) {
      expect(countsAgainstReserve({ category, service: false })).toBe(true);
    }
    expect([...RESERVE_EXCLUDED_CATEGORIES]).toEqual(["finance", "purchase", "onboarding"]);
    for (const category of ["finance", "purchase", " Purchase ", "onboarding"]) expect(countsAgainstReserve({ category, service: false })).toBe(false);
    expect(countsAgainstReserve({ category: "oil_change", service: true })).toBe(true);
    const out = build([cost("a", "2026-11-30", 80, "insurance"), cost("a", "2026-11-30", 60, "registration"), cost("a", "2026-11-30", 40, "tires"), cost("a", "2026-11-30", 18.18, "reimbursement"), cost("a", "2026-11-30", 50, "finance"), cost("a", "2026-11-30", 90, "purchase")]);
    expect(out.byCar.a.spentCents).toBe(19_818);
    expect(out.byCar.a.paidFromRevenueCents).toBe(0);
  });

  test("a car with no reserve and a future-dated cost", () => {
    const out = build([cost("z", "2026-11-12", 75), cost("a", "2026-12-25", 999)]);
    expect(out.byCar.z).toEqual({ setAsideCents: 0, spentCents: 0, paidFromRevenueCents: 7_500, balanceCents: 0 });
    expect(out.byCar.a.spentCents).toBe(0);
  });

  test("one car or the fleet, and unknown stays blank", () => {
    const out = build([cost("a", "2026-11-30", 100)]);
    expect(reserveFor(out, null)).toEqual(out.total);
    expect(reserveFor(out, "a")).toEqual(out.byCar.a);
    expect(reserveFor(out, "nope")?.balanceCents).toBe(0);
    expect(reserveFor({ ...out, known: false }, null)).toBeNull();
    expect(reserveCardDetail(out.total)).toBe("Spent $100 · $0 Paid From Revenue");
    expect(reserveRowTip(out.byCar.a)).toBe("Set aside $370 · Spent $100 · Paid From Revenue $0");
  });
});

describe("reserve balance on the Owner P&L view", () => {
  const NOW = new Date("2026-11-20T15:00:00Z");
  let n = 0;
  const V = (id: string): FixedCostVehicle => ({ id, year: 2015, make: "Toyota", model: "Camry", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null });
  const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({
    id: `i${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null,
    amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra,
  });
  const report = buildFixedCosts({ today: "2026-11-20", vehicles: [V("v1"), V("v2")], rentals: [], items: [I({ kind: "gps", scope: "default", amount: 20 })] });
  const basis = { since: "2026-11-01", cars: report.cars, spareMonthly: report.totals.spareMonthly };
  const pay = (id: string, vehicleId: string, amount: string, paidDate: string) => ({ id, vehicleId, driverId: "d1", rentalId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null });
  const directory = (over: Partial<PnlDir> = {}): PnlDir => ({
    // Both cars clear the goal for Nov 1 to 20, so each sets aside the full prorated reserve.
    payments: [pay("p1", "v1", "3000.00", "2026-11-05"), pay("p2", "v2", "3000.00", "2026-11-06")] as PnlDir["payments"],
    rentals: [], expenses: [], maintenance: [], refunds: [], people: [], purchases: [],
    vehicles: [{ id: "v1", year: 2019, make: "Toyota", model: "Camry", licensePlate: "AAA111" }, { id: "v2", year: 2020, make: "Honda", model: "Civic", licensePlate: "BBB222" }],
    ...over,
  });
  const view = (over: Partial<PnlDir> = {}, preset: PnlPreset = "this_month", filter: { vehicleId?: string } = {}) => {
    const range = resolvePnlRange({ preset, now: NOW })!;
    return buildOwnerPnlView({ directory: directory(over), charges: [], feeTxns: [], range: { preset, ...range }, filter, today: "2026-11-20", revenueKnown: true, allTimeRevenueKnown: true, fixed: basis })!;
  };

  test("set-aside is the Fixed Costs all-time reserve, per car", () => {
    const v = view();
    const rb = v.reserveBalance!;
    expect(rb.known).toBe(true);
    expect(rb.total.setAsideCents).toBe(v.fixed!.allTime.reserveCents);
    expect(rb.total.setAsideCents).toBeGreaterThan(0);
    expect(rb.byCar.v1.setAsideCents + rb.byCar.v2.setAsideCents).toBe(rb.total.setAsideCents);
    expect(rb.total.balanceCents).toBe(rb.total.setAsideCents);
  });

  test("a linked service record and its expense count once", () => {
    const v = view({
      maintenance: [{ id: "m1", vehicleId: "v1", category: "oil_change", companyShare: "40.00", totalCost: "40.00", performedOn: "2026-11-18", completedAt: null, createdAt: null }],
      expenses: [{ id: "e1", vehicleId: "v1", category: "maintenance", amount: "40.00", incurredOn: "2026-11-18", maintenanceRecordId: "m1" }],
    });
    const car = v.reserveBalance!.byCar.v1;
    expect(car.spentCents + car.paidFromRevenueCents).toBe(4_000);
  });

  test("a service record with no expense counts its company share, or the total when the share is blank", () => {
    const v = view({
      maintenance: [
        { id: "m1", vehicleId: "v1", category: "brakes", companyShare: "25.00", totalCost: "60.00", performedOn: "2026-11-18", completedAt: null, createdAt: null },
        { id: "m2", vehicleId: "v2", category: "oil_change", companyShare: null, totalCost: "30.00", performedOn: "2026-11-18", completedAt: null, createdAt: null },
      ],
    });
    const rb = v.reserveBalance!;
    expect(rb.byCar.v1.spentCents + rb.byCar.v1.paidFromRevenueCents).toBe(2_500);
    expect(rb.byCar.v2.spentCents + rb.byCar.v2.paidFromRevenueCents).toBe(3_000);
  });

  test("every expense category but finance and purchase, and renter reimbursements, come out of the reserve (Dolmar, Dec 9 2026)", () => {
    const rows = ["registration", "insurance", "gps", "fuel", "parking", "tolls", "finance", "purchase", "other", "reimbursement"].map((category, i) => (
      { id: `x${i}`, vehicleId: "v1", category, amount: "10.00", incurredOn: "2026-11-18", maintenanceRecordId: null }
    ));
    const v = view({
      expenses: [...rows, { id: "t1", vehicleId: "v1", category: "tires", amount: "15.00", incurredOn: "2026-11-18", maintenanceRecordId: null }],
      reimbursements: [{ id: "r1", vehicle_id: "v2", amount: "18.18", paid_on: "2026-11-19" }],
    } as Partial<PnlDir>);
    const rb = v.reserveBalance!;
    // $115 less the $10 GPS row (Fixed Costs already charge it on a fleet car, so the P&L drops it) and the $10 finance and $10 purchase rows.
    expect(rb.byCar.v1.spentCents + rb.byCar.v1.paidFromRevenueCents).toBe(8_500);
    expect(rb.byCar.v2.spentCents + rb.byCar.v2.paidFromRevenueCents).toBe(1_818);
    // The By Vehicle Expenses lines still add up to the cell, reimbursement included.
    const v2 = v.cars.find((car) => car.id === "v2")!;
    expect(v2.expenseCents).toBe(1_818);
    expect(v2.expenseParts).toEqual([{ category: "reimbursement", label: "Reimbursement", cents: 1_818 }]);
  });

  test("all-time: the period and the vehicle filter do not change it, and Net is untouched", () => {
    const expenses = [{ id: "e1", vehicleId: "v1", category: "repair", amount: "20.00", incurredOn: "2026-11-18", maintenanceRecordId: null }];
    const a = view({ expenses }, "this_month");
    const b = view({ expenses }, "last_month");
    const c = view({ expenses }, "this_month", { vehicleId: "v2" });
    expect(b.reserveBalance).toEqual(a.reserveBalance);
    expect(c.reserveBalance).toEqual(a.reserveBalance);
    expect(a.cars.find((car) => car.id === "v1")?.reserveBalanceCents).toBe(a.reserveBalance!.byCar.v1.balanceCents);
    expect(a.cars.find((car) => car.id === "v1")?.reserve).toEqual(a.reserveBalance!.byCar.v1);
  });

  test("no Fixed Costs, no reserve block; unknown all-time revenue leaves it blank", () => {
    const range = resolvePnlRange({ preset: "this_month", now: NOW })!;
    const base = { directory: directory(), charges: [], feeTxns: [], range: { preset: "this_month" as const, ...range }, filter: {}, today: "2026-11-20", revenueKnown: true };
    expect(buildOwnerPnlView({ ...base, allTimeRevenueKnown: true, fixed: null })!.reserveBalance).toBeNull();
    const unknown = buildOwnerPnlView({ ...base, allTimeRevenueKnown: false, fixed: basis })!;
    expect(unknown.reserveBalance!.known).toBe(false);
    expect(unknown.cars.every((car) => car.reserveBalanceCents === undefined)).toBe(true);
    // A shorter period still knows the reserve when the charges cover every day since Fixed Costs began.
    const covered = buildOwnerPnlView({ ...base, allTimeRevenueKnown: false, reserveRevenueKnown: true, fixed: basis })!;
    const full = buildOwnerPnlView({ ...base, allTimeRevenueKnown: true, fixed: basis })!;
    expect(covered.reserveBalance).toEqual(full.reserveBalance);
    expect(covered.current.netCents).toBe(unknown.current.netCents);
  });
});

describe("Reserve in the Actual Net tooltip and the Reserve column", () => {
  const render = (reserve: Parameters<typeof EarningsHubView>[0]["reserve"]) => renderToStaticMarkup(
    <EarningsHubView
      hub={null} loading={false} problem={null} incomplete={false} year={2026} month={null} day="2026-12-07"
      onBar={() => {}} outlook={null} outlookFailed={false}
      kpis={{ revenueCents: 100_000, expensesCents: 20_000, profitCents: 80_000, refundsCents: 0 }} kpisLoading={false}
      reserve={reserve} onHistory={() => {}}
    />,
  );

  test("there is no Reserves card (Dec 8 2026); the balance is said in the Actual Net (So Far) tooltip", () => {
    const row = { setAsideCents: 70_000, spentCents: 16_818, paidFromRevenueCents: 125_750, balanceCents: 53_182 };
    const html = render({ since: "2026-11-01", row });
    expect(html).not.toContain("earnings-kpi-reserves");
    expect(html).not.toContain(">Reserves<");
    // Dec 9 2026: the (?) is one short line; the balance is in the By Vehicle Reserve column.
    expect(actualNetHelp("selected year", null, null, { since: "2026-11-01", row })).toBe("Revenue minus expenses so far. Reserve not included.");
    expect(html).not.toContain("Paid From Revenue");
    expect(html).toContain("grid grid-cols-2 gap-2 @[640px]:grid-cols-5");
    expect(html.indexOf("earnings-kpi-profit")).toBeLessThan(html.indexOf('earnings-kpi-projected"'));
  });

  test("no reserve data (not the Owner P&L with Fixed Costs): the same five cards", () => {
    const html = render(null);
    expect(html).not.toContain("earnings-kpi-reserves");
    expect(html).toContain("@[640px]:grid-cols-5");
  });

  test("By Vehicle has a sortable Reserve column with the per-row tip and the all-time note", () => {
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('<SortHead label="Reserve" help={RESERVE_COLUMN_HELP}');
    expect(panel).toContain('toggleSort("reserveBalanceCents")');
    expect(panel).toContain("reserveRowTip(row.reserve, money)");
    // The footnote is gone (Dolmar, Dec 8 2026); the column (?) tooltip says it.
    expect(panel).not.toContain("pnl-reserve-note");
    expect(RESERVE_COLUMN_HELP).toBe("This car's all-time reserve balance.");
  });
});
