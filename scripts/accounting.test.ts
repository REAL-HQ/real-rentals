// Accounting consolidation (t870u / t874u) on synthetic data only.
import { describe, expect, test } from "bun:test";
import { buildOwnerPnlView, resolvePnlRange, PNL_PRESETS, type PnlPreset } from "../src/lib/owner-pnl-range";
import { etYmd } from "../src/lib/owner-pnl";
import { ownerKpis, managerKpis, kpisReconcile, profitTone } from "../src/lib/accounting-kpis";
import { pageRevenue, revenueReconciles, revenueTotals } from "../src/lib/accounting-revenue";
import {
  ACCOUNTING_PERIODS, DEFAULT_PERIOD, EMPTY_FILTERS, activeFilterCount, filterSummary, filtersFor, kpiFilterKeys,
  listOnlyScope, periodDays, readAccountingFilters, accountingFilterSearch, recordCount, resetFilters,
} from "../src/lib/accounting-filters";
import {
  ACCOUNTING_SUBTITLE, ACCOUNTING_TITLE, LEGACY_ACCOUNTING_TABS, accountingSearch, accountingViewsFor, expenseSubtabsFor,
  legacyAccountingSearch, legacyPaymentsSearch, overviewSource, resolveAccountingState,
} from "../src/lib/accounting-nav";
import { CREATE_ACTIONS, GROUP_ORDER, TABS, railEntries, resolveAdminTab, resolvesToAccounting, visibleCreateActions } from "../src/components/admin/nav-config";
import { cleanSearch, pageBounds, pageOfIndex, vehicleWordsMatch, EXPENSE_SORTS } from "../src/lib/accounting-expense-query";
import { FIXED_COSTS_COPY, buildFixedCosts } from "../src/lib/fixed-costs";
import { CHARGES, FEES, NOW, directory, fixedBasis, VEHICLES } from "./fixtures/accounting-synthetic";

function view(preset: PnlPreset, extra: { vehicleId?: string | null; driverId?: string | null; source?: string | null; category?: string | null; from?: string; through?: string } = {}) {
  const range = resolvePnlRange({ preset, now: NOW, from: extra.from ?? null, through: extra.through ?? null });
  if (!range) throw new Error("range");
  return buildOwnerPnlView({
    directory: directory(), charges: CHARGES, feeTxns: FEES,
    range: { preset, ...range } as any,
    filter: { vehicleId: extra.vehicleId ?? null, driverId: extra.driverId ?? null, source: (extra.source as any) ?? null, category: extra.category ?? null },
    today: etYmd(NOW)!, revenueKnown: true, allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
    fixed: fixedBasis() as any, collectLines: true,
  } as any);
}

describe("navigation", () => {
  test("BUSINESS shows Earnings and Partners, no ACCOUNTING section", () => {
    expect(GROUP_ORDER).not.toContain("ACCOUNTING" as any);
    const business = railEntries("owner").filter((t) => t.group === "BUSINESS").map((t) => t.id);
    expect(business).toEqual(["accounting", "partners", "documents"]);
    const ids = railEntries("owner").map((t) => t.id);
    for (const gone of ["expenses", "owner_pnl", "fixed_costs"]) expect(ids).not.toContain(gone);
    expect(railEntries("owner").some((t) => t.id === "payments")).toBe(false);
    expect(railEntries("owner").some((t) => t.id === "bookings")).toBe(true);
  });
  test("coordinators do not see Accounting", () => {
    expect(railEntries("coordinator").map((t) => t.id)).not.toContain("accounting");
  });
  test("title and subtitle", () => {
    expect(ACCOUNTING_TITLE).toBe("Earnings");
    expect(TABS.find((t) => t.id === "accounting")?.label).toBe(ACCOUNTING_TITLE);
    expect(ACCOUNTING_SUBTITLE).toBe("Manage Revenue, Expenses And Profitability");
    expect(TABS.find((t) => t.id === "accounting")?.description).toBe(ACCOUNTING_SUBTITLE);
  });
  test("every legacy URL maps into Accounting", () => {
    const map: Record<string, Record<string, string>> = {
      expenses: { view: "expenses", sub: "ledger" },
      owner_pnl: {},
      fixed_costs: { view: "expenses", sub: "fixed" },
      reimbursements: { view: "expenses", sub: "reimbursements" },
      revenue: { view: "payments", sub: "collected" },
    };
    for (const [tab, want] of Object.entries(map)) {
      expect(resolvesToAccounting(tab)).toBe(true);
      const out = legacyAccountingSearch(tab, {})!;
      expect(out.tab).toBe("accounting");
      for (const [k, v] of Object.entries(want)) expect((out as any)[k]).toBe(v);
    }
    for (const tab of Object.keys(LEGACY_ACCOUNTING_TABS)) {
      expect(resolveAdminTab({ urlTab: tab, tier: "owner", navTabs: [] })).toBe("accounting");
      expect(resolveAdminTab({ urlTab: tab, tier: "coordinator", navTabs: [] })).toBe("overview");
    }
    // By Vehicle is the default report since Dec 8 2026, so the old link lands on it with no report in the URL.
    expect(resolveAccountingState(legacyAccountingSearch("owner_pnl", { view: "by_car" })!, "owner").report).toBe("by_car");
    expect(legacyAccountingSearch("owner_pnl", { view: "by_month" })?.report).toBe("by_month");
    expect(legacyAccountingSearch("fixed_costs", { section: "gps" })?.section).toBe("gps");
    expect(legacyAccountingSearch("expenses", { add: "1" })?.add).toBe("1");
    expect(legacyAccountingSearch("bookings", {})).toBeNull();
    expect(legacyPaymentsSearch("payments", { filter: "overdue" })).toMatchObject({ tab: "accounting", view: "payments", filter: "overdue" });
  });
  test("global Add menu reaches Add Expense and Add Reimbursement", () => {
    const expense = CREATE_ACTIONS.find((a) => a.id === "expense")!;
    const reimb = CREATE_ACTIONS.find((a) => a.id === "reimbursement")!;
    expect(expense).toMatchObject({ tab: "accounting", add: true, search: { view: "expenses", sub: "ledger" } });
    expect(reimb).toMatchObject({ tab: "accounting", add: true, minTier: "manager", search: { view: "expenses", sub: "reimbursements" } });
    expect(visibleCreateActions("coordinator").map((a) => a.id)).not.toContain("reimbursement");
    expect(visibleCreateActions("manager").map((a) => a.id)).toContain("reimbursement");
  });
});

describe("tabs and permissions", () => {
  test("owner sees all views and subtabs; manager sees Payments, no Pricing or Fixed", () => {
    expect(accountingViewsFor("owner").map((v) => v.id)).toEqual(["overview", "payments", "expenses", "vehicle_roi", "tax", "performance", "pricing"]);
    expect(accountingViewsFor("manager").map((v) => v.id)).toEqual(["overview", "payments", "expenses", "vehicle_roi", "tax", "performance"]);
    expect(accountingViewsFor("coordinator")).toEqual([]);
    expect(expenseSubtabsFor("owner").map((s) => s.id)).toEqual(["ledger", "fixed", "reimbursements"]);
    expect(expenseSubtabsFor("manager").map((s) => s.id)).toEqual(["ledger", "reimbursements"]);
    expect(overviewSource("owner")).toBe("owner_pnl");
    expect(overviewSource("manager")).toBe("vehicle_pl");
    expect(overviewSource("coordinator")).toBeNull();
  });
  test("URL state falls back for a tier that may not open it", () => {
    expect(resolveAccountingState({ view: "revenue" }, "manager").view).toBe("payments");
    expect(resolveAccountingState({ view: "payments" }, "manager").view).toBe("payments");
    expect(resolveAccountingState({ view: "expenses", sub: "fixed" }, "manager").sub).toBe("ledger");
    expect(resolveAccountingState({ view: "expenses" }, "owner").sub).toBe("ledger");
    expect(resolveAccountingState({ add: "1" }, "owner")).toMatchObject({ view: "expenses", sub: "ledger" });
    // Dec 8 2026: By Vehicle is the default report, so it is the one left out of the URL. Summary is written out.
    expect(accountingSearch({ view: "overview", report: "by_car" })).toEqual({ tab: "accounting" });
    expect(accountingSearch({ view: "overview", report: "summary" })).toEqual({ tab: "accounting", report: "summary" });
  });
});

describe("periods (Eastern Time)", () => {
  test("all 15 presets, in order", () => {
    expect(ACCOUNTING_PERIODS.map((p) => p.id)).toEqual(["today", "yesterday", "last_7", "this_week", "last_week", "this_month", "last_month", "last_30", "this_quarter", "last_quarter", "last_90", "ytd", "last_year", "all_time", "custom"]);
    expect(ACCOUNTING_PERIODS.map((p) => p.id).sort()).toEqual([...PNL_PRESETS].map((p: any) => p.id ?? p).sort());
    expect(DEFAULT_PERIOD).toBe("this_month");
  });
  const days = (preset: PnlPreset, from?: string, through?: string) => periodDays({ period: preset, from: from ?? "", through: through ?? "" }, NOW);
  test("boundaries on Mon Nov 30, 2026", () => {
    expect(days("today")).toEqual({ from: "2026-11-30", through: "2026-11-30" });
    expect(days("yesterday")).toEqual({ from: "2026-11-29", through: "2026-11-29" });
    expect(days("last_7")).toEqual({ from: "2026-11-24", through: "2026-11-30" });
    // Calendar windows run to their end, the way This Month always has.
    expect(days("this_week")).toEqual({ from: "2026-11-29", through: "2026-12-05" });
    expect(days("last_week")).toEqual({ from: "2026-11-22", through: "2026-11-28" });
    expect(days("this_month")).toEqual({ from: "2026-11-01", through: "2026-11-30" });
    expect(days("last_month")).toEqual({ from: "2026-10-01", through: "2026-10-31" });
    expect(days("last_30")).toEqual({ from: "2026-11-01", through: "2026-11-30" });
    expect(days("this_quarter")).toEqual({ from: "2026-10-01", through: "2026-12-31" });
    expect(days("last_quarter")).toEqual({ from: "2026-07-01", through: "2026-09-30" });
    expect(days("last_90")).toEqual({ from: "2026-09-02", through: "2026-11-30" });
    expect(days("ytd")).toEqual({ from: "2026-01-01", through: "2026-11-30" });
    expect(days("last_year")).toEqual({ from: "2025-01-01", through: "2025-12-31" });
    expect(days("all_time")).toEqual({ from: null, through: null });
    expect(days("custom", "2026-11-03", "2026-11-09")).toEqual({ from: "2026-11-03", through: "2026-11-09" });
  });
  test("late evening ET stays on the ET day", () => {
    const late = new Date("2026-12-01T04:30:00Z"); // 11:30 PM Nov 30 ET
    expect(periodDays({ period: "today", from: "", through: "" }, late)).toEqual({ from: "2026-11-30", through: "2026-11-30" });
  });
  test("prior period has the same length", () => {
    const r = resolvePnlRange({ preset: "last_7", now: NOW, from: null, through: null })!;
    expect(r.previous?.from).toBe("2026-11-17");
    expect(r.previous?.through).toBe("2026-11-23");
  });
  test("custom without dates falls back to the default", () => {
    expect(readAccountingFilters({ period: "custom" } as any).period).toBe(DEFAULT_PERIOD);
    expect(readAccountingFilters({ period: "nonsense" } as any).period).toBe(DEFAULT_PERIOD);
  });
});

describe("filters", () => {
  test("only section-relevant fields", () => {
    expect(filtersFor({ view: "overview", sub: null }, "owner_pnl")).toEqual(["period", "vehicle", "renter", "source", "category"]);
    expect(filtersFor({ view: "overview", sub: null }, "vehicle_pl")).toEqual(["period"]);
    expect(filtersFor({ view: "payments", sub: "collected" }, "owner_pnl")).toEqual(["period", "vehicle", "renter", "source", "status"]);
    expect(filtersFor({ view: "payments", sub: null }, "owner_pnl")).toEqual([]);
    expect(filtersFor({ view: "expenses", sub: "ledger" }, "owner_pnl")).toEqual(["period", "vehicle", "category", "source", "vendor", "status"]);
    expect(filtersFor({ view: "expenses", sub: "fixed" }, "owner_pnl")).toEqual([]);
    expect(filtersFor({ view: "expenses", sub: "reimbursements" }, "owner_pnl")).toEqual(["period", "vehicle", "renter", "source"]);
  });
  test("active count, reset and URL round trip", () => {
    const f = { ...EMPTY_FILTERS, period: "last_month" as PnlPreset, category: "fuel", vendor: "x" };
    expect(activeFilterCount(f, filtersFor({ view: "expenses", sub: "ledger" }, "owner_pnl"))).toBe(3);
    expect(activeFilterCount(f, filtersFor({ view: "overview", sub: null }, "owner_pnl"))).toBe(2);
    expect(activeFilterCount(resetFilters(), ["period", "vehicle", "category"])).toBe(0);
    expect(readAccountingFilters(accountingFilterSearch(f) as any)).toMatchObject({ period: "last_month", category: "fuel", vendor: "x" });
  });
  test("summary line and record count", () => {
    const f = { ...EMPTY_FILTERS, category: "fuel" };
    expect(filterSummary(f, ["period", "category"], { category: "Fuel" })).toBe("This Month · Fuel");
    expect(recordCount(9, "Expense", "Expenses")).toBe("9 Expenses");
    expect(recordCount(1, "Expense", "Expenses")).toBe("1 Expense");
  });
  test("list-only filters and search are flagged, never silently applied to the cards", () => {
    const keys = filtersFor({ view: "expenses", sub: "ledger" }, "owner_pnl");
    const kpi = kpiFilterKeys({ view: "expenses", sub: "ledger" }, "owner_pnl");
    expect(kpi).not.toContain("vendor");
    expect(kpi).not.toContain("status");
    expect(kpi).not.toContain("source");
    expect(listOnlyScope({ ...EMPTY_FILTERS, vendor: "v" }, keys, kpi, "")).toBe(true);
    expect(listOnlyScope({ ...EMPTY_FILTERS, source: "stripe" }, keys, kpi, "")).toBe(true);
    expect(listOnlyScope({ ...EMPTY_FILTERS, category: "fuel" }, keys, kpi, "")).toBe(false);
    expect(listOnlyScope(EMPTY_FILTERS, keys, kpi, "camry")).toBe(true);
    expect(kpiFilterKeys({ view: "expenses", sub: "reimbursements" }, "owner_pnl")).not.toContain("source");
    expect(kpiFilterKeys({ view: "overview", sub: null }, "vehicle_pl")).toEqual(["period"]);
  });
});

describe("KPI cards: one calculation", () => {
  const presets: PnlPreset[] = ["today", "last_7", "this_week", "last_week", "this_month", "last_month", "last_30", "this_quarter", "last_quarter", "last_90", "ytd", "all_time"];
  for (const preset of presets) {
    test(`${preset}: cards equal the P&L net and reconcile`, () => {
      const v = view(preset);
      const k = ownerKpis(v);
      expect(k.revenueCents).toBe(v.current.revenueCents);
      expect(k.profitCents).toBe(v.current.netCents);
      expect(kpisReconcile(k)).toBe(true);
      expect(revenueReconciles(v)).toBe(true);
    });
  }
  test("This Month is not the all-time figure", () => {
    expect(ownerKpis(view("this_month")).revenueCents).toBeLessThan(ownerKpis(view("all_time")).revenueCents!);
  });
  test("months add up to the quarter", () => {
    const oct = ownerKpis(view("custom", { from: "2026-10-01", through: "2026-10-31" }));
    const nov = ownerKpis(view("custom", { from: "2026-11-01", through: "2026-11-30" }));
    const q = ownerKpis(view("this_quarter"));
    expect(oct.revenueCents! + nov.revenueCents!).toBe(q.revenueCents!);
    expect(oct.operatingCents! + nov.operatingCents!).toBe(q.operatingCents!);
  });
  test("filtered cards still reconcile", () => {
    for (const extra of [{ vehicleId: VEHICLES[0]!.id }, { source: "zelle" }, { category: "fuel" }]) expect(kpisReconcile(ownerKpis(view("this_month", extra)))).toBe(true);
  });
  test("manager basis and tones", () => {
    const k = managerKpis({ revenue: 100, expenses: 30, maintenance: 10, net: 60 });
    expect(k).toMatchObject({ revenueCents: 10000, expensesCents: 4000, profitCents: 6000 });
    expect(kpisReconcile(k)).toBe(true);
    expect(profitTone(-1)).toBe("bad");
    expect(profitTone(0)).toBe("good");
  });
});

describe("revenue ledger", () => {
  test("counted total equals P&L revenue, no duplicate rows", () => {
    for (const preset of ["this_month", "all_time"] as PnlPreset[]) {
      const v = view(preset);
      const lines = v.revenueLines!;
      expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
      expect(revenueTotals(lines).countedCents).toBe(v.current.revenueCents);
    }
  });
  test("every source appears and non-counted rows are labeled", () => {
    const lines = view("this_month").revenueLines!;
    const sources = new Set(lines.map((l) => l.sourceLabel));
    for (const s of ["Stripe", "Cash App", "Zelle", "Venmo", "Wire", "Cash", "Other"]) expect(sources.has(s)).toBe(true);
    expect(lines.some((l) => l.status === "unattributed")).toBe(true);
    expect(lines.some((l) => l.status === "deposit")).toBe(true);
    expect(lines.some((l) => l.status === "unmatched")).toBe(true);
  });
  test("paging and search stay server side and keep totals for the whole match", () => {
    const lines = view("all_time").revenueLines!;
    const page = pageRevenue(lines, { page: 2, pageSize: 10 });
    expect(page.rows.length).toBe(10);
    expect(page.total).toBe(lines.length);
    expect(page.totals.countedCents).toBe(revenueTotals(lines).countedCents);
    const zelle = pageRevenue(lines, { q: "zelle" });
    expect(zelle.rows.every((r) => r.sourceLabel === "Zelle")).toBe(true);
    const asc = pageRevenue(lines, { sort: "amount", dir: "asc", pageSize: 100 });
    for (let i = 1; i < asc.rows.length; i++) expect(asc.rows[i]!.amountCents).toBeGreaterThanOrEqual(asc.rows[i - 1]!.amountCents);
  });
  test("Stripe fee comes from the charge's balance transaction", () => {
    const stripe = view("this_month").revenueLines!.filter((l) => l.status === "counted" && l.sourceLabel === "Stripe");
    expect(stripe.length).toBeGreaterThan(0);
    for (const row of stripe) expect(row.feesCents).toBe(Math.round(row.amountCents * 0.029) + 30);
  });
});

describe("expense query helpers", () => {
  test("search cleaning, vehicle words and paging", () => {
    expect(cleanSearch("  a,b(c)%  ")).not.toMatch(/[,()%]/);
    expect(vehicleWordsMatch("2021 Toyota Camry CZO6DA 4T1B11HK5MU392223", "camry 392223")).toBe(true);
    expect(vehicleWordsMatch("2021 Toyota Camry", "civic")).toBe(false);
    expect(pageBounds(51, 3, 25)).toMatchObject({ page: 3, offset: 50, pages: 3 });
    expect(pageBounds(51, 9, 25).page).toBe(3);
    expect(pageOfIndex(25, 25)).toBe(2);
    expect(EXPENSE_SORTS).toContain("vehicle");
  });
});

describe("fixed costs", () => {
  test("Projected Profit label and weekly x 52 / 12", () => {
    expect(FIXED_COSTS_COPY.colRevenue).toBe("Projected Profit");
    expect(FIXED_COSTS_COPY.projectedBasis).toContain("Not Date Filtered");
    const report = buildFixedCosts({ today: "2026-11-30", vehicles: [{ id: "v", year: 2020, make: "A", model: "B", license_plate: "P", vin: "V", status: "rented", archived_at: null, weekly_rate: 300, monthly_rate: null, unit_number: "1" }] as any, rentals: [], items: [], overrides: {} } as any);
    expect(report.cars[0]!.rentSource).toBe("weekly");
    expect(report.cars[0]!.expectedRevenue).toBe(1300);
  });
});
