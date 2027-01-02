import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import {
  buildMileageReport,
  milesByYear,
  milesByYearDefaultYear,
  milesByYearRows,
  odometerOn,
  odometerTimeline,
  rentalStints,
  stintMilesInYear,
  withSoFar,
  type OdometerReading,
} from "../src/lib/mileage-log";

const R = (id: string, mileage: number, observed_on: string, extra: Partial<OdometerReading> = {}): OdometerReading => ({ id, mileage, observed_on, status: "valid", ...extra });

describe("stints", () => {
  test("a plain rental: pickup to return", () => {
    const readings = [R("p", 100_000, "2026-10-15", { fuel_level: "F" }), R("r", 103_500, "2026-12-01", { fuel_level: "1/2" })];
    const s = rentalStints({ id: "x", vehicle_id: "A", start_date: "2026-10-15", end_date: "2026-12-01", status: "closed", renter: "Kameron", pickup_reading_id: "p", return_reading_id: "r" }, [], readings);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ vehicleId: "A", startOdometer: 100_000, endOdometer: 103_500, miles: 3500, startFuel: "F", endFuel: "1/2", soFar: false });
  });
  test("a swap splits the rental by car, with each car's own readings", () => {
    const readings = [R("p", 50_000, "2026-11-01"), R("sr", 51_200, "2026-11-20"), R("sp", 80_000, "2026-11-20")];
    const swaps = [{ rental_id: "x", from_vehicle_id: "A", to_vehicle_id: "B", status: "completed", completed_at: "2026-11-20T15:00:00Z", return_reading_id: "sr", pickup_reading_id: "sp", return_fuel: "1/4", pickup_fuel: "F" }];
    const s = rentalStints({ id: "x", vehicle_id: "B", start_date: "2026-11-01", end_date: null, status: "active", renter: "Lisette", pickup_reading_id: "p" }, swaps, readings);
    expect(s.map((x) => [x.vehicleId, x.start, x.end, x.miles])).toEqual([["A", "2026-11-01", "2026-11-20", 1200], ["B", "2026-11-20", null, null]]);
    expect(s[0].endFuel).toBe("1/4");
    expect(s[1].startFuel).toBe("F");
  });
  test("swap mileage numbers are used when the readings are missing", () => {
    const swaps = [{ rental_id: "x", from_vehicle_id: "A", to_vehicle_id: "B", status: "completed", completed_at: "2026-11-20", return_mileage: 51_000, pickup_mileage: 80_000 }];
    const s = rentalStints({ id: "x", vehicle_id: "B", start_date: "2026-11-01", end_date: null, status: "active", renter: "L" }, swaps, []);
    expect(s[1].startOdometer).toBe(80_000);
    expect(s[0].endOdometer).toBe(51_000);
    expect(s[0].miles).toBeNull();
  });
  test("superseded readings never count", () => {
    const s = rentalStints({ id: "x", vehicle_id: "A", start_date: "2026-10-01", end_date: null, status: "active", renter: "N", pickup_reading_id: "old" }, [], [R("old", 1, "2026-10-01", { status: "superseded" })]);
    expect(s[0].startOdometer).toBeNull();
  });
  test("a car still out shows miles so far from the latest reading", () => {
    const base = rentalStints({ id: "x", vehicle_id: "A", start_date: "2026-12-01", end_date: null, status: "active", renter: "N", pickup_reading_id: "p" }, [], [R("p", 10_000, "2026-12-01")])[0];
    const s = withSoFar(base, [R("p", 10_000, "2026-12-01"), R("m", 11_250, "2026-12-29")], null);
    expect(s).toMatchObject({ soFar: true, endOdometer: 11_250, miles: 1250 });
  });
});

describe("timeline and years", () => {
  const pts = odometerTimeline({ purchaseOdometer: 90_000, purchaseDate: "2026-06-30", readings: [R("a", 95_000, "2026-12-31"), R("b", 94_000, "2026-11-01"), R("c", 96_000, "2027-01-30")] });
  test("purchase first, a lower later reading is dropped", () => {
    expect(pts.map((p) => p.miles)).toEqual([90_000, 94_000, 95_000, 96_000]);
  });
  test("straight line between readings", () => {
    expect(odometerOn(pts, "2026-11-01")).toBe(94_000);
    expect(odometerOn(pts, "2027-01-15")).toBe(95_500);
    expect(odometerOn(pts, "2025-01-01")).toBeNull();
  });
  test("miles per calendar year, flagged when estimated", () => {
    expect(milesByYear(pts)).toEqual([
      { year: 2026, startOdometer: 90_000, endOdometer: 95_000, miles: 5000, estimated: false },
      { year: 2027, startOdometer: 95_033, endOdometer: 96_000, miles: 967, estimated: true },
    ]);
  });
  test("a stint across New Year is shared by days", () => {
    const s = { rentalId: "x", vehicleId: "A", renter: "N", start: "2026-12-22", end: "2027-01-10", startOdometer: 0, endOdometer: 2000, startFuel: null, endFuel: null, soFar: false, miles: 2000 };
    expect(stintMilesInYear(s, 2026, "2027-01-10")).toBe(1000);
    expect(stintMilesInYear(s, 2027, "2027-01-10")).toBe(1000);
    expect(stintMilesInYear(s, 2025, "2027-01-10")).toBe(0);
  });
});

describe("report and export", () => {
  const report = buildMileageReport({
    vehicleId: "A", purchaseOdometer: 100_000, purchaseDate: "2026-10-01", currentOdometer: null, currentOn: null, today: "2027-01-02",
    readings: [R("p", 100_400, "2026-10-15"), R("r", 103_500, "2026-12-01")],
    rentals: [{ id: "x", vehicle_id: "A", start_date: "2026-10-15", end_date: "2026-12-01", status: "closed", renter: "Kameron", pickup_reading_id: "p", return_reading_id: "r" }],
    swaps: [],
  });
  test("since purchase and renter years", () => {
    expect(report.sincePurchase).toBe(3500);
    expect(report.renterYears).toEqual([{ year: 2026, renter: "Kameron", miles: 3100 }]);
  });
  test("Miles By Year rows", () => {
    const rows = milesByYearRows([{ label: "RR-001 2013 Ford Fusion", plate: "SIVZ88", vin: "1FA", report }], 2026);
    expect(rows[0]).toEqual(["Year", "Vehicle", "Plate", "VIN", "Renter", "Miles", "Start Odometer", "End Odometer", "Estimated", "Purchase Odometer", "Miles Since Purchase"]);
    expect(rows[1].slice(0, 6)).toEqual(["2026", "RR-001 2013 Ford Fusion", "SIVZ88", "1FA", "All", "3500"]);
    expect(rows[2].slice(4, 6)).toEqual(["Kameron", "3100"]);
    expect(milesByYearRows([{ label: "x", plate: null, vin: null, report }], 2024)).toHaveLength(1);
  });
  test("default export year", () => {
    expect(milesByYearDefaultYear("2027-01-02")).toBe(2026);
    expect(milesByYearDefaultYear("2027-03-02")).toBe(2027);
  });
});

describe("wiring", () => {
  const mig = fs.readFileSync("supabase/migrations/20270102100000_mileage_log.sql", "utf8");
  test("migration is additive and names both columns", () => {
    expect(mig).toContain("ADD COLUMN IF NOT EXISTS purchase_odometer integer");
    expect(mig).toContain("ADD COLUMN IF NOT EXISTS fuel_level text");
    expect(mig.replace(/^--.*$/gm, "")).not.toMatch(/\b(UPDATE|DELETE|DROP)\b/i);
  });
  test("profile, editor and Vehicles export are wired", () => {
    const profile = fs.readFileSync("src/components/admin/VehicleProfile.tsx", "utf8");
    expect(profile).toContain("<MileageLogSection vehicleId={v.id}");
    expect(profile).toContain('label="Purchase Odometer"');
    expect(fs.readFileSync("src/lib/vehicles.functions.ts", "utf8")).toContain('"purchase_odometer",');
    expect(fs.readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8")).toContain("Miles By Year");
  });
  test("no em dashes in new copy", () => {
    for (const f of ["src/components/admin/MileageLogSection.tsx", "src/lib/mileage-log.ts"]) expect(fs.readFileSync(f, "utf8")).not.toContain("—");
  });
});
