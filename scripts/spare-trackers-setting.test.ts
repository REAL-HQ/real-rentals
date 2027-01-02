import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseSpareTrackersSetting, SPARE_TRACKERS_SETTING } from "../src/lib/tracker-health";

describe("Spare GPS Trackers staff setting (Dolmar, Jan 2 2027: 15 spares)", () => {
  test("reads { count } or a bare number, whole numbers 0..999 only", () => {
    expect(parseSpareTrackersSetting({ count: 15 })).toBe(15);
    expect(parseSpareTrackersSetting(15)).toBe(15);
    expect(parseSpareTrackersSetting({ count: 0 })).toBe(0);
    expect(parseSpareTrackersSetting(null)).toBeNull();
    expect(parseSpareTrackersSetting({})).toBeNull();
    expect(parseSpareTrackersSetting({ count: 2.5 })).toBeNull();
    expect(parseSpareTrackersSetting({ count: -1 })).toBeNull();
    expect(parseSpareTrackersSetting("abc")).toBeNull();
  });
  test("the Vehicles list uses the staff count before the Fixed Costs rule, and never writes Fixed Costs", () => {
    const list = readFileSync("src/lib/vehicles-list.functions.ts", "utf8");
    expect(SPARE_TRACKERS_SETTING).toBe("spare_gps_trackers");
    expect(list).toContain("if (staffCount != null) return staffCount;");
    const fn = readFileSync("src/lib/spare-trackers.functions.ts", "utf8");
    expect(fn).toContain("requireStaff");
    expect(fn).not.toContain("fixed_cost_items");
  });
  test("the pill opens an editor", () => {
    const pill = readFileSync("src/components/admin/SpareTrackersPill.tsx", "utf8");
    expect(pill).toContain('data-testid="spare-trackers"');
    expect(pill).toContain('data-testid="spare-trackers-input"');
  });
});
