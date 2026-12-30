/**
 * Earnings > By Vehicle: one row per booking when a car had two or more bookings in the period
 * (Dolmar, Dec 29 2026). Run: bun test scripts/earnings-booking-rows.test.ts
 */
import { describe, expect, test } from "bun:test";
import { periodBookingsByCar } from "../src/lib/by-vehicle-renter";
import { buildOwnerPnlView, resolvePnlRange, type PnlCarRow } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { earningsMetrics, type MetricParts } from "../src/lib/earnings-metrics";
import { rowVehicleId, shareCents, splitBookingRows } from "../src/lib/earnings-booking-rows";
import { partialMonthGoalReason } from "../src/lib/partial-month-goal";

const TODAY = "2026-12-29";
const people = [
  { driverId: "d1", name: "Lisette Swap" },
  { driverId: "d2", name: "Shelbi New" },
  { driverId: "d3", name: "Kameron Swap" },
  { driverId: "d4", name: "Nicole Future" },
];
const rental = (id: string, vehicleId: string, driverId: string, status: string, startDate: string, weeklyRate: number) => ({
  id, vehicleId, customerId: null, subscriptionId: null, driverId, applicationId: `app-${driverId}`, status, startDate, endDate: null, weeklyRate,
});
const pay = (id: string, vehicleId: string, rentalId: string, driverId: string, amount: string, paidDate: string) => ({
  id, vehicleId, rentalId, driverId, type: "rent", status: "paid", paymentMethod: "zelle", amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null,
});

// Lisette had vA and swapped to vB on Dec 23; Shelbi starts on vA today. Kameron had vC and swapped
// to vD on Dec 20; Nicole starts on vC tomorrow and has already paid her first week.
const directory: OwnerPnlDirectory = {
  payments: [
    pay("p1", "vA", "r1", "d1", "350.00", "2026-12-02"),
    pay("p2", "vA", "r1", "d1", "350.00", "2026-12-09"),
    pay("p3", "vB", "r1", "d1", "350.00", "2026-12-23"),
    pay("p4", "vA", "r2", "d2", "485.00", "2026-12-29"),
    pay("p5", "vC", "r3", "d3", "400.00", "2026-12-06"),
    pay("p6", "vD", "r3", "d3", "400.00", "2026-12-20"),
    pay("p7", "vC", "r4", "d4", "385.00", "2026-12-28"),
  ] as OwnerPnlDirectory["payments"],
  rentals: [
    rental("r1", "vB", "d1", "active", "2026-11-25", 350),
    rental("r2", "vA", "d2", "active", "2026-12-29", 485),
    rental("r3", "vD", "d3", "active", "2026-11-29", 400),
    rental("r4", "vC", "d4", "active", "2026-12-30", 385),
  ] as OwnerPnlDirectory["rentals"],
  swaps: [
    { rentalId: "r1", fromVehicleId: "vA", toVehicleId: "vB", completedAt: "2026-12-23T15:00:00Z" },
    { rentalId: "r3", fromVehicleId: "vC", toVehicleId: "vD", completedAt: "2026-12-20T15:00:00Z" },
  ],
  expenses: [], maintenance: [], refunds: [], people, purchases: [],
  vehicles: ["vA", "vB", "vC", "vD"].map((id, i) => ({ id, year: 2015 + i, make: "Ford", model: "Fusion", licensePlate: `PL${id}`, vin: `1FADP3F2XDL00000${i}` })),
};
const range = resolvePnlRange({ preset: "this_month", now: new Date("2026-12-29T20:00:00Z") })!;
const view = buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!;
const car = (id: string) => view.cars.find((row) => row.id === id)!;

/** The panel's car row: the car's own parts and metrics, as OwnerPnlPanel builds them. */
function asStatementRow(row: PnlCarRow, extra: Partial<MetricParts> = {}) {
  const parts: MetricParts = {
    collectedCents: row.revenueCents, refundsCents: row.refundsCents ?? 0, vehicleExpenseCents: row.expenseCents,
    fixedCents: row.fixedCents ?? 0, companyCents: 0, feesCents: row.feesCents ?? 0,
    upcomingCents: 0, overdueCents: 0, remainingFixedCents: 0, reimbursableCents: 0, ...extra,
  };
  return { ...row, parts, metrics: earningsMetrics(parts) };
}

describe("periodBookingsByCar", () => {
  test("a swap-out renter keeps their booking on the car and the next renter gets their own", () => {
    const map = periodBookingsByCar(directory, "2026-12-01", "2026-12-31", TODAY);
    expect(map.get("vA")!.map((b) => b.name)).toEqual(["Lisette Swap", "Shelbi New"]);
    expect(map.get("vB")!.map((b) => b.name)).toEqual(["Lisette Swap"]);
  });
  test("a booking that starts after today is not dropped", () => {
    const map = periodBookingsByCar(directory, "2026-12-01", "2026-12-31", TODAY);
    const nicole = map.get("vC")!.find((b) => b.rentalId === "r4")!;
    expect(nicole).toMatchObject({ name: "Nicole Future", from: "2026-12-30", active: true });
    expect(map.get("vC")!.map((b) => b.name)).toEqual(["Kameron Swap", "Nicole Future"]);
  });
});

describe("splitBookingRows", () => {
  test("swap-out then new renter: the returned row keeps the car id and badge, the new booking gets its own row", () => {
    const vA = car("vA");
    expect(vA.bookings?.map((b) => b.renter.name)).toEqual(["Lisette Swap", "Shelbi New"]);
    const rows = splitBookingRows([asStatementRow(vA)]);
    expect(rows).toHaveLength(2);
    const lisette = rows.find((r) => r.periodRenter?.name === "Lisette Swap")!;
    const shelbi = rows.find((r) => r.periodRenter?.name === "Shelbi New")!;
    expect(lisette.id).toBe("vA");
    expect(lisette.periodSwap?.role).toBe("out");
    expect(lisette.revenueCents).toBe(70_000);
    expect(shelbi.id).not.toBe("vA");
    expect(rowVehicleId(shelbi)).toBe("vA");
    expect(shelbi.periodSwap).toBeNull();
    expect(shelbi.revenueCents).toBe(48_500);
    expect(shelbi.weeklyRate).toBe(485);
  });

  test("a future-start booking that already paid gets its own row with its payment", () => {
    const vC = car("vC");
    const rows = splitBookingRows([asStatementRow(vC)]);
    const kameron = rows.find((r) => r.periodRenter?.name === "Kameron Swap")!;
    const nicole = rows.find((r) => r.periodRenter?.name === "Nicole Future")!;
    expect(kameron.id).toBe("vC");
    expect(kameron.revenueCents).toBe(40_000);
    expect(nicole.revenueCents).toBe(38_500);
    expect(nicole.daysRented).toBe(0);
    expect(nicole.periodSwap).toBeNull();
    expect(nicole.weeklyRate).toBe(385);
  });

  test("booking rows add back to the car row in every money field", () => {
    const base = car("vA");
    const withCosts = { ...base, fixedCents: 12_345, fixedParts: { gpsCents: 2_001, commercialCents: 4_003, renterCents: 6_341, reserveCents: 0 }, expenseCents: 9_999, expenseParts: [{ category: "repair", label: "Repairs", cents: 9_999 }] };
    const statementRow = asStatementRow(withCosts, { upcomingCents: 48_500, overdueCents: 5_000, feesCents: 777, refundsCents: 1_001 });
    const rows = splitBookingRows([statementRow]);
    const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + pick(r), 0);
    for (const key of Object.keys(statementRow.parts) as (keyof MetricParts)[]) {
      expect(sum((r) => r.parts[key])).toBe(statementRow.parts[key]);
    }
    expect(sum((r) => r.metrics.actualNetCents)).toBe(statementRow.metrics.actualNetCents);
    expect(sum((r) => r.metrics.projectedNetCents)).toBe(statementRow.metrics.projectedNetCents);
    expect(sum((r) => r.fixedParts!.gpsCents + r.fixedParts!.commercialCents + r.fixedParts!.renterCents)).toBe(12_345);
    // What is still owed and still ahead stays with the booking holding the car now.
    expect(rows.find((r) => r.periodRenter?.name === "Shelbi New")!.parts.upcomingCents).toBe(48_500);
  });

  test("one booking passes through as the car row, and shareCents never loses a cent", () => {
    const rows = splitBookingRows([asStatementRow(car("vB"))]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("vB");
    expect(shareCents(1001, [1, 1, 1], 0).reduce((a, b) => a + b, 0)).toBe(1001);
    expect(shareCents(-500, [0, 0], 1)).toEqual([0, -500]);
  });
});


describe("booking rows build every field the way a one-booking car row does (Dolmar, Dec 29 2026)", () => {
  // Live shape: the swap row holds the new car's rate, vehicles.weekly_rate the old car's listed rate.
  const priced: OwnerPnlDirectory = {
    ...directory,
    swaps: [
      { rentalId: "r1", fromVehicleId: "vA", toVehicleId: "vB", completedAt: "2026-12-23T15:00:00Z", weeklyRate: "350.00" },
      { rentalId: "r3", fromVehicleId: "vC", toVehicleId: "vD", completedAt: "2026-12-20T15:00:00Z", weeklyRate: "400.00" },
    ],
    vehicles: directory.vehicles!.map((vehicle) => ({ ...vehicle, weeklyRate: vehicle.id === "vD" ? "400" : "350" })),
  };
  const build = (dir: OwnerPnlDirectory) => buildOwnerPnlView({ directory: dir, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!;
  const split = splitBookingRows(build(priced).cars.map((row) => asStatementRow(row)));
  const rowOf = (vehicleId: string, rentalId: string) => split.find((row) => rowVehicleId(row) === vehicleId && row.bookingRentalId === rentalId)!;

  test("a Returned row shows the rate on that car, not the rental's rate after the swap", () => {
    expect(rowOf("vC", "r3").weeklyRate).toBe(350);
    expect(rowOf("vC", "r3").periodSwap?.role).toBe("out");
    expect(build(priced).cars.find((row) => row.id === "vD")!.weeklyRate).toBe(400);
    expect(rowOf("vA", "r1").weeklyRate).toBe(350);
  });

  test("a booking that starts after today has a duration and a Starts line", () => {
    const nicole = rowOf("vC", "r4");
    expect(nicole.periodRenter?.tenure).toBe("0 days");
    expect(nicole.firstRentedDayInRange).toBe("2026-12-30");
    const reason = partialMonthGoalReason({ period: { kind: "month", from: "2026-12-01", end: "2026-12-31" }, firstRentedDay: nicole.firstRentedDayInRange, netCents: 0, goalCents: 100, today: TODAY });
    expect(reason?.cellText).toBe("Starts Dec 30");
    const shelbi = rowOf("vA", "r2");
    expect(shelbi.periodRenter?.tenure).toBe("0 days");
    expect(partialMonthGoalReason({ period: { kind: "month", from: "2026-12-01", end: "2026-12-31" }, firstRentedDay: shelbi.firstRentedDayInRange, netCents: 0, goalCents: 100, today: TODAY })?.cellText).toBe("Started Dec 29");
  });

  test("a booking row matches the row the same booking gets when it is alone on the car", () => {
    for (const [vehicleId, rentalId, other] of [["vA", "r2", "r1"], ["vC", "r4", "r3"]] as const) {
      const alone = build({ ...priced, rentals: priced.rentals.filter((r) => r.id !== other), payments: priced.payments.filter((p) => p.rentalId !== other), swaps: priced.swaps!.filter((s) => s.rentalId !== other) }).cars.find((row) => row.id === vehicleId)!;
      const row = rowOf(vehicleId, rentalId);
      expect(row.periodRenter?.name).toBe(alone.periodRenter?.name);
      expect(row.periodRenter?.tenure).toBe(alone.periodRenter?.tenure);
      expect(row.weeklyRate).toBe(alone.weeklyRate);
      expect(row.weeklyRateSource).toBe(alone.weeklyRateSource);
      expect(row.waiverWeekly ?? null).toEqual(alone.waiverWeekly ?? null);
      expect(row.firstRentedDayInRange).toBe(alone.firstRentedDayInRange);
    }
  });
});
