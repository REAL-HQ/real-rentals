/**
 * Demo Workspace (VIB-326, Jan 2 2027): static fixtures only, numbers agree
 * across every section, noindex, and no database or Stripe.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DEMO_RENTALS, DEMO_VEHICLES, DEMO_EXPENSES, demoByVehicle, demoClock, demoMonths, demoPayments, demoRenterStatus, demoTotals } from "../src/lib/demo-fixtures";

const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const clock = demoClock(new Date("2027-01-14T17:00:00Z"));

describe("demo fixtures", () => {
  test("clock is the Eastern day", () => {
    expect(demoClock(new Date("2027-01-02T03:00:00Z")).today).toBe("2027-01-01");
    expect(clock).toEqual({ today: "2027-01-14", year: 2027, month: 1, day: 14, daysInMonth: 31 });
  });
  test("totals agree across Overview, Payments and Earnings", () => {
    const t = demoTotals(clock);
    const pays = demoPayments(clock);
    const sum = (s: string) => pays.filter((p) => p.status === s).reduce((a, p) => a + p.amount, 0);
    expect(t.collected).toBe(sum("paid"));
    expect(t.upcoming + t.dueToday).toBe(sum("upcoming") + sum("due"));
    expect(t.overdue).toBe(sum("overdue"));
    expect(t.actualNet).toBeCloseTo(t.collected - t.expensesSoFar, 2);
    expect(t.projectedNet).toBeCloseTo(t.collected + t.dueToday + t.upcoming + t.overdue - t.expensesMonth, 2);
    const by = demoByVehicle(clock);
    expect(by.reduce((a, r) => a + r.collected, 0)).toBe(t.collected);
    expect(by.reduce((a, r) => a + r.expected, 0)).toBe(t.collected + t.dueToday + t.upcoming + t.overdue);
    const months = demoMonths(clock);
    expect(months).toHaveLength(6);
    expect(months.at(-1)).toMatchObject({ key: "2027-01", label: "Jan", revenue: t.collected, expenses: t.expensesSoFar });
    expect(months[0]!.key).toBe("2026-08");
  });
  test("renter status is rent only and matches the payments", () => {
    expect(demoRenterStatus("dr3", clock)).toBe("Overdue");
    expect(DEMO_RENTALS.filter((r) => demoRenterStatus(r.id, clock) === "Overdue").map((r) => r.id)).toEqual(["dr3"]);
  });
  test("every rental points at a demo car; plates and VINs are made up", () => {
    for (const r of DEMO_RENTALS) expect(DEMO_VEHICLES.some((v) => v.id === r.vehicleId)).toBe(true);
    for (const v of DEMO_VEHICLES) {
      expect(v.plate.startsWith("DMO ")).toBe(true);
      expect(v.vin.startsWith("DEMO")).toBe(true);
      expect(v.vin).toHaveLength(17);
    }
    expect(DEMO_EXPENSES.every((e) => !/bristol|roamly|progressive|geico/i.test(e.label))).toBe(true);
  });
  test("works in any month, including a month that starts the year", () => {
    for (const at of ["2027-03-01T15:00:00Z", "2027-12-31T15:00:00Z", "2028-02-29T15:00:00Z"]) {
      const c = demoClock(new Date(at));
      const t = demoTotals(c);
      expect(Number.isFinite(t.projectedNet)).toBe(true);
      expect(demoMonths(c).every((m) => m.revenue >= 0)).toBe(true);
    }
  });
});

describe("demo route and component", () => {
  const route = read("src/routes/demo.tsx");
  const ui = read("src/components/demo/DemoWorkspace.tsx");
  const fx = read("src/lib/demo-fixtures.ts");
  test("noindex and labelled Demo", () => {
    expect(route).toContain('{ name: "robots", content: "noindex, nofollow" }');
    expect(ui).toContain(">Demo</span>");
  });
  test("no database, Stripe or server calls", () => {
    for (const src of [route, ui, fx]) {
      expect(src).not.toMatch(/from\s+["'][^"']*(supabase|stripe|\.functions|\.server)["']/i);
      expect(src).not.toMatch(/useServerFn|createServerFn|useQuery|fetch\(/);
    }
  });
  test("no em dashes in the demo", () => {
    for (const src of [route, ui, fx]) expect(src.includes("\u2014")).toBe(false);
  });
  test("not linked from the public site yet", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !p.includes("routeTree.gen") && !p.endsWith("routes/demo.tsx")) {
          if (/(to|href)=["{]\s*["']?\/demo["'\s}]/.test(readFileSync(p, "utf8"))) hits.push(p);
        }
      }
    };
    walk(new URL("../src", import.meta.url).pathname);
    expect(hits).toEqual([]);
    expect(read("src/routes/sitemap[.]xml.ts")).not.toContain("/demo");
  });
});
