import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { buildPricingSuggestions, dailyPremium } from "../src/lib/pricing-suggestions";
import { accountingViewsFor } from "../src/lib/accounting-nav";

const perf = (vehicleId: string, utilizationPct: number, daysRented: number, avgDailyRate: number | null) =>
  ({ vehicleId, utilizationPct, daysRented, avgDailyRate, rentCollected: 0, rentDue: 0, paidOnTime: 0, onTimePct: null });

describe("pricing suggestions", () => {
  const vehicles = [
    { id: "a", weeklyRate: 350, dailyPlanRate: null },
    { id: "b", weeklyRate: 350, dailyPlanRate: 55 },
    { id: "c", weeklyRate: 400, dailyPlanRate: null },
    { id: "d", weeklyRate: null, dailyPlanRate: null },
    { id: "e", weeklyRate: 350, dailyPlanRate: null },
  ];
  const { rows, fleetMedianWeekly } = buildPricingSuggestions({
    vehicles,
    premium: 1,
    performance: [perf("a", 100, 90, 50), perf("b", 60, 54, 49), perf("c", 20, 18, 57), perf("e", 80, 72, 30)],
  });
  const by = new Map(rows.map((r) => [r.vehicleId, r]));
  it("raises a car rented 90% or more by 5%, rounded to $5", () => {
    expect(by.get("a")).toMatchObject({ signal: "raise", suggestedWeekly: 370, suggestedDaily: 53 });
  });
  it("lowers slow cars but never under 85% of the fleet median", () => {
    expect(fleetMedianWeekly).toBe(350);
    expect(by.get("b")).toMatchObject({ signal: "lower", suggestedWeekly: 335, dailyRate: 55 });
    expect(by.get("c")).toMatchObject({ signal: "lower", suggestedWeekly: 360 });
  });
  it("holds when collections lag the rate, and flags a car with no rate", () => {
    expect(by.get("e")).toMatchObject({ signal: "hold", suggestedWeekly: 350 });
    expect(by.get("e")!.reason).toContain("overdue");
    expect(by.get("d")).toMatchObject({ signal: "no_rate", suggestedWeekly: null });
  });
  it("daily premium comes from the daily plans we run, 1 when there are none", () => {
    expect(dailyPremium([])).toBe(1);
    expect(dailyPremium([{ dailyRate: 60, weeklyRate: 350 }])).toBe(1.2);
  });
  it("is Owner tier staff only, read only, and never on public pages", () => {
    expect(accountingViewsFor("owner").map((v) => v.id)).toContain("pricing");
    expect(accountingViewsFor("manager").map((v) => v.id)).not.toContain("pricing");
    const fn = readFileSync("src/lib/pricing-suggestions.functions.ts", "utf8");
    expect(fn).toContain("await requireOwner(context.userId)");
    expect(fn).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    for (const f of ["src/routes/index.tsx", "src/routes/owners.tsx"]) {
      try { expect(readFileSync(f, "utf8")).not.toContain("pricing-suggestions"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    }
  });
});
