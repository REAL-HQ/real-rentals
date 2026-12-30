// Earnings > Overview > By Vehicle (Dolmar, Dec 8 2026). Run: bun test scripts/earnings-by-vehicle.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import { NET_GOAL_PER_CAR, buildFixedCosts, carBudget, carLeftover, fixedCostSummary, goalStatusLabel, projectedCarNet, FIXED_COSTS_COPY, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { CurrentRenter, fixedColumnHelp, projectedNetHelp, actualNetHelp, ProjectedNetCell, VEHICLE_COLUMN_HELP, goalGap, searchCarRows } from "../src/components/admin/OwnerPnlPanel";
import { RESERVE_COLUMN_HELP } from "../src/lib/reserve-balance";
import { STATUS_TEXT } from "../src/lib/status-colors";

const NOW = new Date("2026-12-08T15:00:00Z");
let n = 0;
const V = (id: string, weekly: number | null, extra: Partial<FixedCostVehicle> = {}): FixedCostVehicle => ({ id, year: 2015, make: "Toyota", model: "Camry", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null, weekly_rate: weekly, ...extra } as FixedCostVehicle);
const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({
  id: `i${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null,
  amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra,
});
// v1: $350 a week, clears $1,000. v2: $150 a week, below. v3: no rate at all.
const report = buildFixedCosts({
  today: "2026-12-08",
  vehicles: [V("v1", 350), V("v2", 150), V("v3", null)],
  rentals: [],
  items: [I({ kind: "gps", scope: "default", amount: 20 }), I({ kind: "insurance", scope: "fleet", amount: 300, label: "Commercial" })],
});
const basis = { since: "2026-11-01", cars: report.cars, spareMonthly: report.totals.spareMonthly };
const pay = (id: string, vehicleId: string, amount: string, paidDate: string) => ({ id, vehicleId, driverId: "d1", rentalId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null });
const directory: PnlDir = {
  payments: [pay("p1", "v1", "700.00", "2026-12-02"), pay("p2", "v2", "150.00", "2026-12-03"), pay("p3", "v3", "50.00", "2026-12-03")] as PnlDir["payments"],
  rentals: [], expenses: [], maintenance: [], refunds: [], people: [], purchases: [],
  vehicles: [{ id: "v1", year: 2019, make: "Toyota", model: "Camry", licensePlate: "AAA111" }, { id: "v2", year: 2020, make: "Honda", model: "Civic", licensePlate: "BBB222" }, { id: "v3", year: 2018, make: "Ford", model: "Fusion", licensePlate: "CCC333" }],
};
const view = (preset: PnlPreset = "this_month", fixed: typeof basis | null = basis) => {
  const range = resolvePnlRange({ preset, now: NOW })!;
  return buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset, ...range }, filter: {}, today: "2026-12-08", revenueKnown: true, allTimeRevenueKnown: true, fixed })!;
};
const car = (v: ReturnType<typeof view>, id: string) => v.cars.find((row) => row.id === id)!;

describe("Projected Net / Mo is the Fixed Costs Projected Profit", () => {
  test("same figure, per car, as the Fixed Costs Vehicles table", () => {
    const v = view();
    // The Fixed Costs page: budget.rows[i] = carBudget(car), Projected Profit = carLeftover(row).
    const budget = fixedCostSummary(report).budget;
    report.cars.forEach((fixedCar, i) => {
      const fixedPageProfit = fixedCar.expectedRevenue == null ? null : carLeftover(budget.rows[i]!);
      const row = car(v, fixedCar.vehicleId);
      expect(row.projectedNetCents).toBe(fixedPageProfit == null ? null : Math.round(fixedPageProfit * 100));
      expect(row.projected).toEqual(projectedCarNet(fixedCar));
    });
    // Worked by hand for v1: $350 x 52 / 12 = $1,516.67 rent; $100 commercial share + $20 GPS + $100 reserve = $220.
    expect(car(v, "v1").projectedNetCents).toBe(129_667);
    expect(carLeftover(carBudget(report.cars[0]!))).toBe(1296.67);
  });

  test("monthly and independent of the selected period", () => {
    const a = view("this_month");
    for (const preset of ["last_month", "ytd", "all_time", "last_30"] as const) {
      const b = view(preset);
      for (const id of ["v1", "v2", "v3"]) {
        const row = b.cars.find((c) => c.id === id);
        if (row) expect(row.projected).toEqual(car(a, id).projected);
      }
    }
  });

  test("Met and Below follow the car's goal; no rent or rate shows a dash and no label", () => {
    const v = view();
    expect(car(v, "v1").projected).toMatchObject({ status: "met", goalCents: NET_GOAL_PER_CAR * 100, goalOverridden: false });
    expect(car(v, "v2").projected).toMatchObject({ status: "below", goalCents: 100_000 });
    expect(car(v, "v2").projectedNetCents!).toBeLessThan(100_000);
    expect(car(v, "v3").projectedNetCents).toBeNull();
    expect(car(v, "v3").projected!.status).toBeNull();
    expect(goalStatusLabel("met")).toBe(FIXED_COSTS_COPY.goalMet);
    expect(goalStatusLabel("below")).toBe(FIXED_COSTS_COPY.goalBelow);
    expect(goalStatusLabel(null)).toBeNull();
  });

  test("a goal override is the goal the label and the tooltip use", () => {
    const over = buildFixedCosts({
      today: "2026-12-08", vehicles: [V("v1", 350)], rentals: [],
      items: [I({ kind: "gps", scope: "default", amount: 20 }), I({ kind: "insurance", scope: "fleet", amount: 100, label: "Commercial" })],
      overrides: { v1: { goal: 1450 } },
    } as Parameters<typeof buildFixedCosts>[0]);
    const p = projectedCarNet(over.cars[0]!);
    expect(p.goalCents).toBe(145_000);
    expect(p.goalOverridden).toBe(true);
    expect(p.status).toBe("below");
    expect(renderToStaticMarkup(<ProjectedNetCell projected={p} />)).toContain("Net Goal: $1,450.00 a month (override)");
  });

  test("Net, Reserve and the rest of the row are untouched by the new column", () => {
    const withFixed = view();
    expect(car(withFixed, "v1").revenueCents).toBe(70_000);
    expect(car(withFixed, "v1").netCents).toBe(70_000 - (car(withFixed, "v1").fixedCents ?? 0));
    const without = view("this_month", null);
    expect(car(without, "v1").projected).toBeUndefined();
    expect(car(without, "v1").netCents).toBe(70_000);
  });
});

describe("By Vehicle table", () => {
  const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
  const table = panel.slice(panel.indexOf('pnlView === "by_car"'), panel.indexOf("notices.length > 0 && ("));

  test("columns: Days Rented, Days Idle and Utilization are gone; the money columns stay", () => {
    for (const gone of ["Days Rented", "Days Idle", "Utilization", "row.daysRented", "row.daysIdle", "row.utilizationPct"]) expect(table).not.toContain(gone);
    for (const kept of ['label="Vehicle"', 'label="Revenue"', 'label="Expenses"', 'label="Fixed Costs"', 'label="Fees"', 'label="Actual Net"', 'label="Reserve"', 'label="Payback"']) expect(table).toContain(kept);
    // The footnote is gone; the Reserve (?) tooltip says it instead.
    expect(RESERVE_COLUMN_HELP).toBe("This car's all-time reserve balance.");
  });

  test("Projected Net sits right after Actual Net and sorts", () => {
    const head = table.slice(table.indexOf("<thead"), table.indexOf("</thead>"));
    const net = head.indexOf('label="Actual Net"');
    const projected = head.indexOf('label="Projected Net"');
    const reserve = head.indexOf('label="Reserve"');
    expect(net).toBeGreaterThan(-1);
    expect(projected).toBeGreaterThan(net);
    expect(reserve).toBeGreaterThan(projected);
    expect(head.slice(net, projected)).not.toContain("<SortHead label=\"Reserve\"");
    expect(head).toContain('toggleSort("projectedNetCents")');
    expect(head).toContain("help={projectedNetHelp(period, monthlyGoalCents)}");
  });

  test("the cell: dark amount with the gap to the goal under it, in the shared palette, goal and gap in the tooltip", () => {
    // $1,219.41 against the $1,000 goal is +$219.41; $974.22 is $25.78 short (Dolmar's examples).
    expect(goalGap({ netCents: 121_941, goalCents: NET_GOAL_PER_CAR * 100 })).toEqual({ text: "+$219.41", met: true });
    expect(goalGap({ netCents: 97_422, goalCents: NET_GOAL_PER_CAR * 100 })).toEqual({ text: "$25.78 short", met: false });
    expect(goalGap({ netCents: 100_000, goalCents: 100_000 })).toEqual({ text: "+$0.00", met: true });
    expect(goalGap({ netCents: null, goalCents: 100_000 })).toBeNull();
    const met = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 121_941, goalCents: 100_000, goalOverridden: false, status: "met" }} />);
    expect(met).toContain("$1,219.41");
    expect(met).toContain(">+$219.41<");
    expect(met).not.toContain(">Met<");
    expect(met).not.toContain(STATUS_TEXT.red);
    // The amount is dark (the column carries the yellow band); the gap line is green.
    expect(met).toMatch(/color:#111114[^>]*>\$1,219\.41</);
    expect(met).not.toContain(STATUS_TEXT.yellow);
    expect(met.match(new RegExp(STATUS_TEXT.green, "g"))!.length).toBe(1);
    expect(STATUS_TEXT.yellow).toBe("#946800");
    expect(met).toContain("Net Goal: $1,000.00 a month");
    expect(met).toContain("+$219.41 over the goal");
    expect(met).toContain("Projected: monthly rent minus fixed monthly costs.");
    const below = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 97_422, goalCents: 100_000, goalOverridden: false, status: "below" }} />);
    expect(below).toContain(">$25.78 short<");
    expect(below).not.toContain(">Below<");
    // The amount stays dark; only the gap line is red.
    expect(below).toMatch(/color:#111114[^>]*>\$974\.22</);
    expect(below).toMatch(new RegExp(`color:${STATUS_TEXT.red}[^>]*>\\$25\\.78 short<`));
    expect(below).toContain("$25.78 short of the goal");
    expect(STATUS_TEXT.green).toBe("#1F7F36");
    expect(STATUS_TEXT.red).toBe("#D70015");
    expect(renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: null, goalCents: 100_000, goalOverridden: false, status: null }} />)).toBe('<span class="text-[#55555E]">-</span>');
    expect(renderToStaticMarkup(<ProjectedNetCell projected={undefined} />)).toContain(">-<");
  });

  test("tooltips: every explanation that was a heading, link or footnote is in a column (?)", () => {
    const projectedHelp = projectedNetHelp(null, NET_GOAL_PER_CAR * 100);
    // One definition (lib/earnings-metrics.ts), never weekly rate x weeks.
    // Dec 9 2026 (Dolmar t1032u): every column (?) is one short sentence with no figures.
    expect(projectedHelp).toBe("Expected net for this car, compared with its goal.");
    expect(projectedHelp).not.toContain("monthly rent minus");
    expect(RESERVE_COLUMN_HELP).toBe("This car's all-time reserve balance.");
    expect(actualNetHelp(null)).toBe("Revenue minus expenses for this car.");
    expect(fixedColumnHelp(null)).toBe("Monthly fixed costs for this car.");
    expect(VEHICLE_COLUMN_HELP).toBe("Plate, VIN and renter.");
  });

  test("removed from By Vehicle: the heading, the Fixed Costs link, the period bar and both footnotes", () => {
    for (const gone of ["Vehicle Profitability", "See fixed costs per vehicle", "pnl-fixed-costs-link", "onFixedCosts", "CarPeriodBar", "pnl-reserve-note", "Reserve is the all-time balance through today. The other columns", "This table uses its own period", ">Met<", ">Below<"]) expect(panel).not.toContain(gone);
    // The page notes (the all-time Stripe sentence among them) are not drawn under By Vehicle.
    expect(panel).toContain('{pnlView !== "by_car" && notices.length > 0 && (');
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(accounting).not.toContain("onFixedCosts");
    // No range line and no "10 Vehicles" count on By Vehicle.
    expect(accounting).toContain('state.report === "by_car" ? undefined');
    expect(accounting).toMatch(/carPeriodOn \? filterSummary\(filters, keys\.filter\(\(key\) => key !== "period" && key !== "vehicle"\)/);
  });

  test("the Vehicle stack: plate and VIN, then the period renter and tenure, or Unassigned", () => {
    expect(table).toContain("compactPlateVin");
    expect(table).toContain("after={<CurrentRenter renter={row.periodRenter} />}");
    const linked = renderToStaticMarkup(<CurrentRenter renter={{ name: "Adam Waez", applicationId: null, tenure: "8 wks", previousCount: 0, previousNames: [] }} />);
    expect(linked).toContain("Adam Waez");
    expect(linked).toContain("8 wks");
    expect(renderToStaticMarkup(<CurrentRenter renter={null} />)).toContain(">Unassigned<");
    expect(renderToStaticMarkup(<CurrentRenter renter={undefined} />)).toContain(">Unassigned<");
    // The link stops the click so no row or header handler runs.
    const renterCell = readFileSync(new URL("../src/components/admin/VehicleRenterCell.tsx", import.meta.url), "utf8");
    expect(renterCell).toContain('search: { tab: "drivers", id: renterId }');
    expect(renterCell).toContain("event.stopPropagation()");
    expect(renterCell).toContain("no-underline");
    const cell = readFileSync(new URL("../src/components/admin/VehicleCell.tsx", import.meta.url), "utf8");
    expect(cell).toContain("compactPlateVin");
    expect(cell).toContain('[p.plate, p.vinLast6].filter(Boolean).join(" · ")');
  });

  test("search matches the current renter's name as well as the car", () => {
    const rows = [
      { id: "v1", label: "2019 Toyota Camry · AAA111", plate: "AAA111", vinLast6: "123456", periodRenter: { name: "Adam Waez", previousNames: ["Prior Driver"] } },
      { id: "v2", label: "2020 Honda Civic · BBB222", plate: "BBB222", vinLast6: "654321", periodRenter: null },
    ];
    expect(searchCarRows(rows, "adam").map((r) => r.id)).toEqual(["v1"]);
    expect(searchCarRows(rows, "Waez").map((r) => r.id)).toEqual(["v1"]);
    expect(searchCarRows(rows, "civic").map((r) => r.id)).toEqual(["v2"]);
    expect(searchCarRows(rows, "123456").map((r) => r.id)).toEqual(["v1"]);
    expect(searchCarRows(rows, "AAA111").map((r) => r.id)).toEqual(["v1"]);
    expect(searchCarRows(rows, "Prior").map((r) => r.id)).toEqual(["v1"]);
    expect(searchCarRows(rows, "").length).toBe(2);
    expect(panel).toContain("(statement?.cars ?? []).filter((row) => !carPick || row.car.id === carPick)");
    expect(panel).toContain("sortCars(searchCarRows(booked, q, vehicleText), sort, sortDesc)");
  });
});
