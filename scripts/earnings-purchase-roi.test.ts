/**
 * Vehicle purchase costs stay off Earnings Overview and stay on Vehicle ROI
 * and the Expenses ledger (Dolmar, Dec 23 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { withoutVehiclePurchaseExpenses } from "../src/lib/earnings-operating";
import { buildEarningsStatement, monthMetrics, metricsScope } from "../src/lib/earnings-metrics";
import { monthlyExpenseCents } from "../src/lib/earnings-hub";
import { isVehiclePurchaseExpense } from "../src/lib/vehicle-purchase-expense";
import { buildVehicleRoi, paybackLabel } from "../src/lib/vehicle-roi";
import { accountingViewsFor } from "../src/lib/accounting-nav";
import { ownerKpis } from "../src/lib/accounting-kpis";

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

  test("Vehicle ROI sits in the Earnings tab bar", () => {
    expect(accountingViewsFor("owner").map((view) => view.label)).toEqual(["Overview", "Payments", "Expenses", "Vehicle ROI", "Performance", "Pricing"]);
    expect(accountingViewsFor("manager").map((view) => view.id)).toEqual(["overview", "payments", "expenses", "vehicle_roi", "performance"]);
    const panel = readFileSync(new URL("../src/components/admin/accounting/VehicleRoiPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('title="Total Invested"');
    expect(panel).toContain('title="Lifetime Revenue"');
    expect(panel).toContain('title="Operating Net"');
    expect(panel).toContain('title="Net After Purchase"');
    expect(panel).toContain("VehicleRenterCell");
    expect(panel).toContain('label="Purchase Cost"');
    expect(panel).toContain('label="Payback"');
    expect(panel).toContain("vehicle-roi-total");
    expect(panel).not.toContain("—");
  });
});
