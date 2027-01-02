/**
 * Vehicle purchase and onboarding costs stay off Earnings Overview and stay
 * on ROI and the Expenses ledger (Dolmar, Dec 23 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { withoutVehiclePurchaseExpenses } from "../src/lib/earnings-operating";
import { buildEarningsStatement, carMonthlyFixedCents, monthMetrics, metricsScope } from "../src/lib/earnings-metrics";
import { monthlyExpenseCents } from "../src/lib/earnings-hub";
import { isVehicleCapitalExpense, isVehicleOnboardingExpense, isVehiclePurchaseExpense } from "../src/lib/vehicle-purchase-expense";
import { buildVehicleRoi, paybackLabel } from "../src/lib/vehicle-roi";
import { accountingViewsFor } from "../src/lib/accounting-nav";
import { ownerKpis } from "../src/lib/accounting-kpis";
import { overviewMonthShare } from "../src/lib/overview-car-share";
import { makeFixedCalculator } from "../src/lib/owner-pnl-fixed";
import { monthlyFixedCash, monthlyFixedDueText } from "../src/lib/monthly-fixed-cash";
import { buildFixedCosts } from "../src/lib/fixed-costs";
import { expenseCategoryLabel } from "../src/lib/expense-category-label";
import { expensesByCategory } from "../src/lib/expense-category-breakdown";
import { withOperatingSplit, ownerKpis as ownerKpisForSplit } from "../src/lib/accounting-kpis";
import { estPaybackLabel, potentialLabel, vehicleEarningPotential } from "../src/lib/vehicle-earning-potential";
import { scaleCarProjection } from "../src/components/admin/OwnerPnlPanel";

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
      { id: "e-o30", vehicleId: "rr030", category: "onboarding", amount: "250.00", incurredOn: "2026-12-05", maintenanceRecordId: null },
    ],
    maintenance: [],
    refunds: [],
    vehicles: [
      { id: "rr029", year: 2016, make: "Toyota", model: "Camry", licensePlate: "RR029", status: "rented", createdAt: "2026-12-22T15:00:00Z" },
      { id: "rr030", year: 2015, make: "Honda", model: "Civic", licensePlate: "RR030", status: "onboarding", createdAt: "2026-12-20T15:00:00Z" },
      { id: "rr031", year: 2014, make: "Ford", model: "Focus", licensePlate: "RR031", status: "onboarding", createdAt: "2026-12-20T15:00:00Z" },
    ],
    people: [{ driverId: "d1", name: "Avery Stone" }],
    purchases: [],
  };
}

function viewFor(fixed?: Parameters<typeof buildOwnerPnlView>[0]["fixed"]) {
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
    ...(fixed ? { fixed } : {}),
  });
}

function car(id: string, extra: Partial<{ status: string; createdAt: string; gps: number }> = {}) {
  return {
    vehicleId: id,
    vehicle: null,
    renter: null,
    roamly: 0,
    renterPolicy: 0,
    gps: extra.gps ?? 69.48,
    reserve: 100,
    reserveOverridden: false,
    goalOverride: null,
    weeklyRate: null,
    listedWeeklyRate: null,
    monthlyRate: null,
    rentSource: null,
    expectedRevenue: null,
    total: extra.gps ?? 69.48,
    complete: true,
    status: extra.status ?? "available",
    createdAt: extra.createdAt ?? "2026-01-01",
  };
}

describe("isVehiclePurchaseExpense", () => {
  test("matches purchase, vehicle_purchase and acquisition, case-insensitive", () => {
    expect(isVehiclePurchaseExpense("purchase")).toBe(true);
    expect(isVehiclePurchaseExpense(" Purchase ")).toBe(true);
    expect(isVehiclePurchaseExpense("vehicle_purchase")).toBe(true);
    expect(isVehiclePurchaseExpense("ACQUISITION")).toBe(true);
    expect(isVehiclePurchaseExpense("onboarding")).toBe(false);
    expect(isVehiclePurchaseExpense("repair")).toBe(false);
    expect(isVehiclePurchaseExpense("finance")).toBe(false);
  });
  test("onboarding is capital with purchase", () => {
    expect(isVehicleOnboardingExpense("Onboarding")).toBe(true);
    expect(isVehicleCapitalExpense("onboarding")).toBe(true);
    expect(isVehicleCapitalExpense("purchase")).toBe(true);
    expect(isVehicleCapitalExpense("repair")).toBe(false);
  });
});

describe("Earnings Overview leaves purchase and onboarding costs out", () => {
  test("KPI totals, chart months and By Vehicle rows drop the $8,750 capital", () => {
    const raw = viewFor();
    expect(raw).not.toBeNull();
    const view = raw!;
    expect(view.current.expenseCents).toBe(1_725_000);
    expect(ownerKpis(view).expensesCents).toBe(1_725_000);

    const operating = withoutVehiclePurchaseExpenses(view);
    expect(operating.current.expenseCents).toBe(850_000);
    expect(operating.current.expenses.some((row) => isVehicleCapitalExpense(row.category))).toBe(false);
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

  test("the raw P&L and Expenses cards still hold purchase and onboarding, matching the ledger", () => {
    const view = viewFor()!;
    expect(view.current.expenses.some((row) => row.category === "purchase" || row.category === "Purchase" || row.category === "acquisition")).toBe(true);
    expect(view.current.expenses.some((row) => row.category === "onboarding")).toBe(true);
    expect(ownerKpis(view).operatingCents).toBe(1_725_000);
    const ledger = readFileSync(new URL("../src/lib/accounting-expense-ledger.ts", import.meta.url), "utf8");
    expect(ledger).not.toContain("isVehiclePurchaseExpense");
    const expenses = readFileSync(new URL("../src/lib/expenses.functions.ts", import.meta.url), "utf8");
    expect(expenses).toContain('{ value: "purchase", label: "Purchase" }');
    expect(expenses).toContain('{ value: "onboarding", label: "Onboarding" }');
  });
});

describe("Overview fixed costs and the $1,000 target", () => {
  test("onboarding cars take no monthly fixed cost and mid-month cars are prorated", () => {
    expect(overviewMonthShare({ month: "2026-12", createdAt: "2026-12-22", status: "available" })).toBe(10 / 31);
    expect(overviewMonthShare({ month: "2026-12", createdAt: "2026-12-22", status: "onboarding" })).toBe(0);
    expect(overviewMonthShare({ month: "2026-12", createdAt: "2026-11-01", status: "rented" })).toBe(1);

    const calc = makeFixedCalculator({
      basis: {
        since: "2026-11-01",
        spareMonthly: 0,
        cars: [
          car("rr028", { createdAt: "2026-12-22", status: "available" }),
          car("rr029", { createdAt: "2026-12-22", status: "rented" }),
          car("rr030", { createdAt: "2026-12-20", status: "onboarding" }),
        ],
      },
      directory: directory(),
      charges: [],
      today: TODAY,
    });
    const fx = calc({ from: "2026-12-01", through: "2026-12-23" }, true, null);
    const full = Math.round(69.48 * 100);
    const part = Math.round(69.48 * (10 / 31) * 100);
    expect(fx.byCar.rr030?.gpsCents ?? 0).toBe(0);
    expect(fx.byCar.rr028?.gpsCents).toBe(part);
    expect(fx.byCar.rr029?.gpsCents).toBe(part);
    expect(fx.line.gpsCents).toBe(part + part);
    expect(full).toBe(6948);

    expect(carMonthlyFixedCents({ inFleet: true, vehicleStatus: "onboarding", fixedMonthly: { gpsCents: 6948, commercialCents: 0, renterCents: 0 } })).toBe(0);
    expect(carMonthlyFixedCents({ inFleet: true, vehicleStatus: "available", fixedMonthly: { gpsCents: 6948, commercialCents: 0, renterCents: 0 } })).toBe(6948);
  });

  test("onboarding cars stay off the Overview statement and the $1,000 goal", () => {
    const basis = {
      since: "2026-11-01",
      spareMonthly: 0,
      netGoal: 1000,
      cars: [
        car("rr029", { createdAt: "2026-12-22", status: "rented" }),
        car("rr030", { createdAt: "2026-12-20", status: "onboarding" }),
        car("rr031", { createdAt: "2026-12-20", status: "onboarding" }),
      ],
    };
    const view = withoutVehiclePurchaseExpenses(viewFor(basis)!);
    const scope = metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: "", driverId: "", source: "", category: "" });
    const statement = buildEarningsStatement({ view, tollsCents: 0, outlook: null, scope });
    expect(statement.cars.some((row) => row.car.id === "rr030" || row.car.id === "rr031")).toBe(false);
    expect(statement.cars.find((row) => row.car.id === "rr029")?.metrics.fixedCents).toBe(Math.round(69.48 * (10 / 31) * 100));
    expect(statement.period?.fixedCents).toBe(statement.totals.fixedCents);
    expect(statement.period?.expensesCents).toBe(statement.totals.expensesCents);
    expect(statement.period?.actualNetCents).toBe(statement.totals.actualNetCents);

    const scaled = scaleCarProjection(
      { projected: { netCents: 50_000, goalCents: 100_000, goalOverridden: false, status: "below" }, firstRentalDate: "2026-12-01", createdAt: "2026-12-22", vehicleStatus: "rented" },
      { period: { kind: "month", label: "December 2026", from: "2026-12-01", end: "2026-12-31", soFar: true, toDate: TODAY }, today: TODAY, fleetGoalCents: 100_000 },
    );
    expect(scaled?.goalCents).toBe(Math.round(100_000 * (10 / 31)));
    expect(scaleCarProjection(
      { projected: { netCents: 0, goalCents: 100_000, goalOverridden: false, status: "below" }, firstRentalDate: null, createdAt: "2026-12-20", vehicleStatus: "onboarding" },
      { period: { kind: "month", label: "December 2026", from: "2026-12-01", end: "2026-12-31" }, today: TODAY },
    )).toBeUndefined();
  });
});

describe("ROI keeps purchase and onboarding costs", () => {
  test("Invested, Net Profit and Payback use purchase plus onboarding", () => {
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
    expect(civic.purchaseCostCents).toBe(380_000 + 25_000);
    expect(civic.operatingNetCents).toBe(0);
    expect(civic.netAfterPurchaseCents).toBe(-405_000);
    expect(paybackLabel(civic.payback)).toBe("0%");

    expect(roi.totals.purchaseCostCents).toBe(875_000);
    expect(roi.totals.lifetimeRevenueCents).toBe(1_252_407);
    expect(roi.rows.reduce((sum, row) => sum + row.purchaseCostCents, 0) + (roi.archived?.purchaseCostCents ?? 0)).toBe(roi.totals.purchaseCostCents);
  });

  test("Company Costs sit on ROI overall totals", () => {
    const view = viewFor()!;
    const withFees = { ...view, current: { ...view.current, feesCents: 12_345 } };
    const roi = buildVehicleRoi(withFees, 2_000);
    expect(roi.company?.label).toBe("Company Costs");
    expect(roi.company?.operatingCostsCents).toBe(12_345 + 2_000);
    expect(roi.totals.operatingCostsCents).toBe(roi.rows.reduce((sum, row) => sum + row.operatingCostsCents, 0) + (roi.archived?.operatingCostsCents ?? 0) + (roi.company?.operatingCostsCents ?? 0));
    expect(roi.totals.operatingNetCents).toBe(roi.totals.lifetimeRevenueCents - roi.totals.operatingCostsCents);
  });

  test("ROI sits in the Earnings tab bar", () => {
    expect(accountingViewsFor("owner").map((view) => view.label)).toEqual(["Overview", "Payments", "Expenses", "ROI", "Tax", "Performance", "Pricing"]);
    expect(accountingViewsFor("manager").map((view) => view.id)).toEqual(["overview", "payments", "expenses", "vehicle_roi", "tax", "performance"]);
    const panel = readFileSync(new URL("../src/components/admin/accounting/VehicleRoiPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('title="Total Invested"');
    expect(panel).toContain('title="Lifetime Revenue"');
    expect(panel).toContain('title="Operating Net"');
    expect(panel).toContain('title="Net Profit"');
    expect(panel).toContain("VehicleRenterCell");
    expect(panel).toContain('label="Invested"');
    expect(panel).toContain('label="Potential"');
    expect(panel).toContain('label="Est. Payback"');
    expect(panel).toContain('title="Annual Potential"');
    expect(panel).toContain('label="Payback"');
    expect(panel).toContain("vehicle-roi-total");
    expect(panel).toContain("vehicle-roi-company");
    expect(readFileSync(new URL("../src/lib/vehicle-roi.ts", import.meta.url), "utf8")).toContain("Company Costs");
    expect(panel).not.toContain("—");
    expect(panel).not.toContain("Vehicle ROI");
  });
});

describe("negative Profit and Net KPI cards", () => {
  test("Profit, Operating Net and Net Profit switch to red pastel when the value is below zero", () => {
    const cards = readFileSync(new URL("../src/components/admin/accounting/KpiCards.tsx", import.meta.url), "utf8");
    expect(cards).toContain('(k?.profitCents ?? 0) < 0 ? "red" : "green"');
    const roi = readFileSync(new URL("../src/components/admin/accounting/VehicleRoiPanel.tsx", import.meta.url), "utf8");
    expect(roi).toContain("operatingTone");
    expect(roi).toContain("netTone");
    const hub = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    expect(hub).toContain('tone={net != null && net < 0 ? "red" : "green"}');
    expect(hub).toContain('tone={projectedNet != null && projectedNet < 0 ? "red" : "blue"}');
    const palette = readFileSync(new URL("../src/components/admin/KpiCard.tsx", import.meta.url), "utf8");
    expect(palette).toContain('red: { bg: "#FEE2E2", border: "#FCA5A5"');
    expect(palette).toContain('value: "#DC2626"');
  });
});

describe("Title Case expense categories", () => {
  test("every slug becomes a Title Case label", () => {
    expect(expenseCategoryLabel("purchase")).toBe("Purchase");
    expect(expenseCategoryLabel("onboarding")).toBe("Onboarding");
    expect(expenseCategoryLabel("registration")).toBe("Registration");
    expect(expenseCategoryLabel("towing")).toBe("Towing");
    expect(expenseCategoryLabel("fees")).toBe("Fees");
    expect(expenseCategoryLabel("repair")).toBe("Repair");
    expect(expenseCategoryLabel("cleaning")).toBe("Cleaning");
    expect(expenseCategoryLabel("maintenance")).toBe("Maintenance");
    expect(expenseCategoryLabel("reimbursement")).toBe("Reimbursement");
    expect(expenseCategoryLabel("insurance")).toBe("Insurance");
    expect(expenseCategoryLabel("gps")).toBe("GPS");
    const { slices } = expensesByCategory([
      { category: "purchase", category_label: "", amount: 3000 },
      { category: "registration", amount: 100 },
      { category: "fees", category_label: "Fees", amount: 12 },
    ]);
    expect(slices.map((slice) => slice.label).sort()).toEqual(["Fees", "Purchase", "Registration"]);
    expect(expensesByCategory([
      { category: "purchase", amount: 3000 },
      { category: "onboarding", amount: 250 },
      { category: "repair", amount: 80 },
    ], "operating").slices.map((slice) => slice.label)).toEqual(["Repair"]);
    expect(slices.every((slice) => slice.label !== slice.label.toLowerCase() || slice.label === "GPS")).toBe(true);
  });
});

describe("Monthly Fixed cash needed", () => {
  test("totals match Fixed Costs grandMonthly and group bills by provider", () => {
    const report = buildFixedCosts({
      today: TODAY,
      vehicles: [
        { id: "v1", year: 2019, make: "Toyota", model: "Camry", license_plate: "AAA111", vin: null, status: "rented", archived_at: null },
        { id: "v2", year: 2020, make: "Honda", model: "Civic", license_plate: "BBB222", vin: null, status: "available", archived_at: null },
      ],
      rentals: [{ id: "rent1", vehicle_id: "v1", status: "active", renter: "Ana Diaz" }],
      items: [
        { id: "i1", kind: "insurance", scope: "fleet", vehicle_id: null, rental_id: null, label: "Fleet Policy", provider: "Roamly", amount: 666.4, frequency: "monthly", next_due_on: "2026-12-01", active: true, notes: null },
        { id: "i2", kind: "gps", scope: "default", vehicle_id: null, rental_id: null, label: "GPS", provider: "One Step GPS", amount: 13.95, frequency: "monthly", next_due_on: "2026-12-24", active: true, notes: null },
        { id: "i3", kind: "gps", scope: "fleet", vehicle_id: null, rental_id: null, label: "Spare Trackers", provider: "One Step GPS", amount: 20, frequency: "monthly", next_due_on: "2026-12-24", active: true, notes: null },
        { id: "i4", kind: "insurance", scope: "rental", vehicle_id: "v1", rental_id: "rent1", label: "Renter Policy", provider: "Bristol West", amount: 345.19, frequency: "monthly", next_due_on: "2026-12-27", active: true, notes: null },
      ],
    });
    const cash = monthlyFixedCash(report);
    expect(cash.totalCents).toBe(Math.round(report.totals.grandMonthly * 100));
    expect(cash.bills.reduce((sum, bill) => sum + bill.monthlyCents, 0)).toBe(cash.totalCents);
    expect(cash.bills.some((bill) => bill.label === "Fleet Insurance" && bill.key.includes("roamly") && bill.monthlyCents === 66640)).toBe(true);
    expect(monthlyFixedDueText([1])).toBe("Due The 1st");
    expect(monthlyFixedDueText([27, 30])).toBe("Due The 27th & 30th");
    const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("MonthlyFixedCard");
    const card = readFileSync(new URL("../src/components/admin/accounting/MonthlyFixedCard.tsx", import.meta.url), "utf8");
    expect(card).toContain('title="Monthly Fixed"');
    expect(card).not.toContain("—");
  });
});

describe("Expenses Operating vs Invested", () => {
  test("Purchase and Onboarding leave Operating and Profit, and stay in Invested", () => {
    const view = viewFor()!;
    const split = withOperatingSplit(ownerKpisForSplit(view), 875_000);
    expect(split.investedCents).toBe(875_000);
    expect(split.expensesCents).toBe((ownerKpisForSplit(view).expensesCents ?? 0) - 875_000);
    expect(split.profitCents).toBe((view.current.revenueCents ?? 0) - (view.current.refundsCents ?? 0) - (split.expensesCents ?? 0));
    const cards = readFileSync(new URL("../src/components/admin/accounting/KpiCards.tsx", import.meta.url), "utf8");
    expect(cards).toContain('label: "Operating"');
    expect(cards).toContain('label: "Invested"');
    const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("withOperatingSplit");
    expect(panel).toContain("splitCapital={expensesLedger}");
  });
});

describe("ROI earning potential", () => {
  test("weekly rate becomes weekly, monthly and annual potential plus estimated payback", () => {
    const potential = vehicleEarningPotential(350)!;
    expect(potential.weeklyCents).toBe(35_000);
    expect(potential.monthlyCents).toBe(Math.round((350 * 52) / 12 * 100));
    expect(potential.annualCents).toBe(350 * 52 * 100);
    expect(potentialLabel(potential)).toContain("/wk");
    expect(potentialLabel(potential)).toContain("/mo");
    expect(potentialLabel(potential)).toContain("/yr");
    expect(estPaybackLabel(300_000, potential.monthlyCents)).toMatch(/^~\d+\.\d Mos$/);
    expect(potentialLabel(potential)).not.toContain("—");
  });
});
