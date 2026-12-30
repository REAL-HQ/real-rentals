/**
 * Earnings reconciliation (Dolmar, Dec 8 2026): the headline, the cards, the chart overlay and By
 * Vehicle Totals show ONE set of figures (lib/earnings-metrics.ts). For Dec 2026, Nov 2026, 2026
 * and All Years, each with All Vehicles and with one car, every shared metric must match to the
 * cent. The records are invented and shaped like the real ones: a running month, a finished month,
 * a car archived after it earned, costs not split by car, a refund, money still overdue from the
 * finished month (which counts in the current month, never in the finished one), and a toll bill
 * dated after today.
 *
 * The same check on real numbers is scripts/earnings-reconciliation-live.ts (read-only snapshot).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { spanWindow, type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import type { OwnerFeeTxn } from "../src/lib/owner-pnl-fees";
import { buildOwnerPnlView, resolvePnlRange, type OwnerPnlView, type PnlPreset } from "../src/lib/owner-pnl-range";
import type { EarningsOutlook } from "../src/lib/earnings-outlook";
import {
  buildEarningsStatement, categoryRows, companyCostsOn, earningsMetrics, metricsScope, monthAheadShare, overdueMonth, remainingFixedCents, scopedOutlook, scopeTollCents, withRemainder, ZERO_PARTS,
} from "../src/lib/earnings-metrics";
import {
  breakdownExportRows, breakdownTotals, categoryExportRows, categoryPillRows, categoryTotalCents, pillExportName, renterExportRows, renterPillRows, renterTotalCents,
  sourceExportRows, sourcePillRows, sourceTotalCents, summaryExportRows,
} from "../src/lib/earnings-pill-export";
import { statementRows, visibleStatementRows } from "../src/lib/earnings-overview";
import { breakdownRows } from "../src/lib/earnings-breakdown";
import { byVehicleExportRows } from "../src/lib/by-vehicle-export";
import { earningsYearChoices } from "../src/lib/earnings-page-scope";
import { formatReconciliation, reconcileScope, SHARED_METRICS } from "./earnings-reconciliation-lib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { actualNetHelp, EarningsHubView, KPI_CARDS, KPI_CENTER_CARD_CLASS, KPI_NUMBER_SIZE, KPI_ROW_CONTAINER_CLASS, KPI_ROW_GRID_CLASS, KPI_TITLE_ROW_CLASS, kpiNumberColor, kpisFromStatement, type EarningsKpis, type KpiTone } from "../src/components/admin/accounting/EarningsHubHeader";
import { reserveFor } from "../src/lib/reserve-balance";
import { STATUS_COLORS, STATUS_ON_FILL, STATUS_TEXT } from "../src/lib/status-colors";

const TODAY = "2026-12-08";
const NOW = new Date("2026-12-08T17:00:00Z");
const CAR = "v1";

let n = 0;
const V = (id: string, archived = false): FixedCostVehicle => ({ id, year: 2015, make: "Ford", model: "Fusion", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: archived ? "archived" : "available", archived_at: archived ? "2026-12-07T12:00:00Z" : null });
const I = (extra: Partial<FixedCostItem>): FixedCostItem => ({ id: `i${++n}`, kind: "gps", scope: "vehicle", vehicle_id: null, rental_id: null, label: null, provider: null, amount: 0, frequency: "monthly", next_due_on: null, active: true, notes: null, ...extra });
// v1 (rented, with its own renter policy), v2 (rented), v3 (idle). v9 was archived Dec 7 and is out of every fixed-cost split.
const report = buildFixedCosts({
  today: TODAY,
  vehicles: [V("v1"), V("v2"), V("v3"), V("v9", true)],
  rentals: [],
  items: [
    I({ kind: "gps", scope: "default", amount: 13.95 }),
    I({ kind: "insurance", scope: "fleet", amount: 199.93, label: "Fleet Policy" }),
    I({ kind: "insurance", scope: "vehicle", vehicle_id: "v1", amount: 345.19 }),
    I({ kind: "gps", scope: "fleet", amount: 83.7, label: "Spare Trackers" }),
  ],
});
const basis = { since: "2026-11-01", cars: report.cars, spareMonthly: report.totals.spareMonthly, netGoal: 1000 };

const pay = (id: string, vehicleId: string, driverId: string, amount: string, paidDate: string, pi: string) => ({ id, vehicleId, driverId, rentalId: null, type: "rent", status: "paid", paymentMethod: "card", amount, paidDate, paymentIntentId: pi, invoiceId: null, subscriptionId: null });
const directory: OwnerPnlDirectory = {
  payments: [
    pay("p1", "v1", "d1", "350.00", "2026-10-20", "pi_1"),
    pay("p2", "v1", "d1", "1125.00", "2026-11-10", "pi_2"),
    pay("p3", "v2", "d2", "700.33", "2026-11-12", "pi_3"),
    pay("p4", "v9", "d3", "50.00", "2026-11-15", "pi_4"),
    pay("p5", "v1", "d1", "350.00", "2026-12-02", "pi_5"),
    pay("p6", "v2", "d2", "353.36", "2026-12-03", "pi_6"),
    // Recorded outside Stripe.
    { id: "p7", vehicleId: "v2", driverId: "d2", rentalId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount: "120.00", paidDate: "2026-12-04", paymentIntentId: null, invoiceId: null, subscriptionId: null },
  ] as OwnerPnlDirectory["payments"],
  rentals: [],
  expenses: [
    { id: "e1", vehicleId: "v3", category: "registration", amount: "289.10", incurredOn: "2026-10-12", maintenanceRecordId: null },
    { id: "e2", vehicleId: "v1", category: "insurance", amount: "361.44", incurredOn: "2026-11-16", maintenanceRecordId: null },
    { id: "e3", vehicleId: "v2", category: "repair", amount: "275.00", incurredOn: "2026-11-25", maintenanceRecordId: null },
    { id: "e4", vehicleId: "v9", category: "repair", amount: "40.00", incurredOn: "2026-11-20", maintenanceRecordId: null },
    { id: "e5", vehicleId: "v2", category: "repair", amount: "200.00", incurredOn: "2026-12-05", maintenanceRecordId: null },
    { id: "e6", vehicleId: "v2", category: "maintenance", amount: "18.18", incurredOn: "2026-12-02", maintenanceRecordId: null },
  ],
  maintenance: [],
  refunds: [{ id: "r1", amount: "25.00", status: "succeeded", createdAt: "2026-11-20T15:00:00Z", paymentIds: ["p3"] }],
  vehicles: [
    { id: "v1", year: 2015, make: "Ford", model: "Fusion", licensePlate: "Pv1" },
    { id: "v2", year: 2015, make: "Ford", model: "Fusion", licensePlate: "Pv2" },
    { id: "v3", year: 2015, make: "Ford", model: "Fusion", licensePlate: "Pv3" },
    { id: "v9", year: 2013, make: "Ford", model: "Fusion", licensePlate: "Pv9" },
  ],
  people: [{ driverId: "d1", name: "Avery Stone" }, { driverId: "d2", name: "Blake Moss" }, { driverId: "d3", name: "Casey Lane" }],
  purchases: [],
};
const at = (ymd: string) => spanWindow(ymd, ymd)!.gte + 3600;
const charge = (id: string, pi: string, amountCents: number, ymd: string): OwnerCharge => ({ id, paymentIntentId: pi, amountCents, created: at(ymd), currency: "usd", succeeded: true, customerId: null, invoiceId: null, subscriptionId: null });
const charges: OwnerCharge[] = [
  charge("c1", "pi_1", 35000, "2026-10-20"), charge("c2", "pi_2", 112500, "2026-11-10"), charge("c3", "pi_3", 70033, "2026-11-12"),
  charge("c4", "pi_4", 5000, "2026-11-15"), charge("c5", "pi_5", 35000, "2026-12-02"), charge("c6", "pi_6", 35336, "2026-12-03"),
];
const fee = (cents: number, ymd: string): OwnerFeeTxn => ({ id: `fee-${ymd}-${cents}`, type: "charge", amount: 10000, fee: cents, net: 10000 - cents, currency: "usd", created: at(ymd) });
const feeTxns = [fee(1045, "2026-10-20"), fee(3293, "2026-11-10"), fee(2061, "2026-11-12"), fee(175, "2026-11-15"), fee(1045, "2026-12-02"), fee(1055, "2026-12-03")];
// Toll and ticket bills by their ledger date. The last one is dated after today: no period through today may count it.
const TOLLS: [string, number][] = [["2026-11-18", 11023], ["2026-12-03", 10000], ["2026-12-20", 336]];
const tollsIn = (from: string | null, through: string | null) => TOLLS.filter(([day]) => (!from || day >= from) && (!through || day <= through));
const tollCents = (from: string | null, through: string | null) => tollsIn(from, through).reduce((sum, [, cents]) => sum + cents, 0);
const tollsBy = (from: string | null, through: string | null, length: 7 | 10) => {
  const out: Record<string, number> = {};
  for (const [day, cents] of tollsIn(from, through)) out[day.slice(0, length)] = (out[day.slice(0, length)] ?? 0) + cents;
  return out;
};
// Upcoming and Overdue as the shared rental ledger reports them: rent still due in December, $600 from November still unpaid.
const outlook: Pick<EarningsOutlook, "entries"> = {
  entries: [
    { month: "2026-11", vehicleId: "v2", driverId: "d2", upcomingCents: 0, overdueCents: 60000 },
    { month: "2026-12", vehicleId: "v1", driverId: "d1", upcomingCents: 105000, overdueCents: 0 },
    { month: "2026-12", vehicleId: "v2", driverId: "d2", upcomingCents: 140000, overdueCents: 10000 },
  ],
};

function view(preset: PnlPreset, from: string | undefined, through: string | undefined, vehicleId: string | null, filter: { driverId?: string; source?: "zelle"; category?: string } = {}): OwnerPnlView {
  const range = resolvePnlRange({ preset, now: NOW, from, through })!;
  return buildOwnerPnlView({ fixed: basis, directory, charges, feeTxns, range: { preset, ...range }, filter: { vehicleId, ...filter }, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!;
}

const SCOPES: { name: string; year: number | null; month: number | null; page: [PnlPreset, string | undefined, string | undefined]; tolls: [string | null, string | null] }[] = [
  { name: "Dec 2026", year: 2026, month: 12, page: ["custom", "2026-12-01", TODAY], tolls: ["2026-12-01", TODAY] },
  { name: "Nov 2026", year: 2026, month: 11, page: ["custom", "2026-11-01", "2026-11-30"], tolls: ["2026-11-01", "2026-11-30"] },
  { name: "2026", year: 2026, month: null, page: ["custom", "2026-01-01", TODAY], tolls: ["2026-01-01", TODAY] },
  // All Years is read through today, like every other period.
  { name: "All Years", year: null, month: null, page: ["all_time", undefined, undefined], tolls: [null, TODAY] },
];

function reconcile(scope: (typeof SCOPES)[number], vehicleId: string | null) {
  return reconcileScope({
    name: `${scope.name}, ${vehicleId ? "One Car" : "All Vehicles"}`,
    year: scope.year, month: scope.month, vehicleId, today: TODAY,
    pageView: view(scope.page[0], scope.page[1], scope.page[2], vehicleId),
    chartView: view("custom", "2026-01-01", TODAY, vehicleId),
    chartYears: [2026],
    pageTollsCents: tollCents(scope.tolls[0], scope.tolls[1]),
    chartTollsByMonth: tollsBy("2026-01-01", TODAY, 7),
    outlook,
  });
}

describe("earnings reconciliation: headline = cards = overlay = By Vehicle Totals", () => {
  const results = SCOPES.flatMap((scope) => [reconcile(scope, null), reconcile(scope, CAR)]);
  console.log(formatReconciliation(results));

  for (const result of results) {
    test(`${result.name}: every shared metric matches to the cent`, () => {
      for (const line of result.lines) {
        expect({ metric: line.metric, cards: line.cards, overlay: line.overlay, table: line.table }).toEqual({ metric: line.metric, cards: line.table, overlay: line.table, table: line.table });
        if (line.metric === "Revenue") expect(line.headline).toBe(line.table);
      }
      expect(result.reserve.card).toBe(result.reserve.table);
      expect(result.pass).toBe(true);
    });
  }

  test("covers Revenue, Expenses, Actual Net, Projected Revenue, Projected Expenses and Projected Net", () => {
    expect(SHARED_METRICS.map(([label]) => label)).toEqual(["Revenue", "Expenses", "Actual Net", "Projected Revenue", "Projected Expenses", "Projected Net"]);
    expect(results).toHaveLength(8);
  });

  test("the fixture has real figures behind it, not zeros", () => {
    const dec = results[0]!.statement.period!;
    expect(dec.revenueCents).toBe(35000 + 35336 + 12000);
    expect(dec.vehicleExpenseCents).toBe(21818);
    // Spare Trackers is a fixed bill, so it is not in Company Costs. Stripe fees have their own Fees column.
    expect(dec.companyCents).toBe(10000);
    expect(dec.feesCents).toBe(1045 + 1055);
    expect(dec.fixedCents).toBeGreaterThanOrEqual(8370);
    expect(dec.upcomingCents).toBe(245000);
    // December's own $100 plus the $600 still unpaid from November: owed now, so it counts in the current month.
    expect(dec.overdueCents).toBe(10000 + 60000);
    // The month now running already holds its fixed costs in full: nothing ahead.
    expect(dec.remainingFixedCents).toBe(0);
    expect(dec.projectedExpensesCents).toBe(dec.expensesCents);
  });
});

describe("the definitions", () => {
  test("one formula for every figure", () => {
    const m = earningsMetrics({ collectedCents: 100000, refundsCents: 2500, vehicleExpenseCents: 20000, fixedCents: 8000, companyCents: 2000, feesCents: 1000, upcomingCents: 50000, overdueCents: 10000, remainingFixedCents: 12000, reimbursableCents: 0 });
    expect(m.revenueCents).toBe(97500);
    expect(m.expensesCents).toBe(31000);
    expect(m.actualNetCents).toBe(66500);
    expect(m.projectedRevenueCents).toBe(157500);
    expect(m.projectedExpensesCents).toBe(43000);
    expect(m.projectedNetCents).toBe(114500);
  });

  test("Revenue takes refunds off everywhere: cards, the car's row and the month on the chart", () => {
    const nov = reconcile(SCOPES[1]!, null);
    expect(nov.statement.period!.revenueCents).toBe(112500 + 70033 + 5000 - 2500);
    expect(nov.statement.cars.find((row) => row.car.id === "v2")!.metrics.revenueCents).toBe(70033 - 2500);
    expect(nov.overlay!.revenueCents).toBe(nov.statement.period!.revenueCents);
  });

  test("a finished period: Projected equals Actual, with Upcoming $0 and Overdue $0, on the cards, the overlay, the table and each car", () => {
    for (const vehicleId of [null, CAR, "v2"]) {
      const nov = reconcile(SCOPES[1]!, vehicleId);
      for (const m of [nov.statement.period!, nov.overlay!, nov.statement.totals, ...nov.statement.cars.map((row) => row.metrics)]) {
        expect(m.upcomingCents).toBe(0);
        expect(m.overdueCents).toBe(0);
        expect(m.remainingFixedCents).toBe(0);
        expect(m.projectedRevenueCents).toBe(m.revenueCents);
        expect(m.projectedExpensesCents).toBe(m.expensesCents);
        expect(m.projectedNetCents).toBe(m.actualNetCents);
      }
    }
  });

  test("overdue from an earlier month is carried to the current month, so the year still holds every dollar once", () => {
    expect(overdueMonth("2026-11", TODAY)).toBe("2026-12");
    expect(overdueMonth("2025-06", TODAY)).toBe("2026-12");
    expect(overdueMonth("2026-12", TODAY)).toBe("2026-12");
    const dec = reconcile(SCOPES[0]!, null);
    const nov = reconcile(SCOPES[1]!, null);
    const year = reconcile(SCOPES[2]!, null);
    const all = reconcile(SCOPES[3]!, null);
    // The $600 unpaid from November sits on its car in December, on every surface.
    expect(dec.statement.period!.overdueCents).toBe(70000);
    expect(dec.overlay!.overdueCents).toBe(70000);
    expect(dec.statement.totals.overdueCents).toBe(70000);
    expect(dec.statement.cars.find((row) => row.car.id === "v2")!.metrics.overdueCents).toBe(70000);
    expect(nov.statement.cars.find((row) => row.car.id === "v2")!.metrics.overdueCents).toBe(0);
    // Moving it changes no longer period: the months add up to the year, and the year to All Years.
    expect(nov.statement.period!.overdueCents + dec.statement.period!.overdueCents).toBe(year.statement.period!.overdueCents);
    expect(year.statement.period!.overdueCents).toBe(70000);
    expect(all.statement.period!.overdueCents).toBe(70000);
    expect(year.statement.period!.projectedRevenueCents).toBe(year.statement.period!.revenueCents + 245000 + 70000);
    // A year already over, viewed alone, keeps none of it.
    expect(scopedOutlook(outlook, metricsScope({ year: 2025, month: null, today: TODAY }))).toMatchObject({ upcomingCents: 0, overdueCents: 0 });
    expect(scopedOutlook({ entries: [{ month: "2025-06", vehicleId: "v1", upcomingCents: 0, overdueCents: 300 }] }, metricsScope({ year: 2026, month: 12, today: TODAY }))).toMatchObject({ overdueCents: 300 });
  });

  test("a running month holds its fixed costs in full from the 1st: none ahead, per car or on the company row", () => {
    const dec = reconcile(SCOPES[0]!, null).statement;
    expect(monthAheadShare("2026-12", TODAY)).toBe(0);
    expect(monthAheadShare("2026-11", TODAY)).toBe(0);
    expect(monthAheadShare("2027-01", TODAY)).toBe(1);
    const v1 = dec.cars.find((row) => row.car.id === "v1")!;
    const monthly = v1.car.fixedMonthly!.gpsCents + v1.car.fixedMonthly!.commercialCents + v1.car.fixedMonthly!.renterCents;
    expect(monthly).toBeGreaterThan(0);
    expect(v1.metrics.fixedCents).toBe(monthly);
    expect(v1.metrics.remainingFixedCents).toBe(0);
    expect(v1.metrics.projectedRevenueCents).toBe(35000 + 105000);
    expect(v1.metrics.projectedExpensesCents).toBe(v1.metrics.expensesCents);
    expect(v1.metrics.projectedNetCents).toBe(v1.metrics.projectedRevenueCents - v1.metrics.expensesCents);
    expect(dec.company!.aheadCents).toBe(0);
    // No weekly rate x weeks anywhere: an idle car projects only its costs, the full month of them.
    const idle = dec.cars.find((row) => row.car.id === "v3")!;
    expect(idle.metrics.projectedRevenueCents).toBe(0);
    expect(idle.metrics.projectedNetCents).toBe(-idle.metrics.fixedCents);
    expect(idle.metrics.actualNetCents).toBe(idle.metrics.projectedNetCents);
  });

  test("only months that have not started count fixed costs ahead; a year already over counts none", () => {
    expect(remainingFixedCents(3100, { fromMonth: "2026-01", endMonth: "2026-12", today: "2026-11-15" })).toBe(3100);
    expect(remainingFixedCents(3100, { fromMonth: "2025-01", endMonth: "2025-12", today: TODAY })).toBe(0);
    expect(remainingFixedCents(3100, { fromMonth: null, endMonth: "2026-12", today: TODAY })).toBe(0);
    expect(remainingFixedCents(3100, { fromMonth: "2027-01", endMonth: "2027-01", today: TODAY })).toBe(3100);
  });
});

describe("Company Costs and Archived Vehicles", () => {
  test("Company Costs lists each type and its amounts add up to the row", () => {
    const dec = reconcile(SCOPES[0]!, null).statement;
    expect(dec.company!.lines.map((line) => line.label)).toEqual(["Tolls And Tickets"]);
    expect(dec.company!.lines.reduce((sum, line) => sum + line.cents, 0)).toBe(dec.company!.metrics.companyCents);
    expect(dec.company!.metrics.actualNetCents).toBe(-(dec.company!.metrics.companyCents + dec.company!.metrics.fixedCents + dec.company!.metrics.feesCents));
  });

  test("with a car picked there is no Company Costs row and the cards leave company costs out too", () => {
    const dec = reconcile(SCOPES[0]!, CAR);
    expect(dec.statement.company).toBeNull();
    expect(dec.statement.period!.companyCents).toBe(0);
    const scope = metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: CAR });
    expect(companyCostsOn(scope)).toBe(false);
    expect(scopeTollCents(scope, 10000)).toBe(0);
    expect(scopeTollCents(metricsScope({ year: 2026, month: 12, today: TODAY }), 10000)).toBe(10000);
  });

  test("an archived car's history is one row that Total holds, and it takes no fixed costs", () => {
    const nov = reconcile(SCOPES[1]!, null).statement;
    expect(nov.archived!.cars.map((car) => car.id)).toEqual(["v9"]);
    expect(nov.archived!.metrics.revenueCents).toBe(5000);
    expect(nov.archived!.metrics.vehicleExpenseCents).toBe(4000);
    expect(nov.archived!.metrics.fixedCents).toBe(0);
    expect(nov.archived!.metrics.remainingFixedCents).toBe(0);
    expect(nov.cars.some((row) => row.car.id === "v9")).toBe(false);
    // December: nothing from the archived car, so no row.
    expect(reconcile(SCOPES[0]!, null).statement.archived).toBeNull();
  });

  test("Export CSV has the same rows and the same totals as the table", () => {
    const dec = reconcile(SCOPES[0]!, null).statement;
    const nov = reconcile(SCOPES[1]!, null).statement;
    const rows = byVehicleExportRows({ cars: nov.cars.map((row) => ({ label: row.car.label, plate: row.car.plate, metrics: row.metrics })), archived: nov.archived, company: nov.company, totals: nov.totals });
    expect(rows.map((row) => String(row[0]).split(" (")[0])).toEqual(["Vehicle", ...nov.cars.map((row) => row.car.label), "Archived Vehicles", "Company Costs", "Total"]);
    const head = rows[0]!;
    const total = rows[rows.length - 1]!;
    const col = (name: string) => head.indexOf(name);
    const cents = (value: unknown) => Math.round(Number(value) * 100);
    const body = rows.slice(1, -1);
    for (const name of ["Revenue", "Expenses", "Fixed Costs", "Fees", "Actual Net", "Projected Revenue", "Projected Expenses", "Projected Net"]) {
      expect(body.reduce((sum, row) => sum + cents(row[col(name)]), 0)).toBe(cents(total[col(name)]));
    }
    expect(cents(total[col("Revenue")])).toBe(nov.period!.revenueCents);
    expect(cents(total[col("Expenses")]) + cents(total[col("Fixed Costs")]) + cents(total[col("Fees")])).toBe(nov.period!.expensesCents);
    expect(cents(total[col("Fees")])).toBe(nov.period!.feesCents);
    expect(cents(total[col("Actual Net")])).toBe(nov.period!.actualNetCents);
    expect(cents(total[col("Projected Net")])).toBe(nov.period!.projectedNetCents);
    expect(byVehicleExportRows({ cars: [], company: dec.company, totals: dec.totals }).map((row) => row[0])).toEqual(["Vehicle", "Company Costs", "Total"]);
  });
});

describe("the leftovers", () => {
  test("All Years is read through today, so a bill dated after today is in no card and no table", () => {
    expect(tollCents(null, null) - tollCents(null, TODAY)).toBe(336);
    const all = reconcile(SCOPES[3]!, null);
    const year = reconcile(SCOPES[2]!, null);
    expect(all.statement.period!.expensesCents).toBe(year.statement.period!.expensesCents);
    expect(all.statement.totals.expensesCents).toBe(all.statement.period!.expensesCents);
  });

  test("Upcoming and Overdue follow the Vehicle and Renter filters; a Source or Category filter turns them off", () => {
    const base = { year: 2026, month: 12, today: TODAY } as const;
    expect(scopedOutlook(outlook, metricsScope(base))).toMatchObject({ upcomingCents: 245000, overdueCents: 70000 });
    expect(scopedOutlook(outlook, metricsScope({ ...base, vehicleId: "v1" }))).toMatchObject({ upcomingCents: 105000, overdueCents: 0 });
    expect(scopedOutlook(outlook, metricsScope({ ...base, driverId: "d2" }))).toMatchObject({ upcomingCents: 140000, overdueCents: 70000 });
    expect(scopedOutlook(outlook, metricsScope({ ...base, source: "zelle" }))).toMatchObject({ upcomingCents: 0, overdueCents: 0 });
    expect(scopedOutlook(outlook, metricsScope({ ...base, category: "repair" }))).toMatchObject({ upcomingCents: 0, overdueCents: 0 });
    expect(scopedOutlook(outlook, metricsScope({ year: 2026, month: null, today: TODAY, driverId: "d2" }))).toMatchObject({ upcomingCents: 140000, overdueCents: 70000 });
    expect(scopedOutlook(null, metricsScope(base))).toBeNull();
    // The cards under a Renter filter use the same narrowed figures.
    const scope = metricsScope({ ...base, driverId: "d2" });
    const filtered = buildEarningsStatement({ view: view("custom", "2026-12-01", TODAY, null, { driverId: "d2" }), tollsCents: scopeTollCents(scope, 10000), outlook, scope });
    expect(filtered.period!.upcomingCents).toBe(140000);
    expect(filtered.period!.companyCents).toBe(0);
    expect(filtered.totals.revenueCents).toBe(filtered.period!.revenueCents);
    expect(filtered.totals.projectedRevenueCents).toBe(filtered.period!.projectedRevenueCents);
  });

  test("the Year list offers only years with activity, plus the current and the selected year", () => {
    expect(view("all_time", undefined, undefined, null).activityYears).toEqual([2026]);
    // The look-ahead year (today + 12 months) is always listed too.
    expect(earningsYearChoices([2026], 2026, TODAY)).toEqual([2027, 2026]);
    expect(earningsYearChoices([2024, 2026], 2026, TODAY)).toEqual([2027, 2026, 2024]);
    expect(earningsYearChoices(undefined, 2026, TODAY)).toEqual([2027, 2026]);
    expect(earningsYearChoices([2026], 2025, TODAY)).toEqual([2027, 2026, 2025]);
    expect(earningsYearChoices([2026], null, TODAY)).not.toContain(2025);
  });
});

describe("every other pill adds up to the cards", () => {
  for (const scope of SCOPES) {
    test(`${scope.name}: By Category, By Source, By Renter and By Day / Week / Month`, () => {
      const page = view(scope.page[0], scope.page[1], scope.page[2], null);
      const tolls = tollCents(scope.tolls[0], scope.tolls[1]);
      const mScope = metricsScope({ year: scope.year, month: scope.month, today: TODAY });
      const period = buildEarningsStatement({ view: page, tollsCents: tolls, outlook, scope: mScope }).period!;
      // By Category: every expense, so the rows are the Expenses card.
      expect(categoryRows(page, tolls, mScope).reduce((sum, row) => sum + row.cents, 0)).toBe(period.expensesCents);
      // By Source and By Renter list collected money; refunds are their own row, so each adds up to Revenue.
      const sources = withRemainder(page.current.sources.filter((row) => row.cents !== 0), (row) => row.cents, period.revenueCents, (cents) => ({ source: "other" as const, label: "Refunds", cents }));
      expect(sources.reduce((sum, row) => sum + row.cents, 0)).toBe(period.revenueCents);
      const renters = withRemainder(page.renters, (row) => row.revenueCents, period.revenueCents, (cents) => ({ id: "remainder", name: "Refunds", revenueCents: cents }));
      expect(renters.reduce((sum, row) => sum + row.revenueCents, 0)).toBe(period.revenueCents);
      // By Day / Week / Month.
      const grains = scope.month === null ? (["month"] as const) : (["day", "week", "month"] as const);
      for (const grain of grains) {
        const rows = breakdownRows(page, grain, { byDay: tollsBy(scope.tolls[0], scope.tolls[1], 10), byMonth: tollsBy(scope.tolls[0], scope.tolls[1], 7) });
        const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);
        expect(sum((row) => (row.expenseCents ?? 0) + (row.fixedCents ?? 0) + (row.companyCents ?? 0))).toBe(period.expensesCents);
        expect(sum((row) => row.netCents ?? 0)).toBe(period.actualNetCents);
        expect(sum((row) => row.revenueCents ?? 0)).toBe(page.current.revenueCents!);
      }
    });
  }

  test("a pill with nothing missing gets no extra row", () => {
    expect(withRemainder([{ c: 5 }, { c: 7 }], (row) => row.c, 12, (c) => ({ c }))).toHaveLength(2);
    expect(withRemainder([{ c: 5 }], (row) => row.c, 3, (c) => ({ c }))).toEqual([{ c: 5 }, { c: -2 }]);
    expect(withRemainder([{ c: 5 }], (row) => row.c, null, (c) => ({ c }))).toHaveLength(1);
    expect(earningsMetrics(ZERO_PARTS).projectedNetCents).toBe(0);
  });
});

describe("Export CSV is the table on screen, for every pill: CSV Total = on-screen Total = the cards", () => {
  const cents = (value: unknown) => Math.round(Number(value) * 100);
  const totalOf = (rows: (string | number)[][], column: string) => cents(rows[rows.length - 1]![rows[0]!.indexOf(column)]);
  const bodySum = (rows: (string | number)[][], column: string) => rows.slice(1, -1).reduce((sum, row) => sum + cents(row[rows[0]!.indexOf(column)]), 0);

  for (const scope of SCOPES) {
    const page = view(scope.page[0], scope.page[1], scope.page[2], null);
    const tolls = tollCents(scope.tolls[0], scope.tolls[1]);
    const mScope = metricsScope({ year: scope.year, month: scope.month, today: TODAY });
    const period = buildEarningsStatement({ view: page, tollsCents: tolls, outlook, scope: mScope }).period!;

    test(`${scope.name}: By Category`, () => {
      const shown = categoryPillRows(page, tolls, mScope, "");
      const csv = categoryExportRows(shown);
      expect(csv[0]).toEqual(["Category", "This Range"]);
      expect(csv.slice(1, -1).map((row) => row[0])).toEqual(shown.map((row) => row.label));
      expect(csv[csv.length - 1]![0]).toBe("Total");
      expect(bodySum(csv, "This Range")).toBe(totalOf(csv, "This Range"));
      expect(totalOf(csv, "This Range")).toBe(categoryTotalCents(shown));
      expect(totalOf(csv, "This Range")).toBe(period.expensesCents);
      // The fixed-cost and company lines the screen adds are in the file too.
      if (period.companyCents) expect(csv.map((row) => row[0])).toContain("Stripe Fees");
    });

    test(`${scope.name}: By Source`, () => {
      const shown = sourcePillRows(page, "", period.revenueCents);
      const csv = sourceExportRows(shown);
      expect(csv[0]).toEqual(["Source", "This Range"]);
      expect(csv.slice(1, -1).map((row) => row[0])).toEqual(shown.map((row) => row.label));
      expect(bodySum(csv, "This Range")).toBe(totalOf(csv, "This Range"));
      expect(totalOf(csv, "This Range")).toBe(sourceTotalCents(shown));
      expect(totalOf(csv, "This Range")).toBe(period.revenueCents);
    });

    test(`${scope.name}: By Renter`, () => {
      const shown = renterPillRows(page, "", period.revenueCents);
      const csv = renterExportRows(shown);
      expect(csv[0]).toEqual(["Renter", "Rental Length", "Revenue"]);
      expect(csv.slice(1, -1).map((row) => row[0])).toEqual(shown.map((row) => row.name));
      expect(bodySum(csv, "Revenue")).toBe(totalOf(csv, "Revenue"));
      expect(totalOf(csv, "Revenue")).toBe(renterTotalCents(shown));
      expect(totalOf(csv, "Revenue")).toBe(period.revenueCents);
    });

    const grains = scope.month === null ? (["month"] as const) : (["day", "week", "month"] as const);
    for (const grain of grains) {
      test(`${scope.name}: ${pillExportName("by_month", grain)}`, () => {
        const shown = breakdownRows(page, grain, { byDay: tollsBy(scope.tolls[0], scope.tolls[1], 10), byMonth: tollsBy(scope.tolls[0], scope.tolls[1], 7) });
        const csv = breakdownExportRows(shown, grain, !!page.fixed);
        const total = breakdownTotals(shown);
        // The Refunds column is on screen and in the file only when the period has refunds (November's $25).
        const refunds = page.current.refundsCents ?? 0;
        expect(total.refundsCents).toBe(refunds);
        expect(csv[0]).toEqual([grain === "day" ? "Day" : grain === "week" ? "Week" : "Month", "Revenue", ...(refunds ? ["Refunds"] : []), "Expenses", "Fixed Costs", "Fees And Tolls", "Net"]);
        if (refunds) { expect(bodySum(csv, "Refunds")).toBe(totalOf(csv, "Refunds")); expect(totalOf(csv, "Refunds")).toBe(refunds); }
        expect(csv.slice(1, -1).map((row) => row[0])).toEqual(shown.map((row) => row.label));
        for (const [column, onScreen] of [["Revenue", total.revenueCents], ["Expenses", total.expenseCents], ["Fixed Costs", total.fixedCents], ["Fees And Tolls", total.companyCents], ["Net", total.netCents]] as const) {
          expect(bodySum(csv, column)).toBe(totalOf(csv, column));
          expect(totalOf(csv, column)).toBe(onScreen);
        }
        // The cards: Revenue here is collected money before refunds; Revenue - Refunds is the Revenue card.
        expect(totalOf(csv, "Revenue")).toBe(page.current.revenueCents!);
        expect(totalOf(csv, "Revenue") - total.refundsCents).toBe(period.revenueCents);
        expect(totalOf(csv, "Expenses") + totalOf(csv, "Fixed Costs") + totalOf(csv, "Fees And Tolls")).toBe(period.expensesCents);
        expect(totalOf(csv, "Net")).toBe(period.actualNetCents);
      });
    }

    test(`${scope.name}: Summary`, () => {
      const lines = statementRows({ ...page, tollsCents: tolls });
      // On screen: zero lines hidden, groups closed.
      const shown = visibleStatementRows(lines, { showZeros: false, expandedIds: [] });
      const csv = summaryExportRows(shown);
      expect(csv[0]).toEqual(["Line", "This Period", "Prior Period", "Change"]);
      expect(csv.slice(1).map((row) => row[0])).toEqual(shown.map((row) => row.label));
      const line = (label: string) => cents(csv.find((row) => row[0] === label)?.[1] ?? 0);
      expect(line("Revenue") - line("Refunds")).toBe(period.revenueCents);
      // Fixed Costs is a line under Car Costs on screen; opened, every expense line adds up to the Expenses card.
      const open = summaryExportRows(visibleStatementRows(lines, { showZeros: true, expandedIds: ["expenses"] }));
      const openLine = (label: string) => cents(open.find((row) => row[0] === label)?.[1] ?? 0);
      expect(openLine("Car Costs") + openLine("Tolls & Tickets") + openLine("Fixed Costs") + openLine("Fees")).toBe(period.expensesCents);
      // The statement's bottom line is the Actual Net (So Far) card.
      expect(line("Net")).toBe(period.actualNetCents);
    });
  }

  test("a search exports only the matches, like the screen, and each pill has its own file name", () => {
    const page = view("custom", "2026-11-01", "2026-11-30", null);
    const shown = renterPillRows(page, "avery", 1);
    expect(shown.map((row) => row.name)).toEqual(["Avery Stone"]);
    expect(renterExportRows(shown).map((row) => row[0])).toEqual(["Renter", "Avery Stone", "Total"]);
    expect(["by_category", "by_source", "by_renter", "summary", "by_car"].map((pill) => pillExportName(pill, "day"))).toEqual(["by-category", "by-source", "by-renter", "summary", "by-vehicle"]);
    expect(pillExportName("by_month", "week")).toBe("by-week");
    // Every pill reports its rows to Export CSV, and the page exports only the pill on screen.
    const panel = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");
    for (const pill of ["by_car", "by_category", "by_source", "by_renter", "by_month", "summary"]) expect(panel).toContain(`onExportRows${pill === "by_car" ? "" : "?."}("${pill}",`);
    const accounting = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    expect(accounting).toContain("shown.pill !== state.report");
  });
});

/**
 * The six summary cards (Dolmar, Dec 8 2026): Revenue, Expenses, Actual Net (So Far), Upcoming
 * Revenue, Overdue, Projected Net. They are rendered here from the same statement the page gives
 * them (kpisFromStatement), and each printed figure must equal the overlay and the table Totals.
 *
 * WCAG contrast of each palette hue used as an 18 to 24px bold number on the white card (measured below):
 *   green  #4CD964  1.84:1    orange #FF9500  2.20:1    red #FF3B30  3.55:1    yellow #FFCC33  1.51:1
 * Only red reaches the 3:1 large-text level; none reaches 4.5:1. Dolmar asked for the hue itself on
 * the green, orange and red numbers, so they are not darkened. Yellow's number is dark (#111114,
 * 18.85:1) and only its top bar is yellow. The filled Actual Net card carries dark text: 10.25:1 on
 * green, 5.31:1 on red.
 */
describe("the five summary cards (Overdue is a line under Upcoming, Dec 9 2026)", () => {
  const usd = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const contrast = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };
  const IDS = ["earnings-kpi-revenue", "earnings-kpi-expenses", "earnings-kpi-profit", "earnings-kpi-projected", "earnings-kpi-projected-net"] as const;

  function cards(scope: (typeof SCOPES)[number], vehicleId: string | null, override?: Partial<EarningsKpis>) {
    const result = reconcile(scope, vehicleId);
    const pageView = view(scope.page[0], scope.page[1], scope.page[2], vehicleId);
    const period = result.statement.period!;
    const html = renderToStaticMarkup(createElement(EarningsHubView, {
      hub: null, loading: false, problem: null, incomplete: false, year: scope.year, month: scope.month, day: TODAY,
      onBar: () => {}, outlook: null, outlookFailed: false, onHistory: () => {}, onPayments: () => {},
      kpis: { ...kpisFromStatement(period, { refundsCents: pageView.current.refundsCents }), ...override }, kpisLoading: false,
      period: { upcomingCents: period.upcomingCents, overdueCents: period.overdueCents, known: true },
      reserve: pageView.reserveBalance ? { since: pageView.reserveBalance.since, row: reserveFor(pageView.reserveBalance, vehicleId) } : null,
    }));
    const row = html.slice(html.indexOf('data-testid="earnings-kpis"'), html.lastIndexOf("<div", html.indexOf('data-testid="earnings-hub-footer"')));
    const parts = row.split(/(?=<div class="(?:min-w-0 rounded-xl border p-5|relative flex flex-col min-w-0 rounded-xl border p-5))/).slice(1).map((markup) => ({
      markup,
      testId: /data-testid="([^"]+)"/.exec(markup)![1]!,
      tone: /data-tone="([^"]+)"/.exec(markup)![1]! as KpiTone,
      filled: /^<div[^>]*data-filled="true"/.test(markup),
      background: /(?:background-color|background):(#[0-9A-Fa-f]{6})/.exec(markup)?.[1] ?? null,
      bar: /data-kpi-bar="true"[^>]*style="background:([^;"]+)"/.exec(markup)?.[1] ?? null,
      label: /<span class="min-w-0">([^<]+)<\/span>/.exec(markup)![1]!,
      number: /tabular-nums[^>]*style="color:([^;"]+)[^"]*"[^>]*>([^<]*)</.exec(markup) ?? /style="color:([^;"]+)[^"]*"[^>]*class="[^"]*tabular-nums[^>]*>([^<]*)</.exec(markup)!,
      text: markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    }));
    return { result, period, html, parts };
  }

  for (const scope of SCOPES) for (const vehicleId of [null, CAR]) {
    test(`${scope.name}, ${vehicleId ? "One Car" : "All Vehicles"}: each card prints the overlay's and the table Totals' figure`, () => {
      const { result, period, parts } = cards(scope, vehicleId);
      const overlay = result.overlay!;
      const totals = result.statement.totals;
      const shown = parts.map((part) => part.number[2]);
      const keys = ["revenueCents", "expensesCents", "actualNetCents", "upcomingCents", "projectedNetCents"] as const;
      expect(shown).toEqual(keys.map((key) => usd(totals[key])));
      expect(shown).toEqual(keys.map((key) => usd(overlay[key])));
      expect(shown).toEqual(keys.map((key) => usd(period[key])));
      // Overdue: the orange line under Upcoming, the same figure the old card printed; hidden at $0.
      const upcoming = parts[3]!.markup;
      if (period.overdueCents !== 0) {
        expect(upcoming).toContain(`>${usd(period.overdueCents)} Overdue<`);
        expect(usd(period.overdueCents)).toBe(usd(totals.overdueCents));
        expect(usd(period.overdueCents)).toBe(usd(overlay.overdueCents));
      } else {
        expect(upcoming).not.toContain("earnings-hub-overdue");
      }
      // Projected Net is the shared formula's own figure, not a sum made in the card.
      expect(period.projectedNetCents).toBe(period.projectedRevenueCents - period.projectedExpensesCents);
    });
  }

  const dec = cards(SCOPES[0]!, null);
  test("exactly five cards, in order, with these labels, each showing its label, the ? and one number (plus the Overdue line on Upcoming)", () => {
    expect(KPI_CARDS.map((card) => card.label)).toEqual(["Revenue", "Expenses", "Actual Net (So Far)", "Upcoming", "Projected Net"]);
    expect(dec.parts.map((part) => part.label)).toEqual(KPI_CARDS.map((card) => card.label));
    expect(dec.parts.map((part) => part.testId)).toEqual([...IDS]);
    for (const part of dec.parts) {
      const overdueLine = part.testId === "earnings-kpi-projected" ? ` ${usd(dec.period.overdueCents)} Overdue ?` : "";
      expect(part.text).toBe(`${part.label} ? ${part.number[2]}${overdueLine}`);
    }
    // Actual Net sits in the middle: two cards on each side.
    expect(dec.parts.findIndex((part) => part.testId === "earnings-kpi-profit")).toBe(2);
    expect(dec.html).toContain(`class="${KPI_ROW_CONTAINER_CLASS}" data-testid="earnings-kpis-container"><div class="${KPI_ROW_GRID_CLASS}" data-testid="earnings-kpis">`);
  });

  test("all five card titles share one title-row height and the dollar figures sit the same distance under them", () => {
    expect(KPI_TITLE_ROW_CLASS.split(" ")).toEqual(["flex", "h-7", "items-center"]);
    const source = readFileSync("src/components/admin/accounting/EarningsHubHeader.tsx", "utf8");
    const shared = readFileSync("src/components/admin/KpiCard.tsx", "utf8");
    expect(source).toContain("KPI_TITLE_ROW_CLASS");
    expect(source).toContain('className={`${KPI_TITLE_ROW_CLASS} gap-1 @[1120px]:gap-1.5 text-[13px] font-semibold`}');
    expect(source).not.toContain("items-start gap-1");
    expect(shared).toContain('className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"');
    expect(shared).toContain("KPI_CARD_TITLE_ROW_CLASS");
    expect(shared).toContain("p-5");
    expect(shared).not.toContain("overflow-hidden");
    for (const part of dec.parts) {
      expect(part.markup).toContain("h-7");
      expect(part.markup).toContain("items-center");
      expect(part.markup).toContain("mt-1.5 whitespace-nowrap font-bold leading-8 tabular-nums");
      expect(part.markup).toContain("p-5");
      expect(part.markup).not.toContain("overflow-hidden");
    }
    expect(dec.parts[2]!.markup).toContain(KPI_TITLE_ROW_CLASS);
    expect(dec.parts[2]!.markup).not.toContain("justify-between");
  });

  test("the five-card row sizes from its own width (a container query), never from the window", () => {
    // The 90% back-office zoom makes viewport breakpoints fire 10% late, so none may sit on this grid.
    expect(KPI_ROW_CONTAINER_CLASS.split(" ")).toContain("@container");
    const grid = KPI_ROW_GRID_CLASS.split(" ");
    expect(grid).toEqual(["grid", "grid-cols-2", "gap-2", "@[640px]:grid-cols-5"]);
    // Two columns below 640: Actual Net takes the full width, so the narrow layout is symmetric (2, 1, 2).
    expect(KPI_CENTER_CARD_CLASS.split(" ")).toEqual(["col-span-2", "@[640px]:col-span-1"]);
    expect(dec.parts[2]!.markup).toMatch(/^<div class="[^"]*\bcol-span-2 @\[640px\]:col-span-1\b/);
    for (const name of [...grid, ...KPI_ROW_CONTAINER_CLASS.split(" ")]) expect(name).not.toMatch(/^(sm|md|lg|xl|2xl|max-(sm|md|lg|xl|2xl)):/);
    // At the five-column threshold the row is five equal columns on one line: no wrap, no flex, no auto-fit.
    expect(grid.filter((name) => name.startsWith("@[640px]:"))).toEqual(["@[640px]:grid-cols-5"]);
    expect(KPI_ROW_GRID_CLASS).not.toMatch(/flex-wrap|auto-fit|auto-fill/);
    // A 1024px window at 90%: 1024 / 0.9 = 1138 layout px, less the 342 px shell = 796 for the row, above the 760 threshold.
    const row = Math.floor(1024 / 0.9) - (220 + 32 + 32 + 28 + 28 + 2);
    expect(row).toBe(795);
    expect(row).toBeGreaterThanOrEqual(640);
    // At the threshold each card still has room for "$11,344.23" (about 92 px at 18px bold).
    expect((640 - 4 * 8) / 5 - 24).toBeGreaterThanOrEqual(92);
    expect(KPI_NUMBER_SIZE).toBe("clamp(18px, 2cqi, 24px)");
    for (const part of dec.parts) {
      expect(part.markup).toContain("font-size:clamp(18px, 2cqi, 24px)");
      expect(part.markup).not.toContain("text-[24px]");
      expect(part.markup).toContain("whitespace-nowrap");
    }
  });

  test("no Reserves card, and no Net Profit label; the Actual Net (So Far) tooltip only says the reserve is left out", () => {
    expect(dec.html).not.toContain("earnings-kpi-reserves");
    expect(dec.parts.map((part) => part.label)).not.toContain("Reserves");
    expect(dec.parts.map((part) => part.label)).not.toContain("Net Profit");
    const cardCents = dec.result.statement.reserve!.cardCents;
    const pageView = view("custom", "2026-12-01", TODAY, null);
    const help = actualNetHelp("selected month", null, null, { since: pageView.reserveBalance!.since, row: reserveFor(pageView.reserveBalance!, null) });
    // Dec 9 2026: no figure in the (?). The balance is the By Vehicle table's Reserve total.
    expect(help).toBe("Revenue minus expenses so far. Reserve not included.");
    expect(cardCents).toBe(dec.result.statement.reserve!.rowsCents);
    const source = readFileSync("src/components/admin/accounting/EarningsHubHeader.tsx", "utf8");
    expect(source).toContain("help={actualNetHelp(periodWord, loading ? null : kpis?.reserveCents, afterReserve, reserve, reserveLoading)}");
    expect(source).not.toContain('label="Reserves"');
    expect(source).not.toContain('label="Net Profit"');
  });

  test("only Actual Net (So Far) is filled: green at or above $0, red below, dark text", () => {
    expect(dec.parts.filter((part) => part.filled).map((part) => part.label)).toEqual(["Actual Net (So Far)"]);
    const net = dec.parts[2]!;
    expect(dec.period.actualNetCents).toBeLessThan(0);
    expect(net.background).toBe(STATUS_COLORS.red);
    expect(net.number[1]).toBe(STATUS_ON_FILL);
    expect(net.bar).toBeNull();
    const nov = cards(SCOPES[1]!, null);
    expect(nov.period.actualNetCents).toBeGreaterThan(0);
    expect(nov.parts[2]!.background).toBe(STATUS_COLORS.green);
    expect(nov.parts[2]!.number[1]).toBe(STATUS_ON_FILL);
    const zero = cards(SCOPES[0]!, null, { profitCents: 0 }).parts[2]!;
    expect(zero.background).toBe(STATUS_COLORS.green);
    const negative = cards(SCOPES[0]!, null, { profitCents: -1 }).parts[2]!;
    expect(negative.filled).toBe(true);
    expect(negative.background).toBe(STATUS_COLORS.red);
    expect(negative.number[1]).toBe(STATUS_ON_FILL);
    expect(negative.number[2]).toBe("-$0.01");
  });

  test("Revenue, Expenses, Upcoming and Projected Net use pastel fills; Actual Net stays the solid hero card", () => {
    const expected: Record<string, { bg: string; value: string }> = {
      Revenue: { bg: "#DCFCE7", value: "#15803D" },
      Expenses: { bg: "#FEE2E2", value: "#DC2626" },
      Upcoming: { bg: "#FEF9C3", value: "#A16207" },
      "Projected Net": { bg: "#EFF6FF", value: "#1D4ED8" },
    };
    for (const part of dec.parts.filter((p) => !p.filled)) {
      expect(part.markup).toMatch(/^<div class="min-w-0 rounded-xl border p-5/);
      expect(part.background).toBe(expected[part.label]!.bg);
      expect(part.bar).toBeNull();
      expect(part.number[1]).toBe(expected[part.label]!.value);
      expect(part.markup).toContain("font-bold");
      expect(part.markup).not.toContain("data-kpi-bar");
    }
    expect(dec.parts[2]!.filled).toBe(true);
    expect(kpiNumberColor("green")).toBe("#15803D");
    expect(kpiNumberColor("yellow")).toBe("#A16207");
    expect(kpiNumberColor("red")).toBe("#DC2626");
    expect(kpiNumberColor("blue")).toBe("#1D4ED8");
  });

  test("contrast of each hue as a number on white, recorded (none is darkened except yellow)", () => {
    const ratio = (hex: string) => Number(contrast(hex, "#FFFFFF").toFixed(2));
    expect({ green: ratio(STATUS_COLORS.green), orange: ratio(STATUS_COLORS.orange), red: ratio(STATUS_COLORS.red), yellow: ratio(STATUS_COLORS.yellow) })
      .toEqual({ green: 1.84, orange: 2.2, red: 3.55, yellow: 1.51 });
    expect(Number(contrast(STATUS_ON_FILL, "#FFFFFF").toFixed(2))).toBe(18.85);
    expect(Number(contrast(STATUS_COLORS.green, STATUS_ON_FILL).toFixed(2))).toBe(10.25);
    expect(Number(contrast(STATUS_COLORS.red, STATUS_ON_FILL).toFixed(2))).toBe(5.31);
  });

  test("Overdue (the line under Upcoming) still opens Payments on the Overdue filter", () => {
    const upcoming = dec.parts[3]!;
    expect(dec.period.overdueCents).toBeGreaterThan(0);
    expect(upcoming.testId).toBe("earnings-kpi-projected");
    expect(upcoming.markup).toContain('data-testid="earnings-hub-overdue"');
    expect(upcoming.markup).toContain('aria-label="Open Overdue On Payments"');
    expect(upcoming.markup).toContain('aria-label="What Is Overdue"');
    expect(upcoming.markup).not.toContain("earnings-hub-overdue-owed");
    expect(upcoming.text).not.toContain(" Owed");
    expect(dec.html).not.toContain("earnings-kpi-overdue");
    const source = readFileSync("src/components/admin/accounting/EarningsHubHeader.tsx", "utf8");
    expect(source).toContain('onOpen={onPayments ? () => onPayments("overdue") : undefined}');
  });

  test("no Overdue line when nothing is overdue", () => {
    const none = cards(SCOPES[0]!, null);
    const html = renderToStaticMarkup(createElement(EarningsHubView, {
      hub: null, loading: false, problem: null, incomplete: false, year: SCOPES[0]!.year, month: SCOPES[0]!.month, day: TODAY,
      onBar: () => {}, outlook: null, outlookFailed: false, onHistory: () => {}, onPayments: () => {},
      kpis: kpisFromStatement(none.period, { refundsCents: 0 }), kpisLoading: false,
      period: { upcomingCents: none.period.upcomingCents, overdueCents: 0, known: true },
    }));
    expect(html).not.toContain("earnings-hub-overdue");
    expect(html).not.toContain(" Overdue<");
    // The row keeps five cards and no empty line slots.
    expect(html).not.toContain("data-kpi-detail-slot");
  });

  test("the page hands the cards the statement's own figures", () => {
    const accounting = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    expect(accounting).toContain("kpisFromStatement(statement.period,");
    const period = dec.period;
    expect(kpisFromStatement(period, { refundsCents: 0 })).toMatchObject({ revenueCents: period.revenueCents, expensesCents: period.expensesCents, profitCents: period.actualNetCents, projectedNetCents: period.projectedNetCents });
  });
});
