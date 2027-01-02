/**
 * Vehicles list Export CSV (VIB-326, Jan 2 2027).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { VEHICLES_CSV_HEADER, vehicleAvailabilityText, vehiclesCsv, vehiclesCsvFileName } from "../src/lib/vehicles-export";
import type { VehicleListRow } from "../src/lib/vehicles-list";

const base: VehicleListRow = {
  id: "1", unit_number: "RR-001", year: 2019, make: "Lincoln", model: "MKX", trim: "Reserve", color: "black", license_plate: "LN09MK",
  vin: "2LMPJ6LR1KBL112233", status: "available", body_type: "suv", weekly_rate: 400, partner_id: null, photo: null, on_rent: false,
  readiness: "ready" as never, readinessGaps: [],
};
const NOW = new Date("2027-01-02T15:00:00Z");

describe("vehiclesCsv", () => {
  const rows: VehicleListRow[] = [
    base,
    { ...base, id: "2", year: 2022, make: "toyota", model: "Camry SE, \"Nightshade\"", color: null, license_plate: "QX41TR", vin: null, weekly_rate: null, on_rent: true, status: "rented", body_type: null },
    { ...base, id: "3", make: "Ford", model: "Fusion", fuel_type: "hybrid", status: "available", available_from: "2027-01-05" },
    { ...base, id: "4", make: "Kia", model: "=cmd", status: "archived", archived_at: "2026-12-01" },
  ];
  const csv = vehiclesCsv(rows, (i) => 26 + i, NOW);
  const lines = csv.trimEnd().split("\r\n");
  test("header matches the list columns, Year is its own column", () => {
    expect(lines[0]).toBe(VEHICLES_CSV_HEADER.join(","));
    expect(VEHICLES_CSV_HEADER).toEqual(["#", "Vehicle", "Plate", "VIN", "Year", "Color", "Type", "Readiness", "Availability", "Weekly Rate"]);
  });
  test("exactly the rows given, in order, numbered like the table", () => {
    expect(lines.length).toBe(5);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(["26", "27", "28", "29"]);
  });
  test("text exactly as typed, no title-casing, year not in the vehicle title", () => {
    expect(lines[1]!.startsWith("26,Lincoln MKX,LN09MK,2LMPJ6LR1KBL112233,2019,black,")).toBe(true);
    expect(lines[2]).toContain('27,"toyota Camry SE, ""Nightshade""",QX41TR,,2022,,,');
    expect(lines[3]).toContain("Ford Fusion Hybrid");
  });
  test("availability uses the list's labels", () => {
    expect(lines[2]).toContain(",Rented,");
    expect(vehicleAvailabilityText(rows[2]!, NOW)).toMatch(/^Available: Tue, Jan 5$/);
    expect(lines[4]).toContain(",Unlisted,");
  });
  test("formula-looking cells are neutralized", () => {
    expect(lines[4]).toContain("Kia =cmd");
    expect(vehiclesCsv([{ ...base, make: "=HYPERLINK(1)", model: "" }], () => 1, NOW)).toContain("\"'=HYPERLINK(1)\"");
  });
  test("file name on the Eastern date", () => {
    expect(vehiclesCsvFileName(new Date("2027-01-02T03:00:00Z"))).toBe("vehicles-2027-01-01.csv");
  });
  test("panel wires the button to the rows on screen", () => {
    const src = readFileSync(new URL("../src/components/admin/VehiclesPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain("vehiclesCsv(sortedVehicles.rows, rowNumber)");
    expect(src).toContain("Export CSV");
  });
});
