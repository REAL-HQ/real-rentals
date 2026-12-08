// Earnings > Overview > By Vehicle (Dolmar, Dec 8 2026). Run: bun test scripts/earnings-by-vehicle.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import { NET_GOAL_PER_CAR, buildFixedCosts, carBudget, carLeftover, fixedCostSummary, goalStatusLabel, projectedCarNet, FIXED_COSTS_COPY, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { PROJECTED_NET_HELP, ProjectedNetCell, vehicleSectionHelp } from "../src/components/admin/OwnerPnlPanel";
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
  const table = panel.slice(panel.indexOf('pnlView === "by_car"'), panel.indexOf("{notices.length > 0"));

  test("columns: Days Rented, Days Idle and Utilization are gone; the money columns stay", () => {
    for (const gone of ["Days Rented", "Days Idle", "Utilization", "row.daysRented", "row.daysIdle", "row.utilizationPct"]) expect(table).not.toContain(gone);
    for (const kept of ['label="Vehicle"', 'label="Revenue"', 'label="Expenses"', 'label="Fixed Costs"', "Fees <HelpTip", 'label="Net"', 'label="Reserve"', 'label="Payback"']) expect(table).toContain(kept);
    expect(table).toContain("Reserve is the all-time balance through today. The other columns show the selected period.");
  });

  test("Net / Mo (projected) sits right after Net and sorts", () => {
    const head = table.slice(table.indexOf("<thead"), table.indexOf("</thead>"));
    const net = head.indexOf('label="Net"');
    const projected = head.indexOf('label="Net / Mo"');
    const reserve = head.indexOf('label="Reserve"');
    expect(net).toBeGreaterThan(-1);
    expect(projected).toBeGreaterThan(net);
    expect(reserve).toBeGreaterThan(projected);
    expect(head.slice(net, projected)).not.toContain("<SortHead label=\"Reserve\"");
    expect(head).toContain('toggleSort("projectedNetCents")');
    expect(head).toContain("help={PROJECTED_NET_HELP}");
  });

  test("the cell: amount with Met or Below under it, in the shared palette, goal in the tooltip", () => {
    const met = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 129_667, goalCents: 100_000, goalOverridden: false, status: "met" }} />);
    expect(met).toContain("$1,296.67");
    expect(met).toContain(">Met<");
    expect(met).toContain(STATUS_TEXT.green);
    expect(met).toContain("Net Goal: $1,000.00 a month");
    const below = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 43_000, goalCents: 100_000, goalOverridden: false, status: "below" }} />);
    expect(below).toContain(">Below<");
    expect(below).toContain(STATUS_TEXT.red);
    expect(renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: null, goalCents: 100_000, goalOverridden: false, status: null }} />)).toBe('<span class="text-[#55555E]">-</span>');
    expect(renderToStaticMarkup(<ProjectedNetCell projected={undefined} />)).toContain(">-<");
  });

  test("tooltips: the column says monthly and period independent; the section drops the removed columns", () => {
    expect(PROJECTED_NET_HELP).toContain("Projected Profit on Expenses > Fixed > Vehicles");
    expect(PROJECTED_NET_HELP).toContain("does not change with the selected period");
    expect(PROJECTED_NET_HELP).toContain("$1,000.00 a month");
    for (const allTime of [true, false]) {
      const help = vehicleSectionHelp(allTime, true, true);
      expect(help).not.toContain("Days rented and idle are inside the period");
      expect(help).toContain("Performance tab");
      expect(help).toContain("Net / Mo is a monthly projection");
    }
    expect(vehicleSectionHelp(true, true, true)).toContain("Payback is all-time net divided by purchase price.");
  });

  test("the Fixed Costs link: Owners only", () => {
    expect(table).toContain("{onFixedCosts ? (");
    expect(table).toContain("See fixed costs per vehicle →");
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(accounting).toContain('const canOpenFixed = tierAllows(tier, "owner") && subs.some((s) => s.id === "fixed");');
    expect(accounting).toContain('{...(canOpenFixed ? { onFixedCosts: () => setSub("fixed") } : {})}');
    // Managers get the vehicle P&L, which never receives the link.
    const managerView = accounting.slice(accounting.indexOf('source === "vehicle_pl" && <ProfitAndLoss'));
    expect(managerView.slice(0, managerView.indexOf("\n"))).not.toContain("onFixedCosts");
    // setSub("fixed") is the page's own URL navigation: Expenses > Fixed, Vehicles section (the default section).
    expect(accounting).toContain('const setSub = (sub: ExpenseSubtab) => go({ view: "expenses", sub: sub === "ledger" ? undefined : sub, section: undefined, ...resetListState });');
  });
});
