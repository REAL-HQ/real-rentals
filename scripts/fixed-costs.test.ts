// Fixed Costs (Accounting, Owner only). Run: bun test scripts/fixed-costs.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, ownerPnlViewCsv, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { fixedSegments, reserveSetAside } from "../src/lib/owner-pnl-fixed";
import { computeCarNet } from "../src/lib/fixed-costs";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import {
  ACCOUNTING_TAB_IDS,
  FIXED_COSTS_TAB,
  GROUP_ORDER,
  LEGACY_TABS,
  railEntries,
  resolveAdminTab,
  visibleTabs,
} from "../src/components/admin/nav-config";
import { gpsCarsLabel as gpsCarsLabelFn } from "../src/lib/fixed-costs";
import {
  amountDueWithin,
  buildCarNet,
  budgetTotals,
  carBudget,
  carLeftover,
  goalShortfall,
  spareTrackerCount,
  sparesLabel,
  withTrackerCount,
  FIXED_COST_SECTIONS,
  resolveFixedCostSection,
  fixedCostSearchText,
  matchesFixedCostSearch,
  wholeDollars,
  formatDateUs,
  buildFixedCosts,
  evenShares,
  MAINTENANCE_RESERVE_PER_CAR,
  NET_GOAL_PER_CAR,
  dueDatesWithin,
  FIXED_COSTS_COPY,
  fixedCostInputError,
  fixedCostSummary,
  carMonthlyRent,
  FREQUENCY_LABELS,
  monthlyAmount,
  ROW_STATUS_LABELS,
  type FixedCostItem,
  type FixedCostVehicle,
} from "../src/lib/fixed-costs";
import { cleanOverrides, isMissingTable } from "../src/lib/fixed-costs.functions";

const V = (id: string, extra: Partial<FixedCostVehicle> = {}): FixedCostVehicle => ({
  id, year: 2015, make: "Toyota", model: "Camry", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null, gps_device_id: `GPS${id}`, ...extra,
});
let n = 0;
const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({
  id: `i${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null,
  amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra,
});

describe("normalizing to monthly", () => {
  test("weekly, monthly, quarterly, 6 months, yearly", () => {
    expect(monthlyAmount(120, "weekly")).toBe(520);
    expect(monthlyAmount(35, "monthly")).toBe(35);
    expect(monthlyAmount(300, "quarterly")).toBe(100);
    expect(monthlyAmount(1200, "semiannual")).toBe(200);
    expect(monthlyAmount(2400, "annual")).toBe(200);
    expect(monthlyAmount(-5, "monthly")).toBe(0);
  });
});

describe("next 30 days", () => {
  test("weekly line due today bills 5 times in 30 days", () => {
    expect(dueDatesWithin("2026-11-28", "weekly", "2026-11-28")).toHaveLength(5);
  });
  test("a past monthly due date rolls forward", () => {
    expect(dueDatesWithin("2026-09-15", "monthly", "2026-11-28")).toEqual(["2026-12-15"]);
  });
  test("month end anchor keeps the 31st where possible", () => {
    expect(dueDatesWithin("2026-01-31", "monthly", "2026-02-01", 60)).toEqual(["2026-02-28", "2026-03-31"]);
  });
  test("a yearly line outside the window costs nothing this month", () => {
    expect(amountDueWithin({ amount: 2400, frequency: "annual", nextDueOn: "2027-06-01", monthly: 200 }, "2026-11-28")).toEqual({ amount: 0, dated: true });
  });
  test("an undated line counts its monthly amount", () => {
    expect(amountDueWithin({ amount: 120, frequency: "weekly", nextDueOn: null, monthly: 520 }, "2026-11-28")).toEqual({ amount: 520, dated: false });
  });
});

describe("itemized rows", () => {
  const vehicles = [V("1", { status: "rented" }), V("2", { status: "rented" }), V("3"), V("4", { archived_at: "2026-10-01T00:00:00Z" }), V("5", { status: "sold" })];
  const rentals = [
    { id: "r1", vehicle_id: "1", status: "active", renter: "Ana Diaz" },
    { id: "r2", vehicle_id: "2", status: "active", renter: "Ben Cole" },
    { id: "r9", vehicle_id: "3", status: "closed", renter: "Old Renter" },
  ];

  test("with no costs entered, every fleet car's GPS is Missing Cost, renters without a policy get no row, and totals are 0", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items: [] });
    const ins = r.rows.filter((x) => x.kind === "insurance");
    const gps = r.rows.filter((x) => x.kind === "gps");
    // No placeholder rows: renters with no policy are listed apart, not flagged.
    expect(ins).toEqual([]);
    expect(r.rentersWithoutPolicy.map((x) => x.renter)).toEqual(["Ana Diaz", "Ben Cole"]);
    // Archived (4) and sold (5) cars have no GPS row; closed rental r9 has no insurance row.
    expect(gps.map((x) => x.vehicleId)).toEqual(["1", "2", "3"]);
    expect(r.totals).toMatchObject({ grandMonthly: 0, missingInsurance: 0, missingGps: 3 });
  });

  test("a new car or renter shows up automatically (computed from source rows)", () => {
    const before = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items: [] });
    const after = buildFixedCosts({
      today: "2026-11-28",
      vehicles: [...vehicles, V("6", { status: "rented" })],
      rentals: [...rentals, { id: "r6", vehicle_id: "6", status: "active", renter: "Cy Moe" }],
      items: [],
    });
    expect(after.totals.missingGps).toBe(before.totals.missingGps + 1);
    expect(after.rentersWithoutPolicy.length).toBe(before.rentersWithoutPolicy.length + 1);
  });

  test("own lines, defaults and totals", () => {
    const items = [
      I({ kind: "gps", scope: "default", amount: 25 }),
      I({ kind: "gps", scope: "vehicle", vehicle_id: "3", amount: 30 }),
      I({ kind: "insurance", scope: "rental", rental_id: "r1", vehicle_id: "1", amount: 100, frequency: "weekly", next_due_on: "2026-11-30", provider: "Staff Note" }),
      I({ kind: "insurance", scope: "default", amount: 400 }),
    ];
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    const ana = r.rows.find((x) => x.renter === "Ana Diaz" && x.kind === "insurance")!;
    const ben = r.rows.find((x) => x.renter === "Ben Cole" && x.kind === "insurance")!;
    expect(ana).toMatchObject({ status: "set", monthly: 433.33 });
    // A default insurance line never fills a renter: only renters with a policy we pay get a row.
    expect(ben).toBeUndefined();
    expect(r.rentersWithoutPolicy.map((x) => x.renter)).toEqual(["Ben Cole"]);
    expect(r.rows.filter((x) => x.kind === "gps").map((x) => [x.vehicleId, x.status, x.monthly])).toEqual([
      ["1", "default", 25], ["2", "default", 25], ["3", "set", 30],
    ]);
    expect(r.totals.insuranceMonthly).toBe(433.33);
    expect(r.totals.gpsMonthly).toBe(80);
    expect(r.totals.grandMonthly).toBe(513.33);
    // Ana: weekly from Nov 30 -> Nov 30, Dec 7, 14, 21 = 4 x 100; the rest undated at monthly.
    expect(r.totals.next30).toBe(400 + 80);
    expect(r.totals.undatedLines).toBe(3);
    expect(r.totals.missingInsurance + r.totals.missingGps).toBe(0);
  });

  test("a fleet policy (Roamly) is counted once and does not fill a renter's own policy", () => {
    const items = [I({ kind: "insurance", scope: "fleet", amount: 1800, label: "Roamly Fleet Policy" })];
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    const ins = r.rows.filter((x) => x.kind === "insurance");
    expect(ins.filter((x) => x.status === "missing")).toHaveLength(0);
    expect(r.rentersWithoutPolicy).toHaveLength(2);
    expect(r.totals.insuranceMonthly).toBe(1800);
    expect(r.totals.roamlyMonthly).toBe(1800);
    expect(r.totals.renterPolicyMonthly).toBe(0);
    expect(r.totals.missingInsurance).toBe(0);
  });

  test("a reserved rental with a bound policy shows as Set, not Rental Ended", () => {
    const items = [I({ kind: "insurance", scope: "rental", rental_id: "r7", vehicle_id: "3", amount: 273.55 })];
    const withReserved = [...rentals, { id: "r7", vehicle_id: "3", status: "reserved", renter: "Jay Fon" }];
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals: withReserved, items });
    expect(r.rows.find((x) => x.renter === "Jay Fon")).toMatchObject({ status: "set", monthly: 273.55 });
  });

  test("lines still billing on an ended rental or archived car keep counting, flagged", () => {
    const items = [
      I({ kind: "insurance", scope: "rental", rental_id: "r9", amount: 300 }),
      I({ kind: "gps", scope: "vehicle", vehicle_id: "4", amount: 20 }),
    ];
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    expect(r.rows.find((x) => x.status === "rental_ended")).toMatchObject({ renter: "Old Renter", monthly: 300 });
    expect(r.rows.find((x) => x.status === "archived")).toMatchObject({ vehicleId: "4", monthly: 20 });
    expect(r.totals.grandMonthly).toBe(320);
  });

  test("ended lines are ignored", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items: [I({ kind: "gps", scope: "default", amount: 25, active: false })] });
    expect(r.totals.gpsMonthly).toBe(0);
    expect(r.defaults.gps).toBeNull();
  });
});

describe("per car costs and net goal", () => {
  const vehicles = [V("1", { status: "rented" }), V("2", { status: "rented" }), V("3"), V("4", { archived_at: "2026-10-01T00:00:00Z" })];
  const rentals = [
    { id: "r1", vehicle_id: "1", status: "active", renter: "Ana Diaz" },
    { id: "r2", vehicle_id: "2", status: "active", renter: "Ben Cole" },
  ];
  const items = [
    I({ kind: "insurance", scope: "fleet", amount: 666.4, label: "Roamly Fleet Policy" }),
    I({ kind: "gps", scope: "default", amount: 13.95 }),
    I({ kind: "gps", scope: "fleet", amount: 83.7, label: "Spare Trackers" }),
    I({ kind: "insurance", scope: "rental", rental_id: "r1", vehicle_id: "1", amount: 345.19 }),
  ];

  test("targets are $100 reserve and $1,000 net per car", () => {
    expect(MAINTENANCE_RESERVE_PER_CAR).toBe(100);
    expect(NET_GOAL_PER_CAR).toBe(1000);
  });

  test("even shares add back to the total to the cent", () => {
    expect(evenShares(666.4, 11).reduce((a, b) => a + b, 0)).toBeCloseTo(666.4, 10);
    expect(evenShares(666.4, 11).every((x) => x === 60.58 || x === 60.59)).toBe(true);
    expect(evenShares(10, 0)).toEqual([]);
  });

  test("each fleet car carries Roamly share, renter policy, GPS and the reserve; archived cars are left out", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    expect(r.cars.map((c) => c.vehicleId)).toEqual(["1", "2", "3"]);
    const [a, b, c] = r.cars;
    expect(a.renterPolicy).toBe(345.19);
    expect(b.renterPolicy).toBe(0);
    expect(b.complete).toBe(true);
    expect(c.renterPolicy).toBe(0);
    expect(c.complete).toBe(true);
    expect(r.cars.reduce((s, x) => s + (x.roamly ?? 0), 0)).toBeCloseTo(666.4, 10);
    // every car carries exactly one tracker fee; spare trackers are not spread onto cars
    expect(r.cars.every((c) => c.gps === 13.95)).toBe(true);
    expect(a.reserve).toBe(100);
    expect(a.total).toBe(Math.round(((a.roamly ?? 0) + 345.19 + (a.gps ?? 0) + 100) * 100) / 100);
  });

  test("totals split Roamly from renter policies and add the reserve", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    expect(r.totals).toMatchObject({ roamlyMonthly: 666.4, renterPolicyMonthly: 345.19, carCount: 3, commercialCars: 3, reserveMonthly: 300 });
    expect(r.totals.insuranceMonthly).toBe(1011.59);
    expect(r.totals.gpsMonthly).toBe(Math.round((13.95 * 3 + 83.7) * 100) / 100);
    expect(r.totals.withReserveMonthly).toBe(Math.round((r.totals.grandMonthly + 300) * 100) / 100);
  });

  test("the GPS tile counts the cars whose tracker fee is in the GPS total, not Spare Trackers", async () => {
    const { gpsCarsLabel } = await import("../src/lib/fixed-costs");
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    const perCarGps = r.rows.filter((row) => row.kind === "gps" && row.monthly != null && row.target.scope !== "fleet");
    expect(r.totals.gpsCars).toBe(new Set(perCarGps.map((row) => row.target.vehicleId)).size);
    expect(r.totals.gpsCars).toBeGreaterThan(0);
    expect(gpsCarsLabel(r.totals.gpsCars)).toBe(`${r.totals.gpsCars} Cars`);
    expect(gpsCarsLabel(11)).toBe("11 Cars");
    expect(gpsCarsLabel(1)).toBe("1 Car");
    expect(gpsCarsLabel(0)).toBe("");
    const panel = readFileSync("src/components/admin/FixedCostsPanel.tsx", "utf8");
    expect(panel).toMatch(/label=\{C\.gpsTotal\}[^\n]*gpsCarsLabel\(t\.gpsCars\)/);
  });

  test("Spare Trackers are fleet overhead: in the GPS total, never charged to a car", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    expect(r.totals.spareMonthly).toBe(83.7);
    // 17 billed trackers: 11 cars (here 3) at 13.95 plus the spares add up to the bill
    expect(r.totals.gpsMonthly).toBe(Math.round((13.95 * 3 + 83.7) * 100) / 100);
    expect(r.cars.reduce((sum, c) => sum + (c.gps ?? 0), 0)).toBeCloseTo(13.95 * 3, 10);
    const [a, b, c] = r.cars;
    const out = buildCarNet({ cars: r.cars, revenueByVehicle: { "1": a.total + 1500, "2": b.total + 1500, "3": c.total + 1500 }, overheadMonthly: r.totals.spareMonthly });
    expect(out.rows[0].net).toBe(1500);
    expect(out.totals.overhead).toBe(83.7);
    expect(out.totals.netAfterOverhead).toBe(Math.round((out.totals.net! - 83.7) * 100) / 100);
  });

  test("without a default tracker fee a car's tracker is a Missing Cost, not a guess", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items: items.filter((i) => !(i.kind === "gps" && i.scope === "default")) });
    expect(r.cars.every((c) => c.gps === null)).toBe(true);
  });

  test("with no Roamly line a car's Roamly share is a Missing Cost", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items: [] });
    expect(r.cars.every((c) => c.roamly === null && c.gps === null && !c.complete)).toBe(true);
    expect(r.totals.withReserveMonthly).toBe(300);
  });

  test("net is revenue minus Monthly Cost, checked against the $1,000 goal", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    const [a, b, c] = r.cars;
    const out = buildCarNet({ cars: r.cars, revenueByVehicle: { "1": a.total + 1500, "2": b.total + 1200, "3": c.total + 400 } });
    expect(out.rows.map((x) => x.status)).toEqual(["met", "met", "below"]);
    // A car whose Roamly or GPS cost is missing never reports Met: its real net is lower.
    const noGps = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items: items.filter((i) => i.kind !== "gps") });
    expect(buildCarNet({ cars: noGps.cars, revenueByVehicle: { "1": 5000, "2": 5000, "3": 5000 } }).rows.every((x) => x.status === "incomplete")).toBe(true);
    expect(out.rows[0]).toMatchObject({ net: 1500, gap: 500 });
    expect(out.rows[2]).toMatchObject({ net: 500, gap: -500, reserveApplied: 0, status: "below" });
    expect(out.totals.met).toBe(2);
    expect(out.totals.below).toBe(1);
    expect(out.totals.goal).toBe(3000);
  });

  test("other car expenses come off net; unreadable expenses leave net Unknown", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    const [a, b, c] = r.cars;
    const out = buildCarNet({
      cars: r.cars,
      revenueByVehicle: { "1": a.total + 1800, "2": b.total + 1800, "3": c.total + 1800 },
      expensesByVehicle: { "1": 500, "2": 0, "3": null },
    });
    expect(out.rows[0]).toMatchObject({ expenses: 500, net: 1300, status: "met" });
    expect(out.rows[1]).toMatchObject({ net: 1800, status: "met" });
    expect(out.rows[2]).toMatchObject({ expenses: null, net: null, status: "unknown" });
    expect(out.totals.expenses).toBeNull();
  });

  test("the Fixed Costs page is a monthly budget; the per month net read stays for the P&L", () => {
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(panel).not.toContain("fixed-costs-by-month");
    expect(panel).not.toContain("getFixedCostsNet");
    expect(panel).not.toMatch(/<select[\s>]/);
    const fns = readFileSync(new URL("../src/lib/fixed-costs.functions.ts", import.meta.url), "utf8");
    expect(fns).toContain("getFixedCostsNet");
  });

  test("unknown revenue stays Unknown, never a guessed $0", () => {
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    const out = buildCarNet({ cars: r.cars, revenueByVehicle: { "1": null } });
    expect(out.rows.every((x) => x.status === "unknown" && x.net === null && x.revenue === null)).toBe(true);
    expect(out.totals.net).toBeNull();
  });

  describe("reserve shrinks to protect the goal", () => {
    const base = () => buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    // Revenue that leaves exactly `before` after every cost except the reserve.
    const rev = (car: { total: number; reserve: number }, before: number) => Math.round((car.total - car.reserve + before) * 100) / 100;

    test("plenty of room: the full $100 reserve is kept", () => {
      const [a] = base().cars;
      const row = buildCarNet({ cars: [a], revenueByVehicle: { "1": rev(a, 1500) } }).rows[0];
      expect(row).toMatchObject({ reserveTarget: 100, reserveApplied: 100, reserveReduced: false, net: 1400, status: "met" });
    });

    test("tight: the reserve is cut by the shortfall so net lands exactly on $1,000", () => {
      const [a] = base().cars;
      const row = buildCarNet({ cars: [a], revenueByVehicle: { "1": rev(a, 1040) } }).rows[0];
      expect(row).toMatchObject({ reserveApplied: 40, reserveReduced: true, net: 1000, gap: 0, status: "met" });
      expect(row.cost).toBe(Math.round((a.total - 100 + 40) * 100) / 100);
    });

    test("floors at $0, never negative, and never above the target", () => {
      const [a] = base().cars;
      const at = (before: number) => buildCarNet({ cars: [a], revenueByVehicle: { "1": rev(a, before) } }).rows[0];
      expect(at(1000).reserveApplied).toBe(0);
      expect(at(1000)).toMatchObject({ net: 1000, status: "met" });
      expect(at(900).reserveApplied).toBe(0);
      expect(at(100000).reserveApplied).toBe(100);
    });

    test("below the goal even with a $0 reserve is flagged Below Goal", () => {
      const [a] = base().cars;
      const row = buildCarNet({ cars: [a], revenueByVehicle: { "1": rev(a, 900) } }).rows[0];
      expect(row).toMatchObject({ reserveApplied: 0, net: 900, gap: -100, status: "below" });
    });

    test("other car expenses count before the reserve is cut", () => {
      const [a] = base().cars;
      const row = buildCarNet({ cars: [a], revenueByVehicle: { "1": rev(a, 1300) }, expensesByVehicle: { "1": 280 } }).rows[0];
      expect(row).toMatchObject({ reserveApplied: 20, net: 1000, status: "met" });
    });

    test("owner reserve override is fixed, labeled and never cut", () => {
      const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items, overrides: { "1": { reserve: 250 } } });
      const [a] = r.cars;
      expect(a).toMatchObject({ reserve: 250, reserveOverridden: true });
      expect(r.totals.reserveMonthly).toBe(250 + 100 + 100);
      const tight = buildCarNet({ cars: [a], revenueByVehicle: { "1": rev(a, 1100) } }).rows[0];
      expect(tight).toMatchObject({ reserveApplied: 250, reserveReduced: false, reserveOverridden: true, net: 850, status: "below" });
      const zero = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items, overrides: { "1": { reserve: 0 } } }).cars[0];
      expect(buildCarNet({ cars: [zero], revenueByVehicle: { "1": rev(zero, 1100) } }).rows[0]).toMatchObject({ reserveApplied: 0, net: 1100, reserveOverridden: true });
    });

    test("owner goal override changes that car only", () => {
      const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items, overrides: { "1": { goal: 600 } } });
      const [a, b] = r.cars;
      expect(a.goalOverride).toBe(600);
      const out = buildCarNet({ cars: [a, b], revenueByVehicle: { "1": rev(a, 650), "2": rev(b, 650) } });
      expect(out.rows[0]).toMatchObject({ goal: 600, goalOverridden: true, reserveApplied: 50, net: 600, status: "met" });
      expect(out.rows[1]).toMatchObject({ goal: 1000, goalOverridden: false, reserveApplied: 0, net: 650, status: "below" });
      expect(out.totals.goal).toBe(1600);
    });

    test("bad override values are ignored", () => {
      const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items, overrides: { "1": { reserve: -5, goal: Number.NaN } } });
      expect(r.cars[0]).toMatchObject({ reserve: 100, reserveOverridden: false, goalOverride: null });
    });

    test("unknown revenue shows the target reserve and stays Unknown", () => {
      const [a] = base().cars;
      expect(buildCarNet({ cars: [a], revenueByVehicle: { "1": null } }).rows[0]).toMatchObject({ reserveApplied: 100, net: null, status: "unknown" });
    });

    test("overrides are owner-only, stored without a migration, and sanitized", () => {
      const fns = readFileSync(new URL("../src/lib/fixed-costs.functions.ts", import.meta.url), "utf8");
      expect(fns).toContain("saveCarOverride");
      expect(fns).toContain("app_settings");
      expect(cleanOverrides({ a: { reserve: "x", goal: 5 }, b: "no", c: { reserve: -1 }, d: { reserve: 12.345 } })).toEqual({ a: { reserve: null, goal: 5 }, d: { reserve: 12.35, goal: null } });
    });
  });

});

describe("save validation", () => {
  test("rejects bad input", () => {
    expect(fixedCostInputError({ kind: "gps", scope: "vehicle", amount: 25, frequency: "monthly" })).toBe("Pick A Vehicle");
    expect(fixedCostInputError({ kind: "insurance", scope: "rental", amount: 25, frequency: "monthly" })).toBe("Pick A Renter");
    expect(fixedCostInputError({ kind: "gps", scope: "default", vehicleId: "x", amount: 25, frequency: "monthly" })).toBe("Fleet Lines Have No Vehicle");
    expect(fixedCostInputError({ kind: "gps", scope: "default", amount: -1, frequency: "monthly" })).toBe("Enter An Amount");
    expect(fixedCostInputError({ kind: "gps", scope: "default", amount: 25, frequency: "daily" })).toBe("Pick How Often");
    expect(fixedCostInputError({ kind: "gps", scope: "default", amount: 25, frequency: "monthly" })).toBeNull();
  });
  test("missing table is reported as Setup Needed, other errors are not", () => {
    expect(isMissingTable({ code: "42P01", message: "relation does not exist" })).toBe(true);
    expect(isMissingTable({ code: "PGRST205", message: "Could not find the table 'public.fixed_cost_items'" })).toBe(true);
    expect(isMissingTable({ code: "42501", message: "permission denied" })).toBe(false);
  });
});

describe("Accounting: Fixed stays Owner only (t870u)", () => {
  test("no ACCOUNTING section; BUSINESS shows Earnings and Owners", () => {
    expect(GROUP_ORDER.indexOf("ACCOUNTING" as never)).toBe(-1);
    const owner = railEntries("owner");
    expect(owner.filter((t) => t.group === "BUSINESS").map((t) => t.label)).toEqual(["Earnings", "Owners", "Documents"]);
    expect(owner.some((t) => t.id === "owner_pnl" || t.id === "fixed_costs")).toBe(false);
    expect(FIXED_COSTS_TAB.minTier).toBe("owner");
  });
  test("Managers and Coordinators see no P&L or Fixed Costs destination", () => {
    for (const tier of ["manager", "coordinator", null] as const) {
      expect(visibleTabs(tier).some((t) => (ACCOUNTING_TAB_IDS as readonly string[]).includes(t.id))).toBe(false);
    }
  });
  test("old P&L and Fixed Costs links open Accounting; non-managers go to Overview", () => {
    for (const urlTab of ACCOUNTING_TAB_IDS) {
      expect(resolveAdminTab({ urlTab, tier: "owner", navTabs: visibleTabs("owner") })).toBe("accounting");
      expect(resolveAdminTab({ urlTab, tier: "coordinator", navTabs: visibleTabs("coordinator") })).toBe("overview");
    }
  });
  test("admin shell renders Accounting for Managers+; Fixed is Owner only in the panel and on the server", () => {
    const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
    expect(admin).toMatch(/tab === "accounting" && tierAllows\(tier, "manager"\) && <AccountingPanel/);
    const nav = readFileSync(new URL("../src/lib/accounting-nav.ts", import.meta.url), "utf8");
    expect(nav).toContain('fixed: "owner"');
    const fns = readFileSync(new URL("../src/lib/fixed-costs.functions.ts", import.meta.url), "utf8");
    // Five Fixed Costs functions plus saveNetGoal (the fleet-wide net goal), all Owner only.
    expect((fns.match(/await requireOwner\(context\.userId\)/g) ?? []).length).toBe(6);
  });
  test("migration: owner-only RLS, no anon access", () => {
    const sql = readFileSync(new URL("../supabase/migrations/20261128170000_fixed_costs.sql", import.meta.url), "utf8");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toMatch(/USING \(private\.is_owner\(\)\) WITH CHECK \(private\.is_owner\(\)\)/);
    expect(sql).toMatch(/REVOKE ALL ON public\.fixed_cost_items FROM PUBLIC, anon/);
  });
});

describe("copy", () => {
  const all = [...Object.values(FIXED_COSTS_COPY), ...Object.values(FREQUENCY_LABELS), ...Object.values(ROW_STATUS_LABELS), FIXED_COSTS_TAB.label, FIXED_COSTS_TAB.description];
  test("no em dashes and no deposit wording", () => {
    for (const s of all) {
      expect(s.includes("\u2014")).toBe(false);
      expect(/deposit/i.test(s)).toBe(false);
    }
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(panel.includes("\u2014")).toBe(false);
  });
  test("short Title Case labels", () => {
    for (const s of [...Object.values(FREQUENCY_LABELS), ...Object.values(ROW_STATUS_LABELS), FIXED_COSTS_TAB.label]) {
      expect(s.split(" ").length).toBeLessThanOrEqual(2);
      expect(s.split(" ").every((w) => /^[A-Z0-9&]/.test(w))).toBe(true);
    }
  });
});

describe("Fixed Costs on the Owner P&L", () => {
  const NOW = new Date("2026-11-20T15:00:00Z");
  const vehicles = [V("v1", { status: "rented" }), V("v2", { status: "rented" })];
  const rentals = [{ id: "rent1", vehicle_id: "v1", status: "active", renter: "Ana Diaz" }, { id: "rent2", vehicle_id: "v2", status: "active", renter: "Ben Cole" }];
  const items = [
    I({ kind: "insurance", scope: "fleet", amount: 1000, label: "Roamly" }),
    I({ kind: "gps", scope: "default", amount: 20 }),
    I({ kind: "gps", scope: "fleet", amount: 40, label: "Spare Trackers" }),
    I({ kind: "insurance", scope: "rental", rental_id: "rent1", vehicle_id: "v1", amount: 300 }),
  ];
  const report = buildFixedCosts({ today: "2026-11-20", vehicles, rentals, items });
  const basis = { since: "2026-11-01", cars: report.cars, spareMonthly: report.totals.spareMonthly };
  const directory = (extraExpenses: PnlDir["expenses"] = []): PnlDir => ({
    payments: [
      { id: "p1", vehicleId: "v1", driverId: "d1", rentalId: "rent1", type: "rent", status: "paid", paymentMethod: "zelle", amount: "2000.00", paidDate: "2026-11-05", paymentIntentId: null, invoiceId: null, subscriptionId: null },
      { id: "p2", vehicleId: "v2", driverId: "d2", rentalId: "rent2", type: "rent", status: "paid", paymentMethod: "zelle", amount: "700.00", paidDate: "2026-11-06", paymentIntentId: null, invoiceId: null, subscriptionId: null },
      { id: "p0", vehicleId: "v1", driverId: "d1", rentalId: "rent1", type: "rent", status: "paid", paymentMethod: "zelle", amount: "900.00", paidDate: "2026-10-06", paymentIntentId: null, invoiceId: null, subscriptionId: null },
    ],
    rentals: [
      { id: "rent1", vehicleId: "v1", customerId: null, subscriptionId: null, driverId: "d1", applicationId: null, startDate: "2026-10-01", endDate: null, status: "active" },
      { id: "rent2", vehicleId: "v2", customerId: null, subscriptionId: null, driverId: "d2", applicationId: null, startDate: "2026-10-01", endDate: null, status: "active" },
    ],
    expenses: [{ id: "e0", vehicleId: "v2", category: "repair", amount: "50.00", incurredOn: "2026-11-07", maintenanceRecordId: null }, ...extraExpenses],
    maintenance: [],
    refunds: [],
    vehicles: [
      { id: "v1", year: 2019, make: "Toyota", model: "Camry", licensePlate: "AAA111" },
      { id: "v2", year: 2020, make: "Honda", model: "Civic", licensePlate: "BBB222" },
    ],
    people: [{ driverId: "d1", name: "Ana Diaz" }, { driverId: "d2", name: "Ben Cole" }],
    purchases: [],
  });
  const view = (opts: { fixed?: typeof basis | null; preset?: "this_month" | "last_month"; filter?: { vehicleId?: string; driverId?: string }; expenses?: PnlDir["expenses"] } = {}) => {
    const range = resolvePnlRange({ preset: opts.preset ?? "this_month", now: NOW })!;
    return buildOwnerPnlView({
      directory: directory(opts.expenses), charges: [], feeTxns: [], range: { preset: opts.preset ?? "this_month", ...range },
      filter: opts.filter ?? {}, today: "2026-11-20", revenueKnown: true, allTimeRevenueKnown: true, fixed: opts.fixed === undefined ? basis : opts.fixed,
    })!;
  };

  test("dates read Month Day, Year", () => {
    expect(formatDateUs("2026-12-24")).toBe("Dec 24, 2026");
    expect(formatDateUs("2026-01-05")).toBe("Jan 5, 2026");
    expect(formatDateUs(null)).toBe("");
  });

  test("segments split a range by month, from the start date; a month's bills are booked on its first day", () => {
    const segs = fixedSegments("2026-10-15", "2026-12-10", "2026-11-01");
    expect(segs.map((x) => [x.month, x.from, x.through])).toEqual([["2026-11", "2026-11-01", "2026-11-30"], ["2026-12", "2026-12-01", "2026-12-10"]]);
    expect(segs[0].fraction).toBe(1);
    expect(segs[1].fraction).toBeCloseTo(10 / 31, 10);
    // Both segments hold their month's 1st: the bills count in full, whatever the day-share.
    expect(segs.map((x) => x.costFraction)).toEqual([1, 1]);
    // A week or a day without the 1st holds no bills; the week with it holds the whole month.
    expect(fixedSegments("2026-12-06", "2026-12-12", "2026-11-01").map((x) => x.costFraction)).toEqual([0]);
    expect(fixedSegments("2026-12-08", "2026-12-08", "2026-11-01").map((x) => x.costFraction)).toEqual([0]);
    expect(fixedSegments("2026-11-29", "2026-12-05", "2026-11-01").map((x) => [x.month, x.costFraction])).toEqual([["2026-11", 0], ["2026-12", 1]]);
    expect(fixedSegments("2026-12-01", "2026-12-01", "2026-11-01").map((x) => x.costFraction)).toEqual([1]);
    expect(fixedSegments("2026-10-01", "2026-10-31", "2026-11-01")).toEqual([]);
  });

  test("a month still running is charged in full, no day-share: breakdown and Spare Trackers", () => {
    const v = view();
    const f = 1;
    const cents = (d: number) => Math.round(d * 100);
    expect(v.fixed!.current).toMatchObject({
      commercialCents: 2 * cents(500 * f),
      renterCents: cents(300 * f),
      gpsCents: 2 * cents(20 * f) + cents(40 * f),
      spareCents: cents(40 * f),
    });
    const c = v.fixed!.current!;
    expect(c.totalCents).toBe(c.commercialCents + c.renterCents + c.gpsCents + c.reserveCents);
  });

  test("the reserve shrinks to protect a car's goal and floors at $0", () => {
    const v = view();
    const byCar = (id: string) => view({ filter: { vehicleId: id } }).fixed!.current!;
    // v1 earned $2,000 in 20 of 30 days: room above the prorated goal, full prorated reserve.
    expect(byCar("v1").reserveCents).toBe(Math.round(100 * (20 / 30) * 100));
    // v2 earned $700 less $50 in expenses: well under goal, reserve is $0.
    expect(byCar("v2").reserveCents).toBe(0);
    expect(v.fixed!.current!.reserveCents).toBe(byCar("v1").reserveCents);
  });

  test("net, cars, month by month and all-time subtract Fixed Costs; the reserve does not lower Net", () => {
    const plain = view({ fixed: null });
    const v = view();
    const line = v.fixed!.current!;
    const operating = reserveSetAside(line).expenseCents;
    expect(line.reserveCents).toBeGreaterThan(0);
    expect(plain.fixed ?? null).toBeNull();
    expect(v.current.expenseCents).toBe(plain.current.expenseCents);
    expect(v.current.netCents).toBe(plain.current.netCents! - operating);
    expect(v.current.netCents).toBe(plain.current.netCents! - line.totalCents + line.reserveCents);
    expect(v.previous!.netCents).toBe(plain.previous!.netCents);
    expect(v.change!.fixedCents).toBe(operating);
    expect(v.change!.netCents).toBe(v.current.netCents! - v.previous!.netCents!);
    expect(v.cars.reduce((s, r) => s + (r.fixedCents ?? 0), 0)).toBe(line.totalCents - line.spareCents - line.reserveCents);
    expect(v.cars.every((r) => r.netCents === (plain.cars.find((p) => p.id === r.id)!.netCents - (r.fixedCents ?? 0)))).toBe(true);
    const nov = v.trend.find((p) => p.month === "2026-11")!;
    expect(nov.fixedCents).toBe(operating);
    expect(nov.netCents).toBe(plain.trend.find((p) => p.month === "2026-11")!.netCents! - operating);
    expect(v.trend.find((p) => p.month === "2026-10")!.fixedCents).toBe(0);
    expect(v.allTime.fixedCents).toBe(operating);
    expect(v.allTime.netCents).toBe(plain.allTime.netCents! - operating);
  });

  test("months before the start date carry no Fixed Costs", () => {
    const v = view({ preset: "last_month" });
    expect(v.fixed!.current!.totalCents).toBe(0);
    expect(v.current.netCents).toBe(view({ preset: "last_month", fixed: null }).current.netCents);
  });

  test("a recorded GPS expense is dropped (Fixed Costs charge every car a tracker fee); Insurance expenses stay", () => {
    const extra = [
      { id: "g1", vehicleId: "v1", category: "gps", amount: "13.95", incurredOn: "2026-11-09", maintenanceRecordId: null },
      { id: "g2", vehicleId: "v1", category: "gps", amount: "9.00", incurredOn: "2026-10-09", maintenanceRecordId: null },
      { id: "i1", vehicleId: "v1", category: "insurance", amount: "361.44", incurredOn: "2026-11-10", maintenanceRecordId: null },
    ];
    const v = view({ expenses: extra });
    // g1 is covered. g2 is before the start date and stays. Insurance stays: it is a different cost from the policy lines.
    expect(v.fixed!.excludedCount).toBe(1);
    expect(v.fixed!.excludedCents).toBe(1395);
    expect(v.current.expenseCents).toBe(5000 + 36144);
    expect(v.notes.some((n) => n.includes("left out of Expenses"))).toBe(true);
    expect(view({ fixed: null, expenses: extra }).current.expenseCents).toBe(5000 + 1395 + 36144);
  });

  test("a car filter charges only that car; a renter filter charges nothing but the company totals still show it", () => {
    const one = view({ filter: { vehicleId: "v2" } }).fixed!.current!;
    expect(one.spareCents).toBe(0);
    expect(one.commercialCents).toBe(50000);
    expect(one.renterCents).toBe(0);
    const renter = view({ filter: { driverId: "d1" } });
    expect(renter.fixed!.current).toBeNull();
    expect(renter.current.netCents).toBe(view({ fixed: null, filter: { driverId: "d1" } }).current.netCents);
    expect(renter.allTime.fixedCents).toBe(view().allTime.fixedCents);
    expect(renter.notes.some((n) => n.includes("does not subtract Fixed Costs"))).toBe(true);
  });

  test("CSV carries the Fixed Costs lines only when they are on", () => {
    const csv = ownerPnlViewCsv(view());
    for (const label of ["Fixed Costs,", "Fleet Insurance,", "Renters Insurance,", "Active GPS Trackers And Spare GPS Trackers,", "Reserve Set-Aside,", "Net After Reserve,", "All-Time Fixed Costs,"]) expect(csv).toContain(label);
    expect(csv).not.toContain("Maintenance Reserve");
    expect(ownerPnlViewCsv(view({ fixed: null }))).not.toContain("Fixed Costs");
  });

  test("the Fixed Costs page net uses the same math as the P&L", () => {
    const v = view();
    const month = v.fixed!.months.find((m) => m.month === "2026-11")!;
    const net = buildCarNet({
      cars: report.cars,
      revenueByVehicle: Object.fromEntries(month.cars.map((c) => [c.vehicleId, c.revenue])),
      expensesByVehicle: Object.fromEntries(month.cars.map((c) => [c.vehicleId, c.expenses])),
      overheadMonthly: basis.spareMonthly,
      fraction: month.fraction,
      costFraction: month.costFraction,
    });
    expect(Math.round(net.totals.cost * 100)).toBe(v.fixed!.current!.totalCents - v.fixed!.current!.spareCents);
    expect(Math.round(net.totals.overhead * 100)).toBe(v.fixed!.current!.spareCents);
    expect(Math.round(net.totals.net! * 100) + v.fixed!.current!.reserveCents).toBe(v.cars.reduce((s, r) => s + r.netCents, 0));
  });

  test("the P&L panel shows the lines and dates without dashes", () => {
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    const lines = readFileSync(new URL("../src/lib/earnings-overview.ts", import.meta.url), "utf8");
    for (const text of ['line("commercial", FLEET_INSURANCE', 'line("renter_insurance", RENTERS_INSURANCE', "Reserve Set-Aside"]) expect(lines).toContain(text);
    expect(panel).toContain('data-testid="pnl-statement"');
    expect(panel).not.toContain("Revenue Vs Expenses");
    // t918u: the range is one compact line on the Accounting summary line, built by compactRange.
    expect(readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8")).toContain("compactRange(earningsView.from, earningsView.through, earningsView.compareFrom, earningsView.compareThrough, dayNow)");
    // t870u: no all-time figures under another period, so the All-Time Fixed Costs card is gone.
    expect(panel).not.toContain("All-Time Fixed Costs");
    expect(panel).not.toContain("{view.from} –");
  });
});

describe("insurance labels (Dolmar, Nov 28 2026)", () => {
  test("Fixed Costs says Fleet Insurance and Renters Insurance, never the insurer name", async () => {
    const { FIXED_COSTS_COPY } = await import("../src/lib/fixed-costs");
    expect(FIXED_COSTS_COPY.roamlyTotal).toBe("Fleet Insurance");
    expect(FIXED_COSTS_COPY.roamly).toBe("Fleet Insurance");
    expect(FIXED_COSTS_COPY.renterTotal).toBe("Renters Insurance");
    expect(FIXED_COSTS_COPY.renterPolicy).toBe("Renters Insurance");
    expect(FIXED_COSTS_COPY.noRenterPolicies).toBe("No Renters Insurance Yet");
    const copy = Object.values(FIXED_COSTS_COPY).join(" | ");
    expect(copy).not.toMatch(/Roamly/i);
    expect(copy).not.toMatch(/Renter Polic/);
  });
  test("the P&L Fixed Costs rows say Renters Insurance", () => {
    for (const file of ["src/lib/earnings-overview.ts", "src/lib/owner-pnl-range.ts"]) {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("RENTERS_INSURANCE");
      expect(src).not.toContain('"Renter Policy"');
      expect(src).not.toMatch(/Roamly/);
    }
  });
});

describe("monthly budget page (Dolmar, Nov 28 2026)", () => {
  const V2 = (id: string, extra: Record<string, unknown> = {}) => ({ id, year: 2020, make: "Honda", model: "Civic", license_plate: `P${id}`, vin: `VIN${id}`, status: "available", archived_at: null, weekly_rate: null, gps_device_id: `GPS${id}`, ...extra });
  const I2 = (o: Record<string, unknown>) => ({ id: Math.random().toString(36).slice(2), vehicle_id: null, rental_id: null, label: null, provider: null, frequency: "monthly", next_due_on: null, active: true, notes: null, ...o }) as any;
  const vehicles = [V2("a", { status: "rented", weekly_rate: 300 }), V2("b", { weekly_rate: 375 }), V2("c")];
  const rentals = [{ id: "ra", vehicle_id: "a", status: "active", renter: "Ana Diaz", weekly_rate: 350 }];
  const items = [
    I2({ kind: "insurance", scope: "fleet", amount: 600 }),
    I2({ kind: "gps", scope: "default", amount: 15 }),
    I2({ kind: "insurance", scope: "rental", rental_id: "ra", vehicle_id: "a", amount: 90 }),
  ];
  const r = buildFixedCosts({ today: "2026-11-28", vehicles: vehicles as any, rentals: rentals as any, items });

  test("revenue is the rental's weekly rate x 52 / 12, else the car's listed rate, else none", () => {
    const by = Object.fromEntries(r.cars.map((c) => [c.vehicleId, c]));
    expect(by.a.weeklyRate).toBe(350);
    expect(by.a.expectedRevenue).toBe(1516.67);
    expect(by.b.weeklyRate).toBe(375);
    expect(by.b.expectedRevenue).toBe(1625);
    expect(by.c.weeklyRate).toBeNull();
    expect(by.c.expectedRevenue).toBeNull();
  });

  test("Monthly Cost is GPS + both insurances + reserve, and the reserve still shrinks to protect the goal", () => {
    const a = carBudget(r.cars.find((c) => c.vehicleId === "a")!);
    // 1516.67 - (200 + 90 + 15) = 1211.67 before reserve: full $100 reserve, net 1111.67.
    expect(a.cost).toBe(405);
    expect(a.reserveApplied).toBe(100);
    expect(a.status).toBe("met");
    const tight = carBudget({ ...r.cars.find((c) => c.vehicleId === "a")!, expectedRevenue: 1350 });
    // 1350 - 305 = 1045 before reserve, so only $45 of reserve fits above the $1,000 goal.
    expect(tight.reserveApplied).toBe(45);
    expect(tight.reserveReduced).toBe(true);
    const none = carBudget(r.cars.find((c) => c.vehicleId === "c")!);
    expect(none.status).toBe("unknown");
    expect(none.reserveApplied).toBe(100);
  });

  test("budget totals give the bills without and with the reserve", () => {
    const b = budgetTotals(r.cars);
    expect(b.commercial).toBe(600);
    expect(b.gps).toBe(45);
    expect(b.renter).toBe(90);
    expect(b.reserve).toBe(300);
    expect(b.cost).toBe(1035);
    expect(b.revenue).toBeNull();
  });

  test("the per car columns are in Dolmar's order and there is no Expenses, Net or month picker", () => {
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    const head = panel.slice(panel.indexOf('data-testid="fixed-cost-columns"'), panel.indexOf("</thead>", panel.indexOf('data-testid="fixed-cost-columns"')));
    const cols = [...head.matchAll(/\{C\.(\w+)\}/g)].map((m) => FIXED_COSTS_COPY[m[1] as keyof typeof FIXED_COSTS_COPY]);
    expect(cols).toEqual(["Vehicle", "Renter", "Rent", "GPS", "Fleet Insurance", "Renters Insurance", "Reserve (Maintenance)", "Monthly Cost", "Projected Profit", "Goal"]);
    expect(panel).not.toContain("{C.expenses}");
    expect(panel).not.toContain("{C.net}");
    expect(panel).not.toContain("aria-label={C.month}");
    expect(panel).toContain("hint={C.withoutReserve}");
    expect(panel).toContain("hint={C.withReserve}");
    expect(FIXED_COSTS_COPY.withoutReserve).toBe("Without Reserve");
    expect(FIXED_COSTS_COPY.withReserve).toBe("With Reserve");
    expect(FIXED_COSTS_COPY.perCarHint).not.toMatch(/roamly/i);
  });
});

describe("Fixed Costs goal cell and footnote (Dolmar, Nov 29 2026)", () => {
  const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
  test("the goal cell is one non-wrapping row: badge, amount and a compact Override button", () => {
    const cell = panel.slice(panel.indexOf('data-testid="fixed-cost-goal"'), panel.indexOf("</td>", panel.indexOf('data-testid="fixed-cost-goal"')));
    expect(cell).toContain("whitespace-nowrap");
    expect(cell).not.toContain("flex-wrap");
    expect(cell).toContain("<GoalPill");
    expect(cell).toContain("{C.override}");
    expect((cell.match(/\{C\.override\}/g) ?? []).length).toBe(1);
  });
  test("the empty goal state uses the same badge and amount slots", () => {
    const pill = panel.slice(panel.indexOf("function GoalPill("), panel.indexOf("\n}\n", panel.indexOf("function GoalPill(")));
    expect(pill).not.toMatch(/if \(!row\) return/);
    expect(pill).toContain("min-w-[58px]");
    expect(pill).toContain("w-[68px] text-right");
  });
  test("no footnote under the Per Car table", () => {
    expect(panel).not.toContain("budgetNote");
    expect(Object.keys(FIXED_COSTS_COPY)).not.toContain("budgetNote");
    expect(panel).not.toContain("Revenue is the weekly rate");
  });
});

describe("Fixed Costs top cards (Dolmar, Nov 29 2026)", () => {
  const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
  const block = (id: string) => panel.slice(panel.indexOf(`data-testid="${id}"`), panel.indexOf("</div>", panel.indexOf(`data-testid="${id}"`)));
  test("row 1 is two Monthly Cost cards, Without Reserve and With Reserve", () => {
    const row = block("fixed-costs-monthly");
    expect((row.match(/<Total /g) ?? []).length).toBe(2);
    expect((row.match(/label=\{C\.monthlyCost\}/g) ?? []).length).toBe(2);
    expect(FIXED_COSTS_COPY.monthlyCost).toBe("Monthly Cost");
  });
  test("row 2 is GPS, Fleet Insurance, Renters Insurance and Reserve, 2 x 2 on mobile", () => {
    const row = block("fixed-costs-parts");
    expect([...row.matchAll(/<Total [^\n]*?label=\{C\.(\w+)\}/g)].map((m) => FIXED_COSTS_COPY[m[1] as keyof typeof FIXED_COSTS_COPY])).toEqual(["GPS", "Fleet Insurance", "Renters Insurance", "Reserve"]);
    expect(panel).toContain('className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="fixed-costs-parts"');
    expect((panel.match(/<Total /g) ?? []).length).toBe(6);
  });
});

describe("Rent and Revenue columns (Dolmar, Nov 29 2026)", () => {
  test("Revenue is Rent minus Monthly Cost, negative when short, null with no rent", () => {
    expect(carLeftover({ revenue: 1516.67, cost: 516.67 })).toBe(1000);
    expect(carLeftover({ revenue: 300, cost: 347.15 })).toBe(-47.15);
    expect(carLeftover({ revenue: null, cost: 447.15 })).toBeNull();
  });
  test("the All Cars Revenue is all Rent minus every car's Monthly Cost", () => {
    const car = (id: string, expectedRevenue: number | null) => ({ vehicleId: id, vehicle: null, renter: null, roamly: 100, renterPolicy: 0, gps: 15, reserve: 100, reserveOverridden: false, goalOverride: null, weeklyRate: null, expectedRevenue, total: 215, complete: true });
    const b = budgetTotals([car("a", 1516.67), car("b", null)] as any);
    expect(b.rent).toBe(1516.67);
    expect(b.cost).toBe(430);
    expect(b.leftover).toBe(1086.67);
  });
  test("Goal shows only the badge and Override; negatives are red with a minus; '-' with no rent", () => {
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("<GoalPill row={car.expectedRevenue == null ? undefined : n} compact />");
    const lo = panel.slice(panel.indexOf("function Leftover("), panel.indexOf("function GoalPill("));
    expect(lo).toContain("color: STATUS_TEXT.red");
    expect(lo).toContain('value < 0 ? "-" : ""');
    expect(lo).toContain(">-</span>");
    expect(panel).toContain('data-testid="fixed-cost-revenue-total"');
  });
});

describe("top cards match the Per Car table (Dolmar t837u, Nov 29 2026)", () => {
  const cars = Array.from({ length: 11 }, (_, i) => V(`c${i}`, { weekly_rate: 350 }));
  const items = [
    I({ kind: "gps", scope: "default", amount: 13.95, label: "Default GPS" }),
    I({ kind: "gps", scope: "fleet", amount: 83.7, label: "Spare Trackers" }),
    I({ kind: "insurance", scope: "fleet", amount: 666.4, label: "Commercial" }),
  ];
  test("Spare Trackers show as their own line and the cards equal the table Total", () => {
    const report = buildFixedCosts({ today: "2026-11-29", vehicles: cars, rentals: [], items });
    const s = fixedCostSummary(report);
    expect(s.budget.gps).toBe(153.45);
    expect(s.overhead.map((l) => [l.label, l.gps, l.monthly])).toEqual([["Spare GPS Trackers", 83.7, 83.7]]);
    expect(s.total.gps).toBe(237.15);
    expect(s.total.gps).toBe(report.totals.gpsMonthly);
    expect(s.total.commercial).toBe(report.totals.roamlyMonthly);
    expect(s.total.renter).toBe(report.totals.renterPolicyMonthly);
    expect(s.total.withoutReserve).toBe(report.totals.grandMonthly);
    expect(s.total.withReserve).toBe(Math.round((s.budget.cost + s.overheadTotals.monthly) * 100) / 100);
    expect(s.total.withReserve).toBe(Math.round((s.total.withoutReserve + s.total.reserve) * 100) / 100);
  });
  test("a tracker still billing on an archived car is an Overhead line, not hidden", () => {
    const gone = V("old", { status: "sold", license_plate: "OLD1" });
    const report = buildFixedCosts({ today: "2026-11-29", vehicles: [...cars, gone], rentals: [], items: [...items, I({ kind: "gps", scope: "vehicle", vehicle_id: "old", amount: 13.95 })] });
    const s = fixedCostSummary(report);
    expect(s.overhead.map((l) => l.label)).toEqual(["GPS OLD1", "Spare GPS Trackers"]);
    expect(s.total.gps).toBe(report.totals.gpsMonthly);
    expect(s.total.withoutReserve).toBe(report.totals.grandMonthly);
  });
  test("no Overhead lines means the cards equal the All Cars row", () => {
    const report = buildFixedCosts({ today: "2026-11-29", vehicles: cars, rentals: [], items: items.filter((i) => i.scope !== "fleet" || i.kind !== "gps") });
    const s = fixedCostSummary(report);
    expect(s.overhead).toEqual([]);
    expect(s.total.withReserve).toBe(s.budget.cost);
    expect(s.total.gps).toBe(s.budget.gps);
  });
  test("the panel cards and Total row read the one shared summary", () => {
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("const summary = fixedCostSummary(report);");
    expect(panel).toContain("value={money(all.withoutReserve)}");
    expect(panel).toContain("value={money(all.withReserve)}");
    expect(panel).toContain("value={money(all.gps)}");
    expect(panel).toContain('data-testid="fixed-cost-overhead"');
    expect(panel).toContain('data-testid="fixed-cost-grand-total"');
    expect(panel).not.toContain("t.grandMonthly + budget.reserve");
  });
});

describe("Rent is each car's set monthly price (Dolmar t840u, Nov 29 2026)", () => {
  const items = [
    I({ kind: "gps", scope: "default", amount: 13.95 }),
    I({ kind: "gps", scope: "fleet", amount: 83.7, label: "Spare Trackers" }),
    I({ kind: "insurance", scope: "fleet", amount: 666.4 }),
  ];
  test("a set monthly price is the Rent; no monthly price falls back to weekly x 52 / 12, From Weekly", () => {
    expect(carMonthlyRent({ monthly_rate: "1400" }, 350)).toEqual({ amount: 1400, monthlyRate: 1400, source: "monthly" });
    expect(carMonthlyRent({ monthly_rate: null }, 350)).toEqual({ amount: 1516.67, monthlyRate: null, source: "weekly" });
    expect(carMonthlyRent({ monthly_rate: 0 }, 350).source).toBe("weekly");
    expect(carMonthlyRent({ monthly_rate: null }, null)).toEqual({ amount: null, monthlyRate: null, source: null });
  });
  test("the car's monthly price wins over the rental's weekly rate, and a price change shows on the next build", () => {
    const vehicles = [V("a", { status: "rented", weekly_rate: 350, monthly_rate: 1400 } as any), V("b", { weekly_rate: 350 })];
    const rentals = [{ id: "ra", vehicle_id: "a", status: "active", renter: "Ana Diaz", weekly_rate: 350 }];
    const r = buildFixedCosts({ today: "2026-11-29", vehicles, rentals, items });
    const by = Object.fromEntries(r.cars.map((c) => [c.vehicleId, c]));
    expect([by.a.expectedRevenue, by.a.rentSource]).toEqual([1400, "monthly"]);
    expect([by.b.expectedRevenue, by.b.rentSource]).toEqual([1516.67, "weekly"]);
    const changed = buildFixedCosts({ today: "2026-11-29", vehicles: [V("a", { status: "rented", weekly_rate: 350, monthly_rate: 1500 } as any), vehicles[1]], rentals, items });
    expect(changed.cars.find((c) => c.vehicleId === "a")!.expectedRevenue).toBe(1500);
  });
  test("totals stay one calculation: Rent, Revenue, net goal and reserve all use the monthly price", () => {
    const cars = Array.from({ length: 11 }, (_, i) => V(`m${i}`, { weekly_rate: 350, monthly_rate: 1400 } as any));
    const report = buildFixedCosts({ today: "2026-11-29", vehicles: cars, rentals: [], items });
    const s = fixedCostSummary(report);
    expect(s.budget.rent).toBe(15400);
    expect(s.total.rent).toBe(15400);
    expect(s.budget.rows.every((row) => row.revenue === 1400)).toBe(true);
    expect(s.total.leftover).toBe(Math.round((15400 - s.budget.cost - 83.7) * 100) / 100);
    expect(s.total.withoutReserve).toBe(report.totals.grandMonthly);
  });
  test("Fixed Costs reloads when a vehicle is saved, and the server reads monthly_rate", () => {
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    const server = readFileSync(new URL("../src/lib/fixed-costs.server.ts", import.meta.url), "utf8");
    const profile = readFileSync(new URL("../src/components/admin/VehicleProfile.tsx", import.meta.url), "utf8");
    const drawer = readFileSync(new URL("../src/components/admin/VehicleEditorDrawer.tsx", import.meta.url), "utf8");
    expect(server).toContain("weekly_rate,monthly_rate");
    expect(panel).toContain("window.addEventListener(VEHICLE_SAVED_EVENT, onChange)");
    expect(panel).toContain("C.rentFromWeekly");
    expect(profile).toContain("notifyVehicleSaved(vehicleId)");
    expect(drawer).toContain("notifyVehicleSaved(profile.id)");
    expect(FIXED_COSTS_COPY.rentFromWeekly).toBe("From Weekly");
  });
});

describe("Below shows how far under the goal (Dolmar t851u) and Rent shows the weekly rate (Dolmar t852u), Nov 29 2026", () => {
  const items = [
    I({ kind: "gps", scope: "default", amount: 15, label: "Default GPS" }),
    I({ kind: "insurance", scope: "fleet", amount: 300, label: "Fleet" }),
  ];
  test("goalShortfall is goal minus net for Below cars only", () => {
    expect(goalShortfall({ status: "below", net: 980.28, goal: 1000 })).toBe(19.72);
    expect(goalShortfall({ status: "met", net: 1200, goal: 1000 })).toBeNull();
    expect(goalShortfall({ status: "incomplete", net: 1200, goal: 1000 })).toBeNull();
    expect(goalShortfall({ status: "unknown", net: null, goal: 1000 })).toBeNull();
  });
  test("matches the Revenue column and the Goal badge, and respects a per car goal override", () => {
    const vehicles = [V("a", { weekly_rate: 275, monthly_rate: 1100 }), V("b", { weekly_rate: 275, monthly_rate: 1100 }), V("c", { weekly_rate: 500, monthly_rate: 2200 })];
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals: [], items, overrides: { b: { goal: 1500 } } });
    const rows = r.cars.map((c) => carBudget(c));
    const [a, b, c] = rows;
    // a: 1100 - 100 fleet - 15 GPS = 985, reserve cut to $0 -> Revenue 985, $15.00 Under.
    expect(a.status).toBe("below");
    expect(carLeftover(a)).toBe(985);
    expect(goalShortfall(a)).toBe(15);
    expect(goalShortfall(a)).toBe(round(1000 - carLeftover(a)!));
    expect(b.goal).toBe(1500);
    expect(goalShortfall(b)).toBe(round(1500 - carLeftover(b)!));
    expect(goalShortfall(b)).toBe(515);
    expect(c.status).toBe("met");
    expect(goalShortfall(c)).toBeNull();
  });
  test("each car carries its own weekly rate for the Rent cell", () => {
    const vehicles = [V("a", { weekly_rate: 350, monthly_rate: 1400 }), V("b", { weekly_rate: null, monthly_rate: 1400 })];
    const rentals = [{ id: "r1", vehicle_id: "a", status: "active", application_id: null, weekly_rate: 400 }] as any;
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals, items });
    expect(r.cars.find((c) => c.vehicleId === "a")!.listedWeeklyRate).toBe(350);
    expect(r.cars.find((c) => c.vehicleId === "b")!.listedWeeklyRate).toBeNull();
  });
  test("whole dollar amounts for tight cells (Dolmar t853u)", () => {
    expect(wholeDollars(-19.72)).toBe("-$20");
    expect(wholeDollars(1400)).toBe("$1,400");
    expect(wholeDollars(1516.67)).toBe("$1,517");
    expect(wholeDollars(350)).toBe("$350");
    expect(wholeDollars(-0.2)).toBe("$0");
  });
  test("Goal shows a compact red '-$20' under Below with the exact amount in a tooltip; Rent shows '$1,400/mo' and '$350/wk'", () => {
    const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('data-testid="fixed-cost-goal-under"');
    expect(panel).toContain("{wholeDollars(-(goalShortfall(n) as number))}");
    expect(panel).toContain("title={`${money(goalShortfall(n) as number)} ${C.goalBelowTip}`}");
    expect(panel).not.toContain("C.goalUnder");
    expect(panel).not.toContain("Under</");
    expect(panel).toContain('data-testid="fixed-cost-rent-weekly"');
    expect(panel).toContain("{wholeDollars(car.expectedRevenue)}{C.perMonth}");
    expect(panel).toContain("{wholeDollars(car.weeklyRate)}{C.perWeek}");
    expect(panel).toContain("{C.fromWeekly} {wholeDollars(car.weeklyRate)}{C.perWeek}");
    expect(FIXED_COSTS_COPY.goalBelowTip).toBe("below goal");
    expect(FIXED_COSTS_COPY.perMonth).toBe("/mo");
    expect(FIXED_COSTS_COPY.perWeek).toBe("/wk");
    expect(FIXED_COSTS_COPY.fromWeekly).toBe("from");
  });
});
const round = (x: number) => Math.round(x * 100) / 100;

describe("Fixed Costs tabs, search and Vehicles wording (Dolmar t856u, Nov 29 2026)", () => {
  const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
  const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
  test("one tab per section, Vehicles first and the default", () => {
    expect(FIXED_COST_SECTIONS.map((s) => s.label)).toEqual(["Vehicles", "Fleet Insurance", "Renters Insurance", "GPS", "Reserve"]);
    expect(resolveFixedCostSection(undefined)).toBe("vehicles");
    expect(resolveFixedCostSection("")).toBe("vehicles");
    expect(resolveFixedCostSection("nope")).toBe("vehicles");
    expect(resolveFixedCostSection("GPS")).toBe("gps");
    expect(resolveFixedCostSection("reserve")).toBe("reserve");
  });
  test("the tab lives in the URL as &section= and the router keeps it on Fixed Costs", () => {
    expect(admin).toMatch(/section: \[[^\]]*"accounting"[^\]]*\]/);
    expect(panel).toContain("useSearch({ strict: false })");
    expect(panel).toContain('section: id === "vehicles" ? undefined : id');
    expect(panel).toContain('role="tablist"');
    expect(panel).toContain("FIXED_COST_SECTIONS.map(");
  });
  test("each section only shows on its own tab", () => {
    expect(panel).toContain('{section === "vehicles" ? (');
    expect(panel).toContain('{section === "reserve" ? (');
    expect(panel).toContain("groups.filter((g) => g.id === section)");
  });
  test("summary boxes open their tab", () => {
    for (const id of ["gps", "commercial", "renter", "reserve"]) expect(panel).toContain(`onClick={() => setSection("${id}")}`);
  });
  test("the Defaults row is gone; the defaults are edited from the GPS and Renter Insurance tabs", () => {
    expect(panel).not.toContain("{C.defaults}");
    expect(panel).toContain("data-testid={`fixed-costs-default-${dk}`}");
    expect(panel).toContain("draftFromDefault(dk, d)");
    expect(FIXED_COSTS_COPY.defaultShort).toBe("Default");
  });
  test("search matches year, make, model, plate, VIN and its last 6, renter, label and provider", () => {
    const text = fixedCostSearchText({ vehicle: { year: 2021, make: "Toyota", model: "Corolla", plate: "ED40NC", vin: "1HGCM82633A440211" }, renter: "Dan Ruiz", label: "Fleet", provider: "Acme" });
    for (const q of ["2021", "toyota corolla", "ed40", "440211", "1HGCM", "dan", "ruiz toyota", "acme", "fleet", "", "  "]) expect(matchesFixedCostSearch(q, text)).toBe(true);
    for (const q of ["honda", "toyota civic", "zzz"]) expect(matchesFixedCostSearch(q, text)).toBe(false);
    expect(fixedCostSearchText({ vehicle: null, renter: null })).toBe("");
  });
  test("search filters the rows of every tab, shows No Matches, and the totals stay full-fleet", () => {
    expect(panel).toContain('data-testid="fixed-costs-search"');
    expect(panel).toContain("carHits.map((i) =>");
    expect(panel).toContain("rowHits(rows).map((row) =>");
    expect(panel).toContain("noPolicyHits.map((r) =>");
    expect((panel.match(/<NoMatchRow /g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(panel).toContain("{C.totalsAllVehicles}");
    expect(FIXED_COSTS_COPY.noMatches).toBe("No Matches");
    expect(FIXED_COSTS_COPY.totalsAllVehicles).toBe("Totals Are For All Vehicles");
    // Totals are computed from the whole report, never from the filtered rows.
    expect(panel).toContain("{money(budget.rent)}");
    expect(panel).toContain("{budget.met} / {report.cars.length} {C.goalMet}");
    expect(panel).not.toMatch(/<select[\s>]/);
  });
  test("Vehicles wording, not cars", () => {
    expect(FIXED_COSTS_COPY.perCar).toBe("Vehicles");
    expect(FIXED_COSTS_COPY.perVehicle).toBe("Per Vehicle");
    expect(FIXED_COSTS_COPY.totalRow).toBe("All Vehicles");
    for (const k of ["perCarHint", "commercialHint", "gpsHint", "spareHint", "reserveHint", "totalsAllVehicles", "noVehicles", "vehiclesAt"] as const) {
      expect(FIXED_COSTS_COPY[k]).not.toMatch(/\bcars?\b/i);
    }
    expect(panel).not.toContain("Per Car.");
    expect(panel).not.toContain(">No Cars<");
    expect(panel).not.toContain("Cars At");
    for (const v of Object.values(FIXED_COSTS_COPY)) expect(v).not.toContain("\u2014");
  });
});

describe("spare tracker count (Dolmar t857u / t858u, Nov 29 2026)", () => {
  const vehicles = [V("1", { weekly_rate: 350 }), V("2", { weekly_rate: 350 })];
  const panel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
  test("count comes from the label, else amount over the Default GPS price, else the notes", () => {
    expect(spareTrackerCount({ label: "Spare Trackers", notes: null, amount: 83.7, frequency: "monthly" }, 13.95)).toBe(6);
    expect(spareTrackerCount({ label: "Spare Trackers (4)", notes: null, amount: 83.7, frequency: "monthly" }, 13.95)).toBe(4);
    expect(spareTrackerCount({ label: "Spare Trackers", notes: "6 trackers x $13.95. Invoice bills 17 trackers", amount: 80, frequency: "monthly" }, 13.95)).toBe(6);
    expect(spareTrackerCount({ label: "Spare Trackers", notes: null, amount: 80, frequency: "monthly" }, 13.95)).toBeNull();
    expect(spareTrackerCount({ label: "Spare Trackers", notes: null, amount: 13.95, frequency: "monthly" }, 13.95)).toBe(1);
  });
  test("the report carries the count on the line, the overhead row and the totals", () => {
    const items = [
      I({ kind: "gps", scope: "default", amount: 13.95, label: "Default GPS" }),
      I({ kind: "gps", scope: "fleet", amount: 83.7, label: "Spare Trackers" }),
    ];
    const r = buildFixedCosts({ today: "2026-11-28", vehicles, rentals: [], items });
    expect(r.totals.spareCount).toBe(6);
    expect(r.rows.find((x) => x.label === "Spare Trackers")!.trackerCount).toBe(6);
    const s = fixedCostSummary(r);
    expect(s.overhead.map((l) => [l.label, l.trackerCount])).toEqual([["Spare GPS Trackers", 6]]);
    const none = buildFixedCosts({ today: "2026-11-28", vehicles, rentals: [], items: [items[0]] });
    expect(none.totals.spareCount).toBe(0);
  });
  test("labels: '6 Spares', '1 Spare', nothing at 0, 'Spare Trackers (6)'", () => {
    expect(sparesLabel(6, true)).toBe("6 Spares");
    expect(sparesLabel(1, true)).toBe("1 Spare");
    expect(sparesLabel(0, false)).toBe("");
    expect(sparesLabel(null, true)).toBe("Spares");
    expect(sparesLabel(null, false)).toBe("");
    expect(withTrackerCount("Spare Trackers", 6)).toBe("Spare Trackers (6)");
    expect(withTrackerCount("Spare Trackers", 0)).toBe("Spare Trackers");
    expect(withTrackerCount("Spare Trackers", null)).toBe("Spare Trackers");
  });
  test("GPS box reads '11 Vehicles + 6 Spares'; the Spare Trackers rows show the count", () => {
    expect([gpsCarsLabelFn(7), sparesLabel(10, true)].filter(Boolean).join(" · ")).toBe("7 Cars · 10 Spares");
    expect(panel).toContain('[gpsCarsLabel(t.gpsCars), sparesLabel(t.spareCount, summary.overheadTotals.gps > 0)].filter(Boolean).join(" · ")');
    expect(panel).toContain("{withTrackerCount(line.label, line.trackerCount)}");
    expect(panel).toContain("{withTrackerCount(fixedCostDisplayLabel(row, C.fleetLine), row.trackerCount)}");
  });
});

describe("flat monthly bills, reserve by the day (Dolmar, Dec 8 2026)", () => {
  const car = { vehicleId: "c", roamly: 66.64, renterPolicy: 345.19, gps: 13.95, reserve: 100, reserveOverridden: false, goalOverride: null, fleetGoal: 1000, complete: true } as unknown as Parameters<typeof computeCarNet>[0]["car"];
  test("8 days into a month the bills are in full; the reserve is still worked out against the day-share", () => {
    const f = 8 / 31;
    const full = computeCarNet({ car, revenue: 350, expenses: 0, fraction: f, costFraction: 1 });
    const daily = computeCarNet({ car, revenue: 350, expenses: 0, fraction: f });
    expect([full.gpsCost, full.roamlyCost, full.renterCost]).toEqual([13.95, 66.64, 345.19]);
    expect(Math.round((full.gpsCost + full.roamlyCost + full.renterCost) * 100)).toBe(42578);
    // The set-aside, its target and the goal do not move.
    expect(full.reserveApplied).toBe(daily.reserveApplied);
    expect(full.reserveTarget).toBe(daily.reserveTarget);
    expect(full.goal).toBe(daily.goal);
    // Net carries the whole month of bills.
    expect(Math.round(full.net! * 100)).toBe(Math.round((350 - 425.78 - full.reserveApplied) * 100));
  });
  test("a day or week without the 1st carries no bills", () => {
    const none = computeCarNet({ car, revenue: 50, expenses: 0, fraction: 1 / 31, costFraction: 0 });
    expect([none.gpsCost, none.roamlyCost, none.renterCost]).toEqual([0, 0, 0]);
  });
});
