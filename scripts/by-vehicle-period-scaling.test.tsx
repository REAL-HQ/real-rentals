// Earnings > Overview > By Vehicle: Day | Week | Month | Year | All Time (Dolmar, Dec 8 2026).
// Projected Net and the goal scale with the period, "so far" marks a period still running,
// Payback shows under All Time only, and the one saved Goal reaches By Vehicle and Fixed > Vehicles.
// Run: bun test scripts/by-vehicle-period-scaling.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  dayRangeLabel, defaultVehicleTableScope, monthShare, monthsText, projectionFactor, scaleProjected, shiftVehicleDate,
  vehicleTablePeriod, vehicleTableScope, vehicleTableSearch, withVehicleMonth, withVehicleView, withVehicleYear,
} from "../src/lib/by-vehicle-period";
import { NET_GOAL_PER_CAR, NET_GOAL_SETTING, buildFixedCosts, carBudget, cleanNetGoal, computeCarNet, goalStatusLabel, projectedCarNet, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { firstRentalByCar } from "../src/lib/owner-pnl-range";
import { ActualNetCell, ProjectedNetCell, actualNetHelp, fixedColumnHelp, goalGap, projectedNetHelp, scaleCarProjection } from "../src/components/admin/OwnerPnlPanel";
import { parseGoalInput } from "../src/components/admin/accounting/ByVehicleControls";
import { STATUS_TEXT } from "../src/lib/status-colors";

const TODAY = "2026-12-08";
const SINCE = "2026-11-01";
const BASE = defaultVehicleTableScope(TODAY);
const P = (patch: Partial<typeof BASE>) => vehicleTablePeriod({ ...BASE, ...patch }, TODAY);
// Dolmar's car: $1,219.41 a month projected against the $1,000 goal.
const MONTHLY = { netCents: 121_941, goalCents: NET_GOAL_PER_CAR * 100, goalOverridden: false, status: "met" as const };
const scaled = (patch: Partial<typeof BASE>, firstRentalDate: string | null = "2026-10-15") =>
  scaleCarProjection({ projected: MONTHLY, firstRentalDate }, { period: P(patch), since: SINCE, today: TODAY })!;

describe("periods: labels, windows and the arrows", () => {
  test("each view names its period the way the Actual Net tooltip says it", () => {
    expect(P({}).label).toBe("December 2026");
    expect(P({ view: "week" }).label).toBe("Week of Dec 6–12, 2026");
    expect(P({ view: "day", date: "2026-12-07" }).label).toBe("Dec 7, 2026");
    expect(P({ view: "year" }).label).toBe("All of 2026");
    expect(P({ view: "year", allTime: true }).label).toBe("All Time");
    expect(dayRangeLabel("2026-11-29", "2026-12-05")).toBe("Nov 29 – Dec 5, 2026");
    expect(dayRangeLabel("2026-12-27", "2027-01-02")).toBe("Dec 27, 2026 – Jan 2, 2027");
    for (const kind of [P({}), P({ view: "week" }), P({ view: "day" }), P({ view: "year" }), P({ allTime: true })]) expect(actualNetHelp(kind)).toContain(`for ${kind.label}`);
  });

  test("weeks run Sunday to Saturday; a current period reads through today, a past one in full, All Time is the all-time read", () => {
    expect(P({ view: "week" }).read).toEqual({ preset: "custom", from: "2026-12-06", through: TODAY });
    expect(P({ view: "week", date: "2026-12-02" }).read).toEqual({ preset: "custom", from: "2026-11-29", through: "2026-12-05" });
    expect(P({ view: "day" }).read).toEqual({ preset: "custom", from: TODAY, through: TODAY });
    expect(P({ view: "day", date: "2026-12-07" }).read).toEqual({ preset: "custom", from: "2026-12-07", through: "2026-12-07" });
    expect(P({ view: "year", allTime: true }).read).toEqual({ preset: "all_time" });
  });

  test("Day and Week step with arrows; Next is off for a period that has not started; other views have none", () => {
    expect(shiftVehicleDate({ view: "day", allTime: false, date: TODAY }, -1, TODAY)).toBe("2026-12-07");
    expect(shiftVehicleDate({ view: "day", allTime: false, date: TODAY }, 1, TODAY)).toBeNull();
    expect(shiftVehicleDate({ view: "day", allTime: false, date: "2026-12-06" }, 1, TODAY)).toBe("2026-12-07");
    expect(shiftVehicleDate({ view: "week", allTime: false, date: TODAY }, -1, TODAY)).toBe("2026-11-29");
    expect(shiftVehicleDate({ view: "week", allTime: false, date: TODAY }, 1, TODAY)).toBeNull();
    expect(shiftVehicleDate({ view: "week", allTime: false, date: "2026-11-30" }, 1, TODAY)).toBe("2026-12-06");
    expect(shiftVehicleDate({ view: "month", allTime: false, date: TODAY }, -1, TODAY)).toBeNull();
    expect(shiftVehicleDate({ view: "year", allTime: true, date: TODAY }, -1, TODAY)).toBeNull();
  });

  test("the URL keeps the view, the day or week, the month, the year and the car; unknown values are the default", () => {
    const VCAR = "11111111-2222-4333-8444-555555555555";
    const cases = [
      { ...BASE, view: "week" as const, date: "2026-11-29", month: 11, vehicleId: VCAR },
      { ...BASE, view: "day" as const, date: "2026-12-07" },
      { ...BASE, view: "year" as const, year: 2025 },
      { ...BASE, view: "year" as const, allTime: true },
      { ...BASE, month: 11 },
    ];
    for (const scope of cases) expect(vehicleTableScope(vehicleTableSearch(scope, TODAY), TODAY)).toEqual(scope);
    expect(vehicleTableSearch({ ...BASE, view: "week" }, TODAY)).toEqual({ vview: "week", vdate: undefined, vmonth: undefined, vyear: undefined, vcar: undefined });
    expect(vehicleTableSearch({ ...BASE, view: "year", allTime: true }, TODAY).vyear).toBe("all");
    // A future day, a bad view or a bad year falls back.
    expect(vehicleTableScope({ vview: "day", vdate: "2027-01-01" }, TODAY).date).toBe(TODAY);
    expect(vehicleTableScope({ vview: "fortnight", vyear: "soon" }, TODAY)).toEqual(BASE);
  });

  test("the controls agree: a month is the Month view, a year keeps the view, All Time is its own toggle choice", () => {
    expect(withVehicleMonth(BASE, null, TODAY)).toMatchObject({ view: "year", allTime: false, year: 2026 });
    expect(withVehicleMonth({ ...BASE, view: "year" }, 11, TODAY)).toMatchObject({ view: "month", month: 11 });
    expect(withVehicleYear(BASE, null, TODAY)).toMatchObject({ view: "year", allTime: true });
    expect(withVehicleYear({ ...BASE, view: "year", allTime: true }, 2025, TODAY)).toMatchObject({ view: "year", allTime: false, year: 2025 });
    expect(withVehicleView({ ...BASE, view: "year", allTime: true }, "month", TODAY)).toMatchObject({ view: "month", allTime: false, year: 2026, month: 12 });
    expect(withVehicleView(BASE, "week", TODAY)).toMatchObject({ view: "week", date: TODAY });
    // All Time left the Year dropdown: the chart's shared controls no longer offer it.
    const shared = readFileSync(new URL("../src/components/admin/accounting/EarningsScopeFilters.tsx", import.meta.url), "utf8");
    expect(shared).not.toContain("All Time");
  });
});

describe("Projected Net and the goal scale with the period", () => {
  test("monthShare counts each month by the day", () => {
    expect(monthShare("2026-12-01", "2026-12-31")).toBe(1);
    expect(monthShare("2026-01-01", "2026-12-31")).toBeCloseTo(12, 10);
    expect(monthShare("2026-12-06", "2026-12-12")).toBeCloseTo(7 / 31, 10);
    expect(monthShare("2026-11-29", "2026-12-05")).toBeCloseTo(2 / 30 + 5 / 31, 10);
    expect(monthShare("2026-12-09", "2026-12-08")).toBe(0);
  });

  test("Month: the full-month figure and the monthly goal, even while the month is still running", () => {
    const m = scaled({});
    expect(m.factor).toBe(1);
    expect(m.netCents).toBe(121_941);
    expect(m.goalCents).toBe(100_000);
    expect(goalGap(m)).toEqual({ text: "+$219.41", met: true });
  });

  test("Day: monthly x 1 / days in the month, the goal scaled the same way", () => {
    const d = scaled({ view: "day", date: "2026-12-07" });
    expect(d.factor).toBeCloseTo(1 / 31, 10);
    expect(d.netCents).toBe(Math.round(121_941 / 31));
    expect(d.goalCents).toBe(Math.round(100_000 / 31));
    expect(goalGap(d)!.text).toBe("+$7.08");
  });

  test("Week: monthly x 7 / days in the month, full week even when it is still running", () => {
    const w = scaled({ view: "week" });
    expect(w.factor).toBeCloseTo(7 / 31, 10);
    expect(w.netCents).toBe(Math.round(121_941 * 7 / 31));
    expect(w.goalCents).toBe(Math.round(100_000 * 7 / 31));
    // A week across two months counts each part against its own month.
    expect(scaled({ view: "week", date: "2026-12-01" }).factor).toBeCloseTo(2 / 30 + 5 / 31, 10);
  });

  test("Year: the full year, counted from the later of Jan 1, the car's first rental and the Fixed Costs start", () => {
    // Rented since October, data from Nov 1: November and December.
    const y = scaled({ view: "year" });
    expect(y.factor).toBeCloseTo(2, 10);
    expect(y.netCents).toBe(243_882);
    expect(y.goalCents).toBe(200_000);
    // First rented Dec 6: Dec 6 through Dec 31.
    expect(scaled({ view: "year" }, "2026-12-06").factor).toBeCloseTo(26 / 31, 10);
    // Never rented: from the Fixed Costs start.
    expect(scaled({ view: "year" }, null).factor).toBeCloseTo(2, 10);
    // A year with nothing to count has no figure.
    expect(scaled({ view: "year", year: 2025 }).netCents).toBeNull();
    // A later full year is 12 months.
    expect(projectionFactor({ kind: "year", from: "2027-01-01", end: "2027-12-31" }, { firstRentalDate: "2026-10-15", since: SINCE }, "2027-06-01")).toBeCloseTo(12, 10);
  });

  test("All Time: months since the later of the first rental and Nov 1 2026, through the end of this year, where the projection ends", () => {
    const a = scaled({ view: "year", allTime: true });
    expect(a.factor).toBeCloseTo(2, 10);
    expect(a.netCents).toBe(Math.round(121_941 * 2));
    expect(a.goalCents).toBe(Math.round(100_000 * 2));
    expect(scaled({ view: "year", allTime: true }, "2026-12-06").factor).toBeCloseTo(26 / 31, 10);
  });

  test("the goal is never hardcoded: an override or a new fleet goal scales by the same factor", () => {
    const own = scaleProjected({ netCents: 139_667, goalCents: 145_000, goalOverridden: true }, 2);
    expect(own.goalCents).toBe(290_000);
    expect(own.monthlyGoalCents).toBe(145_000);
    // A saved fleet goal of $1,200 replaces the default for cars without an override, at once.
    const w = scaleCarProjection({ projected: MONTHLY, firstRentalDate: null }, { period: P({ view: "week" }), since: SINCE, today: TODAY, fleetGoalCents: 120_000 })!;
    expect(w.goalCents).toBe(Math.round(120_000 * 7 / 31));
    const kept = scaleCarProjection({ projected: { ...MONTHLY, goalCents: 145_000, goalOverridden: true }, firstRentalDate: null }, { period: P({}), since: SINCE, today: TODAY, fleetGoalCents: 120_000 })!;
    expect(kept.goalCents).toBe(145_000);
  });

  test("the cell and the column tooltip show the scaled goal and gap", () => {
    const w = scaled({ view: "week" });
    const html = renderToStaticMarkup(<ProjectedNetCell projected={w} period={P({ view: "week" })} />);
    expect(html).toContain("Net Goal for Week of Dec 6–12, 2026: $225.81 ($1,000.00 a month × 0.23 months)");
    expect(html).toContain("+$49.54 over the goal");
    expect(html).toContain(`Projected: $1,219.41 a month × ${monthsText(7 / 31)}`);
    expect(html).toMatch(/color:#111114[^>]*>\$275\.35</);
    expect(projectedNetHelp(P({ view: "year" }), 120_000)).toContain("$1,200.00 a month per car");
    // The projection is the one definition for every period; only the goal is still scaled from the monthly figure.
    for (const period of [P({ view: "year" }), P({ allTime: true }), P({ view: "day" }), P({})]) {
      expect(projectedNetHelp(period, 100_000)).toContain("Projected Revenue minus Projected Expenses for the whole of");
      expect(projectedNetHelp(period, 100_000)).toContain("scaled to the period");
    }
  });

  test("a car's first rental is the earliest rental that ran, never a reservation", () => {
    const map = firstRentalByCar([
      { vehicleId: "v1", status: "closed", startDate: "2026-10-15" },
      { vehicleId: "v1", status: "active", startDate: "2026-12-01" },
      { vehicleId: "v2", status: "pending_reservation", startDate: "2026-11-01" },
      { vehicleId: "v3", status: "active", startDate: "2026-12-20" },
    ], TODAY);
    expect(map.get("v1")).toBe("2026-10-15");
    expect(map.has("v2")).toBe(false);
    expect(map.has("v3")).toBe(false);
  });
});

describe('"so far"', () => {
  test("the current day, week, month and year are still running; finished periods and All Time are not", () => {
    expect(P({}).soFar).toBe(true);
    expect(P({ view: "week" }).soFar).toBe(true);
    expect(P({ view: "day" }).soFar).toBe(true);
    expect(P({ view: "year" }).soFar).toBe(true);
    expect(P({ month: 11 }).soFar).toBe(false);
    expect(P({ view: "week", date: "2026-12-01" }).soFar).toBe(false);
    expect(P({ view: "day", date: "2026-12-07" }).soFar).toBe(false);
    expect(P({ view: "year", year: 2025 }).soFar).toBe(false);
    expect(P({ view: "year", allTime: true }).soFar).toBe(false);
  });

  test("the tag's tooltip gives the exact to-date range", () => {
    expect(P({}).toDate).toBe("Dec 1–8, 2026 (month to date)");
    expect(vehicleTablePeriod({ ...BASE, date: "2026-12-07" }, "2026-12-07").toDate).toBe("Dec 1–7, 2026 (month to date)");
    expect(P({ view: "week" }).toDate).toBe("Dec 6–8, 2026 (week to date)");
    expect(P({ view: "year" }).toDate).toBe("Jan 1 – Dec 8, 2026 (year to date)");
    expect(P({ view: "day" }).toDate).toBe("Dec 8, 2026 (today so far)");
    expect(P({ month: 11 }).toDate).toBeNull();
  });

  test("Actual Net is dark with a gray so far under it only while the period runs", () => {
    const running = renderToStaticMarkup(<ActualNetCell cents={37_007} period={P({})} />);
    expect(running).toMatch(/color:#111114[^>]*>\$370\.07</);
    expect(running).not.toContain(STATUS_TEXT.green);
    expect(running).toContain(">so far<");
    expect(running).toContain(STATUS_TEXT.gray);
    expect(running).toContain("So Far: Dec 1–8, 2026 (month to date)");
    const done = renderToStaticMarkup(<ActualNetCell cents={37_007} period={P({ month: 11 })} />);
    expect(done).toContain("$370.07");
    expect(done).not.toContain("so far");
    expect(renderToStaticMarkup(<ActualNetCell cents={37_007} period={P({ view: "year", allTime: true })} />)).not.toContain("so far");
    // A loss is red.
    expect(renderToStaticMarkup(<ActualNetCell cents={-1_245} period={P({ month: 11 })} />)).toContain(STATUS_TEXT.red);
  });

  test("the Fixed Costs and Actual Net tooltips say the running period stops today and Projected Net does not", () => {
    for (const help of [actualNetHelp(P({})), fixedColumnHelp(P({}))]) {
      expect(help).toContain("run through today: Dec 1–8, 2026 (month to date)");
      expect(help).toContain("match the Actual Net (So Far) card");
      expect(help).toContain("Projected Net is the full-period figure.");
    }
    expect(actualNetHelp(P({ month: 11 }))).not.toContain("still running");
    expect(fixedColumnHelp(P({ view: "week", date: "2026-12-01" }))).toContain("flat monthly fees: each month counts in full from the 1st");
    for (const help of [fixedColumnHelp(P({ view: "week", date: "2026-12-01" })), fixedColumnHelp(null)]) expect(help).not.toMatch(/prorated|by the day|share/i);
  });
});

describe("Payback", () => {
  const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
  test("the column and its cells are drawn under All Time only", () => {
    expect(panel).toContain('const allTime = (carView ?? view).preset === "all_time";');
    expect(panel).toMatch(/\{allTime \? <SortHead[^>]*label="Payback"/);
    expect(panel).toMatch(/\{allTime \? <td[^>]*data-testid="pnl-car-payback"/);
    expect(panel.match(/label="Payback"/g)!.length).toBe(1);
    expect(panel.match(/pnl-car-payback/g)!.length).toBe(1);
  });
  test("only the All Time choice reads all time; every other view is a dated read", () => {
    for (const patch of [{}, { view: "day" as const }, { view: "week" as const }, { view: "year" as const }, { month: 11 }]) expect(P(patch).read!.preset).toBe("custom");
    expect(P({ view: "year", allTime: true }).read!.preset).toBe("all_time");
  });
});

describe("the Goal: one fleet-wide value", () => {
  let n = 0;
  const V = (id: string, weekly: number | null): FixedCostVehicle => ({ id, year: 2015, make: "Ford", model: "Fusion", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null, weekly_rate: weekly } as FixedCostVehicle);
  const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({ id: `g${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null, amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra });
  const build = (goal?: number) => buildFixedCosts({
    today: TODAY, vehicles: [V("v1", 350)], rentals: [],
    items: [I({ kind: "gps", scope: "default", amount: 20 }), I({ kind: "insurance", scope: "fleet", amount: 100, label: "Commercial" })],
    ...(goal == null ? {} : { goal }),
  });

  test("the default is $1,000 and the constant stays the default", () => {
    expect(NET_GOAL_PER_CAR).toBe(1000);
    expect(build().netGoal).toBe(1000);
    expect(cleanNetGoal(null)).toBe(1000);
    expect(cleanNetGoal("abc")).toBe(1000);
    expect(cleanNetGoal(-5)).toBe(1000);
    expect(cleanNetGoal(1500)).toBe(1500);
    expect(NET_GOAL_SETTING).toBe("fixed_costs_net_goal");
  });

  test("a saved goal flows to By Vehicle and to Fixed > Vehicles from the same report", () => {
    const base = build();
    const raised = build(1450);
    const car = raised.cars[0]!;
    // By Vehicle: the Projected Net goal and its gap line.
    const byVehicle = projectedCarNet(car);
    expect(byVehicle.goalCents).toBe(145_000);
    expect(byVehicle.goalOverridden).toBe(false);
    // Fixed > Vehicles: the same goal on the budget row, its Met / Below, and the header figure.
    const fixedRow = carBudget(car);
    expect(fixedRow.goal).toBe(1450);
    expect(Math.round(fixedRow.goal * 100)).toBe(byVehicle.goalCents);
    expect(raised.netGoal).toBe(1450);
    expect(projectedCarNet(base.cars[0]!).status).toBe("met");
    expect(byVehicle.status).toBe("below");
    expect(fixedRow.status).toBe(byVehicle.status!);
    expect(goalStatusLabel(fixedRow.status)).toBe("Below");
    // The P&L's by-the-day math reads it too, scaled by the share of the month.
    expect(computeCarNet({ car, revenue: 100, expenses: 0, fraction: 0.5 }).goal).toBe(725);
    // A car's own override still wins.
    const own = buildFixedCosts({ today: TODAY, vehicles: [V("v1", 350)], rentals: [], items: [], overrides: { v1: { goal: 900 } }, goal: 1450 });
    expect(carBudget(own.cars[0]!).goal).toBe(900);
  });

  test("both screens read the report's goal; nothing reads the constant directly but the default", () => {
    const fixedPanel = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(fixedPanel).toContain("const fleetGoal = report.netGoal ?? NET_GOAL_PER_CAR;");
    expect(fixedPanel.match(/NET_GOAL_PER_CAR/g)!.length).toBe(2);
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(accounting).toContain("savedGoal ?? owner.view?.fixed?.netGoal ?? NET_GOAL_PER_CAR");
    expect(accounting).toContain("{carPeriodOn ? <NetGoalButton goal={netGoal} onSaved={onGoalSaved} /> : null}");
    const server = readFileSync(new URL("../src/lib/fixed-costs.server.ts", import.meta.url), "utf8");
    expect(server).toContain('.eq("key", NET_GOAL_SETTING)');
    const fns = readFileSync(new URL("../src/lib/fixed-costs.functions.ts", import.meta.url), "utf8");
    const save = fns.slice(fns.indexOf("export const saveNetGoal"));
    expect(save).toContain("requireOwner(context.userId)");
    expect(save).toContain("logAudit(");
    for (const file of [fixedPanel, accounting, readFileSync(new URL("../src/components/admin/accounting/ByVehicleControls.tsx", import.meta.url), "utf8")]) expect(file).not.toContain("localStorage");
  });

  test("the Goal input takes dollars only", () => {
    expect(parseGoalInput("1000")).toBe(1000);
    expect(parseGoalInput("$1,250.50")).toBe(1250.5);
    expect(parseGoalInput("")).toBeNull();
    expect(parseGoalInput("-5")).toBeNull();
    expect(parseGoalInput("abc")).toBeNull();
    expect(parseGoalInput("1000000")).toBeNull();
  });
});
