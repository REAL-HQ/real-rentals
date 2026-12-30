/**
 * Earnings > By Vehicle: a one-time car expense goes to the booking it is tied to (rental_id), else to the
 * booking that had the car on its day. Recurring expenses keep the days-rented share, and the booking rows
 * still add back to the car. Run: bun test scripts/expense-on-booking.test.ts
 */
import { describe, expect, test } from "bun:test";
import { buildOwnerPnlView, resolvePnlRange, type PnlCarRow } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { earningsMetrics, type MetricParts } from "../src/lib/earnings-metrics";
import { rowVehicleId, splitBookingRows } from "../src/lib/earnings-booking-rows";
import { withoutVehiclePurchaseExpenses } from "../src/lib/earnings-operating";

const TODAY = "2026-12-30";
const people = [
  { driverId: "d1", name: "Lisette Prev" },
  { driverId: "d2", name: "Shelbi Next" },
];
const rental = (id: string, vehicleId: string, driverId: string, startDate: string) => ({
  id, vehicleId, customerId: null, subscriptionId: null, driverId, applicationId: `app-${driverId}`, status: "active", startDate, endDate: null, weeklyRate: 350,
});
const expense = (id: string, category: string, amount: string, incurredOn: string, extra: Record<string, unknown> = {}) => ({
  id, vehicleId: "vA", category, amount, incurredOn, maintenanceRecordId: null, rentalId: null, isRecurring: false, ...extra,
});

// Lisette had vA from Nov 25 and swapped to vB on Dec 23; Shelbi started on vA on Dec 29.
const base: OwnerPnlDirectory = {
  payments: [] as OwnerPnlDirectory["payments"],
  rentals: [rental("r1", "vB", "d1", "2026-11-25"), rental("r2", "vA", "d2", "2026-12-29")] as OwnerPnlDirectory["rentals"],
  swaps: [{ rentalId: "r1", fromVehicleId: "vA", toVehicleId: "vB", completedAt: "2026-12-23T15:00:00Z" }],
  expenses: [], maintenance: [], refunds: [], people, purchases: [],
  vehicles: ["vA", "vB"].map((id, i) => ({ id, year: 2015, make: "Ford", model: "Fusion", licensePlate: `PL${id}`, vin: `1FADP3F2XDL00000${i}` })),
};
const range = resolvePnlRange({ preset: "this_month", now: new Date("2026-12-30T20:00:00Z") })!;

function rowsFor(expenses: unknown[]) {
  const view = withoutVehiclePurchaseExpenses(buildOwnerPnlView({ directory: { ...base, expenses: expenses as OwnerPnlDirectory["expenses"] }, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!);
  const car = view.cars.find((row) => row.id === "vA")!;
  const parts: MetricParts = { collectedCents: car.revenueCents, refundsCents: car.refundsCents ?? 0, vehicleExpenseCents: car.expenseCents, fixedCents: car.fixedCents ?? 0, companyCents: 0, feesCents: car.feesCents ?? 0, upcomingCents: 0, overdueCents: 0, remainingFixedCents: 0, reimbursableCents: 0 };
  const split = splitBookingRows([{ ...car, parts, metrics: earningsMetrics(parts) } as PnlCarRow & { parts: MetricParts; metrics: ReturnType<typeof earningsMetrics> }]);
  const of = (rentalId: string) => split.find((row) => rowVehicleId(row) === "vA" && row.bookingRentalId === rentalId)!;
  return { car, split, lisette: of("r1"), shelbi: of("r2") };
}

describe("one-time expenses on split booking rows", () => {
  test("a tow during the previous renter's time goes to her Returned row, not the new renter", () => {
    const { car, split, lisette, shelbi } = rowsFor([expense("e1", "towing", "270.25", "2026-12-14")]);
    expect(car.bookings?.length).toBe(2);
    expect(lisette.metrics.vehicleExpenseCents).toBe(27_025);
    expect(shelbi.metrics.vehicleExpenseCents).toBe(0);
    expect(split.reduce((a, r) => a + r.metrics.vehicleExpenseCents, 0)).toBe(car.expenseCents);
    expect(split.reduce((a, r) => a + r.metrics.actualNetCents, 0)).toBe(earningsMetrics({ collectedCents: car.revenueCents, refundsCents: car.refundsCents ?? 0, vehicleExpenseCents: car.expenseCents, fixedCents: car.fixedCents ?? 0, companyCents: 0, feesCents: car.feesCents ?? 0, upcomingCents: 0, overdueCents: 0, remainingFixedCents: 0, reimbursableCents: 0 }).actualNetCents);
    expect(lisette.expenseParts).toEqual([{ category: "towing", label: expect.any(String), cents: 27_025 }]);
  });

  test("an expense tied to a rental goes to that booking even when dated on another booking's day", () => {
    const { lisette, shelbi } = rowsFor([expense("e2", "repair", "100.00", "2026-12-14", { rentalId: "r2" })]);
    expect(shelbi.metrics.vehicleExpenseCents).toBe(10_000);
    expect(lisette.metrics.vehicleExpenseCents).toBe(0);
  });

  test("an expense dated on the new renter's day goes to the new renter", () => {
    const { lisette, shelbi } = rowsFor([expense("e3", "cleaning", "60.00", "2026-12-30")]);
    expect(shelbi.metrics.vehicleExpenseCents).toBe(6_000);
    expect(lisette.metrics.vehicleExpenseCents).toBe(0);
  });

  test("a recurring expense keeps the days-rented share", () => {
    const { car, lisette, shelbi } = rowsFor([expense("e4", "subscription", "240.00", "2026-12-14", { isRecurring: true })]);
    const days = car.bookings!.map((b) => b.daysRented);
    const total = days[0]! + days[1]!;
    expect(lisette.metrics.vehicleExpenseCents + shelbi.metrics.vehicleExpenseCents).toBe(24_000);
    expect(lisette.metrics.vehicleExpenseCents).toBeGreaterThan(shelbi.metrics.vehicleExpenseCents);
    expect(Math.abs(lisette.metrics.vehicleExpenseCents - Math.round((24_000 * days[0]!) / total))).toBeLessThanOrEqual(1);
  });

  test("an expense on a day nobody had the car keeps the days-rented share", () => {
    const { car, lisette, shelbi } = rowsFor([expense("e5", "repair", "120.00", "2026-12-26")]);
    const days = car.bookings!.map((b) => b.daysRented);
    expect(lisette.metrics.vehicleExpenseCents + shelbi.metrics.vehicleExpenseCents).toBe(12_000);
    expect(shelbi.metrics.vehicleExpenseCents).toBeGreaterThan(0);
    expect(days.length).toBe(2);
  });

  test("mixed: owned one-time expenses plus a recurring one, rows add back to the car", () => {
    const { car, split, lisette, shelbi } = rowsFor([
      expense("e1", "towing", "270.25", "2026-12-14"),
      expense("e3", "cleaning", "60.00", "2026-12-30"),
      expense("e4", "subscription", "240.00", "2026-12-14", { isRecurring: true }),
    ]);
    expect(car.expenseCents).toBe(57_025);
    expect(split.reduce((a, r) => a + r.metrics.vehicleExpenseCents, 0)).toBe(57_025);
    expect(lisette.metrics.vehicleExpenseCents).toBeGreaterThanOrEqual(27_025);
    expect(shelbi.metrics.vehicleExpenseCents).toBeGreaterThanOrEqual(6_000);
    for (const row of split) expect((row.expenseParts ?? []).reduce((a, p) => a + p.cents, 0)).toBe(row.metrics.vehicleExpenseCents);
  });
});
