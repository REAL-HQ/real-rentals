// Earnings > Overview > By Vehicle: Weekly Rate, the table's own period, the cell breakdowns and
// the all-time note (Dolmar, Dec 8 2026). Run: bun test scripts/by-vehicle-period.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { buildFleetPerformance, rentedDaysAndRates, weeklyRateOf } from "../src/lib/fleet-performance";
import { defaultVehicleTableScope, vehicleTablePeriod, vehicleTableScope, vehicleTableSearch } from "../src/lib/by-vehicle-period";
import { currentRenterByCar } from "../src/lib/owner-pnl-range";
import { expenseBreakdown, fixedCostBreakdown, fixedShareLabel, sumLines } from "../src/lib/by-vehicle-breakdown";
import { BREAKDOWN_POPOVER_CLASS, BreakdownList, actualNetHelp, fixedColumnHelp, projectedNetHelp } from "../src/components/admin/OwnerPnlPanel";
import { WEEKLY_RATE_HELP, PERFORMANCE_COLS } from "../src/components/admin/accounting/FleetPerformancePanel";

const TODAY = "2026-12-08";
const NOW = new Date("2026-12-08T15:00:00Z");
let n = 0;
const V = (id: string, weekly: number | null): FixedCostVehicle => ({ id, year: 2015, make: "Toyota", model: "Camry", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null, weekly_rate: weekly } as FixedCostVehicle);
const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({
  id: `i${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null,
  amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra,
});
const report = buildFixedCosts({
  today: TODAY,
  vehicles: [V("v1", 350), V("v2", 400), V("v3", null)],
  rentals: [],
  items: [I({ kind: "gps", scope: "default", amount: 20 }), I({ kind: "insurance", scope: "fleet", amount: 300, label: "Commercial" })],
});
const basis = { since: "2026-11-01", cars: report.cars, spareMonthly: report.totals.spareMonthly };
const pay = (id: string, vehicleId: string, amount: string, paidDate: string) => ({ id, vehicleId, driverId: "d1", rentalId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null });
// v1: one rental at $350 until Dec 4, then one at $420 from Dec 5. v2: never rented, listed at $400. v3: nothing set.
const rentals = [
  { id: "r1", vehicleId: "v1", customerId: null, subscriptionId: null, status: "closed", startDate: "2026-11-01", endDate: "2026-12-04", weeklyRate: "350.00" },
  { id: "r2", vehicleId: "v1", customerId: null, subscriptionId: null, status: "active", startDate: "2026-12-05", endDate: null, weeklyRate: 420 },
] as PnlDir["rentals"];
const directory: PnlDir = {
  payments: [pay("p1", "v1", "3000.00", "2026-12-02"), pay("p2", "v2", "150.00", "2026-12-03")] as PnlDir["payments"],
  rentals,
  expenses: [
    { id: "e1", vehicleId: "v1", category: "tires", amount: "120.00", incurredOn: "2026-12-03", maintenanceRecordId: null },
    { id: "e2", vehicleId: "v1", category: "registration", amount: "45.50", incurredOn: "2026-12-06", maintenanceRecordId: null },
    { id: "e3", vehicleId: "v1", category: "tires", amount: "30.00", incurredOn: "2026-12-07", maintenanceRecordId: null },
    // Linked to the service record below: one cost, counted once.
    { id: "e4", vehicleId: "v1", category: "maintenance", amount: "40.00", incurredOn: "2026-12-04", maintenanceRecordId: "m1" },
    { id: "e5", vehicleId: "v2", category: "cleaning", amount: "25.00", incurredOn: "2026-11-20", maintenanceRecordId: null },
  ],
  maintenance: [{ id: "m1", vehicleId: "v1", category: "oil_change", companyShare: "40.00", totalCost: "40.00", performedOn: "2026-12-04", completedAt: null, createdAt: null }],
  refunds: [], people: [], purchases: [],
  vehicles: [{ id: "v1", year: 2019, make: "Toyota", model: "Camry", licensePlate: "AAA111" }, { id: "v2", year: 2020, make: "Honda", model: "Civic", licensePlate: "BBB222" }, { id: "v3", year: 2018, make: "Ford", model: "Fusion", licensePlate: "CCC333" }],
};
const viewFor = (from: string, through: string, extra: { allTimeRevenueKnown?: boolean; preset?: PnlPreset } = {}) => {
  const preset = extra.preset ?? "custom";
  const range = resolvePnlRange({ preset, now: NOW, from, through })!;
  return buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset, ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: extra.allTimeRevenueKnown ?? true, reserveRevenueKnown: true, fixed: basis })!;
};
const car = (v: ReturnType<typeof viewFor>, id: string) => v.cars.find((row) => row.id === id)!;
// The windows the table reads. Month is the default; Week and Day are kept here as plain windows
// so the by-the-day cost and breakdown checks below still cover short ranges.
const month = { from: "2026-12-01", readThrough: TODAY };
const week = { from: "2026-12-06", readThrough: TODAY };
const dayP = { from: TODAY, readThrough: TODAY };
const VCAR = "11111111-2222-4333-8444-555555555555";

const DEFAULT = { view: "month", allTime: false, year: 2026, month: 12, date: TODAY, vehicleId: "" } as const;
const readOf = (scope: Parameters<typeof vehicleTablePeriod>[0]) => vehicleTablePeriod(scope, TODAY).read;

describe("By Vehicle filters: Vehicle, Month, Year", () => {
  test("the default is the Month view on the current month and year, All Vehicles, read through today", () => {
    expect(defaultVehicleTableScope(TODAY)).toEqual(DEFAULT);
    expect(vehicleTableScope({}, TODAY)).toEqual(DEFAULT);
    expect(readOf(DEFAULT)).toEqual({ preset: "custom", from: "2026-12-01", through: TODAY });
  });

  test("a finished month is the whole month; a year is the year through today; a month not started has nothing to read", () => {
    expect(readOf({ ...DEFAULT, month: 11 })).toEqual({ preset: "custom", from: "2026-11-01", through: "2026-11-30" });
    expect(readOf({ ...DEFAULT, view: "year" })).toEqual({ preset: "custom", from: "2026-01-01", through: TODAY });
    expect(readOf({ ...DEFAULT, view: "year", year: 2025 })).toEqual({ preset: "custom", from: "2025-01-01", through: "2025-12-31" });
    expect(vehicleTablePeriod({ ...DEFAULT, month: 3 }, "2026-02-10").read).toBeNull();
  });

  test("the URL keeps the filters; defaults stay out of it and a refresh reads them back", () => {
    const none = { vview: undefined, vdate: undefined, vmonth: undefined, vyear: undefined, vcar: undefined };
    expect(vehicleTableSearch(DEFAULT, TODAY)).toEqual(none);
    expect(vehicleTableSearch({ ...DEFAULT, view: "year" }, TODAY)).toEqual({ ...none, vview: "year" });
    const saved = vehicleTableSearch({ ...DEFAULT, year: 2025, month: 11, vehicleId: VCAR }, TODAY);
    expect(saved).toEqual({ ...none, vmonth: "11", vyear: "2025", vcar: VCAR });
    expect(vehicleTableScope(saved, TODAY)).toEqual({ ...DEFAULT, year: 2025, month: 11, vehicleId: VCAR });
    // An old All Months link opens the Year view.
    expect(vehicleTableScope({ vmonth: "all" }, TODAY)).toEqual({ ...DEFAULT, view: "year" });
    // Hand-edited values fall back to the default.
    expect(vehicleTableScope({ vmonth: "13", vyear: "1999", vcar: "nope", vview: "decade", vdate: "soon" }, TODAY)).toEqual(DEFAULT);
    expect(vehicleTableScope({ vyear: "2031" }, TODAY).year).toBe(2026);
  });

  test("the table's own keys are retired: the page reads them once, as an old link, through the one filter bar", () => {
    // The table rule on its own still ignores vspan / vday; the page maps a vday link to its month (earnings-one-bar.test.tsx).
    expect(vehicleTableScope({ vspan: "week", vday: "2026-11-29" } as never, TODAY)).toEqual(defaultVehicleTableScope(TODAY));
    const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
    for (const key of ["vmonth", "vyear", "vcar", "vview", "vdate", "em", "ey", "grain", "vday"]) expect(admin).toContain(`${key}: ["accounting"]`);
    expect(admin).toContain('"span", "vmonth", "vyear", "vcar", "vview", "vdate", "em", "ey", "grain", "vday", "from"');
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    // One read of every period key, old and new, and one writer that clears the old ones.
    expect(accounting).toContain("earningsPageScope({ em: search.em, ey: search.ey, car: search.car, period: search.period, from: search.from, through: search.through, vmonth: search.vmonth, vyear: search.vyear, vview: search.vview, vdate: search.vdate, vday: search.vday, vcar: search.vcar }, day)");
    expect(accounting).toContain("go({ ...earningsPageSearch(next, day), page: undefined }, true)");
    expect(accounting).not.toContain("vehicleTableSearch");
  });

  test("the table row: pills, Search, Goal and the menu; the Vehicle, Month, Year and Filters are in the bar above", () => {
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    const hub = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    const shared = readFileSync(new URL("../src/components/admin/accounting/EarningsScopeFilters.tsx", import.meta.url), "utf8");
    // The chart card no longer carries the controls; the page's pinned bar does, once.
    expect(hub).not.toContain("<EarningsScopeFilters");
    expect(accounting.match(/<EarningsScopeFilters/g)!.length).toBe(1);
    expect(accounting).toMatch(/className="admin-sticky-bar print:hidden" data-admin-toolbar data-testid="earnings-top-bar">\s*<EarningsScopeFilters/);
    for (const text of ["VehicleCombobox", "AppSelect", "SearchableSelect", "All Vehicles", "All Months", "All Years"]) expect(shared).toContain(text);
    expect(shared).not.toMatch(/<select\b/);
    // The table shows the page read: there is no second read for a table period.
    expect(accounting).not.toContain("carRead");
    expect(accounting).toContain("view: ownerFuture ? null : owner.view,");
  });
});

describe("the current renter", () => {
  const people = [{ driverId: "d1", name: "Adam Waez" }, { driverId: "d2", name: "Regina Littles" }, { driverId: "d3", name: "Old Renter" }];
  const R = (id: string, vehicleId: string, driverId: string, status: string, startDate: string, applicationId: string | null = `app-${driverId}`) => ({ id, vehicleId, customerId: null, subscriptionId: null, driverId, applicationId, status, startDate, endDate: null });
  test("the active rental's driver, else the rental holding the car, else nobody", () => {
    const map = currentRenterByCar({
      people,
      rentals: [
        R("r1", "v1", "d3", "closed", "2026-10-01"),
        R("r2", "v1", "d1", "active", "2026-12-01"),
        R("r3", "v2", "d2", "pending_reservation", "2026-12-10"),
        R("r4", "v3", "d3", "closed", "2026-09-01"),
        R("r5", "v4", "d2", "reserved", "2026-12-12"),
        R("r6", "v4", "d1", "active", "2026-11-01"),
        R("r7", "v5", "d3", "cancelled", "2026-12-01"),
      ] as PnlDir["rentals"],
    });
    expect(map.get("v1")).toEqual({ name: "Adam Waez", applicationId: "app-d1" });
    expect(map.get("v2")).toEqual({ name: "Regina Littles", applicationId: "app-d2" });
    expect(map.has("v3")).toBe(false);
    // Active wins over a reservation on the same car.
    expect(map.get("v4")!.name).toBe("Adam Waez");
    expect(map.has("v5")).toBe(false);
  });
  test("the row carries today's renter in every period, and null when nobody has the car", () => {
    const named = { ...directory, people: [{ driverId: "d1", name: "Adam Waez" }], rentals: rentals.map((r) => ({ ...r, driverId: "d1", applicationId: "app-1" })) as PnlDir["rentals"] };
    for (const [from, through] of [["2026-12-01", TODAY], ["2026-11-01", "2026-11-30"], ["2026-01-01", TODAY]] as const) {
      const range = resolvePnlRange({ preset: "custom", now: NOW, from, through })!;
      const v = buildOwnerPnlView({ directory: named, charges: [], feeTxns: [], range: { preset: "custom", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true, reserveRevenueKnown: true, fixed: basis })!;
      expect(car(v, "v1").currentRenter).toEqual({ name: "Adam Waez", applicationId: "app-1" });
      expect(car(v, "v2").currentRenter).toBeNull();
    }
  });
});

describe("Weekly Rate column", () => {
  test("one helper: By Vehicle and Performance give the same rate for the same days", () => {
    const perf = buildFleetPerformance({
      today: TODAY, period: "last_30", vehicleIds: ["v1", "v2", "v3"], payments: [],
      rentals: rentals.map((r) => ({ id: r.id, vehicle_id: r.vehicleId, status: r.status, start_date: r.startDate, end_date: r.endDate, weekly_rate: r.weeklyRate })),
      listedWeeklyRates: { v1: 350, v2: 400, v3: null },
    });
    const v = viewFor(perf.from, perf.through);
    // v3 has no money, rental or rate, so it has no By Vehicle row.
    for (const id of ["v1", "v2"]) {
      const row = perf.rows.find((r) => r.vehicleId === id)!;
      expect(car(v, id).weeklyRate ?? null).toBe(row.weeklyRate);
      expect(car(v, id).weeklyRateSource ?? null).toBe(row.weeklyRateSource);
    }
    const panel = readFileSync(new URL("../src/lib/owner-pnl-range.ts", import.meta.url), "utf8");
    expect(panel).toContain('import { rentedDaysAndRates, weeklyRateOf } from "@/lib/fleet-performance";');
    expect(PERFORMANCE_COLS.find((c) => c.id === "weeklyRate")!.help).toBe(WEEKLY_RATE_HELP);
  });

  test("weighted by rented days in the period; listed rate when there were none; blank when neither", () => {
    // Dec 1 to Dec 8: $350 for 4 days, $420 for 4 days.
    const v = viewFor(month.from, month.readThrough);
    expect(car(v, "v1")).toMatchObject({ weeklyRate: 385, weeklyRateSource: "rental", weeklyRateCount: 2 });
    expect(car(v, "v2")).toMatchObject({ weeklyRate: 400, weeklyRateSource: "listed", weeklyRateCount: 0 });
    expect(car(v, "v3")?.weeklyRate ?? null).toBeNull();
    // The week Dec 6 to Dec 8 is all on the $420 rental; Nov is all on the $350 one.
    expect(car(viewFor(week.from, week.readThrough), "v1").weeklyRate).toBe(420);
    expect(car(viewFor("2026-11-01", "2026-11-30"), "v1").weeklyRate).toBe(350);
    // Days after the period's last day never count.
    const { rates } = rentedDaysAndRates([{ id: "r", vehicle_id: "v", status: "active", start_date: "2026-11-01", weekly_rate: 300 }], { from: "2026-11-01", through: "2026-11-10" }, TODAY);
    expect(rates.get("v")!.days).toBe(10);
    expect(weeklyRateOf(undefined, "275")).toEqual({ weeklyRate: 275, weeklyRateSource: "listed", weeklyRateCount: 0 });
  });

  test("columns: Weekly Rate right after Vehicle; the table ends Actual Net, Projected Net, Reserve", () => {
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    const table = panel.slice(panel.indexOf('pnlView === "by_car"'), panel.indexOf("notices.length > 0 && ("));
    const head = table.slice(table.indexOf("<thead"), table.indexOf("</thead>"));
    const order = ['label="Vehicle"', 'label="Weekly Rate"', 'label="Revenue"', 'label="Expenses"', 'label="Fixed Costs"', "Fees <HelpTip", 'label="Payback"', 'label="Actual Net"', 'label="Projected Net"', 'label="Reserve"'].map((label) => head.indexOf(label));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(head.slice(order[9])).not.toContain("<SortHead", 10);
    expect(head).toContain('toggleSort("weeklyRate")');
    expect(head).toContain("help={WEEKLY_RATE_HELP}");
    expect(panel).not.toContain('label="Net / Mo"');
    expect(panel).not.toContain('label="Projected Net / Mo"');
    expect(panel).not.toContain('label="Net"');
    expect(projectedNetHelp(null, 100_000)).toContain("Projected");
    expect(projectedNetHelp(null, 100_000)).toContain("Projected Revenue minus Projected Expenses");
  });
});

describe("cell breakdowns add up to the cell", () => {
  const views = { month: viewFor(month.from, month.readThrough), week: viewFor(week.from, week.readThrough), day: viewFor(dayP.from, dayP.readThrough), nov: viewFor("2026-11-01", "2026-11-30") };

  test("Fixed Costs: GPS + Commercial Insurance + Renter Insurance = the cell, in every period", () => {
    for (const [name, v] of Object.entries(views)) {
      for (const row of v.cars) {
        const b = fixedCostBreakdown(row);
        expect(b, `${name} ${row.id}`).not.toBeNull();
        expect(b!.lines.map((line) => line.label)).toEqual(["GPS", "Commercial Insurance", "Renter Insurance"]);
        expect(sumLines(b!.lines)).toBe(row.fixedCents!);
        expect(b!.totalCents).toBe(row.fixedCents!);
        // Reserve has its own column: it is not a line, a total or a note here.
        expect(b).not.toHaveProperty("aside");
        expect(b!.lines.some((line) => /reserve/i.test(line.label))).toBe(false);
        // Each line carries the car's configured monthly amount.
        expect(b!.lines.map((line) => line.monthlyCents)).toEqual([row.fixedMonthly!.gpsCents, row.fixedMonthly!.commercialCents, row.fixedMonthly!.renterCents]);
      }
    }
    // $20 GPS + $100 insurance are flat monthly fees, in full from the 1st: all of November, all of December on Dec 8,
    // and nothing for a week or a day that does not hold the 1st of the month.
    expect(fixedCostBreakdown(car(views.nov, "v1"))!.lines.map((line) => line.cents)).toEqual([2000, 10000, 0]);
    expect(car(views.nov, "v1").fixedCents).toBe(12000);
    expect(car(views.month, "v1").fixedCents).toBe(12000);
    expect(car(views.week, "v1").fixedCents).toBe(0);
    expect(car(views.day, "v1").fixedCents).toBe(0);
  });

  test("Expenses: the category lines = the cell, a linked service cost counted once", () => {
    for (const [name, v] of Object.entries(views)) {
      for (const row of v.cars) {
        const b = expenseBreakdown(row);
        if (row.expenseCents === 0) { expect(b, `${name} ${row.id}`).toBeNull(); continue; }
        expect(sumLines(b!.lines)).toBe(row.expenseCents);
        expect(b!.totalCents).toBe(row.expenseCents);
      }
    }
    const lines = expenseBreakdown(car(views.month, "v1"))!.lines;
    expect(lines).toEqual([{ label: "Tires", cents: 15000 }, { label: "Registration And Tags", cents: 4550 }, { label: "Routine Maintenance", cents: 4000 }]);
    expect(car(views.month, "v1").expenseCents).toBe(23550);
    // Week Dec 6 to Dec 8: registration and the second tire only. Day Dec 8: nothing.
    expect(expenseBreakdown(car(views.week, "v1"))!.lines).toEqual([{ label: "Registration And Tags", cents: 4550 }, { label: "Tires", cents: 3000 }]);
    expect(expenseBreakdown(car(views.day, "v1"))).toBeNull();
    expect(expenseBreakdown(car(views.nov, "v2"))!.lines).toEqual([{ label: "Cleaning And Detailing", cents: 2500 }]);
  });

  test("the period drives Revenue, Expenses, Fixed Costs and Net; Reserve and Net / Mo stay the same", () => {
    expect(car(views.month, "v1").revenueCents).toBe(300000);
    expect(car(views.week, "v1").revenueCents).toBe(0);
    for (const v of Object.values(views)) {
      const row = car(v, "v1");
      expect(row.netCents).toBe(row.revenueCents - (row.refundsCents ?? 0) - row.expenseCents - (row.fixedCents ?? 0));
      expect(row.reserveBalanceCents).toBe(car(views.month, "v1").reserveBalanceCents);
      expect(row.projectedNetCents).toBe(car(views.month, "v1").projectedNetCents);
    }
  });

  test("the popover lists the lines and the total, with no Reserve line or note", () => {
    const html = renderToStaticMarkup(<BreakdownList title="Fixed Costs" breakdown={fixedCostBreakdown(car(views.nov, "v1"), { from: "2026-11-01", end: "2026-11-30", since: "2026-11-01", today: "2026-12-08" })!} />);
    for (const text of ["Fixed Costs", "GPS", "$20.00", "Commercial Insurance", "$100.00", "Renter Insurance", "$0.00", "Total", "$120.00"]) expect(html).toContain(text);
    // A finished month is the monthly amount: no share line, no "of $X/mo".
    for (const text of ["Reserve", "Set aside", "Not a cost", "Share", "/mo"]) expect(html).not.toContain(text);
    expect(html).not.toContain("pnl-breakdown-aside");
    expect(fixedColumnHelp(null)).toContain("The reserve set-aside is not included");
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('<BreakdownCell title="Expenses" amount={money(row.expenseCents)} breakdown={expenseBreakdown(row)} />');
    expect(panel).toContain('<BreakdownCell title="Fixed Costs" amount={money(row.fixedCents ?? 0)} breakdown={fixedCostBreakdown(row, fixedSpan)} />');
    expect(panel).not.toContain("pnl-breakdown-aside");
  });

  test("the popover is wide enough for every label on one line, amounts right-aligned", () => {
    for (const cls of ["w-max", "min-w-[280px]", "max-w-[calc(100vw-24px)]"]) expect(BREAKDOWN_POPOVER_CLASS.split(" ")).toContain(cls);
    expect(BREAKDOWN_POPOVER_CLASS).not.toContain("w-[300px]");
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("<TooltipContent side=\"bottom\" align=\"center\" className={BREAKDOWN_POPOVER_CLASS}>");
    const html = renderToStaticMarkup(<BreakdownList title="Fixed Costs" breakdown={fixedCostBreakdown(car(views.month, "v1"), { from: "2026-12-01", end: "2026-12-31", since: "2026-11-01", today: "2026-12-08" })!} />);
    for (const label of ["GPS", "Commercial Insurance", "Renter Insurance", "Total"]) expect(html).toContain(`<dt class="whitespace-nowrap">${label}</dt>`);
    expect(html.match(/<dd class="whitespace-nowrap text-right tabular-nums/g)?.length).toBe(4);
    // No day-share wording anywhere in the popover.
    expect(html).not.toMatch(/\bDays?\b|Share|Prorat/i);
    // The card the Total row matches is named as it is on screen.
    expect(actualNetHelp(null)).toContain("so Total is the Actual Net (So Far) card.");
    expect(panel).not.toContain("Net Profit card");
  });

  test("a month still running: the full monthly amounts, no day-share line, lines add up to the cell", () => {
    const row = car(views.month, "v1");
    const b = fixedCostBreakdown(row, { from: "2026-12-01", end: "2026-12-31", since: "2026-11-01", today: "2026-12-08" })!;
    expect(b.shareLabel).toBeUndefined();
    expect(b.lines.map((line) => line.cents)).toEqual([2000, 10000, 0]);
    expect(sumLines(b.lines)).toBe(row.fixedCents!);
    expect(b.totalCents).toBe(12000);
    const html = renderToStaticMarkup(<BreakdownList title="Fixed Costs" breakdown={b} />);
    for (const text of ["$20.00", "$100.00", "$120.00"]) expect(html).toContain(text);
    for (const text of ["Share", "Days", "/mo", "Reserve", "pnl-breakdown-share"]) expect(html).not.toContain(text);
  });

  test("no day-share label in any view; several months say how many", () => {
    const base = { since: "2026-11-01", today: "2026-12-08" };
    // A day, a week, a month or part of one: the lines are the full monthly amounts (or $0), nothing to explain.
    expect(fixedShareLabel({ ...base, from: "2026-12-08", end: "2026-12-08" })).toBeNull();
    expect(fixedShareLabel({ ...base, from: "2026-12-06", end: "2026-12-12" })).toBeNull();
    expect(fixedShareLabel({ ...base, from: "2026-11-29", end: "2026-12-05" })).toBeNull();
    expect(fixedShareLabel({ ...base, from: "2026-11-22", end: "2026-11-28" })).toBeNull();
    expect(fixedShareLabel({ ...base, from: "2026-11-01", end: "2026-11-30" })).toBeNull();
    expect(fixedShareLabel({ ...base, from: "2026-12-01", end: "2026-12-31" })).toBeNull();
    // Year and All Time hold every month from the day Fixed Costs start through the month now running, each in full.
    expect(fixedShareLabel({ ...base, from: "2026-01-01", end: "2026-12-31" })).toBe("Nov – Dec 2026 (2 Months)");
    expect(fixedShareLabel({ ...base, from: null, end: null })).toBe("Nov – Dec 2026 (2 Months)");
    expect(fixedShareLabel({ since: "2026-11-01", today: "2027-01-05", from: null, end: null })).toBe("Nov 2026 – Jan 2027 (3 Months)");
    // Before Fixed Costs start counting there is nothing to label.
    expect(fixedShareLabel({ ...base, from: "2026-10-01", end: "2026-10-31" })).toBeNull();
    expect(fixedShareLabel(null)).toBeNull();
  });
});

describe("the all-time note", () => {
  const NOTE = "All-time Stripe charges did not finish loading, so all-time revenue is blank.";
  test("a period that never asks for the all-time charge list does not report a failed load", () => {
    // What the server passes on every period except All Time: the list was not requested.
    const v = viewFor(month.from, month.readThrough, { allTimeRevenueKnown: false });
    expect(v.notes).not.toContain(NOTE);
    expect(v.allTime.revenueCents).toBeNull();
    // The Reserve balance still has what it needs.
    expect(v.reserveBalance?.known).toBe(true);
  });
  test("All Time still says so when the list really is incomplete", () => {
    expect(viewFor("", "", { preset: "all_time", allTimeRevenueKnown: false }).notes).toContain(NOTE);
    expect(viewFor("", "", { preset: "all_time", allTimeRevenueKnown: true }).notes).not.toContain(NOTE);
  });
});
