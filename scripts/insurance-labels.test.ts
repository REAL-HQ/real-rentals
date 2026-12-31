import { describe, expect, test } from "bun:test";
import {
  expenseDescriptionDisplay,
  expenseInsuranceText,
  expenseVendorDisplay,
  fixedCostDisplayLabel,
  hideInsuranceNames,
  insuranceCarrierDisplay,
  insuranceDisplayName,
  vehicleFieldDisplay,
} from "../src/lib/insurance-labels";
import { monthlyFixedCash } from "../src/lib/monthly-fixed-cash";
import { fixedCostBreakdown } from "../src/lib/by-vehicle-breakdown";
import { ledgerCsv, type LedgerParams } from "../src/components/admin/accounting/ExpenseLedger";
import type { FixedCostRow, FixedCostsReport } from "../src/lib/fixed-costs";

describe("insurance display names", () => {
  test("maps every provider by scope", () => {
    for (const provider of ["Bristol West", "Roamly", "Mobilitas General Insurance Company", "Allcom", "Some Other Carrier"]) {
      expect(insuranceDisplayName({ provider, scope: "rental" })).toBe("Renters Insurance");
      expect(insuranceDisplayName({ provider, scope: "renter" })).toBe("Renters Insurance");
      expect(insuranceDisplayName({ provider, scope: "fleet" })).toBe("Fleet Insurance");
      expect(insuranceDisplayName({ provider, scope: "vehicle" })).toBe("Fleet Insurance");
    }
    expect(insuranceDisplayName({ provider: "Roamly" })).toBe("Fleet Insurance");
    expect(insuranceDisplayName({ provider: "Bristol West" })).toBe("Renters Insurance");
    expect(insuranceCarrierDisplay("Mobilitas General Insurance Company", "fleet")).toBe("Fleet Insurance");
    expect(insuranceCarrierDisplay(null, "fleet")).toBeNull();
  });

  test("shows active and spare GPS tracker names and keeps custom GPS labels", () => {
    expect(fixedCostDisplayLabel({ kind: "gps", label: "Spare Trackers", provider: "One Step GPS", scope: "fleet" })).toBe("Spare GPS Trackers");
    expect(fixedCostDisplayLabel({ kind: "gps", label: "Default GPS", provider: "One Step GPS", scope: "default" })).toBe("Active GPS Trackers");
    expect(fixedCostDisplayLabel({ kind: "gps", label: "Spare Trackers (4)" })).toBe("Spare GPS Trackers (4)");
    expect(fixedCostDisplayLabel({ kind: "gps", label: "Custom Tracker Plan" })).toBe("Custom Tracker Plan");
    expect(fixedCostDisplayLabel({ kind: "gps", label: null }, "Fleet Line")).toBe("Fleet Line");
    expect(fixedCostDisplayLabel({ kind: "insurance", label: "Renter Policy", target: { scope: "rental" }, sourceScope: "vehicle" })).toBe("Fleet Insurance");
  });

  test("changes monthly bill labels without changing grouping keys or totals", () => {
    const row = (kind: FixedCostRow["kind"], scope: FixedCostRow["target"]["scope"], label: string, provider: string, monthly: number) =>
      ({ kind, target: { scope, vehicleId: null, rentalId: null }, label, provider, monthly, nextDueOn: "2026-12-01" }) as FixedCostRow;
    const rows = [
      row("insurance", "rental", "Renter Policy", "Bristol West", 100),
      row("insurance", "rental", "Renter Policy", "Bristol West", 50.25),
      row("insurance", "rental", "Renter Policy", "Other Carrier", 20),
      row("insurance", "fleet", "Roamly Fleet Policy", "Roamly", 748.5),
      row("gps", "fleet", "Spare Trackers", "One Step GPS", 83.7),
    ];
    const before = JSON.stringify(rows);
    const cash = monthlyFixedCash({ rows, totals: { grandMonthly: 1002.45 } } as Pick<FixedCostsReport, "rows" | "totals">);
    expect(cash.totalCents).toBe(100245);
    expect(cash.bills.map((b) => [b.key, b.label, b.monthlyCents])).toEqual([
      ["insurance:roamly fleet policy", "Fleet Insurance", 74850],
      ["insurance:bristol west renter policy", "Renters Insurance", 15025],
      ["gps:one step gps spare trackers", "Spare GPS Trackers", 8370],
      ["insurance:other carrier renter policy", "Renters Insurance", 2000],
    ]);
    expect(JSON.stringify(rows)).toBe(before);
  });

  test("hides insurers in expense text and keeps stored values", () => {
    const expense = Object.freeze({
      category: "insurance",
      description: "Auto Policy Down Payment - Test Renter (Bristol West G01-0000000-00)",
      notes: "Per Bristol West upload confirmation (Allcom email POLICY DOCS, team@). Policy G01-0000000-00.",
      reference: "Bristol West upload confirmation 123",
    });
    expect(expenseDescriptionDisplay(expense)).toBe("Renters Insurance Down Payment");
    expect(expenseInsuranceText(expense, expense.notes)).toBe("Per Renters Insurance upload confirmation (Renters Insurance email POLICY DOCS, team@). Policy G01-0000000-00.");
    expect(expenseInsuranceText(expense, expense.reference)).toBe("Renters Insurance upload confirmation 123");
    expect(expense.description).toContain("Bristol West");
    expect(expenseDescriptionDisplay({ category: "insurance", description: "Roamly monthly premium" })).toBe("Fleet Insurance monthly premium");
    expect(expenseVendorDisplay({ category: "insurance", vendor_name: "Other Carrier" }, "Other Carrier")).toBe("Renters Insurance");
    expect(expenseDescriptionDisplay({ category: "repair", description: "New brakes" })).toBe("New brakes");
    expect(expenseVendorDisplay({ category: "repair" }, "Main Street Garage")).toBe("Main Street Garage");
    expect(hideInsuranceNames("roamly-F00-000-000-insurance-cards.pdf")).toBe("Fleet Insurance-F00-000-000-insurance-cards.pdf");
    expect(hideInsuranceNames(null)).toBeNull();
    expect(vehicleFieldDisplay("insurance_carrier", "Unknown Carrier")).toBe("Fleet Insurance");
    expect(vehicleFieldDisplay("color", "Blue")).toBe("Blue");
  });

  test("exports generic names in the expense CSV", async () => {
    const row = {
      id: "e1", incurred_on: "2026-11-16", vehicle_label: "Test Car", vehicle_plate: "TEST", vehicle_vin: "",
      category: "insurance", source_label: "Manual", vendor_name: "Bristol West",
      description: "Auto Policy Down Payment - Test Renter (Bristol West G01-0000000-00)",
      payment_method: "ACH", reference: "Bristol West upload confirmation 123", amount: 361.44, receipt_path: null,
    };
    const params: LedgerParams = { from: "2026-11-01", through: "2026-11-30", vehicleId: "", category: "", vendorId: "", status: "", source: "", q: "", sort: "date", dir: "desc", page: 1 };
    const read = async () => ({ rows: [row], pages: 1 }) as any;
    const csv = await ledgerCsv(read, params);
    expect(csv).not.toContain("Bristol West");
    expect(csv).toContain("Renters Insurance Down Payment");
    expect(csv).toContain("361.44");
  });

  test("uses generic names in the By Vehicle breakdown", () => {
    const b = fixedCostBreakdown({ fixedCents: 600, fixedParts: { gpsCents: 100, commercialCents: 200, renterCents: 300, reserveCents: 0 } } as any);
    expect(b?.lines.map((l) => [l.label, l.cents])).toEqual([["Active GPS Trackers", 100], ["Fleet Insurance", 200], ["Renters Insurance", 300]]);
    expect(b?.totalCents).toBe(600);
  });

  test("renames GPS bills without changing stored data or grouping", async () => {
    const rows = [
      { kind: "gps", target: { scope: "vehicle" }, label: "Default GPS", provider: "One Step GPS", monthly: 13.95, nextDueOn: "2026-12-24" },
      { kind: "gps", target: { scope: "vehicle" }, label: "Default GPS", provider: "One Step GPS", monthly: 13.95, nextDueOn: "2026-12-24" },
      { kind: "gps", target: { scope: "fleet" }, label: "Spare Trackers", provider: "One Step GPS", monthly: 83.7, nextDueOn: "2026-12-24" },
    ].map((r) => Object.freeze(r)) as unknown as FixedCostRow[];
    const cash = monthlyFixedCash({ rows, totals: { grandMonthly: 111.6 } } as Pick<FixedCostsReport, "rows" | "totals">);
    expect(cash.bills.map((b) => [b.key, b.label, b.monthlyCents])).toEqual([
      ["gps:one step gps spare trackers", "Spare GPS Trackers", 8370],
      ["gps:one step gps default gps", "Active GPS Trackers", 2790],
    ]);
    expect(cash.totalCents).toBe(11160);
    expect(rows.map((r) => r.label)).toEqual(["Default GPS", "Default GPS", "Spare Trackers"]);

    const expenses = ["Default GPS", "One Step GPS Spare Trackers", "GPS Install"].map((description, i) => Object.freeze({
      id: "g" + i, incurred_on: "2026-11-16", vehicle_label: null, vehicle_plate: null, vehicle_vin: null,
      category: "gps", source_label: "Manual", vendor_name: "One Step GPS", description,
      payment_method: "ACH", reference: null, amount: 10, receipt_path: null,
    }));
    expect(expenses.map((e) => expenseDescriptionDisplay(e))).toEqual(["Active GPS Trackers", "Spare GPS Trackers", "GPS Install"]);
    const params: LedgerParams = { from: "2026-11-01", through: "2026-11-30", vehicleId: "", category: "", vendorId: "", status: "", source: "", q: "", sort: "date", dir: "desc", page: 1 };
    const csv = await ledgerCsv(async () => ({ rows: expenses, pages: 1 }) as any, params);
    expect(csv).toContain("Active GPS Trackers");
    expect(csv).toContain("Spare GPS Trackers");
    expect(csv).not.toContain("Default GPS");
    expect(expenses[0]!.description).toBe("Default GPS");
    expect(expenseDescriptionDisplay({ category: "other", description: "Default GPS" })).toBe("Default GPS");
  });
});
