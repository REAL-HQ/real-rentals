// Earnings > Overview: ONE pinned filter bar for the whole page, the "By Month" dropdown pill, the
// pinned Total row, every fleet car listed and out-of-fleet cars hidden (Dolmar, Dec 8 2026).
// No existing money figure is changed here: the totals are checked against the rows they sum.
// Run: bun test scripts/earnings-one-bar.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  BREAKDOWN_GRAINS, breakdownGrain, breakdownGrainLabel, breakdownGrainSearch, defaultEarningsPageScope, earningsLeaveSearch,
  earningsPageDates, earningsPageLabel, earningsPagePeriod, earningsPageScope, earningsPageSearch, earningsPageWindow, earningsScopeFromRange,
  withPageBar, withPageMonth, withPageYear, type EarningsPageScope,
} from "../src/lib/earnings-page-scope";
import { breakdownRows } from "../src/lib/earnings-breakdown";
import { buildEarningsHub, earningsChartMonths, earningsChartYears, monthlyExpenseCents } from "../src/lib/earnings-hub";
import { outlookForYear, outlookForYears } from "../src/lib/earnings-outlook";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import { OUT_OF_FLEET_STATUSES, buildFixedCosts, isInFleet, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { ProjectedNetCell, carTotals, fleetCars, goalGap, scaleCarProjection, searchCarRows } from "../src/components/admin/OwnerPnlPanel";
import { STATUS_TEXT } from "../src/lib/status-colors";

const TODAY = "2026-12-08";
const NOW = new Date("2026-12-08T15:00:00Z");
const BASE = defaultEarningsPageScope(TODAY);
const CAR = "11111111-2222-4333-8444-555555555555";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const panel = read("src/components/admin/accounting/AccountingPanel.tsx");
const report = read("src/components/admin/OwnerPnlPanel.tsx");
const hub = read("src/components/admin/accounting/EarningsHubHeader.tsx");

describe("one pinned filter bar drives the whole page", () => {
  test("the default is the current month, the current year and All Vehicles, with nothing in the URL", () => {
    expect(BASE).toEqual({ year: 2026, month: 12, vehicleId: "" });
    expect(earningsPageScope({}, TODAY)).toEqual(BASE);
    const search = earningsPageSearch(BASE, TODAY);
    expect(search.em).toBeUndefined();
    expect(search.ey).toBeUndefined();
    expect(search.car).toBeUndefined();
    expect(earningsPageWindow(BASE, TODAY)).toEqual({ preset: "custom", from: "2026-12-01", through: TODAY });
  });

  test("URL round trip: a month, All Months of a year, All Years and a vehicle all come back after a refresh", () => {
    const scopes: EarningsPageScope[] = [
      BASE,
      { year: 2026, month: 11, vehicleId: "" },
      { year: 2026, month: null, vehicleId: CAR },
      { year: 2025, month: 3, vehicleId: "" },
      { year: 2025, month: null, vehicleId: "" },
      { year: null, month: null, vehicleId: CAR },
    ];
    for (const scope of scopes) expect(earningsPageScope(earningsPageSearch(scope, TODAY), TODAY)).toEqual(scope);
    expect(earningsPageSearch({ year: 2026, month: 11, vehicleId: "" }, TODAY)).toMatchObject({ em: "11", ey: "2026" });
    expect(earningsPageSearch({ year: 2026, month: null, vehicleId: "" }, TODAY)).toMatchObject({ em: "all", ey: "2026" });
    expect(earningsPageSearch({ year: null, month: null, vehicleId: "" }, TODAY)).toMatchObject({ em: undefined, ey: "all" });
    // Hand-edited values fall back instead of breaking the page.
    expect(earningsPageScope({ em: "13", ey: "1999", car: "nope" }, TODAY)).toEqual(BASE);
    expect(earningsPageScope({ ey: "2031" }, TODAY).year).toBe(2026);
  });

  test("every control writes the bar's keys and clears every retired period key", () => {
    const written = earningsPageSearch({ year: 2026, month: 11, vehicleId: CAR }, TODAY);
    for (const key of ["period", "from", "through", "vmonth", "vyear", "vview", "vdate", "vday", "vcar"] as const) {
      expect(key in written).toBe(true);
      expect(written[key]).toBeUndefined();
    }
    expect(written.car).toBe(CAR);
  });

  test("the windows: a month or year still running stops today; a finished one is whole; All Years is all time; a month not started has nothing to read", () => {
    expect(earningsPageWindow({ year: 2026, month: 11 }, TODAY)).toEqual({ preset: "custom", from: "2026-11-01", through: "2026-11-30" });
    expect(earningsPageWindow({ year: 2026, month: null }, TODAY)).toEqual({ preset: "custom", from: "2026-01-01", through: TODAY });
    expect(earningsPageWindow({ year: 2025, month: null }, TODAY)).toEqual({ preset: "custom", from: "2025-01-01", through: "2025-12-31" });
    expect(earningsPageWindow({ year: null, month: null }, TODAY)).toEqual({ preset: "all_time" });
    expect(earningsPageWindow({ year: 2026, month: 3 }, "2026-02-10")).toBeNull();
  });

  test("the date label under the cards matches the selected period", () => {
    expect(earningsPageDates(BASE, TODAY)).toBe("Dec 1 – Dec 8, 2026");
    expect(earningsPageDates({ year: 2026, month: 11 }, TODAY)).toBe("Nov 1 – Nov 30, 2026");
    expect(earningsPageDates({ year: 2026, month: null }, TODAY)).toBe("Jan 1 – Dec 8, 2026");
    expect(earningsPageDates({ year: 2025, month: null }, TODAY)).toBe("Jan 1 – Dec 31, 2025");
    expect(earningsPageDates({ year: null, month: null }, TODAY)).toBe("All Years Through Dec 8, 2026");
    expect(earningsPageDates({ year: 2026, month: 3 }, "2026-02-10")).toBe("Mar 1 – Mar 31, 2026");
    expect(earningsPageLabel(BASE)).toBe("Dec 2026");
    expect(earningsPageLabel({ year: null, month: null })).toBe("All Years");
    expect(hub).toContain("const periodText = earningsPageDates({ year, month, week }, day);");
  });

  test("the chart, the cards and the table all read the one scope: no second period anywhere", () => {
    // The page filters ARE the bar's window and vehicle on the Owner Overview.
    expect(panel).toContain("vehicleId: pageScope.vehicleId,");
    expect(panel).toMatch(/pageWindow\?\.preset === "custom" \? \{ period: "custom" as const, from: pageWindow\.from, through: pageWindow\.through \}/);
    // The cards and the report below use the page read; so does the By Vehicle table (no table read of its own).
    // One statement (lib/earnings-metrics.ts) feeds the cards and the table.
    expect(panel).toContain("buildEarningsStatement({ view: owner.view, tollsCents: sharedTolls, outlook: outlookRead.data, scope: earningsScope })");
    expect(panel).toContain("kpisFromStatement(statement.period, { refundsCents: owner.view.current.refundsCents, reserveCents: ownerKpis(owner.view).reserveCents, cars: statement.carCounts })");
    const header = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    expect(header).toContain("revenueCents: period.revenueCents,");
    expect(header).toContain("profitCents: period.actualNetCents,");
    expect(panel).toContain("{...(statement ? { statement, earningsScope, breakdownTolls } : {})}");
    expect(panel).toContain("view: ownerFuture ? null : owner.view,");
    expect(panel).toContain("period: pagePeriod,");
    expect(panel).not.toContain("carRead");
    expect(panel).not.toContain("useState<EarningsHubScope>");
    // The chart header gets the same year, month, vehicle and Filters.
    for (const prop of ["year={pageScope.year}", "month={pageScope.month}", "vehicleId={pageScope.vehicleId}", 'driverId={kpiOn("renter") ? filters.renterId : ""}', 'source={kpiOn("source") ? filters.source : ""}', 'category={kpiOn("category") ? filters.category : ""}']) expect(panel).toContain(prop);
    expect(hub).toMatch(/vehicleId,\s*driverId,\s*source,\s*category,\s*day,\s*collectLines: true,/);
    // Filters sits in the bar, once on the Overview; the table row has none.
    expect(panel).toMatch(/data-testid="earnings-top-bar">[\s\S]*?<FiltersButton[\s\S]*?<\/EarningsScopeFilters>/);
    expect(panel).toContain("{!ownerOverview && popoverKeys.length ? (");
    // Pinned under the app header by the shared sticky standard, not by per-page code.
    expect(panel).toContain('className="admin-sticky-bar print:hidden" data-admin-toolbar data-testid="earnings-top-bar"');
    expect(panel).not.toMatch(/position:\s*["']?sticky/);
  });

  test("the table period follows the bar: the label, so far and what Projected Net is scaled to", () => {
    expect(earningsPagePeriod(BASE, TODAY)).toMatchObject({ kind: "month", label: "December 2026", soFar: true, read: { preset: "custom", from: "2026-12-01", through: TODAY } });
    expect(earningsPagePeriod({ year: 2026, month: 11 }, TODAY)).toMatchObject({ kind: "month", label: "November 2026", soFar: false });
    expect(earningsPagePeriod({ year: 2026, month: null }, TODAY)).toMatchObject({ kind: "year", label: "All of 2026", soFar: true });
    expect(earningsPagePeriod({ year: 2025, month: null }, TODAY)).toMatchObject({ kind: "year", soFar: false });
    expect(earningsPagePeriod({ year: null, month: null }, TODAY)).toMatchObject({ kind: "all", label: "All Time", soFar: false });
  });
});

describe("old links map to a month or a year", () => {
  test("period=custom: a month is that month, a year is All Months, anything else is the closest", () => {
    expect(earningsPageScope({ period: "custom", from: "2026-11-01", through: "2026-11-30" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    // The page used to write the month to date; opened a day later it is still that month.
    expect(earningsPageScope({ period: "custom", from: "2026-12-01", through: "2026-12-07" }, TODAY)).toMatchObject({ year: 2026, month: 12 });
    expect(earningsPageScope({ period: "custom", from: "2026-01-01", through: "2026-12-08" }, TODAY)).toMatchObject({ year: 2026, month: null });
    expect(earningsPageScope({ period: "custom", from: "2026-01-01", through: "2026-12-04" }, TODAY)).toMatchObject({ year: 2026, month: null });
    expect(earningsPageScope({ period: "custom", from: "2025-01-01", through: "2025-12-31" }, TODAY)).toMatchObject({ year: 2025, month: null });
    // Days inside one month -> that month. Days across months in one year -> All Months. Across years -> All Years.
    expect(earningsScopeFromRange("2026-11-10", "2026-11-20", TODAY)).toEqual({ year: 2026, month: 11 });
    expect(earningsScopeFromRange("2026-10-15", "2026-11-20", TODAY)).toEqual({ year: 2026, month: null });
    expect(earningsScopeFromRange("2025-12-15", "2026-01-20", TODAY)).toEqual({ year: null, month: null });
    expect(earningsScopeFromRange("2026-11-20", "2026-11-10", TODAY)).toBeNull();
  });

  test("the named periods", () => {
    expect(earningsPageScope({ period: "this_month" }, TODAY)).toMatchObject({ year: 2026, month: 12 });
    expect(earningsPageScope({ period: "last_month" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    expect(earningsPageScope({ period: "ytd" }, TODAY)).toMatchObject({ year: 2026, month: null });
    expect(earningsPageScope({ period: "last_year" }, TODAY)).toMatchObject({ year: 2025, month: null });
    expect(earningsPageScope({ period: "all_time" }, TODAY)).toMatchObject({ year: null, month: null });
    expect(earningsPageScope({ period: "last_30" }, TODAY)).toMatchObject({ year: 2026, month: null });
    expect(earningsPageScope({ period: "today" }, TODAY)).toMatchObject({ year: 2026, month: 12 });
  });

  test("the table's Month and Year dropdowns (vmonth / vyear)", () => {
    expect(earningsPageScope({ vmonth: "11" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    expect(earningsPageScope({ vmonth: "3", vyear: "2025" }, TODAY)).toMatchObject({ year: 2025, month: 3 });
    expect(earningsPageScope({ vmonth: "all" }, TODAY)).toMatchObject({ year: 2026, month: null });
    expect(earningsPageScope({ vyear: "all" }, TODAY)).toMatchObject({ year: null, month: null });
    expect(earningsPageScope({ vmonth: "11", vcar: CAR }, TODAY)).toEqual({ year: 2026, month: 11, vehicleId: CAR });
  });

  test("the Day | Week | Month | Year | All Time toggle (vview / vdate): a day or a week opens its month", () => {
    expect(earningsPageScope({ vview: "day", vdate: "2026-11-17" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    expect(earningsPageScope({ vview: "week", vdate: "2026-11-29" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    expect(earningsPageScope({ vview: "day" }, TODAY)).toMatchObject({ year: 2026, month: 12 });
    expect(earningsPageScope({ vview: "year" }, TODAY)).toMatchObject({ year: 2026, month: null });
    expect(earningsPageScope({ vview: "year", vyear: "2025" }, TODAY)).toMatchObject({ year: 2025, month: null });
    expect(earningsPageScope({ vview: "all" }, TODAY)).toMatchObject({ year: null, month: null });
  });

  test("the first Month | Week | Day control (vspan / vday): the day's month; vspan alone is the default", () => {
    expect(earningsPageScope({ vday: "2026-11-29" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    expect(earningsPageScope({ vday: "2026-10-03" }, TODAY)).toMatchObject({ year: 2026, month: 10 });
    expect(earningsPageScope({ vspan: "week" } as never, TODAY)).toEqual(BASE);
  });

  test("precedence: the bar's keys, then the table's old keys, then the old page period", () => {
    // The old page always carried the year it was on, so the table's own choice was the more specific one.
    expect(earningsPageScope({ period: "custom", from: "2026-01-01", through: "2026-12-08", vmonth: "11" }, TODAY)).toMatchObject({ year: 2026, month: 11 });
    expect(earningsPageScope({ em: "10", ey: "2026", vmonth: "11", period: "all_time" }, TODAY)).toMatchObject({ year: 2026, month: 10 });
    expect(earningsPageScope({ ey: "all", vmonth: "11" }, TODAY)).toMatchObject({ year: null, month: null });
    // The page's car wins over the table's old one.
    expect(earningsPageScope({ car: CAR, vcar: "99999999-2222-4333-8444-555555555555" }, TODAY).vehicleId).toBe(CAR);
  });

  test("leaving Overview hands the same days to the other tabs, and coming back maps to the same choice", () => {
    for (const scope of [BASE, { year: 2026, month: 11 }, { year: 2026, month: null }, { year: 2025, month: null }, { year: null, month: null }] as const) {
      const left = earningsLeaveSearch(scope, TODAY);
      expect(left.em).toBeUndefined();
      expect(left.ey).toBeUndefined();
      expect(earningsPageScope(left, TODAY)).toMatchObject(scope);
    }
    expect(earningsLeaveSearch({ year: 2026, month: null }, TODAY).period).toBe("ytd");
    expect(earningsLeaveSearch({ year: null, month: null }, TODAY).period).toBe("all_time");
    expect(earningsLeaveSearch(BASE, TODAY).period).toBeUndefined();
  });
});

describe("the dropdowns and a chart bar", () => {
  const scope: EarningsPageScope = { year: 2026, month: null, vehicleId: CAR };
  test("clicking a bar sets the Month and the Year; clicking the selected month goes back to All Months", () => {
    expect(withPageBar(scope, "2026-11")).toEqual({ year: 2026, month: 11, vehicleId: CAR });
    // Under All Years the bar carries its own year.
    expect(withPageBar({ year: null, month: null, vehicleId: "" }, "2025-03")).toEqual({ year: 2025, month: 3, vehicleId: "" });
    expect(withPageBar({ year: 2026, month: 11, vehicleId: "" }, "2026-11")).toEqual({ year: 2026, month: null, vehicleId: "" });
    expect(withPageBar({ year: 2026, month: 11, vehicleId: "" }, "2026-12")).toEqual({ year: 2026, month: 12, vehicleId: "" });
    expect(withPageBar(scope, "nope")).toEqual(scope);
    expect(withPageBar(scope, "2026-13")).toEqual(scope);
    expect(panel).toContain("onBar={(monthKey) => setPageScope(withPageBar(pageScope, monthKey, day))}");
    const chart = read("src/components/admin/accounting/EarningsChart.tsx");
    expect(chart).toContain("onClick={() => { if (valid) onSelect(key); }}");
  });

  test("Month and Year: All Years has no month; a month picked under All Years opens this year", () => {
    expect(withPageYear(scope, null)).toEqual({ year: null, month: null, vehicleId: CAR });
    expect(withPageYear({ year: 2026, month: 11, vehicleId: "" }, 2025)).toEqual({ year: 2025, month: 11, vehicleId: "" });
    expect(withPageMonth({ year: null, month: null, vehicleId: "" }, 11, TODAY)).toEqual({ year: 2026, month: 11, vehicleId: "" });
    expect(withPageMonth({ year: 2025, month: 3, vehicleId: "" }, null, TODAY)).toEqual({ year: 2025, month: null, vehicleId: "" });
  });
});

describe("All Years", () => {
  test("the chart draws every month from the first year with data through this year", () => {
    expect(earningsChartYears({ today: TODAY, lineDates: ["2026-10-15", "2026-12-01"] })).toEqual([2026]);
    expect(earningsChartYears({ today: TODAY, lineDates: ["2025-06-02", "2026-12-01"] })).toEqual([2025, 2026]);
    expect(earningsChartYears({ today: TODAY, lineDates: [], expenseMonths: [{ month: "2025-11", expensesCents: 500 }, { month: "2024-01", expensesCents: 0 }] })).toEqual([2025, 2026]);
    expect(earningsChartYears({ today: TODAY, lineDates: [] })).toEqual([2026]);
    expect(earningsChartMonths([2025, 2026])).toHaveLength(24);
    expect(earningsChartMonths([2025, 2026])[12]).toBe("2026-01");
  });

  test("lines, expenses and the outlook land on their own month across the years", () => {
    const lines = [
      { date: "2025-11-05", amountCents: 10_000, category: "rent", status: "counted", vehicleId: "a" },
      { date: "2026-11-05", amountCents: 35_000, category: "rent", status: "counted", vehicleId: "a" },
    ];
    const hubAll = buildEarningsHub({ year: 2026, years: [2025, 2026], lines });
    expect(hubAll.months).toHaveLength(24);
    expect(hubAll.months[10]).toMatchObject({ month: "2025-11", label: "Nov", totalCents: 10_000 });
    expect(hubAll.months[22]).toMatchObject({ month: "2026-11", totalCents: 35_000 });
    expect(hubAll.grossCents).toBe(45_000);
    // One year is unchanged: twelve months, the other year's line left out.
    const one = buildEarningsHub({ year: 2026, lines });
    expect(one.months).toHaveLength(12);
    expect(one.grossCents).toBe(35_000);
    const expenses = monthlyExpenseCents({ year: 2026, years: [2025, 2026], expenseMonths: [{ month: "2025-11", expensesCents: 700 }, { month: "2026-12", expensesCents: 900 }], tollsByMonth: { "2026-12": 25 } });
    expect(expenses).toHaveLength(24);
    expect(expenses[10]).toBe(700);
    expect(expenses[23]).toBe(925);
    const outlook = { today: TODAY, entries: [
      { month: "2024-06", vehicleId: "a", upcomingCents: 0, overdueCents: 300 },
      { month: "2025-11", vehicleId: "a", upcomingCents: 0, overdueCents: 500 },
      { month: "2026-12", vehicleId: "a", upcomingCents: 815_000, overdueCents: 10_000 },
    ] } as never;
    const many = outlookForYears(outlook, [2025, 2026]);
    expect(many.upcomingByMonth).toHaveLength(24);
    expect(many.overdueByMonth[10]).toBe(500);
    expect(many.overdueByMonth[23]).toBe(10_000);
    // Owed from before the first year shown is kept, on that year's January, and counted once.
    expect(many.overdueByMonth[0]).toBe(300);
    expect(many.overdueCents).toBe(10_800);
    expect(many.upcomingCents).toBe(815_000);
    expect(outlookForYears(outlook, [2026])).toEqual(outlookForYear(outlook, 2026));
  });

  test("the axis still starts at $0, and Payback shows only under All Years", () => {
    const chart = read("src/components/admin/accounting/EarningsChart.tsx");
    expect(chart).toContain("domain={[0, scale.maxCents]}");
    // Three grouped bars per month: Collected, Expenses, outlook. Expenses is never stacked on Collected.
    expect(chart.match(/<Bar /g)!.length).toBe(3);
    expect(chart).toContain("stackId={COLLECTED_STACK}");
    expect(chart).toContain("stackId={EXPENSES_STACK}");
    expect(chart).toContain("stackId={OUTLOOK_STACK}");
    expect(chart).not.toMatch(/stackId="(spent|earned)"/);
    expect(chart).toContain("chartScale(Math.max(0, ...data.map(chartBarTopCents)))");
    // All Years is the all-time read, and the table's Payback column is tied to that read alone.
    expect(earningsPageWindow({ year: null, month: null }, TODAY)).toEqual({ preset: "all_time" });
    for (const scope of [BASE, { year: 2026, month: null }, { year: 2025, month: 3 }] as const) expect(earningsPageWindow(scope, TODAY)?.preset).toBe("custom");
    expect(report).toContain('const allTime = (carView ?? view).preset === "all_time";');
    expect(report).toMatch(/\{allTime \? <SortHead label="Payback"/);
    expect(report).toMatch(/\{allTime \? <td[^>]*data-testid="pnl-car-payback"/);
    expect(report.match(/pnl-car-payback/g)!.length).toBe(1);
    // The Total row leaves Payback blank.
    expect(report).toMatch(/\{allTime \? <td[^>]*data-testid="pnl-total-payback" \/> : null\}/);
  });
});

describe('the "By Month" dropdown pill', () => {
  const oneMonth = { month: 12 };
  const aYear = { month: null };
  test("By Day, By Week, By Month; the default is By Day for one month and By Month for a year or All Years", () => {
    expect(BREAKDOWN_GRAINS.map((item) => item.label)).toEqual(["By Day", "By Week", "By Month"]);
    expect(breakdownGrain(undefined, oneMonth)).toBe("day");
    expect(breakdownGrain(undefined, aYear)).toBe("month");
    expect(breakdownGrain("week", oneMonth)).toBe("week");
    expect(breakdownGrain("month", oneMonth)).toBe("month");
    // Days and weeks are read for one month only, so a year or All Years is always by month.
    expect(breakdownGrain("day", aYear)).toBe("month");
    expect(breakdownGrain("week", aYear)).toBe("month");
    expect(breakdownGrain("decade", oneMonth)).toBe("day");
    expect(breakdownGrainLabel("day")).toBe("By Day");
    expect(breakdownGrainLabel("week")).toBe("By Week");
    expect(breakdownGrainLabel("month")).toBe("By Month");
  });

  test("URL round trip: the choice is saved, the default stays out, and an old By Month link still opens", () => {
    for (const scope of [oneMonth, aYear]) {
      for (const item of BREAKDOWN_GRAINS) {
        const saved = breakdownGrainSearch(item.id, scope);
        const back = breakdownGrain(saved, scope);
        expect(back).toBe(scope.month === null ? "month" : item.id);
      }
    }
    expect(breakdownGrainSearch("day", oneMonth)).toBeUndefined();
    expect(breakdownGrainSearch("week", oneMonth)).toBe("week");
    expect(breakdownGrainSearch("month", oneMonth)).toBe("month");
    expect(breakdownGrainSearch("month", aYear)).toBeUndefined();
    // An old link is report=by_month with no grain: the default grouping for the period.
    expect(panel).toContain('onSelect: (id) => go({ report: "by_month", grain: breakdownGrainSearch(id as BreakdownGrain, pageScope) }, true),');
    expect(panel).toContain("label: breakdownGrainLabel(grain),");
    const admin = read("src/routes/admin.tsx");
    expect(admin).toContain('if (out.grain !== "day" && out.grain !== "week" && out.grain !== "month") delete out.grain;');
    const toolbar = read("src/components/admin/accounting/AccountingToolbar.tsx");
    expect(toolbar).toContain('aria-haspopup="menu"');
    expect(toolbar).toContain('className="w-40 bg-white text-[#111114]"');
  });
});

// ---- a small fleet: two earning cars, one idle fleet car, one archived car and one sold car
let n = 0;
const V = (id: string, weekly: number | null, extra: Partial<FixedCostVehicle> = {}): FixedCostVehicle => ({ id, year: 2015, make: "Ford", model: "Fusion", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null, weekly_rate: weekly, ...extra } as FixedCostVehicle);
const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({ id: `i${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null, amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra });
const VEHICLES = [V("v1", 350), V("v2", 150), V("v3", 350), V("v4", 350, { status: "archived" }), V("v5", 350, { status: "sold" }), V("v6", 350, { archived_at: "2026-12-07T00:00:00Z" })];
const fixedReport = buildFixedCosts({ today: TODAY, vehicles: VEHICLES, rentals: [], items: [I({ kind: "gps", scope: "default", amount: 20 }), I({ kind: "insurance", scope: "fleet", amount: 300, label: "Commercial" })] });
const basis = { since: "2026-11-01", cars: fixedReport.cars, spareMonthly: fixedReport.totals.spareMonthly };
const pay = (id: string, vehicleId: string, amount: string, paidDate: string, method = "zelle") => ({ id, vehicleId, driverId: "d1", rentalId: null, type: "rent", status: "paid", paymentMethod: method, amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null });
const exp = (id: string, vehicleId: string, category: string, amount: string, incurredOn: string) => ({ id, vehicleId, category, amount, incurredOn, maintenanceRecordId: null });
const directory: PnlDir = {
  payments: [
    pay("p1", "v1", "700.00", "2026-12-02"), pay("p2", "v2", "150.00", "2026-12-03", "cash"), pay("p3", "v4", "350.00", "2026-12-04"),
    pay("p4", "v1", "350.00", "2026-11-10"), pay("p5", "v5", "200.00", "2026-11-12"), pay("p6", "v6", "90.00", "2026-12-05"),
  ] as PnlDir["payments"],
  rentals: [], maintenance: [], refunds: [], people: [], purchases: [],
  expenses: [exp("e1", "v1", "repair", "120.50", "2026-12-03"), exp("e2", "v2", "tires", "40.00", "2026-12-06")],
  vehicles: VEHICLES.map((v) => ({ id: v.id, year: 2015, make: "Ford", model: "Fusion", licensePlate: `P${v.id}` })),
};
const build = (preset: PnlPreset, filter: Record<string, string> = {}, custom?: { from: string; through: string }) => {
  const range = resolvePnlRange({ preset, now: NOW, ...(custom ?? {}) } as never)!;
  return buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset, ...range }, filter, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true, fixed: basis })!;
};
const sum = <T,>(rows: readonly T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);

describe("every fleet car is listed; cars out of the fleet are hidden", () => {
  test("the rule: vehicles.archived_at empty and vehicles.status not sold, retired, totaled or archived", () => {
    expect([...OUT_OF_FLEET_STATUSES]).toEqual(["sold", "retired", "totaled", "archived"]);
    expect(VEHICLES.filter(isInFleet).map((v) => v.id)).toEqual(["v1", "v2", "v3"]);
    for (const status of ["available", "rented", "maintenance", "unavailable", "reserved"]) expect(isInFleet(V("x", 1, { status }))).toBe(true);
    for (const status of OUT_OF_FLEET_STATUSES) expect(isInFleet(V("x", 1, { status }))).toBe(false);
  });

  test("a fleet car with nothing in the period still has its row: $0 revenue, its real fixed costs and a negative net", () => {
    const view = build("this_month");
    const idle = view.cars.find((row) => row.id === "v3")!;
    expect(idle).toBeDefined();
    expect(idle.inFleet).toBe(true);
    expect(idle.revenueCents).toBe(0);
    expect(idle.expenseCents).toBe(0);
    expect(idle.fixedCents!).toBeGreaterThan(0);
    // The same by-the-day fixed cost as an earning car with the same lines.
    expect(idle.fixedCents).toBe(view.cars.find((row) => row.id === "v1")!.fixedCents);
    expect(idle.netCents).toBe(-idle.fixedCents!);
    expect(idle.currentRenter).toBeNull();
    expect(idle.plate).toBe("PV3");
    expect(idle.projected).toBeDefined();
    // The "PLATE · Available" subline (or the car's status, such as Maintenance).
    expect(report).toContain('if (!renter) return <span data-testid="pnl-car-renter" data-renter="none">{idleVehicleLabel(status)}</span>;');
  });

  test("All Years: a car still in the fleet shows even if it never earned", () => {
    const all = build("all_time");
    const idle = all.cars.find((row) => row.id === "v3")!;
    expect(idle).toMatchObject({ inFleet: true, revenueCents: 0, allTimeRevenueCents: 0 });
    expect(fleetCars(all.cars).map((row) => row.id)).toEqual(["v1", "v2", "v3"]);
  });

  test("sold and archived cars are flagged and hidden from the table, even with revenue in the period", () => {
    const view = build("this_month");
    for (const id of ["v4", "v6"]) {
      const row = view.cars.find((car) => car.id === id)!;
      expect(row.inFleet).toBe(false);
      expect(row.revenueCents).toBeGreaterThan(0);
    }
    const shown = fleetCars(view.cars);
    expect(shown.map((row) => row.id)).toEqual(["v1", "v2", "v3"]);
    // Out-of-fleet cars are not listed as cars: the statement puts their history in the Archived Vehicles row.
    expect(report).toContain("(statement?.cars ?? []).filter(");
    expect(report).toContain("const archivedRow = !searching && !carPick ? statement?.archived ?? null : null;");
    // The cards stay revenue based, so the hidden cars' money is the whole gap to the Revenue card.
    const hidden = view.cars.filter((row) => row.inFleet === false);
    expect(view.current.revenueCents! - sum(shown, (row) => row.revenueCents)).toBe(sum(hidden, (row) => row.revenueCents));
    expect(sum(hidden, (row) => row.revenueCents)).toBe(44_000);
  });

  test("a renter, source or category filter lists only the cars it matches, not the idle fleet", () => {
    const cash = build("this_month", { source: "cash" });
    expect(cash.cars.some((row) => row.id === "v3" && row.revenueCents === 0 && !row.allTimeRevenueCents)).toBe(false);
    // Without Fixed Costs there is no fleet flag, and nothing is hidden.
    const range = resolvePnlRange({ preset: "this_month", now: NOW })!;
    const plain = buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!;
    expect(plain.cars.every((row) => row.inFleet === undefined)).toBe(true);
    expect(fleetCars(plain.cars)).toHaveLength(plain.cars.length);
  });
});

describe("the pinned Total row", () => {
  const period = earningsPagePeriod(BASE, TODAY);
  const rowsFor = (view: ReturnType<typeof build>, q = "", info = period) => searchCarRows(fleetCars(view.cars).map((row) => {
    const projected = scaleCarProjection(row, { period: info, since: view.fixed?.since, today: TODAY });
    return projected ? { ...row, projected, projectedNetCents: projected.netCents } : row;
  }), q);
  const check = (rows: ReturnType<typeof rowsFor>) => {
    const total = carTotals(rows);
    expect(total.count).toBe(rows.length);
    expect(total.revenueCents).toBe(sum(rows, (row) => row.revenueCents));
    expect(total.expenseCents).toBe(sum(rows, (row) => row.expenseCents));
    expect(total.fixedCents).toBe(sum(rows, (row) => row.fixedCents ?? 0));
    expect(total.netCents).toBe(sum(rows, (row) => row.netCents));
    expect(total.reserveBalanceCents).toBe(sum(rows, (row) => row.reserveBalanceCents ?? 0));
    const projected = rows.filter((row) => row.projected && row.projected.netCents !== null);
    expect(total.projected?.netCents ?? null).toBe(projected.length ? sum(projected, (row) => row.projected!.netCents!) : null);
    expect(total.projected?.goalCents ?? 0).toBe(sum(rows, (row) => row.projected?.goalCents ?? 0));
    // Actual Net is still Revenue - Expenses - Fixed Costs on the totals, as on every row (no refunds in this fleet).
    expect(total.netCents).toBe(total.revenueCents - total.expenseCents - total.fixedCents);
    return total;
  };

  test("each cell equals the sum of the visible rows: all cars", () => {
    const rows = rowsFor(build("this_month"));
    expect(rows).toHaveLength(3);
    const total = check(rows);
    expect(total.revenueCents).toBe(85_000);
    expect(total.expenseCents).toBe(16_050);
  });

  test("with the vehicle filter", () => {
    const rows = rowsFor(build("this_month", { vehicleId: "v1" }));
    expect(rows.map((row) => row.id)).toEqual(["v1"]);
    const total = check(rows);
    expect(total.revenueCents).toBe(70_000);
  });

  test("with search", () => {
    const rows = rowsFor(build("this_month"), "PV2");
    expect(rows.map((row) => row.id)).toEqual(["v2"]);
    const total = check(rows);
    expect(total.revenueCents).toBe(15_000);
    expect(check(rowsFor(build("this_month"), "no such car")).revenueCents).toBe(0);
  });

  test("with a Filters choice (source)", () => {
    const rows = rowsFor(build("this_month", { source: "cash" }));
    const total = check(rows);
    expect(total.revenueCents).toBe(15_000);
  });

  test("for a finished month, a year and All Years", () => {
    check(rowsFor(build("custom", {}, { from: "2026-11-01", through: "2026-11-30" }), "", earningsPagePeriod({ year: 2026, month: 11 }, TODAY)));
    check(rowsFor(build("ytd"), "", earningsPagePeriod({ year: 2026, month: null }, TODAY)));
    check(rowsFor(build("all_time"), "", earningsPagePeriod({ year: null, month: null }, TODAY)));
  });

  test("Weekly Rate is the average of the cars that have a rate", () => {
    expect(carTotals([{ revenueCents: 0, expenseCents: 0, netCents: 0, weeklyRate: 350 }, { revenueCents: 0, expenseCents: 0, netCents: 0, weeklyRate: 150 }, { revenueCents: 0, expenseCents: 0, netCents: 0, weeklyRate: null }]).weeklyRateAvgCents).toBe(25_000);
    expect(carTotals([{ revenueCents: 0, expenseCents: 0, netCents: 0, weeklyRate: null }]).weeklyRateAvgCents).toBeNull();
    expect(carTotals([]).weeklyRateAvgCents).toBeNull();
  });

  test("the fleet goal gap: the combined goal is each shown car's monthly goal scaled to the period, added up", () => {
    const P = (netCents: number | null, goalCents = 100_000) => ({ netCents, goalCents, goalOverridden: false, status: null });
    const row = (netCents: number | null, goalCents?: number) => ({ revenueCents: 0, expenseCents: 0, netCents: 0, projected: P(netCents, goalCents) });
    // Ten cars at $1,000 a month: a $10,000 combined goal.
    const fleet = carTotals([...Array.from({ length: 7 }, () => row(121_941)), row(97_422), row(98_646), row(121_941)]);
    expect(fleet.projected!.goalCents).toBe(1_000_000);
    expect(fleet.projected!.netCents).toBe(8 * 121_941 + 97_422 + 98_646);
    expect(goalGap(fleet.projected!)).toEqual({ text: "+$1,715.96", met: true });
    // Short of it.
    const short = carTotals([row(80_000), row(90_000)]);
    expect(goalGap(short.projected!)).toEqual({ text: "$300.00 short", met: false });
    // A car with no rent or rate still counts toward the goal: goal x number of cars shown.
    const withBlank = carTotals([row(120_000), row(null)]);
    expect(withBlank.projected).toMatchObject({ netCents: 120_000, goalCents: 200_000 });
    expect(goalGap(withBlank.projected!)).toEqual({ text: "$800.00 short", met: false });
    // An override counts as that car's own goal.
    expect(carTotals([row(120_000, 145_000), row(120_000)]).projected!.goalCents).toBe(245_000);
    // Scaled like the per-car goal: a year is each car's goal times its months.
    const yearRows = rowsFor(build("ytd"), "", earningsPagePeriod({ year: 2026, month: null }, TODAY));
    expect(carTotals(yearRows).projected!.goalCents).toBe(sum(yearRows, (r) => r.projected!.goalCents));
    expect(carTotals(yearRows).projected!.goalCents).toBeGreaterThan(carTotals(rowsFor(build("this_month"))).projected!.goalCents);
    expect(carTotals([]).projected).toBeUndefined();
  });

  test("the gap is red when short and green when over, and the row keeps the bands, the label and its place", () => {
    const over = renderToStaticMarkup(<ProjectedNetCell fleet projected={{ netCents: 1_171_596, goalCents: 1_000_000, goalOverridden: false, status: null }} period={period} />);
    expect(over).toContain(`style="color:${STATUS_TEXT.green}" data-testid="pnl-total-goal" data-goal="met">+$1,715.96<`);
    expect(over).toContain("Combined Net Goal for December 2026: $10,000.00");
    const under = renderToStaticMarkup(<ProjectedNetCell fleet projected={{ netCents: 170_000, goalCents: 200_000, goalOverridden: false, status: null }} period={period} />);
    expect(under).toContain(`style="color:${STATUS_TEXT.red}" data-testid="pnl-total-goal" data-goal="below">$300.00 short<`);
    expect(STATUS_TEXT.red).toBe("#D70015");
    expect(STATUS_TEXT.green).toBe("#1F7F36");
    const foot = report.slice(report.indexOf('<tfoot data-testid="pnl-car-total">'), report.indexOf("</tfoot>"));
    expect(foot).toContain('data-testid="pnl-total-label">Total</td>');
    expect(foot).toMatch(/style=\{columnBand\("green"\)\} data-band="green" data-testid="pnl-total-net"/);
    expect(foot).toMatch(/style=\{columnBand\("yellow"\)\} data-band="yellow" data-testid="pnl-total-projected"/);
    // Centered like the other cells; only the label is left.
    expect(foot.match(/py-3 text-center tabular-nums/g)!.length).toBe(9);
    expect(foot).not.toContain("text-right");
    // It is computed from the rows on screen (after the vehicle filter, Filters and search).
    expect(report).toContain("const totals = useMemo(() => carTotals(cars), [cars]);");
    // Pinned to the bottom of the screen by the shared stylesheet.
    const css = read("src/styles.css");
    expect(css).toMatch(/\.admin-table-fit tfoot \.pnl-total-row td \{\s*position: sticky;\s*bottom: 0;/);
  });
});

describe("By Day and By Week rows", () => {
  // What the page reads for the current month: the 1st through today.
  const view = build("custom", {}, { from: "2026-12-01", through: TODAY });
  test("one row per day through today, and one per business week (Sunday through Saturday), clipped to the month", () => {
    const days = breakdownRows(view, "day");
    expect(days).toHaveLength(8);
    expect(days[0]!.label).toBe("Dec 1, 2026");
    expect(days[7]!.label).toBe("Dec 8, 2026");
    const weeks = breakdownRows(view, "week");
    // Dec 1 2026 is a Tuesday: Dec 1-5, then Dec 6-8 so far.
    expect(weeks.map((row) => row.label)).toEqual(["Dec 1–5, 2026", "Dec 6–8, 2026"]);
  });

  test("the days and the weeks add up to the month's revenue and expenses", () => {
    for (const grain of ["day", "week"] as const) {
      const rows = breakdownRows(view, grain);
      expect(sum(rows, (row) => row.revenueCents ?? 0)).toBe(view.current.revenueCents!);
      expect(sum(rows, (row) => row.expenseCents ?? 0)).toBe(view.current.expenseCents!);
    }
  });

  test("a year or All Years has no day rows, and By Month is the months of the period", () => {
    const year = build("ytd");
    expect(year.breakdown).toBeNull();
    expect(breakdownRows(year, "day")).toEqual([]);
    const months = breakdownRows(year, "month");
    expect(months).toHaveLength(12);
    expect(months[0]!.key).toBe("2026-01");
    expect(months[11]!.key).toBe("2026-12");
    // One month, by month: that month alone.
    expect(breakdownRows(view, "month").map((row) => row.key)).toEqual(["2026-12"]);
    // All Years starts at the first month with anything in it.
    const all = breakdownRows(build("all_time"), "month");
    expect(all[0]!.key).toBe("2026-11");
    expect(all[all.length - 1]!.key).toBe("2026-12");
  });
});
