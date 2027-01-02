/**
 * Payments merged into Earnings (Dec 19 2026).
 * Sidebar, Earnings tabs, redirects, and kept Payments / Revenue capabilities.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { accountingViewsFor, legacyPaymentsSearch, resolveAccountingState } from "../src/lib/accounting-nav";
import { railEntries, resolveAdminTab, visibleTabs } from "../src/components/admin/nav-config";

const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
const payments = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
const hub = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");

describe("sidebar", () => {
  test("Payments leaves the rail and Bookings stays", () => {
    for (const tier of ["manager", "owner"] as const) {
      const rail = railEntries(tier);
      expect(rail.some((entry) => entry.id === "payments" || entry.label === "Payments")).toBe(false);
      expect(rail.some((entry) => entry.id === "bookings" && entry.label === "Bookings")).toBe(true);
      expect(rail.some((entry) => entry.id === "accounting" && entry.label === "Earnings")).toBe(true);
    }
    expect(railEntries("coordinator").some((entry) => entry.id === "bookings")).toBe(true);
    expect(railEntries("coordinator").some((entry) => entry.id === "accounting")).toBe(false);
  });
  test("managers and owners still reach Payments through Earnings", () => {
    expect(accountingViewsFor("manager").map((view) => view.id)).toContain("payments");
    expect(accountingViewsFor("owner").map((view) => view.id)).toEqual(["overview", "payments", "expenses", "vehicle_roi", "tax", "performance", "pricing"]);
    expect(visibleTabs("coordinator").some((tab) => tab.id === "payments")).toBe(false);
    expect(resolveAdminTab({ urlTab: "payments", tier: "manager", navTabs: visibleTabs("manager") })).toBe("accounting");
    expect(resolveAdminTab({ urlTab: "payments", tier: "coordinator", navTabs: visibleTabs("coordinator") })).toBe("overview");
  });
});

describe("earnings tabs", () => {
  test("Payments replaces Revenue", () => {
    expect(accountingViewsFor("owner").map((view) => view.label)).toEqual(["Overview", "Payments", "Expenses", "ROI", "Tax", "Performance", "Pricing"]);
    expect(resolveAccountingState({ view: "payments" }, "owner").view).toBe("payments");
    expect(resolveAccountingState({ view: "revenue" }, "owner").view).toBe("payments");
    expect(hub).toContain("View Payments");
    expect(hub).not.toContain("View Revenue");
  });
  test("Payments workspace keeps Charges, Add Payment, and Collected history", () => {
    expect(panel).toContain("<PaymentsPanel");
    expect(panel).toContain("<ChargesPanel");
    expect(panel).toContain('label: "Ledger"');
    expect(panel).toContain("<RevenueLedger");
    expect(payments).toContain("<WeekCalendarPanel");
    expect(payments).toContain("+ Add Payment");
    expect(payments).toContain("Manual");
    expect(payments).toContain("Payment Link");
    expect(payments).toContain('data-testid="payments-quick-tabs"');
    expect(payments).toContain("Outstanding:");
    expect(admin).not.toMatch(/tab === "payments" && <PaymentsPanel/);
  });
});

describe("redirects", () => {
  test("/admin?tab=payments lands on Earnings Payments and keeps sub-params", () => {
    expect(legacyPaymentsSearch("payments", { filter: "overdue", add: "1", sort: "due:desc", cat: "rent", manual: "open", id: "pay-1", paymentId: "pay-1", rentalId: "rent-1" })).toEqual({
      tab: "accounting",
      view: "payments",
      filter: "overdue",
      add: "1",
      sort: "due:desc",
      cat: "rent",
      manual: "open",
      id: "pay-1",
      paymentId: "pay-1",
      rentalId: "rent-1",
    });
    expect(legacyPaymentsSearch("payments", { view: "charges" })?.sub).toBe("charges");
    expect(legacyPaymentsSearch("payments", { view: "collections", filter: "collections-tab", id: "item-1" })).toMatchObject({
      tab: "accounting",
      view: "payments",
      sub: "collections",
      filter: "collections-tab",
      id: "item-1",
    });
    expect(legacyPaymentsSearch("charges", {})).toMatchObject({ tab: "accounting", view: "payments", sub: "charges" });
    expect(legacyPaymentsSearch("accounting", { view: "revenue" })).toMatchObject({ tab: "accounting", view: "payments", sub: "collected" });
    expect(admin).toContain("legacyPaymentsSearch(urlTab, search)");
  });
});
