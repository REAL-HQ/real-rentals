/**
 * Earnings > By Vehicle: a rental-scoped Renter Policy is charged to that rental's own booking row;
 * car-level fixed costs keep the days-rented share, and the rows still add back to the car.
 * Also: Expenses > Fixed > Vehicles reads the booking weekly rate, and a ledger bill label does not
 * repeat its provider. Run: bun test scripts/renter-policy-rows.test.ts
 */
import { describe, expect, test } from "bun:test";
import { splitBookingRows } from "../src/lib/earnings-booking-rows";
import { earningsMetrics, type MetricParts } from "../src/lib/earnings-metrics";
import { periodFixedCosts } from "../src/lib/fixed-cost-period";
import { monthlyFixedCash } from "../src/lib/monthly-fixed-cash";
import { buildFixedCosts } from "../src/lib/fixed-costs";

function booking(rentalId: string, name: string, daysRented: number, extra: Record<string, unknown> = {}) {
  return {
    rentalId,
    renter: { name, applicationId: null, rentalId, tenure: "", previousCount: 0, previousNames: [] },
    revenueCents: 0,
    daysRented,
    bookedDays: daysRented,
    weeklyRate: 350,
    weeklyRateSource: "rental",
    weeklyRateCount: 1,
    waiverWeekly: null,
    firstRentedDayInRange: null,
    periodSwap: null,
    current: false,
    ...extra,
  };
}

function carRow(bookings: any[], fixedParts: { gpsCents: number; commercialCents: number; renterCents: number; reserveCents: number }) {
  const fixedCents = fixedParts.gpsCents + fixedParts.commercialCents + fixedParts.renterCents;
  const parts: MetricParts = { collectedCents: 100_000, refundsCents: 0, vehicleExpenseCents: 0, fixedCents, companyCents: 0, feesCents: 0, upcomingCents: 0, overdueCents: 0, remainingFixedCents: 0, reimbursableCents: 0 };
  return { id: "car1", label: "Car", bookings, fixedParts, fixedCents, parts, metrics: earningsMetrics(parts) } as any;
}

describe("renter policy on its own booking row", () => {
  test("ED40NC: Lisette keeps her own policy, Shelbi's policy goes to Shelbi only", () => {
    const row = carRow([
      booking("lisette", "Lisette", 22, { renterPolicyCents: 24_497 }),
      booking("shelbi", "Shelbi", 1, { renterPolicyCents: 5_219, current: true }),
    ], { gpsCents: 1_395, commercialCents: 8_129, renterCents: 29_716, reserveCents: 0 });
    const rows = splitBookingRows([row]);
    const lisette = rows.find((r: any) => r.periodRenter?.name === "Lisette")!;
    const shelbi = rows.find((r: any) => r.periodRenter?.name === "Shelbi")!;
    expect(lisette.fixedParts!.renterCents).toBe(24_497);
    expect(shelbi.fixedParts!.renterCents).toBe(5_219);
    expect(lisette.metrics.fixedCents).toBe(33_607);
    expect(shelbi.metrics.fixedCents).toBe(5_633);
    expect(rows.reduce((a: number, r: any) => a + r.metrics.fixedCents, 0)).toBe(39_240);
    expect(rows.reduce((a: number, r: any) => a + r.metrics.actualNetCents, 0)).toBe(row.metrics.actualNetCents);
  });

  test("SIVZ89: a not-yet-started booking (0 days) still carries its own policy days on the car", () => {
    const row = carRow([
      booking("kameron", "Kameron", 8),
      booking("nicole", "Nicole", 0, { renterPolicyCents: 1_199, current: true }),
    ].map((b) => (b.rentalId === "kameron" ? { ...b, renterPolicyCents: 5_219 } : b)), { gpsCents: 1_395, commercialCents: 8_133, renterCents: 6_418, reserveCents: 0 });
    const rows = splitBookingRows([row]);
    const kameron = rows.find((r: any) => r.periodRenter?.name === "Kameron")!;
    const nicole = rows.find((r: any) => r.periodRenter?.name === "Nicole")!;
    expect(kameron.metrics.fixedCents).toBe(14_747);
    expect(nicole.metrics.fixedCents).toBe(1_199);
    expect(kameron.metrics.fixedCents + nicole.metrics.fixedCents).toBe(15_946);
  });

  test("without per-rental amounts the old days-rented share stays", () => {
    const row = carRow([booking("a", "A", 22), booking("b", "B", 1, { current: true })], { gpsCents: 0, commercialCents: 0, renterCents: 2_300, reserveCents: 0 });
    const rows = splitBookingRows([row]);
    expect(rows.map((r: any) => r.fixedParts!.renterCents)).toEqual([2_200, 100]);
  });
});

describe("periodFixedCosts by rental", () => {
  test("each rental's policy is listed on the car it was on, and the rentals add up to the car", () => {
    const vehicles = [{ id: "v1", license_plate: "AAA111", status: "rented", created_at: "2026-10-01T00:00:00Z" }] as any;
    const out = periodFixedCosts({
      month: "2026-12", from: "2026-12-01", through: "2026-12-31", vehicles,
      cars: [{ vehicleId: "v1", gps: null, status: "rented", createdAt: "2026-10-01" }],
      fleetMonthly: 0, fleetNotes: null,
      renterPolicies: [{ rentalId: "old", monthly: 310 }, { rentalId: "new", monthly: 620 }],
      rentals: [
        { id: "old", vehicleId: "v1", startDate: "2026-11-01", endDate: "2026-12-10", status: "completed" },
        { id: "new", vehicleId: "v1", startDate: "2026-12-21", endDate: null, status: "active" },
      ],
      swaps: [], spareMonthly: 0,
    });
    const mine = out.byCarRental.v1!;
    expect(mine.old).toBeCloseTo(100, 2);
    expect(mine.new).toBeCloseTo(220, 2);
    expect(Math.round(((mine.old ?? 0) + (mine.new ?? 0)) * 100)).toBe(Math.round(out.byCar.v1!.renter * 100));
  });
});

describe("ledger bill label", () => {
  test("provider is not repeated when the label already starts with it", () => {
    const rows = [
      { kind: "insurance", scope: "fleet", provider: "Roamly", label: "Roamly Fleet Policy", monthly: 748.5, nextDueOn: "2026-12-01", active: true },
      { kind: "insurance", scope: "rental", provider: "Bristol West", label: "Renter Policy", monthly: 100, nextDueOn: "2026-12-30", active: true },
    ] as any;
    const bills = monthlyFixedCash({ rows, totals: { grandMonthly: 848.5 } as any }).bills.map((b) => b.label);
    expect(bills).toContain("Fleet Insurance");
    expect(bills).toContain("Renters Insurance");
    expect(bills.join(" | ")).not.toMatch(/Roamly|Bristol West/);
    const keys = monthlyFixedCash({ rows, totals: { grandMonthly: 848.5 } as any }).bills.map((b) => b.key);
    expect(keys).toContain("insurance:roamly fleet policy");
    expect(keys).toContain("insurance:bristol west renter policy");
    expect(bills).not.toContain("Roamly Roamly Fleet Policy");
  });
});

describe("Fixed > Vehicles weekly rate", () => {
  test("uses the active booking's weekly rate and its waiver, not the car's listed rate", () => {
    const report = buildFixedCosts({
      today: "2026-12-29",
      vehicles: [{ id: "v1", year: 2015, make: "Ford", model: "Fusion", license_plate: "ED40NC", vin: "X", status: "rented", archived_at: null, weekly_rate: 350, monthly_rate: 1400, created_at: "2026-10-01T00:00:00Z" }] as any,
      rentals: [{ id: "r2", vehicle_id: "v1", status: "active", renter: "Shelbi", weekly_rate: 485, application_id: "a2" }],
      items: [],
      waivers: [{ rentalId: "r2", applicationId: "a2", accepted: true, weeklyFee: 35, signedAt: "2026-12-29T00:00:00Z" }],
    });
    const car = report.cars.find((c) => c.vehicleId === "v1")!;
    expect(car.weeklyRate).toBe(485);
    expect(car.waiverWeekly).toBe(35);
    expect(car.expectedRevenue).toBe(1400);
  });
});
