import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { buildRevenueForecast, revenueForecastToCsv, type ForecastRental, type ForecastVehicle } from "../src/lib/revenue-forecast";

const TODAY = "2026-10-21";

function rental(over: Partial<ForecastRental> = {}): ForecastRental {
  return {
    id: "rental-1",
    vehicleId: "v-civic",
    status: "active",
    weeklyRate: 100,
    nextPaymentDue: "2026-10-21",
    endDate: null,
    ...over,
  };
}

function vehicle(over: Partial<ForecastVehicle> = {}): ForecastVehicle {
  return {
    id: "v-civic",
    label: "Unit 7 · 2020 Honda Civic",
    status: "rented",
    weeklyRate: 100,
    archived: false,
    ...over,
  };
}

it("stops a rental after its end date inside the four week window", () => {
  const report = buildRevenueForecast({
    today: TODAY,
    rentals: [
      rental({ id: "ending", vehicleId: "v-civic", weeklyRate: 100, endDate: "2026-10-28" }),
      rental({ id: "open", vehicleId: "v-open", weeklyRate: 40, endDate: null }),
    ],
    vehicles: [
      vehicle({ label: 'Civic, "Ada"' }),
      vehicle({ id: "v-open", label: "Unit 8 · 2019 Toyota Camry", status: "rented", weeklyRate: 40 }),
      vehicle({ id: "v-idle", label: "Lot North", status: "available", weeklyRate: 80 }),
      vehicle({ id: "v-shop", label: "Unit 3 · Truck", status: "maintenance", weeklyRate: 50 }),
      vehicle({ id: "v-blank", label: "Unit 4 · Van", status: "available", weeklyRate: null }),
      vehicle({ id: "v-gone", label: "Sold", status: "archived", weeklyRate: 999, archived: true }),
    ],
  });
  expect(report).not.toBeNull();
  expect(report!.weeks.map((week) => [week.from, week.through, week.cents])).toEqual([
    // Sunday-to-Saturday weeks (money-rules.ts).
    ["2026-10-18", "2026-10-24", 14000],
    ["2026-10-25", "2026-10-31", 14000],
    ["2026-11-01", "2026-11-07", 4000],
    ["2026-11-08", "2026-11-14", 4000],
  ]);
  const ending = report!.vehicles.find((row) => row.vehicleId === "v-civic");
  expect(ending?.weekCents).toEqual([10000, 10000, 0, 0]);
  expect(report!.totalCents).toBe(36000);
  expect(report!.idleCount).toBe(3);
  expect(report!.idlePotentialCents).toBe(13000);
  expect(report!.idleRateNotSet).toBe(1);
  const csv = revenueForecastToCsv(report!);
  expect(csv.startsWith('"Projection, Not Collected Money"')).toBe(true);
  expect(csv).toContain('"Civic, ""Ada"""');
  expect(csv).toContain("Potential If Idle Vehicles Were Rented,130.00");
});

it("excludes and counts an active rental with no next payment due", () => {
  const report = buildRevenueForecast({
    today: TODAY,
    rentals: [
      rental({ id: "missing", vehicleId: "v-missing", weeklyRate: 200, nextPaymentDue: null }),
      rental({ id: "kept", vehicleId: "v-kept", weeklyRate: 40 }),
    ],
    vehicles: [
      vehicle({ id: "v-missing", label: "Missing Due", status: "rented", weeklyRate: 200 }),
      vehicle({ id: "v-kept", label: "Kept", status: "rented", weeklyRate: 40 }),
    ],
  });
  expect(report).not.toBeNull();
  expect(report!.excludedMissingDue).toBe(1);
  expect(report!.vehicles.map((row) => row.vehicleId)).toEqual(["v-kept"]);
  expect(report!.weeks.map((week) => week.cents)).toEqual([4000, 4000, 4000, 4000]);
  expect(report!.totalCents).toBe(16000);
  expect(revenueForecastToCsv(report!)).toContain("Active Rentals Excluded For Missing Next Payment Due,1");
});

