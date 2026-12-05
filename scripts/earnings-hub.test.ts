/**
 * Earnings hub header money math (Dolmar t980u, Dec 4 2026). The shared
 * helper the admin Earnings header uses now and the owner portal reuses later.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  EARNINGS_BUCKETS,
  buildEarningsHub,
  chartScale,
  earningsBucket,
  earningsHistorySearch,
  earningsYearOptions,
  earningsYearWindow,
  formatAxis,
  formatEarnings,
  formatEarningsDate,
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
    expect(rent).toMatchObject({ label: "Rent", color: "#16A34A" });
    expect(res).toMatchObject({ label: "Reservations", color: "#FACC15" });
    expect(inc).toMatchObject({ label: "Incidentals", color: "#D03020", help: "Tolls, violations, damage, fuel and fees billed back to renters." });
    expect(new Set([rent.color, res.color, inc.color]).size).toBe(3);
    expect(res.help).toContain("Reservations");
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
    expect(panel).toMatch(/state\.view === "overview" && source === "owner_pnl" && tierAllows\(tier, "owner"\) && \(\s*<EarningsHubHeader/);
  });
  test("uses the shared helper and white dropdowns, no native select", () => {
    expect(src).toContain("buildEarningsHub");
    expect(src).toContain("VehicleCombobox");
    expect(src).toContain("SearchableSelect");
    expect(src).not.toMatch(/<select\b/);
  });
  test("legend is centered as a group, with each item centered", () => {
    expect(src).toMatch(/data-testid="earnings-hub-legend"/);
    expect(src).toContain("justify-center");
    expect(src).toContain("text-center");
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
