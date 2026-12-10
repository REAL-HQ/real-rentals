/**
 * Earnings hub header money math (Dolmar t980u, Dec 4 2026). The shared
 * helper the admin Earnings header uses now and the owner portal reuses later.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { STATUS_CARD, STATUS_COLORS } from "../src/lib/status-colors";
import {
  CHART_BAR_OPACITY,
  CHART_NOTE,
  EXPENSES_SERIES,
  REFUNDS_HELP,
  EARNINGS_BUCKETS,
  OUTLOOK_SERIES,
  adoptEarningsScope,
  buildEarningsHub,
  chartScale,
  earningsAccountingWindow,
  earningsBucket,
  earningsHistorySearch,
  earningsMonthEnd,
  earningsPeriodWindow,
  earningsSelectionFromRange,
  earningsYearOptions,
  earningsYearWindow,
  formatAxis,
  formatEarnings,
  formatEarningsDate,
  formatEarningsSpan,
  type EarningsHubLine,
} from "../src/lib/earnings-hub";

const line = (date: string, cents: number, category: string, status = "counted", vehicleId: string | null = "car-a"): EarningsHubLine =>
  ({ date, amountCents: cents, category, status, vehicleId });

// The real Oct to Dec 2026 shape from the read-only check on Dec 3, 2026.
const REAL: EarningsHubLine[] = [
  line("2026-10-01", 245000, "rent"),
  line("2026-11-04", 622500, "rent", "counted", "car-b"),
  line("2026-11-10", 30000, "reservation", "counted", "car-b"),
  line("2026-11-30", 13523, "toll"),
  line("2026-12-03", 45000, "rent"),
  line("2026-12-03", 4423, "toll", "counted", "car-b"),
];

describe("earningsBucket", () => {
  test("maps payment categories to chart buckets", () => {
    expect(earningsBucket("rent")).toBe("rent");
    expect(earningsBucket("reservation")).toBe("reservation");
    expect(earningsBucket("toll")).toBe("reimbursements");
    expect(earningsBucket("damage")).toBe("reimbursements");
    expect(earningsBucket("fee")).toBe("reimbursements");
    expect(earningsBucket("late_fee")).toBe("other");
    expect(earningsBucket("other")).toBe("other");
    expect(earningsBucket("")).toBe("other");
    expect(earningsBucket(null)).toBe("other");
    expect(earningsBucket(" Rent ")).toBe("rent");
  });
  test("Reservations and Incidentals have their own labels and colors (t981u)", () => {
    const rent = EARNINGS_BUCKETS.find((b) => b.id === "rent")!;
    const res = EARNINGS_BUCKETS.find((b) => b.id === "reservation")!;
    const inc = EARNINGS_BUCKETS.find((b) => b.id === "reimbursements")!;
    expect(rent).toMatchObject({ label: "Rent", color: "#4CD964" });
    expect(res).toMatchObject({ label: "Reservations", color: "#8E8E93" });
    expect(inc).toMatchObject({ label: "Incidentals", color: "#FF3B30", help: "Tolls, damage and fees billed back to renters." });
    expect(new Set([rent.color, res.color, inc.color]).size).toBe(3);
    expect(res.help).toContain("Reservation Fees");
    expect(inc.help.toLowerCase()).not.toContain("passed to renters");
  });
});

describe("buildEarningsHub", () => {
  test("real data: $9,604.46 for 2026, by month and bucket", () => {
    const hub = buildEarningsHub({ year: 2026, lines: REAL });
    expect(hub.grossCents).toBe(960446);
    expect(hub.earnedCents).toBe(960446);
    expect(formatEarnings(hub.earnedCents)).toBe("$9,604");
    expect(hub.months).toHaveLength(12);
    expect(hub.months[9]!.buckets.rent).toBe(245000);
    expect(hub.months[10]!).toMatchObject({ month: "2026-11", label: "Nov", totalCents: 666023, buckets: { rent: 622500, reservation: 30000, reimbursements: 13523, other: 0 } });
    expect(hub.months[11]!.totalCents).toBe(49423);
    expect(hub.totals).toEqual({ rent: 912500, reservation: 30000, reimbursements: 17946, other: 0 });
    expect(hub.firstDate).toBe("2026-10-01");
    expect(hub.lineCount).toBe(6);
  });
  test("month totals always sum to the headline gross", () => {
    const hub = buildEarningsHub({ year: 2026, lines: REAL });
    expect(hub.months.reduce((a, m) => a + m.totalCents, 0)).toBe(hub.grossCents);
    expect(Object.values(hub.totals).reduce((a, b) => a + b, 0)).toBe(hub.grossCents);
  });
  test("only counted lines are earnings", () => {
    const hub = buildEarningsHub({
      year: 2026,
      lines: [...REAL, line("2026-11-02", 50000, "held", "deposit"), line("2026-11-02", 9900, "rent", "unattributed", null), line("2026-11-02", 7700, "rent", "unmatched")],
    });
    expect(hub.grossCents).toBe(960446);
  });
  test("other years and bad dates are left out", () => {
    const hub = buildEarningsHub({ year: 2026, lines: [...REAL, line("2025-12-31", 10000, "rent"), line("2027-01-01", 10000, "rent"), line("Nov 2", 10000, "rent")] });
    expect(hub.grossCents).toBe(960446);
    expect(buildEarningsHub({ year: 2025, lines: REAL }).grossCents).toBe(0);
  });
  test("vehicle narrows to one car", () => {
    const hub = buildEarningsHub({ year: 2026, lines: REAL, vehicleId: "car-b" });
    expect(hub.grossCents).toBe(622500 + 30000 + 4423);
    expect(hub.firstDate).toBe("2026-11-04");
  });
  test("refunds come off the headline, not the chart", () => {
    const hub = buildEarningsHub({ year: 2026, lines: REAL, refundsCents: 5000 });
    expect(hub.grossCents).toBe(960446);
    expect(hub.refundsCents).toBe(5000);
    expect(hub.earnedCents).toBe(955446);
    expect(buildEarningsHub({ year: 2026, lines: REAL, refundsCents: null }).refundsCents).toBe(0);
    expect(buildEarningsHub({ year: 2026, lines: REAL, refundsCents: -10 }).refundsCents).toBe(0);
  });
  test("an empty year is twelve zero months", () => {
    const hub = buildEarningsHub({ year: 2026, lines: [] });
    expect(hub.months.every((m) => m.totalCents === 0)).toBe(true);
    expect(hub.firstDate).toBeNull();
    expect(hub.earnedCents).toBe(0);
  });
});

describe("period window", () => {
  const today = "2026-12-06";
  test("a year runs through today, a past year through Dec 31", () => {
    expect(earningsPeriodWindow(2026, null, today)).toEqual({ from: "2026-01-01", through: "2026-12-06" });
    expect(earningsPeriodWindow(2025, null, today)).toEqual({ from: "2025-01-01", through: "2025-12-31" });
    expect(earningsPeriodWindow(2027, null, today)).toBeNull();
    expect(earningsYearWindow(2026, today)).toEqual(earningsPeriodWindow(2026, null, today));
  });
  test("a month runs from the 1st through its last day, including a last day still ahead", () => {
    expect(earningsMonthEnd(2026, 11)).toBe("2026-11-30");
    expect(earningsMonthEnd(2024, 2)).toBe("2024-02-29");
    expect(earningsMonthEnd(2026, 2)).toBe("2026-02-28");
    expect(earningsPeriodWindow(2026, 11, today)).toEqual({ from: "2026-11-01", through: "2026-11-30" });
    expect(earningsPeriodWindow(2026, 12, today)).toEqual({ from: "2026-12-01", through: "2026-12-31" });
    expect(earningsPeriodWindow(2025, 2, today)).toEqual({ from: "2025-02-01", through: "2025-02-28" });
    expect(earningsPeriodWindow(2026, 0, today)).toBeNull();
    expect(earningsPeriodWindow(2026, 13, today)).toBeNull();
    expect(earningsPeriodWindow(2027, 3, today)).toBeNull();
  });
  test("the accounting window caps an open month at today and keeps a finished month", () => {
    expect(earningsAccountingWindow(earningsPeriodWindow(2026, 12, today), today)).toEqual({ from: "2026-12-01", through: "2026-12-06" });
    expect(earningsAccountingWindow(earningsPeriodWindow(2026, 11, today), today)).toEqual({ from: "2026-11-01", through: "2026-11-30" });
    expect(earningsAccountingWindow(earningsPeriodWindow(2026, null, today), today)).toEqual({ from: "2026-01-01", through: "2026-12-06" });
    expect(earningsAccountingWindow(earningsPeriodWindow(2026, 7, "2026-06-15"), "2026-06-15")).toBeNull();
  });
  test("a range reads back as a year or a month, and anything else does not", () => {
    expect(earningsSelectionFromRange("2026-01-01", "2026-12-06", today)).toEqual({ year: 2026, month: null });
    expect(earningsSelectionFromRange("2025-01-01", "2025-12-31", today)).toEqual({ year: 2025, month: null });
    expect(earningsSelectionFromRange("2026-01-01", "2026-12-31", today)).toEqual({ year: 2026, month: null });
    expect(earningsSelectionFromRange("2026-11-01", "2026-11-30", today)).toEqual({ year: 2026, month: 11 });
    expect(earningsSelectionFromRange("2026-12-01", "2026-12-31", today)).toEqual({ year: 2026, month: 12 });
    expect(earningsSelectionFromRange("2026-12-01", "2026-12-06", today)).toEqual({ year: 2026, month: 12 });
    expect(earningsSelectionFromRange("2026-11-01", "2026-11-15", today)).toBeNull();
    expect(earningsSelectionFromRange("2026-01-01", "2026-01-15", today)).toBeNull();
  });
  test("the untouched default is All Months, and a period that is not a month or a year snaps there", () => {
    expect(adoptEarningsScope({ today, implicitDefault: true, vehicleId: "car-a", from: "2026-12-01", through: "2026-12-31" })).toEqual({ year: 2026, month: null, vehicleId: "car-a" });
    expect(adoptEarningsScope({ today, implicitDefault: false, vehicleId: "", from: "2026-12-01", through: "2026-12-31" })).toEqual({ year: 2026, month: 12, vehicleId: "" });
    expect(adoptEarningsScope({ today, implicitDefault: false, vehicleId: "car-b", from: "2026-11-01", through: "2026-11-30" })).toEqual({ year: 2026, month: 11, vehicleId: "car-b" });
    expect(adoptEarningsScope({ today, implicitDefault: false, vehicleId: "", from: "2026-11-30", through: "2026-12-06" })).toEqual({ year: 2026, month: null, vehicleId: "" });
    expect(adoptEarningsScope({ today, implicitDefault: false, vehicleId: "", from: null, through: null })).toEqual({ year: 2026, month: null, vehicleId: "" });
  });
  test("the period line names the first and last day once", () => {
    expect(formatEarningsSpan("2026-01-01", "2026-12-06")).toBe("Jan 1 to Dec 6, 2026");
    expect(formatEarningsSpan("2026-11-01", "2026-11-30")).toBe("Nov 1 to Nov 30, 2026");
    expect(formatEarningsSpan("2025-01-01", "2026-12-06")).toBe("Jan 1, 2025 to Dec 6, 2026");
  });
});

describe("year and month tile scope", () => {
  // The tiles and the headline now read the page's one statement (lib/earnings-metrics.ts); the
  // period scoping is covered by scripts/earnings-reconciliation.test.ts.
  test("every bar is full color, selected or not: no pastel months, no gradient", () => {
    expect(CHART_BAR_OPACITY).toBe(1);
    const other = EARNINGS_BUCKETS.find((b) => b.id === "other")!;
    const upcoming = OUTLOOK_SERIES.find((o) => o.id === "upcoming")!;
    expect(other.color).toBe("#C7C7CC");
    expect(upcoming.color).toBe("#FFCC33");
    expect(other.color).not.toBe(upcoming.color);
    expect(upcoming.color.startsWith("#")).toBe(true);
  });
});

describe("year window and options", () => {
  test("this year runs through today, earlier years through Dec 31", () => {
    expect(earningsYearWindow(2026, "2026-12-04")).toEqual({ from: "2026-01-01", through: "2026-12-04" });
    expect(earningsYearWindow(2025, "2026-12-04")).toEqual({ from: "2025-01-01", through: "2025-12-31" });
    expect(earningsYearWindow(2027, "2026-12-04")).toBeNull();
  });
  test("Year options are newest first", () => {
    expect(earningsYearOptions("2026-12-04")).toEqual([2026, 2025]);
    expect(earningsYearOptions("2027-01-02")).toEqual([2027, 2026, 2025]);
  });
  test("Transaction History opens Revenue for the same year and car", () => {
    expect(earningsHistorySearch(2026, "2026-12-04", "car-a")).toMatchObject({ view: "revenue", period: "ytd", from: undefined, through: undefined, car: "car-a" });
    expect(earningsHistorySearch(2025, "2026-12-04", "")).toMatchObject({ view: "revenue", period: "custom", from: "2025-01-01", through: "2025-12-31", car: undefined });
  });
});

describe("formatting", () => {
  test("axis scale is round with four steps", () => {
    expect(chartScale(666023)).toEqual({ maxCents: 800_000, ticks: [0, 200_000, 400_000, 600_000, 800_000] });
    expect(chartScale(960000)).toEqual({ maxCents: 1_000_000, ticks: [0, 250_000, 500_000, 750_000, 1_000_000] });
    expect(chartScale(0).maxCents).toBe(100_000);
    expect(chartScale(35000).maxCents).toBeGreaterThanOrEqual(35000);
  });
  test("money, axis and dates", () => {
    expect(formatEarnings(960446, true)).toBe("$9,604.46");
    expect(formatAxis(250_000)).toBe("$2.5k");
    expect(formatAxis(1_000_000)).toBe("$10k");
    expect(formatAxis(0)).toBe("$0");
    expect(formatEarningsDate("2026-10-01")).toBe("Oct 1, 2026");
  });
});

describe("header source", () => {
  const src = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
  test("Owner only, Overview only", () => {
    expect(panel).toMatch(/const ownerOverview = state\.view === "overview" && source === "owner_pnl" && tierAllows\(tier, "owner"\)/);
    expect(panel).toMatch(/\{ownerOverview && \(\s*<EarningsHubHeader/);
    // One scope for the whole page, read from the URL; no second copy in component state.
    expect(panel).toContain("earningsPageScope(");
    expect(panel).not.toContain("setHubScope");
    expect(panel).not.toContain("adoptEarningsScope");
  });
  test("uses the shared helper and white dropdowns, no native select", () => {
    // The three filters are one shared component, shown once: in the page's pinned bar.
    const filters = readFileSync(new URL("../src/components/admin/accounting/EarningsScopeFilters.tsx", import.meta.url), "utf8");
    expect(src).toContain("buildEarningsHub");
    expect(src).not.toContain("<EarningsScopeFilters");
    expect(panel).toContain("<EarningsScopeFilters");
    expect(panel).toContain('testId="earnings-hub"');
    expect(filters).toContain("All Years");
    expect(filters).toContain("VehicleCombobox");
    expect(filters).toContain("SearchableSelect");
    expect(filters).toContain("AppSelect");
    expect(filters).toContain("All Months");
    expect(filters).toContain("data-testid={`${testId}-month`}");
    expect(src).not.toMatch(/<select\b/);
    expect(filters).not.toMatch(/<select\b/);
  });
  test("the tooltip total is Collected, and a selected month is the gray column and bold label only", () => {
    const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(chart).toContain("Collected");
    // Dec 9 2026: the overlay ends at Actual Net, with no Not Included heading and no projected figures.
    expect(chart).not.toContain("Not Included");
    expect(chart).not.toContain("PROJECTED_NET_LABEL");
    expect(chart).not.toContain("chartBarOpacity");
    // One <Bar> element, mapped over the month's segments: one bar per month, every segment full color.
    expect(chart.match(/fillOpacity=\{CHART_BAR_OPACITY\}/g)!.length).toBe(1);
    expect(chart.match(/<Bar /g)!.length).toBe(1);
    expect(chart).not.toContain('stackId="spent"');
    expect(chart).toContain('data-axis-min="0"');
    expect(chart).not.toContain("<Cell");
    expect(chart).toContain("<ReferenceArea x1={selected} x2={selected} fill={CHART_HOVER_BAND}");
    expect(chart).toContain("fontWeight={selected ? 700 : 400}");
    // No gradient fills on bars. The one allowed gradient is the Incidentals striped legend swatch (Dec 8 2026).
    expect(chart).not.toContain("linearGradient");
    expect(chart.match(/gradient/gi)!.length).toBe(1);
    expect(chart).toContain("repeating-linear-gradient(135deg, transparent 0 2px");
    expect(src).toContain("earnings-hub-period");
    expect(src).not.toContain("earnings-hub-earned-note");
  });
  test("the period label and the View Payments link share one row under the cards (Dec 8 2026)", () => {
    const row = src.match(/<div className="([^"]*)" data-testid="earnings-hub-footer">([\s\S]*?)\n      <\/div>/);
    expect(row).not.toBeNull();
    const cls = row![1].split(" ");
    for (const c of ["mt-3", "flex", "flex-wrap", "items-center", "justify-between", "gap-x-4", "gap-y-1"]) expect(cls).toContain(c);
    const body = row![2];
    // Both live inside that one row, label first; neither keeps a top margin or wrapper of its own.
    expect(body.indexOf('data-testid="earnings-hub-period"')).toBeGreaterThan(-1);
    expect(body.indexOf('data-testid="earnings-hub-history"')).toBeGreaterThan(body.indexOf('data-testid="earnings-hub-period"'));
    expect(body).not.toMatch(/mt-\d/);
    expect(body).not.toContain("justify-end");
    // With no period text the link is the only child and still sits on the right.
    expect(body).toMatch(/className="ml-auto inline-flex items-center/);
    expect(body).toContain("onClick={() => onHistory()}");
    expect(body).toMatch(/View Payments <ArrowRight/);
    expect(src).not.toContain("Transaction History <ArrowRight");
  });
  test("the Expenses card is white with the chart's own red as its top bar and number (Dec 8 2026: one palette for cards and bars)", () => {
    const card = src.match(/<KpiCard id="expenses"[^\n]*/)?.[0] ?? "";
    expect(card).toContain('tone="red"');
    expect(card).not.toContain("filled");
    expect(STATUS_CARD.red.bg).toBe(STATUS_COLORS.red);
    expect(STATUS_COLORS.red).toBe("#FF3B30");
  });
  test("legend is centered as a group, with each item centered", () => {
    expect(src).toMatch(/data-testid="earnings-hub-legend"/);
    expect(src).toContain("justify-center");
    expect(src).toContain("text-center");
  });
  test("legend follows the cards and the bar stack (Dec 9 2026): collected buckets, Expenses, Upcoming, Overdue", () => {
    const legend = src.slice(src.indexOf('data-testid="earnings-hub-legend"'), src.indexOf("<KpiRow"));
    const buckets = legend.indexOf("EARNINGS_BUCKETS.filter");
    const expenses = legend.indexOf("label={EXPENSES_SERIES.label}");
    const outlook = legend.indexOf("OUTLOOK_SERIES.map");
    expect(buckets).toBeGreaterThan(-1);
    expect(buckets).toBeLessThan(expenses);
    expect(expenses).toBeLessThan(outlook);
    expect(EARNINGS_BUCKETS.slice(0, 3).map((b) => b.label)).toEqual(["Rent", "Reservations", "Incidentals"]);
    expect(OUTLOOK_SERIES.map((o) => o.label)).toEqual(["Upcoming", "Overdue"]);
  });
  test("every Earnings (?) is short (Dolmar t1032u, Dec 9 2026): at most 2 short sentences, no figures, no parentheticals", async () => {
    const header = await import("../src/components/admin/accounting/EarningsHubHeader");
    const pnl = await import("../src/components/admin/OwnerPnlPanel");
    const reserve = await import("../src/lib/reserve-balance");
    const fleet = await import("../src/components/admin/accounting/FleetPerformancePanel");
    const texts = [
      ...EARNINGS_BUCKETS.map((b) => b.help), ...OUTLOOK_SERIES.map((o) => o.help), EXPENSES_SERIES.help, REFUNDS_HELP, CHART_NOTE,
      header.grossRevenueHelp("selected month", 60_446), header.actualNetHelp("selected month", 35_824, 1, { since: "2026-11-01", row: null }), header.PROJECTED_NET_HELP,
      pnl.actualNetHelp(null), pnl.fixedColumnHelp(null), pnl.projectedNetHelp(null, 100_000), pnl.COMPANY_COSTS_HELP, pnl.VEHICLE_COLUMN_HELP,
      reserve.RESERVE_COLUMN_HELP, reserve.reserveHelp("Nov 1, 2026"), fleet.WEEKLY_RATE_HELP,
    ];
    for (const text of texts) {
      expect(text.split(/\s+/).length, text).toBeLessThanOrEqual(12);
      expect((text.match(/[.!?](\s|$)/g) ?? []).length, text).toBeLessThanOrEqual(2);
      expect(text, text).not.toMatch(/\$|\(|\u2014|deposit|Stripe|GPS|tracker|insurance/i);
    }
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    for (const m of panel.matchAll(/help="([^"]+)"/g)) expect(m[1]!.split(/\s+/).length, m[1]).toBeLessThanOrEqual(12);
  });
  test("copy rules: no em dashes, Owner not Partner, no deposit wording", () => {
    const lib = readFileSync(new URL("../src/lib/earnings-hub.ts", import.meta.url), "utf8");
    for (const text of [src, lib]) {
      expect(text).not.toContain("\u2014");
      expect(text).not.toMatch(/Partner/);
    }
    for (const b of EARNINGS_BUCKETS) expect(b.help.toLowerCase()).not.toContain("deposit");
  });
});
