// Earnings > Overview > By Vehicle: Weekly Rate, the table's own period, the cell breakdowns and
// the all-time note (Dolmar, Dec 8 2026). Run: bun test scripts/by-vehicle-period.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { buildFleetPerformance, rentedDaysAndRates, weeklyRateOf } from "../src/lib/fleet-performance";
import { shiftVehiclePeriod, vehiclePeriod, vehiclePeriodLabel, vehiclePeriodSearch, vehicleSpanOf } from "../src/lib/by-vehicle-period";
import { expenseBreakdown, fixedCostBreakdown, sumLines } from "../src/lib/by-vehicle-breakdown";
import { BreakdownList, CarPeriodBar, FIXED_COLUMN_HELP, PROJECTED_NET_HELP } from "../src/components/admin/OwnerPnlPanel";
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
const month = vehiclePeriod("month", undefined, TODAY);
const week = vehiclePeriod("week", undefined, TODAY);
const dayP = vehiclePeriod("day", undefined, TODAY);

describe("By Vehicle period", () => {
  test("Month is the default: the current calendar month, read through today", () => {
    expect(vehicleSpanOf(undefined)).toBe("month");
    expect(vehicleSpanOf("year")).toBe("month");
    expect(month).toMatchObject({ span: "month", from: "2026-12-01", through: "2026-12-31", readThrough: TODAY, label: "Dec 1 – Dec 31, 2026", current: true });
    expect(week).toMatchObject({ from: "2026-12-06", through: "2026-12-12", readThrough: TODAY, label: "Dec 6 – Dec 12, 2026" });
    expect(dayP).toMatchObject({ from: TODAY, through: TODAY, readThrough: TODAY, label: "Dec 8, 2026" });
    expect(vehiclePeriodLabel("2026-12-27", "2027-01-02")).toBe("Dec 27, 2026 – Jan 2, 2027");
  });

  test("arrows step one period; a period that has not started cannot be opened", () => {
    expect(shiftVehiclePeriod(month, 1, TODAY)).toBeNull();
    expect(shiftVehiclePeriod(week, 1, TODAY)).toBeNull();
    expect(shiftVehiclePeriod(dayP, 1, TODAY)).toBeNull();
    const nov = vehiclePeriod("month", shiftVehiclePeriod(month, -1, TODAY), TODAY);
    expect(nov).toMatchObject({ from: "2026-11-01", through: "2026-11-30", readThrough: "2026-11-30", label: "Nov 1 – Nov 30, 2026", current: false });
    expect(vehiclePeriod("month", shiftVehiclePeriod(nov, 1, TODAY), TODAY).from).toBe("2026-12-01");
    expect(vehiclePeriod("week", shiftVehiclePeriod(week, -1, TODAY), TODAY)).toMatchObject({ from: "2026-11-29", through: "2026-12-05" });
    expect(vehiclePeriod("day", shiftVehiclePeriod(dayP, -1, TODAY), TODAY).from).toBe("2026-12-07");
  });

  test("the URL keeps the granularity and the period; defaults stay out of it", () => {
    expect(vehiclePeriodSearch("month", TODAY, TODAY)).toEqual({ vspan: undefined, vday: undefined });
    expect(vehiclePeriodSearch("week", TODAY, TODAY)).toEqual({ vspan: "week", vday: undefined });
    expect(vehiclePeriodSearch("month", "2026-11-17", TODAY)).toEqual({ vspan: undefined, vday: "2026-11-01" });
    const saved = vehiclePeriodSearch("day", "2026-12-03", TODAY);
    expect(saved).toEqual({ vspan: "day", vday: "2026-12-03" });
    // A refresh reads the same period back.
    expect(vehiclePeriod(saved.vspan, saved.vday, TODAY)).toMatchObject({ span: "day", from: "2026-12-03", through: "2026-12-03" });
    // A hand-edited or future day falls back to today's period.
    expect(vehiclePeriod("week", "2027-03-01", TODAY).from).toBe("2026-12-06");
    expect(vehiclePeriod("week", "not-a-date", TODAY).from).toBe("2026-12-06");
    const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
    expect(admin).toContain('vspan: ["accounting"]');
    expect(admin).toContain('vday: ["accounting"]');
    expect(admin).toContain('"span", "vspan", "vday", "from"');
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(accounting).toContain("go(vehiclePeriodSearch(span, anchor, day), true)");
    expect(accounting).toContain("vehiclePeriod(search.vspan, search.vday, day)");
  });

  test("the bar: Month | Week | Day, arrows, the range and the own-period note", () => {
    const html = renderToStaticMarkup(<CarPeriodBar period={{ span: "month", label: month.label, current: true, onSpan: () => {}, onPrev: () => {}, onNext: null, view: null, loading: false, problem: null }} />);
    for (const text of [">Month<", ">Week<", ">Day<", "Dec 1 – Dec 31, 2026", "Previous Period", "Next Period", "This table uses its own period, not the date filter at the top."]) expect(html).toContain(text);
    expect(html).toMatch(/data-testid="pnl-car-span-month"[^>]*|aria-selected="true"[^>]*data-testid="pnl-car-span-month"/);
    expect(html).toMatch(/aria-label="Next Period"[^>]*disabled=""/);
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

  test("columns: Weekly Rate right after Vehicle, Net / Mo after Net, Reserve last", () => {
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    const table = panel.slice(panel.indexOf('pnlView === "by_car"'), panel.indexOf("{notices.length > 0"));
    const head = table.slice(table.indexOf("<thead"), table.indexOf("</thead>"));
    const order = ['label="Vehicle"', 'label="Weekly Rate"', 'label="Revenue"', 'label="Expenses"', 'label="Fixed Costs"', "Fees <HelpTip", 'label="Net"', 'label="Net / Mo"', 'label="Payback"', 'label="Reserve"'].map((label) => head.indexOf(label));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(head.slice(order[9])).not.toContain("<SortHead", 10);
    expect(head).toContain('toggleSort("weeklyRate")');
    expect(head).toContain("help={WEEKLY_RATE_HELP}");
    expect(panel).not.toContain("Projected Net / Mo");
    expect(PROJECTED_NET_HELP).toContain("Projected");
    expect(PROJECTED_NET_HELP).toContain("monthly rent minus its fixed monthly costs");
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
        // The reserve is beside the lines, never one of them.
        expect(b!.aside!.label).toBe("Reserve");
        expect(b!.aside!.cents).toBe(row.fixedParts!.reserveCents);
      }
    }
    // $20 GPS + $100 insurance share a month: the whole of November, 8/31 of it so far in December, 1/31 for a day.
    expect(fixedCostBreakdown(car(views.nov, "v1"))!.lines.map((line) => line.cents)).toEqual([2000, 10000, 0]);
    expect(car(views.nov, "v1").fixedCents).toBe(12000);
    expect(car(views.month, "v1").fixedCents).toBe(Math.round(2000 * 8 / 31) + Math.round(10000 * 8 / 31));
    expect(car(views.week, "v1").fixedCents).toBe(Math.round(2000 * 3 / 31) + Math.round(10000 * 3 / 31));
    expect(car(views.day, "v1").fixedCents).toBe(Math.round(2000 / 31) + Math.round(10000 / 31));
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

  test("the popover lists the lines, the total and the reserve note", () => {
    const html = renderToStaticMarkup(<BreakdownList title="Fixed Costs" breakdown={fixedCostBreakdown(car(views.nov, "v1"))!} />);
    for (const text of ["Fixed Costs", "GPS", "$20.00", "Commercial Insurance", "$100.00", "Renter Insurance", "$0.00", "Total", "$120.00", "Reserve", "Not a cost, so it is not in the total."]) expect(html).toContain(text);
    expect(FIXED_COLUMN_HELP).toContain("The reserve set-aside is not included.");
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('<BreakdownCell title="Expenses" amount={money(row.expenseCents)} breakdown={expenseBreakdown(row)} />');
    expect(panel).toContain('<BreakdownCell title="Fixed Costs" amount={money(row.fixedCents ?? 0)} breakdown={fixedCostBreakdown(row)} />');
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
