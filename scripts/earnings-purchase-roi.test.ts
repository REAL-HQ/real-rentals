/**
 * Vehicle purchase costs stay off Earnings Overview and stay on Vehicle ROI
 * and the Expenses ledger (Dolmar, Dec 23 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { withoutVehiclePurchaseExpenses } from "../src/lib/earnings-operating";
import { buildEarningsStatement, carMonthlyFixedCents, monthMetrics, metricsScope } from "../src/lib/earnings-metrics";
import { monthlyExpenseCents } from "../src/lib/earnings-hub";
import { isCapitalOrOnboardingExpense, isVehiclePurchaseExpense } from "../src/lib/vehicle-purchase-expense";
import { buildVehicleRoi, paybackLabel } from "../src/lib/vehicle-roi";
import { accountingViewsFor } from "../src/lib/accounting-nav";
import { ownerKpis } from "../src/lib/accounting-kpis";
import { monthActiveShare } from "../src/lib/overview-vehicle-costs";
import { projectionFactor } from "../src/lib/by-vehicle-period";
import type { FixedCostCar } from "../src/lib/fixed-costs";

const NOW = new Date("2026-12-23T17:00:00Z");
const TODAY = "2026-12-23";

function directory(): OwnerPnlDirectory {
  return {
    payments: [
      { id: "pay1", vehicleId: "rr029", driverId: "d1", rentalId: "rent1", type: "rent", status: "paid", paymentMethod: "cash_app", amount: "12524.07", paidDate: "2026-12-10", paymentIntentId: null, invoiceId: null, subscriptionId: null },
    ],
    rentals: [
      { id: "rent1", vehicleId: "rr029", customerId: null, subscriptionId: null, driverId: "d1", applicationId: "app1", startDate: "2026-12-01", endDate: null, status: "active", depositHeld: false, depositAmount: "0", depositStatus: "none" },
    ],
    expenses: [
      { id: "e-op", vehicleId: "rr029", category: "repair", amount: "8500.00", incurredOn: "2026-12-04", maintenanceRecordId: null },
      { id: "e-p29", vehicleId: "rr029", category: "purchase", amount: "3000.00", incurredOn: "2026-12-02", maintenanceRecordId: null },
      { id: "e-p30", vehicleId: "rr030", category: "Purchase", amount: "3800.00", incurredOn: "2026-12-03", maintenanceRecordId: null },
      { id: "e-p31", vehicleId: "rr031", category: "acquisition", amount: "1700.00", incurredOn: "2026-12-03", maintenanceRecordId: null },
    ],
    maintenance: [],
    refunds: [],
    vehicles: [
      { id: "rr029", year: 2016, make: "Toyota", model: "Camry", licensePlate: "RR029" },
      { id: "rr030", year: 2015, make: "Honda", model: "Civic", licensePlate: "RR030" },
      { id: "rr031", year: 2014, make: "Ford", model: "Focus", licensePlate: "RR031" },
    ],
    people: [{ driverId: "d1", name: "Avery Stone" }],
    purchases: [],
  };
}

function viewFor() {
  const range = resolvePnlRange({ preset: "this_month", now: NOW });
  if (!range) throw new Error("range");
  return buildOwnerPnlView({
    directory: directory(),
    charges: [] as OwnerCharge[],
    feeTxns: [],
    range: { preset: "this_month", ...range },
    filter: {},
    today: TODAY,
    revenueKnown: true,
    allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
  });
}

describe("isVehiclePurchaseExpense", () => {
  test("matches purchase, vehicle_purchase and acquisition, case-insensitive", () => {
    expect(isVehiclePurchaseExpense("purchase")).toBe(true);
    expect(isVehiclePurchaseExpense(" Purchase ")).toBe(true);
    expect(isVehiclePurchaseExpense("vehicle_purchase")).toBe(true);
    expect(isVehiclePurchaseExpense("ACQUISITION")).toBe(true);
    expect(isVehiclePurchaseExpense("repair")).toBe(false);
    expect(isVehiclePurchaseExpense("finance")).toBe(false);
    expect(isVehiclePurchaseExpense("onboarding")).toBe(false);
  });

  test("isCapitalOrOnboardingExpense matches purchase aliases and onboarding", () => {
    expect(isCapitalOrOnboardingExpense("purchase")).toBe(true);
    expect(isCapitalOrOnboardingExpense("onboarding")).toBe(true);
    expect(isCapitalOrOnboardingExpense(" Onboarding ")).toBe(true);
    expect(isCapitalOrOnboardingExpense("repair")).toBe(false);
  });
});

describe("Earnings Overview leaves purchase costs out", () => {
  test("KPI totals, chart months and By Vehicle rows drop the $8,500 purchase", () => {
    const raw = viewFor();
    expect(raw).not.toBeNull();
    const view = raw!;
    expect(view.current.expenseCents).toBe(1_700_000);
    expect(ownerKpis(view).expensesCents).toBe(1_700_000);

    const operating = withoutVehiclePurchaseExpenses(view);
    expect(operating.current.expenseCents).toBe(850_000);
    expect(operating.current.expenses.some((row) => isVehiclePurchaseExpense(row.category))).toBe(false);
    expect(operating.cars.find((car) => car.id === "rr029")?.expenseCents).toBe(850_000);
    expect(operating.cars.find((car) => car.id === "rr030")?.expenseCents).toBe(0);
    expect(operating.cars.reduce((sum, car) => sum + car.expenseCents, 0)).toBe(850_000);

    const scope = metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: "", driverId: "", source: "", category: "" });
    const statement = buildEarningsStatement({ view: operating, tollsCents: 0, outlook: null, scope });
    expect(statement.period?.expensesCents).toBe(850_000);
    expect(statement.period?.actualNetCents).toBe(1_252_407 - 850_000);
    expect(statement.totals.expensesCents).toBe(statement.period?.expensesCents);
    expect(statement.cars.find((row) => row.car.id === "rr029")?.metrics.expensesCents).toBe(850_000);
    expect(statement.cars.reduce((sum, row) => sum + row.metrics.expensesCents, 0)).toBe(850_000);

    const december = operating.expenseMonths?.find((row) => row.month === "2026-12");
    expect(december?.operatingCents).toBe(850_000);
    expect(december?.expensesCents).toBe(850_000);
    const chart = monthlyExpenseCents({ year: 2026, expenseMonths: operating.expenseMonths, tollsByMonth: null });
    expect(chart[11]).toBe(850_000);
    const month = monthMetrics({
      row: december,
      tollsCents: 0,
      upcomingCents: 0,
      overdueCents: 0,
      aheadCents: 0,
      scope,
    });
    expect(month?.expensesCents).toBe(850_000);
    expect(month?.actualNetCents).toBe(statement.period?.actualNetCents);
  });

  test("the raw P&L and Expenses cards still hold purchase, matching the ledger", () => {
    const view = viewFor()!;
    expect(view.current.expenses.some((row) => row.category === "purchase" || row.category === "Purchase" || row.category === "acquisition")).toBe(true);
    expect(ownerKpis(view).operatingCents).toBe(1_700_000);
    const ledger = readFileSync(new URL("../src/lib/accounting-expense-ledger.ts", import.meta.url), "utf8");
    expect(ledger).not.toContain("isVehiclePurchaseExpense");
    const expenses = readFileSync(new URL("../src/lib/expenses.functions.ts", import.meta.url), "utf8");
    expect(expenses).toContain('{ value: "purchase", label: "Purchase" }');
    expect(expenses).toContain('{ value: "onboarding", label: "Onboarding" }');
  });
});

describe("Earnings Overview leaves onboarding costs out", () => {
  test("KPI totals, chart months and By Vehicle rows drop onboarding with purchase", () => {
    const range = resolvePnlRange({ preset: "this_month", now: NOW });
    if (!range) throw new Error("range");
    const raw = buildOwnerPnlView({
      directory: {
        ...directory(),
        expenses: [
          ...directory().expenses,
          { id: "e-on29", vehicleId: "rr029", category: "onboarding", amount: "250.00", incurredOn: "2026-12-05", maintenanceRecordId: null },
        ],
      },
      charges: [] as OwnerCharge[],
      feeTxns: [],
      range: { preset: "this_month", ...range },
      filter: {},
      today: TODAY,
      revenueKnown: true,
      allTimeRevenueKnown: true,
      chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
    });
    expect(raw).not.toBeNull();
    const view = raw!;
    expect(view.current.expenseCents).toBe(1_725_000);
    const operating = withoutVehiclePurchaseExpenses(view);
    expect(operating.current.expenseCents).toBe(850_000);
    expect(operating.current.expenses.some((row) => isCapitalOrOnboardingExpense(row.category))).toBe(false);
    expect(operating.cars.find((car) => car.id === "rr029")?.expenseCents).toBe(850_000);

    const scope = metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: "", driverId: "", source: "", category: "" });
    const statement = buildEarningsStatement({ view: operating, tollsCents: 0, outlook: null, scope });
    expect(statement.period?.expensesCents).toBe(850_000);
    expect(statement.totals.expensesCents).toBe(statement.period?.expensesCents);
    expect(statement.cars.find((row) => row.car.id === "rr029")?.metrics.expensesCents).toBe(850_000);

    const december = operating.expenseMonths?.find((row) => row.month === "2026-12");
    expect(december?.operatingCents).toBe(850_000);
    const chart = monthlyExpenseCents({ year: 2026, expenseMonths: operating.expenseMonths, tollsByMonth: null });
    expect(chart[11]).toBe(850_000);
  });
});

describe("Vehicle ROI keeps purchase costs", () => {
  test("Purchase Cost, Net After Purchase and Payback use the purchase rows", () => {
    const view = viewFor()!;
    const roi = buildVehicleRoi(view, 0);
    const camry = roi.rows.find((row) => row.id === "rr029")!;
    expect(camry.purchaseCostCents).toBe(300_000);
    expect(camry.lifetimeRevenueCents).toBe(1_252_407);
    expect(camry.operatingCostsCents).toBe(850_000);
    expect(camry.operatingNetCents).toBe(1_252_407 - 850_000);
    expect(camry.netAfterPurchaseCents).toBe(1_252_407 - 850_000 - 300_000);
    expect(paybackLabel(camry.payback)).toBe("Paid Off");

    const civic = roi.rows.find((row) => row.id === "rr030")!;
    expect(civic.purchaseCostCents).toBe(380_000);
    expect(civic.operatingNetCents).toBe(0);
    expect(civic.netAfterPurchaseCents).toBe(-380_000);
    expect(paybackLabel(civic.payback)).toBe("0%");

    expect(roi.totals.purchaseCostCents).toBe(850_000);
    expect(roi.totals.lifetimeRevenueCents).toBe(1_252_407);
    expect(roi.rows.reduce((sum, row) => sum + row.purchaseCostCents, 0)).toBe(roi.totals.purchaseCostCents);
  });

  test("Onboarding expenses roll into Invested with Purchase", () => {
    const range = resolvePnlRange({ preset: "all_time", now: NOW });
    if (!range) throw new Error("range");
    const view = buildOwnerPnlView({
      directory: {
        ...directory(),
        expenses: [
          ...directory().expenses,
          { id: "e-on29", vehicleId: "rr029", category: "onboarding", amount: "250.00", incurredOn: "2026-12-05", maintenanceRecordId: null },
        ],
      },
      charges: [] as OwnerCharge[],
      feeTxns: [],
      range: { preset: "all_time", ...range },
      filter: {},
      today: TODAY,
      revenueKnown: true,
      allTimeRevenueKnown: true,
      chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
    })!;
    const roi = buildVehicleRoi(view, 0);
    const camry = roi.rows.find((row) => row.id === "rr029")!;
    expect(camry.purchaseCostCents).toBe(325_000);
    expect(camry.operatingCostsCents).toBe(850_000);
    expect(roi.totals.purchaseCostCents).toBe(875_000);
  });

  test("Company Costs and Archived Vehicles sit in Vehicle ROI totals", () => {
    const view = viewFor()!;
    const archivedCar = { ...view.cars.find((car) => car.id === "rr031")!, inFleet: false };
    const withCompany = {
      ...view,
      current: { ...view.current, feesCents: 12_00 },
      cars: view.cars.map((car) => car.id === "rr031" ? archivedCar : { ...car, inFleet: true }),
    };
    const roi = buildVehicleRoi(withCompany, 300);
    expect(roi.company?.label).toBe("Company Costs");
    expect(roi.company?.operatingCostsCents).toBe(12_00 + 300);
    expect(roi.archived?.label).toBe("Archived Vehicles");
    expect(roi.archived?.purchaseCostCents).toBe(170_000);
    expect(roi.rows.some((row) => row.id === "rr031")).toBe(false);
    expect(roi.totals.operatingCostsCents).toBe(
      roi.rows.reduce((sum, row) => sum + row.operatingCostsCents, 0)
      + (roi.archived?.operatingCostsCents ?? 0)
      + (roi.company?.operatingCostsCents ?? 0),
    );
    expect(roi.totals.purchaseCostCents).toBe(
      roi.rows.reduce((sum, row) => sum + row.purchaseCostCents, 0) + (roi.archived?.purchaseCostCents ?? 0),
    );
    expect(roi.totals.operatingNetCents).toBe(roi.totals.lifetimeRevenueCents - roi.totals.operatingCostsCents);
  });

  test("Vehicle ROI sits in the Earnings tab bar", () => {
    expect(accountingViewsFor("owner").map((view) => view.label)).toEqual(["Overview", "Payments", "Expenses", "Vehicle ROI", "Performance", "Pricing"]);
    expect(accountingViewsFor("manager").map((view) => view.id)).toEqual(["overview", "payments", "expenses", "vehicle_roi", "performance"]);
    const panel = readFileSync(new URL("../src/components/admin/accounting/VehicleRoiPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('title="Total Invested"');
    expect(panel).toContain('title="Lifetime Revenue"');
    expect(panel).toContain('title="Operating Net"');
    expect(panel).toContain('title="Net After Investment"');
    expect(panel).toContain("VehicleRenterCell");
    expect(panel).toContain('label="Invested"');
    expect(panel).toContain('label="Payback"');
    expect(panel).toContain("vehicle-roi-total");
    expect(panel).toContain("vehicle-roi-company");
    expect(panel).toContain("vehicle-roi-archived");
    const roiLib = readFileSync(new URL("../src/lib/vehicle-roi.ts", import.meta.url), "utf8");
    expect(roiLib).toContain('"Company Costs"');
    expect(roiLib).toContain('"Archived Vehicles"');
    expect(panel).not.toContain("—");
  });
});

function fixedCar(id: string, gps: number): FixedCostCar {
  return {
    vehicleId: id,
    vehicle: { id, year: 2016, make: "Toyota", model: "Camry", plate: id.toUpperCase(), vin: null },
    renter: null,
    roamly: 0,
    renterPolicy: 0,
    gps,
    reserve: 0,
    reserveOverridden: true,
    goalOverride: null,
    weeklyRate: 350,
    listedWeeklyRate: 350,
    monthlyRate: null,
    rentSource: "weekly",
    expectedRevenue: 1516.67,
    total: gps,
    complete: true,
  };
}

describe("Overview fixed costs skip Onboarding cars and prorate mid-month additions", () => {
  test("an Onboarding car takes no $69.48 and a Dec 22 car takes 10/31 of December", () => {
    const range = resolvePnlRange({ preset: "this_month", now: NOW });
    if (!range) throw new Error("range");
    const basis = {
      since: "2026-11-01",
      spareMonthly: 0,
      cars: [fixedCar("rr028", 69.48), fixedCar("rr029", 69.48), fixedCar("rr030", 69.48)],
    };
    const view = buildOwnerPnlView({
      directory: {
        payments: [],
        rentals: [],
        expenses: [],
        maintenance: [],
        refunds: [],
        vehicles: [
          { id: "rr028", year: 2016, make: "Toyota", model: "Camry", licensePlate: "RR028", status: "available", createdAt: "2026-12-22" },
          { id: "rr029", year: 2015, make: "Honda", model: "Civic", licensePlate: "RR029", status: "available", createdAt: "2026-12-22" },
          { id: "rr030", year: 2014, make: "Ford", model: "Focus", licensePlate: "RR030", status: "onboarding", createdAt: "2026-12-10" },
        ],
        people: [],
        purchases: [],
      },
      charges: [] as OwnerCharge[],
      feeTxns: [],
      range: { preset: "this_month", ...range },
      filter: {},
      today: TODAY,
      revenueKnown: true,
      allTimeRevenueKnown: true,
      chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
      fixed: basis,
    })!;
    const share = 10 / 31;
    const prorated = Math.round(69.48 * share * 100);
    expect(monthActiveShare("2026-12-22", "2026-12")).toBeCloseTo(share, 10);
    expect(view.cars.find((car) => car.id === "rr030")?.fixedCents ?? 0).toBe(0);
    expect(view.cars.find((car) => car.id === "rr028")?.fixedCents).toBe(prorated);
    expect(view.cars.find((car) => car.id === "rr029")?.fixedCents).toBe(prorated);
    expect(view.fixed?.current?.gpsCents).toBe(prorated * 2);
    const onboardingCar = view.cars.find((car) => car.id === "rr030");
    if (onboardingCar) expect(carMonthlyFixedCents(onboardingCar)).toBe(0);

    const operating = withoutVehiclePurchaseExpenses(view);
    const scope = metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: "", driverId: "", source: "", category: "" });
    const statement = buildEarningsStatement({ view: operating, tollsCents: 0, outlook: null, scope });
    expect(statement.cars.some((row) => row.car.id === "rr030")).toBe(false);
    expect(statement.period?.fixedCents).toBe(prorated * 2);
    expect(statement.totals.fixedCents).toBe(statement.period?.fixedCents);
    expect(statement.totals.expensesCents).toBe(statement.period?.expensesCents);
    expect(statement.totals.actualNetCents).toBe(statement.period?.actualNetCents);

    expect(projectionFactor({ kind: "month", from: "2026-12-01", end: "2026-12-31" }, { createdAt: "2026-12-22" }, TODAY)).toBeCloseTo(share, 10);
    expect(projectionFactor({ kind: "month", from: "2026-12-01", end: "2026-12-31" }, { vehicleStatus: "onboarding", createdAt: "2026-12-10" }, TODAY)).toBe(0);
  });
});
