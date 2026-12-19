/**
 * Transaction History (plan step 3, Dolmar t985u, Dec 4 2026): the Revenue tab
 * is now History, with CSV By Date and By Rental built from the hub's buckets.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { historyByRentalRows } from "../src/lib/earnings-hub";
import { ACCOUNTING_VIEWS } from "../src/lib/accounting-nav";

const L = (date: string, cents: number, category: string, driverId: string, vehicleId: string, extra: Record<string, unknown> = {}) => ({
  date, amountCents: cents, category, status: "counted", vehicleId, vehicleLabel: `2015 Ford Fusion ${vehicleId.toUpperCase()}`, driverId, renterName: `Renter ${driverId}`, refundedCents: 0, ...extra,
});

describe("historyByRentalRows", () => {
  const rows = historyByRentalRows([
    L("2026-11-03", 45000, "rent", "d1", "a"),
    L("2026-11-10", 30000, "reservation", "d1", "a"),
    L("2026-11-30", 13523, "toll", "d1", "a"),
    L("2026-12-03", 40000, "rent", "d2", "b", { refundedCents: 5000 }),
    L("2026-12-03", 99999, "rent", "d2", "b", { status: "deposit" }),
  ]);
  test("header uses Dolmar's names", () => {
    expect(rows[0]).toEqual(["Renter", "Vehicle", "First Payment", "Last Payment", "Payments", "Rent", "Reservations", "Incidentals", "Other", "Refunds", "Total"]);
  });
  test("one row per rental, newest first, counted lines only", () => {
    expect(rows.length).toBe(4);
    expect(rows[1]!.slice(0, 5)).toEqual(["Renter d2", "2015 Ford Fusion B", "Dec 3, 2026", "Dec 3, 2026", 1]);
    expect(rows[1]!.slice(-2)).toEqual(["50.00", "350.00"]);
    expect(rows[2]!.slice(2, 11)).toEqual(["Nov 3, 2026", "Nov 30, 2026", 3, "450.00", "300.00", "135.23", "0.00", "0.00", "885.23"]);
  });
  test("the Total row adds up", () => {
    expect(rows[3]).toEqual(["Total", "", "", "", 4, "850.00", "300.00", "135.23", "0.00", "50.00", "1235.23"]);
  });
});

describe("wiring", () => {
  test("the tab reads Payments in place of Revenue", () => {
    expect(ACCOUNTING_VIEWS.find((v) => v.id === "payments")?.label).toBe("Payments");
    expect(ACCOUNTING_VIEWS.find((v) => v.id === "revenue")).toBeUndefined();
  });
  test("the menu offers Export By Date and By Rental on History", () => {
    const bar = readFileSync(new URL("../src/components/admin/accounting/AccountingToolbar.tsx", import.meta.url), "utf8");
    expect(bar).toContain("Export By Rental");
    expect(bar).toContain("Export By Date");
    const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("onExportByRental={collectedView ? exportByRental : undefined}");
    expect(panel).toContain("history-by-rental-");
  });
});
