import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import {
  EMPTY_SETTINGS,
  MACRS_5_HALF_YEAR,
  depreciationSchedule,
  readDepreciationSettings,
  readMethod,
  taxCsvRows,
  taxRow,
  taxTotals,
  taxYearsFor,
  uncappedSchedule,
} from "../src/lib/depreciation";
import { accountingViewReadsPnl, accountingViewsFor } from "../src/lib/accounting-nav";

const car = (over: Partial<Parameters<typeof taxRow>[0]> = {}) => ({
  vehicleId: "v1", label: "2014 Ford Fusion", plate: "EP57BA", vin: "3FA6P0H7XER133659",
  purchase: 4000, onboarding: 300, inServiceOn: "2026-10-15", inServiceSource: "first_rental" as const, method: "macrs_5_hy" as const, ...over,
});

describe("MACRS 5-year half-year", () => {
  test("IRS table rates add to 100%", () => {
    expect(MACRS_5_HALF_YEAR.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
  test("schedule from the in-service year", () => {
    const s = depreciationSchedule({ basis: 4300, inServiceYear: 2026, method: "macrs_5_hy", settings: EMPTY_SETTINGS })!;
    expect(s.map((y) => y.year)).toEqual([2026, 2027, 2028, 2029, 2030, 2031]);
    expect(s.map((y) => y.amount)).toEqual([860, 1376, 825.6, 495.36, 495.36, 247.68]);
    expect(s.reduce((n, y) => n + y.amount, 0)).toBeCloseTo(4300, 2);
  });
});

describe("Section 179 and Bonus", () => {
  test("179 takes the whole basis in year one with no cap set", () => {
    expect(depreciationSchedule({ basis: 4300, inServiceYear: 2026, method: "section_179", settings: EMPTY_SETTINGS })).toEqual([{ year: 2026, amount: 4300 }]);
  });
  test("Bonus needs a Bonus % (never assumed)", () => {
    expect(uncappedSchedule(1000, "bonus", null)).toBeNull();
    expect(taxRow(car({ method: "bonus" }), 2026, EMPTY_SETTINGS)).toMatchObject({ deduction: null, missing: "Bonus %" });
  });
  test("Bonus with a rate: bonus plus MACRS on the rest", () => {
    const s = depreciationSchedule({ basis: 10000, inServiceYear: 2026, method: "bonus", settings: { ...EMPTY_SETTINGS, bonusPct: 60 } })!;
    expect(s[0].amount).toBe(6800);
    expect(s[1].amount).toBe(1280);
    expect(s.reduce((n, y) => n + y.amount, 0)).toBeCloseTo(10000, 2);
  });
});

describe("yearly caps (settings start empty)", () => {
  test("no caps by default", () => {
    expect(readDepreciationSettings(undefined)).toEqual(EMPTY_SETTINGS);
    expect(readDepreciationSettings({ bonusPct: "150", caps: { year1: "", year2: "x" } })).toEqual({ bonusPct: 100, caps: { year1: null, year2: null, year3: null, later: null } });
  });
  test("a capped year carries the rest after the recovery period, at the later cap", () => {
    const settings = { bonusPct: null, caps: { year1: 1000, year2: 1000, year3: 1000, later: 1000 } };
    const s = depreciationSchedule({ basis: 10000, inServiceYear: 2026, method: "section_179", settings })!;
    expect(s[0]).toEqual({ year: 2026, amount: 1000 });
    expect(s.reduce((n, y) => n + y.amount, 0)).toBeCloseTo(10000, 2);
    expect(s.every((y) => y.amount <= 1000)).toBe(true);
  });
});

describe("rows, totals, CSV", () => {
  test("a row for the tax year", () => {
    const r = taxRow(car(), 2027, EMPTY_SETTINGS);
    expect(r).toMatchObject({ basis: 4300, deduction: 1376, accumulated: 2236, remaining: 2064, missing: null });
    expect(taxRow(car(), 2025, EMPTY_SETTINGS)).toMatchObject({ deduction: 0, accumulated: 0, remaining: 4300 });
  });
  test("no in-service date: no figure, counted as missing", () => {
    const rows = [taxRow(car(), 2026, EMPTY_SETTINGS), taxRow(car({ vehicleId: "v2", inServiceOn: null, inServiceSource: null }), 2026, EMPTY_SETTINGS)];
    expect(rows[1].missing).toBe("In Service Date");
    expect(taxTotals(rows)).toEqual({ basis: 8600, deduction: 860, accumulated: 860, remaining: 3440, missing: 1 });
  });
  test("CPA CSV says estimate and lists settings as Not Set", () => {
    const csv = taxCsvRows([taxRow(car(), 2026, EMPTY_SETTINGS)], 2026, EMPTY_SETTINGS);
    expect(csv[0][0]).toBe("Estimate");
    expect(csv[1]).toEqual(["Bonus %", "Not Set"]);
    expect(csv[4]).toContain("Depreciation 2026");
    expect(csv[5].slice(0, 12)).toEqual(["2014 Ford Fusion", "EP57BA", "3FA6P0H7XER133659", "2026-10-15", "First Rental", "MACRS 5-Year", "4000.00", "300.00", "4300.00", "860.00", "860.00", "3440.00"]);
    expect(csv.at(-1)![0]).toBe("Total");
    expect(JSON.stringify(csv)).not.toContain("—");
  });
  test("method and years", () => {
    expect(readMethod(null)).toBe("macrs_5_hy");
    expect(readMethod("section_179")).toBe("section_179");
    expect(taxYearsFor([{ inServiceOn: "2026-10-15" }, { inServiceOn: null }], 2027)).toEqual([2027, 2026]);
  });
});

describe("wiring", () => {
  test("Tax tab after ROI, Manager+, no P&L reads", () => {
    expect(accountingViewsFor("manager").map((v) => v.id)).toContain("tax");
    expect(accountingViewReadsPnl("tax", false)).toBe(false);
  });
  test("migration is additive", () => {
    const sql = fs.readFileSync("supabase/migrations/20270102120000_vehicle_tax_fields.sql", "utf8").replace(/^--.*$/gm, "");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS in_service_on date");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS depreciation_method text");
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|DROP)\b/im);
  });
  test("profile shows the toll transponder", () => {
    expect(fs.readFileSync("src/components/admin/VehicleProfile.tsx", "utf8")).toContain('<Row label="Toll Transponder" value={v.toll_transponder_id} mono />');
  });
});
