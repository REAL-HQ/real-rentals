// Earnings > Overview pills (Dolmar, Dec 8 2026): By Vehicle first and the default. Run: bun test scripts/earnings-report-pills.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_REPORT_VIEW, REPORT_VIEWS, accountingSearch, legacyAccountingSearch, overviewSource, resolveAccountingState } from "../src/lib/accounting-nav";
import { PNL_VIEWS } from "../src/components/admin/OwnerPnlPanel";

const ORDER = ["by_car", "by_category", "by_month", "by_source", "by_renter", "summary"];

describe("Overview report pills", () => {
  test("order: By Vehicle, By Category, By Month, By Source, By Renter, Summary", () => {
    expect(REPORT_VIEWS.map((v) => v.id)).toEqual(ORDER);
    expect(REPORT_VIEWS.map((v) => v.label)).toEqual(["By Vehicle", "By Category", "By Month", "By Source", "By Renter", "Summary"]);
    expect(PNL_VIEWS.map((v) => v.id)).toEqual(ORDER);
  });

  test("By Vehicle is the default when the URL names no pill", () => {
    expect(DEFAULT_REPORT_VIEW).toBe("by_car");
    for (const tier of ["owner", "manager", null] as const) {
      expect(resolveAccountingState({}, tier).report).toBe("by_car");
      expect(resolveAccountingState({ report: "not_a_report" }, tier).report).toBe("by_car");
    }
    expect(legacyAccountingSearch("owner_pnl", {})).toEqual({ tab: "accounting" });
  });

  test("every pill survives a refresh: URL -> state -> URL", () => {
    for (const id of ORDER) {
      const url = accountingSearch({ view: "overview", report: id as never });
      expect(resolveAccountingState(url, "owner").report).toBe(id as never);
      expect(accountingSearch({ view: "overview", report: resolveAccountingState(url, "owner").report })).toEqual(url);
    }
    // Only the default is left out of the address.
    expect(accountingSearch({ view: "overview", report: "by_car" }).report).toBeUndefined();
    expect(accountingSearch({ view: "overview", report: "summary" }).report).toBe("summary");
  });

  test("old links with a pill still open it, Summary included", () => {
    expect(resolveAccountingState({ report: "summary" }, "owner").report).toBe("summary");
    expect(resolveAccountingState({ report: "by_month" }, "owner").report).toBe("by_month");
    expect(legacyAccountingSearch("owner_pnl", { view: "summary" })?.report).toBe("summary");
    expect(legacyAccountingSearch("owner_pnl", { report: "summary" })?.report).toBe("summary");
    expect(legacyAccountingSearch("pnl", { view: "by_category" })?.report).toBe("by_category");
  });

  test("Managers: Overview still opens and never depends on the pill", () => {
    expect(overviewSource("manager")).toBe("vehicle_pl");
    expect(resolveAccountingState({}, "manager")).toMatchObject({ view: "overview", report: "by_car" });
    expect(resolveAccountingState({ report: "summary" }, "manager").view).toBe("overview");
    const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    // The pills render only for the Owner P&L; the Manager vehicle P&L renders whatever the report is.
    expect(panel).toMatch(/state\.view === "overview" && source === "owner_pnl"\s*\? \(\s*<SegmentPills\s+label="Report"\s+testId="pnl-views"\s+nowrap=\{ownerOverview\}\s+items=\{REPORT_VIEWS\}/);
    expect(panel).toContain('{state.view === "overview" && source === "vehicle_pl" && <ProfitAndLoss');
    expect(panel).toContain("report === DEFAULT_REPORT_VIEW ? undefined : report");
  });
});
