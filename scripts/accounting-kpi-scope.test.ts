// Accounting cards follow the filtered list (Dolmar, Nov 30 2026). Synthetic data only.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { etYmd } from "../src/lib/owner-pnl";
import { ownerKpis, managerKpis, kpisReconcile, type AccountingKpis } from "../src/lib/accounting-kpis";
import { activeFilterLabels, kpiCardStatus, pickListTotals, scopedKpis, type ListTotals } from "../src/lib/accounting-kpi-scope";
import { EMPTY_FILTERS, filtersFor, kpiFilterKeys, listOnlyScope } from "../src/lib/accounting-filters";
import { kpiDetails } from "../src/components/admin/accounting/KpiCards";
import { CHARGES, FEES, NOW, directory, fixedBasis } from "./fixtures/accounting-synthetic";

function ownerBase(): AccountingKpis {
  const range = resolvePnlRange({ preset: "this_month", now: NOW, from: null, through: null });
  if (!range) throw new Error("range");
  const view = buildOwnerPnlView({
    directory: directory(), charges: CHARGES, feeTxns: FEES,
    range: { preset: "this_month", ...range } as any,
    filter: { vehicleId: null, driverId: null, source: null, category: null },
    today: etYmd(NOW)!, revenueKnown: true, allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
    fixed: fixedBasis() as any, collectLines: true,
  } as any);
  return ownerKpis(view);
}

const SCREENSHOT: AccountingKpis = {
  basis: "owner_pnl", revenueCents: 666023, refundsCents: 0, operatingCents: 158394, fixedCents: 182229, reserveCents: 30000,
  feesCents: 22118, expensesCents: 362741, profitCents: 303282,
};

describe("default cards are unchanged", () => {
  test("no list-only filter: the P&L figures come back as they are", () => {
    const base = ownerBase();
    const out = scopedKpis(base, { kind: "expenses", cents: 1234, count: 2 }, false)!;
    const { listScope, listCount, ...rest } = out;
    expect(rest).toEqual(base);
    expect(listScope).toBeNull();
    expect(listCount).toBeNull();
    expect(kpisReconcile(out)).toBe(true);
  });
  test("default Ledger page (This Month, no filters, no search) is not list-only", () => {
    const state = { view: "expenses" as const, sub: "ledger" as const };
    expect(listOnlyScope(EMPTY_FILTERS, filtersFor(state, "owner_pnl"), kpiFilterKeys(state, "owner_pnl"), "")).toBe(false);
    const rstate = { view: "revenue" as const, sub: null };
    expect(listOnlyScope(EMPTY_FILTERS, filtersFor(rstate, "owner_pnl"), kpiFilterKeys(rstate, "owner_pnl"), "")).toBe(false);
  });
  test("no list total yet, or a capped total (null): P&L figures, no list scope", () => {
    expect(scopedKpis(SCREENSHOT, null, true)!.expensesCents).toBe(362741);
    expect(scopedKpis(SCREENSHOT, { kind: "expenses", cents: null, count: 900 }, true)!.listScope).toBeNull();
    expect(scopedKpis(null, null, true)).toBeNull();
  });
  test("screenshot totals: $6,660.23 / $3,627.41 / $3,032.82 and the full Expenses breakdown", () => {
    const out = scopedKpis(SCREENSHOT, null, false)!;
    expect([out.revenueCents, out.expensesCents, out.profitCents]).toEqual([666023, 362741, 303282]);
    const d = kpiDetails(out, "This Month · Actuals Through Nov 30, 2026");
    expect(d.expenses).toEqual(["Operating $1,583.94", "Fixed $1,822.29 (Reserve $300.00)", "Fees $221.18"]);
    expect(d.revenue).toEqual(["This Month · Actuals Through Nov 30, 2026"]);
    for (const lines of Object.values(d)) for (const line of lines) expect(line).not.toContain("—");
  });
});

describe("filtered totals follow the list", () => {
  test("Ledger search: Expenses is the filtered ledger total; Fixed and Fees drop out; Profit reconciles", () => {
    const out = scopedKpis(SCREENSHOT, { kind: "expenses", cents: 41250, count: 2 }, true)!;
    expect(out.listScope).toBe("expenses");
    expect(out.expensesCents).toBe(41250);
    expect(out.operatingCents).toBe(41250);
    expect(out.fixedCents).toBe(0);
    expect(out.feesCents).toBe(0);
    expect(out.revenueCents).toBe(666023);
    expect(out.profitCents).toBe(666023 - 41250);
    expect(kpisReconcile(out)).toBe(true);
    expect(kpiDetails(out, "This Month")).toEqual({ revenue: ["This Month"], expenses: ["Filtered Expenses", "2 Expenses"], profit: ["Filtered Profit"] });
  });
  test("Revenue search or status: Revenue is the counted total of the filtered lines; refunds left out", () => {
    const base = { ...SCREENSHOT, refundsCents: 5000, profitCents: 666023 - 5000 - 362741 };
    const out = scopedKpis(base, { kind: "revenue", cents: 75000, count: 3 }, true)!;
    expect(out.revenueCents).toBe(75000);
    expect(out.refundsCents).toBe(0);
    expect(out.expensesCents).toBe(362741);
    expect(out.profitCents).toBe(75000 - 362741);
    expect(kpisReconcile(out)).toBe(true);
    expect(kpiDetails(out, "This Month").revenue).toEqual(["Filtered Revenue", "3 Payments"]);
  });
  test("Revenue Review status with nothing counted: $0 revenue, not the period total", () => {
    expect(scopedKpis(SCREENSHOT, { kind: "revenue", cents: 0, count: 4 }, true)!.revenueCents).toBe(0);
  });
  test("Reimbursements method or search: Expenses is the reimbursement total", () => {
    const out = scopedKpis(SCREENSHOT, { kind: "reimbursements", cents: 9900, count: 1 }, true)!;
    expect(out.expensesCents).toBe(9900);
    expect(kpiDetails(out, "This Month").expenses).toEqual(["Reimbursements", "1 Reimbursement"]);
  });
  test("Manager basis (vehicle P&L) narrows the same way", () => {
    const base = managerKpis({ revenue: 1000, expenses: 200, maintenance: 50, net: 750 });
    const out = scopedKpis(base, { kind: "expenses", cents: 3000, count: 1 }, true)!;
    expect(out.expensesCents).toBe(3000);
    expect(out.profitCents).toBe(100000 - 3000);
  });
  test("vendor and receipt status are list-only on the Ledger; car and category reach the P&L", () => {
    const state = { view: "expenses" as const, sub: "ledger" as const };
    const keys = filtersFor(state, "owner_pnl");
    const kpiKeys = kpiFilterKeys(state, "owner_pnl");
    expect(listOnlyScope({ ...EMPTY_FILTERS, vendor: "v1" }, keys, kpiKeys, "")).toBe(true);
    expect(listOnlyScope({ ...EMPTY_FILTERS, status: "missing" }, keys, kpiKeys, "")).toBe(true);
    expect(listOnlyScope({ ...EMPTY_FILTERS, vehicleId: "car", category: "repair" }, keys, kpiKeys, "")).toBe(false);
    expect(listOnlyScope(EMPTY_FILTERS, keys, kpiKeys, "tire")).toBe(true);
  });
});

describe("Filtered line labels", () => {
  test("search first, then active filters; period never repeated", () => {
    const keys = filtersFor({ view: "expenses", sub: "ledger" }, "owner_pnl");
    const f = { ...EMPTY_FILTERS, period: "last_month" as const, vehicleId: "car", category: "repair" };
    expect(activeFilterLabels(f, keys, { vehicle: "EC20LK", category: "Repair" }, " tire ")).toEqual(['"tire"', "EC20LK", "Repair"]);
    expect(activeFilterLabels(EMPTY_FILTERS, keys, {}, "")).toEqual([]);
  });
});

describe("layout and header guards", () => {
  const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
  const cards = readFileSync("src/components/admin/accounting/KpiCards.tsx", "utf8");
  test("tabs, Search, Filters and the menu sit above the cards", () => {
    const body = panel.slice(panel.indexOf('data-testid="accounting-panel"'));
    expect(body.indexOf("<AccountingToolbar")).toBeGreaterThan(-1);
    expect(body.indexOf("<AccountingToolbar")).toBeLessThan(body.indexOf("<KpiCards"));
    expect(body.indexOf("<KpiCards")).toBeLessThan(body.indexOf("<SummaryLine"));
    expect(body).toContain("cardKpis");
    expect(body).toContain("status={cardStatus}");
  });
  test("cards have lucide icons in the Dashboard bubble style and no truncated subtext", () => {
    for (const icon of ["TrendingUp", "Receipt", "PiggyBank"]) expect(cards).toContain(icon);
    expect(cards).toContain("h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F4F4F6] text-[#55555E]");
    expect(cards).toContain('strokeWidth={1.75}');
    const detail = cards.slice(cards.indexOf("accounting-kpi-detail-"));
    expect(detail.slice(0, 400)).not.toContain("truncate");
    expect(cards).toContain("items-stretch");
  });
  test("no sticky-header table sits inside an overflow hidden or auto card", () => {
    expect(readFileSync("src/components/admin/accounting/TableBits.tsx", "utf8")).toMatch(/TableCard[\s\S]*overflow-clip rounded-xl/);
    const files: string[] = [];
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".tsx")) files.push(p); } };
    walk("src/components");
    const bad: string[] = [];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!line.includes("<AdminTableScroll") && !line.includes("<TableCard")) return;
        const before = lines.slice(Math.max(0, i - 4), i).join("\n");
        if (/className="[^"]*\boverflow-(hidden|auto|scroll|y-auto|x-auto)\b/.test(before)) bad.push(`${file}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});

describe("Revenue Vs Expenses chart colors (t896u)", () => {
  const pnl = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");
  const block = pnl.slice(pnl.indexOf("export const PNL_SERIES_COLORS"), pnl.indexOf("} as const;", pnl.indexOf("export const PNL_SERIES_COLORS")));
  test("pastel Revenue yellow, Expenses red, Fixed Costs blue, Net green, rose losing month (t900u)", () => {
    expect(block).toContain('revenue: "#F2CC6B"');
    expect(block).toContain('expenses: "#F09A8E"');
    expect(block).toContain('fixed: "#9EBDF2"');
    expect(block).toContain('net: "#97D6A4"');
    expect(block).toContain('netLoss: "#F4A6C8"');
  });
  test("the KPI card amounts keep their strong green and red", () => {
    expect(readFileSync("src/components/admin/accounting/KpiCards.tsx", "utf8")).toContain('const TONE = { good: "text-[#16A34A]", bad: "text-[#D03020]", muted: "text-[#55555E]" } as const;');
  });
  test("the pastels stay distinct from each other and visible on white", () => {
    const hex = [...block.matchAll(/"(#[0-9A-F]{6})"/g)].map((m) => m[1]);
    expect(hex).toHaveLength(5);
    const lab = (h: string) => {
      const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
      const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
      const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    for (let i = 0; i < hex.length; i++) {
      const [l] = lab(hex[i]);
      expect(l).toBeLessThan(90);
      expect(l).toBeGreaterThan(65);
      for (let j = i + 1; j < hex.length; j++) expect(Math.hypot(...lab(hex[i]).map((v, k) => v - lab(hex[j])[k]))).toBeGreaterThan(20);
    }
  });
  test("old series colors are gone and legend, bars and tooltips share one map", () => {
    for (const old of ["#51A2FF", "#FFB900", "#E0A030", "#EAB532", "#2563EB", "#50C060", "#FF637E"]) expect(pnl).not.toContain(old);
    const chart = pnl.slice(pnl.indexOf("function TrendChart"), pnl.indexOf("function fixedLines"));
    for (const series of ["PNL_REVENUE", "PNL_EXPENSES", "PNL_FIXED", "PNL_NET"]) expect(chart.split(series).length - 1).toBeGreaterThanOrEqual(2);
    expect(chart).toContain("title={`${point.label} Revenue");
    expect(chart).toContain("title={`${point.label} Fixed Costs");
  });
});

// Live check of PR 650: after a reload the cards sat at "-" while the table filled in.
// The cards are recomputed on every render from whatever has arrived, in any order.
describe("data that arrives after the first render (cards load fix)", () => {
  /** One render of the panel's card logic, exactly as AccountingPanel derives it. */
  function render(s: { base: AccountingKpis | null; baseLoading: boolean; problem?: string | null; listOnly: boolean; section: ListTotals["kind"] | null; tagged: { key: string; totals: ListTotals | null } | null; key: string }) {
    const list = pickListTotals(s.section, s.tagged, s.key);
    const kpis = scopedKpis(s.base, list, s.listOnly);
    const status = kpiCardStatus({ base: s.base, baseLoading: s.baseLoading, baseProblem: s.problem ?? null, listOnly: s.listOnly, listSection: !!s.section, list });
    return { status, kpis: status === "ready" ? kpis : null };
  }
  const K = "ledger-default";
  const ledger: ListTotals = { kind: "expenses", cents: 362741, count: 7 };

  test("Ledger: table first, P&L later. Loading (not \"-\"), then the P&L figures", () => {
    const r1 = render({ base: null, baseLoading: true, listOnly: false, section: "expenses", tagged: null, key: K });
    expect(r1.status).toBe("loading");
    const r2 = render({ base: null, baseLoading: true, listOnly: false, section: "expenses", tagged: { key: K, totals: ledger }, key: K });
    expect(r2.status).toBe("loading");
    const r3 = render({ base: SCREENSHOT, baseLoading: false, listOnly: false, section: "expenses", tagged: { key: K, totals: ledger }, key: K });
    expect(r3.status).toBe("ready");
    expect([r3.kpis!.revenueCents, r3.kpis!.expensesCents, r3.kpis!.profitCents]).toEqual([666023, 362741, 303282]);
  });
  test("P&L first, table later: ready as soon as the P&L is in", () => {
    const r = render({ base: SCREENSHOT, baseLoading: false, listOnly: false, section: "expenses", tagged: null, key: K });
    expect(r.status).toBe("ready");
    expect(r.kpis!.expensesCents).toBe(362741);
  });
  test("Revenue, Reimbursements, Fixed and Overview behave the same when the P&L is late", () => {
    for (const section of ["revenue", "reimbursements", null] as const) {
      expect(render({ base: null, baseLoading: true, listOnly: false, section, tagged: null, key: K }).status).toBe("loading");
      expect(render({ base: SCREENSHOT, baseLoading: false, listOnly: false, section, tagged: null, key: K }).status).toBe("ready");
    }
  });
  test("a failed P&L read shows Could Not Load with Retry, never a silent \"-\"", () => {
    expect(render({ base: null, baseLoading: false, problem: "Timed Out", listOnly: false, section: "expenses", tagged: null, key: K }).status).toBe("error");
    // while a retry is out it is loading again
    expect(render({ base: null, baseLoading: true, problem: "Timed Out", listOnly: false, section: "expenses", tagged: null, key: K }).status).toBe("loading");
  });
  test("search on: the cards wait for the filtered total for THIS search", () => {
    const repair: ListTotals = { kind: "expenses", cents: 107250, count: 5 };
    const pending = render({ base: SCREENSHOT, baseLoading: false, listOnly: true, section: "expenses", tagged: { key: K, totals: ledger }, key: "repair" });
    expect(pending.status).toBe("loading");
    const ready = render({ base: SCREENSHOT, baseLoading: false, listOnly: true, section: "expenses", tagged: { key: "repair", totals: repair }, key: "repair" });
    expect(ready.status).toBe("ready");
    expect(ready.kpis!.expensesCents).toBe(107250);
  });
  test("after Clear the old search total is never paired with the cards", () => {
    const repair: ListTotals = { kind: "expenses", cents: 107250, count: 5 };
    const r = render({ base: SCREENSHOT, baseLoading: false, listOnly: false, section: "expenses", tagged: { key: "repair", totals: repair }, key: K });
    expect(r.status).toBe("ready");
    expect(r.kpis!.expensesCents).toBe(362741);
    expect(r.kpis!.listScope).toBeNull();
  });
  test("a total from another section is ignored", () => {
    expect(pickListTotals("revenue", { key: K, totals: ledger }, K)).toBeNull();
  });
  test("cards never render \"-\" while loading; lists drop rows read for other filters", () => {
    const cards = readFileSync("src/components/admin/accounting/KpiCards.tsx", "utf8");
    expect(cards).not.toContain('loading && !k ? "-"');
    expect(cards).toContain("accounting-kpi-loading-");
    expect(cards).toContain("accounting-kpi-retry-");
    const pnl = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");
    expect(pnl).toContain("autoRetried");
    expect(pnl).toContain("retry };");
    expect(pnl).toContain("return { response, view, loading, problem, retry }");
    expect(readFileSync("src/components/admin/accounting/ExpenseLedger.tsx", "utf8")).toContain("resFilterKey !== filterKey");
    expect(readFileSync("src/components/admin/accounting/RevenueLedger.tsx", "utf8")).toContain("resFilterKey !== filterKey");
    expect(readFileSync("src/components/admin/RenterReimbursements.tsx", "utf8")).toContain("rowsKey !== readKey");
  });
});

describe("pickers open above the popover they sit in (t901u)", () => {
  const z = (s: string) => [...s.matchAll(/\bz-\[(\d+)\]/g)].map((m) => Number(m[1]));
  const popoverLayer = Math.max(...z(readFileSync("src/components/ui/popover.tsx", "utf8")));
  const pickers = {
    vehicle: "src/components/admin/VehicleCombobox.tsx",
    searchable: "src/components/admin/accounting/SearchableSelect.tsx",
    driver: "src/components/admin/ApprovedDriverCombobox.tsx",
  };
  test("the shared popover layer is z-[210] and the Filters popover does not lower it", () => {
    expect(popoverLayer).toBe(210);
    const toolbar = readFileSync("src/components/admin/accounting/AccountingToolbar.tsx", "utf8");
    const filters = toolbar.slice(toolbar.indexOf("<PopoverContent"), toolbar.indexOf('data-testid="accounting-filters-popover"'));
    expect(z(filters)).toEqual([]);
  });
  test("Vehicle, Renter, Source, Category and driver pickers open on the picker layer above it", () => {
    for (const file of Object.values(pickers)) {
      const src = readFileSync(file, "utf8");
      const content = src.slice(src.indexOf("<PopoverContent"), src.indexOf("<Command", src.indexOf("<PopoverContent")));
      // The first class on the list's PopoverContent is the picker layer.
      expect(content).toMatch(/className=(\{cn\(\s*(\/\/[^\n]*\n\s*)*)?"z-\[220\] /);
      expect(220).toBeGreaterThan(popoverLayer);
    }
    const form = readFileSync("src/components/admin/accounting/AccountingFiltersForm.tsx", "utf8");
    for (const field of ["<VehicleCombobox", 'label="Renter"', "label={options.sourceLabel}", 'label="Category"']) expect(form).toContain(field);
  });
  test("the photo lightbox still sits above the picker list, and dialogs sit below it", () => {
    const combo = readFileSync(pickers.vehicle, "utf8");
    expect(combo).toContain('overlayClassName="z-[300]"');
    expect(Math.max(...z(readFileSync("src/components/ui/dialog.tsx", "utf8")), 50)).toBeLessThan(220);
  });
  test("no caller pushes a picker back under the popover layer", () => {
    const bad: string[] = [];
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") ? [p] : []; });
    for (const file of walk("src")) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/<(VehicleCombobox|SearchableSelect|ApprovedDriverCombobox)\b[^>]*>/g)) if (/\bz-\[?\d/.test(m[0])) bad.push(`${file}: ${m[1]}`);
    }
    expect(bad).toEqual([]);
  });
});
