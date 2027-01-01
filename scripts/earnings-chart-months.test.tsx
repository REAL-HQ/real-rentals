// Earnings chart: bars only for Jan through the selected month, unless All Months is selected; every month
// slot stays on the axis so each bar sits in its own month's column (Dolmar, Jan 1 2027).
// Run: bun test scripts/earnings-chart-months.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MONTH_LABELS, earningsChartMonths, earningsChartVisibleRows } from "../src/lib/earnings-hub";
import { EarningsChart, MonthTip } from "../src/components/admin/accounting/EarningsChart";

type Row = { key: string; actualNetBar: number; expensesBar: number; upcoming: number };
const months = (year: number): Row[] => earningsChartMonths([year]).map((key) => ({ key, actualNetBar: 100, expensesBar: 50, upcoming: 25 }));
const labels = (rows: readonly { key: string }[]) => rows.map((r) => MONTH_LABELS[Number(r.key.slice(5, 7)) - 1]);
const withBar = (rows: readonly Row[]) => labels(rows.filter((r) => r.actualNetBar || r.expensesBar || r.upcoming));
const ALL = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

describe("Earnings chart month range", () => {
  test("2027: Jan draws Jan, Feb draws Jan and Feb, Jun draws Jan through Jun; all 12 slots stay", () => {
    for (const [sel, drawn] of [["2027-01", ["Jan"]], ["2027-02", ["Jan", "Feb"]], ["2027-06", ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]]] as const) {
      const rows = earningsChartVisibleRows(months(2027), sel);
      expect(labels(rows)).toEqual(ALL);
      expect(withBar(rows)).toEqual([...drawn]);
    }
  });

  test("All Months 2027 draws all 12 months", () => {
    const rows = earningsChartVisibleRows(months(2027), null);
    expect(rows).toHaveLength(12);
    expect(withBar(rows)).toEqual(ALL);
  });

  test("past year 2026: Dec draws Jan through Dec, Jun draws Jan through Jun in the first six columns", () => {
    expect(withBar(earningsChartVisibleRows(months(2026), "2026-12"))).toEqual(ALL);
    const jun = earningsChartVisibleRows(months(2026), "2026-06");
    expect(labels(jun)).toEqual(ALL);
    expect(withBar(jun)).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
  });

  test("All Years (no month selected) keeps every month of every year", () => {
    const rows = [...months(2025), ...months(2026), ...months(2027)];
    expect(earningsChartVisibleRows(rows, null)).toEqual(rows);
  });

  test("Week view: weeks after the selected week keep their slot but draw no bar; the current week is unchanged", () => {
    const keys = ["2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"];
    const weeks = keys.map((key) => ({ key, actualNetBar: 100, expensesBar: 0, upcoming: 0 }));
    expect(earningsChartVisibleRows(weeks, "2026-12-27")).toEqual(weeks);
    const older = earningsChartVisibleRows(weeks, "2026-11-15");
    expect(older.map((r) => r.key)).toEqual(keys);
    expect(older.filter((r) => r.actualNetBar).map((r) => r.key)).toEqual(keys.slice(0, 6));
  });
});

function hubFor(year: number) {
  return { months: earningsChartMonths([year]).map((month) => ({ month, label: MONTH_LABELS[Number(month.slice(5, 7)) - 1], totalCents: 50000, buckets: { rent: 50000, reservation: 0, reimbursements: 0, other: 0 } })) } as never;
}
const ticks = (svg: string) => [...svg.matchAll(/>(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)</g)].map((m) => m[1]);
/** Bar segments drawn (each stacked piece is a path or rect with a fill color). */
const segments = (svg: string) => [...svg.matchAll(/<(?:path|rect)\b[^>]*>/g)].map((m) => m[0]).filter((tag) => /fill="#/.test(tag) && !/fill="#F3F3F5"/i.test(tag)).length;

describe("Earnings chart render", () => {
  test("Jan 2027 selected keeps all 12 month labels, draws only the Jan bar, marks the Jan column", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2027)} outlook={null} selectedMonth="2027-01" currentMonth="2027-01" />);
    expect(ticks(svg)).toEqual(ALL);
    expect(segments(svg)).toBe(1);
    expect(svg).toContain('data-selected-month="2027-01"');
  });

  test("Feb 2027 selected keeps all 12 labels and draws Jan and Feb", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2027)} outlook={null} selectedMonth="2027-02" currentMonth="2027-01" />);
    expect(ticks(svg)).toEqual(ALL);
    expect(segments(svg)).toBe(2);
    expect(svg).toContain('data-selected-month="2027-02"');
  });

  test("All Months 2027 draws all 12 bars", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2027)} outlook={null} selectedMonth={null} currentMonth="2027-01" />);
    expect(ticks(svg)).toEqual(ALL);
    expect(segments(svg)).toBe(12);
  });

  test("Dec 2026 selected draws all 12 bars", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2026)} outlook={null} selectedMonth="2026-12" currentMonth="2027-01" />);
    expect(segments(svg)).toBe(12);
  });

  test("an emptied future slot shows no tooltip", () => {
    const [jan, feb] = earningsChartVisibleRows(
      earningsChartMonths([2027]).map((key) => ({ key, label: key, month: key, total: 50000, rent: 50000, reservation: 0, reimbursements: 0, other: 0, expenses: 0, actualNetBar: 50000, expensesBar: 0, upcoming: 0, overdue: 0, tipRevenue: 50000, tipExpenses: 0, tipActualNet: 50000, tipProjectedRevenue: 50000, tipProjectedExpenses: 0, tipProjectedNet: 50000 })),
      "2027-01",
    );
    expect(renderToStaticMarkup(<MonthTip active payload={[{ payload: jan as never }]} />)).toContain("earnings-hub-tip");
    expect(renderToStaticMarkup(<MonthTip active payload={[{ payload: feb as never }]} />)).toBe("");
  });

  test("bars stay capped at 40px wide", () => {
    const src = require("node:fs").readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(src).toContain("const MAX_BAR_SIZE = 40;");
    expect(src).toContain("maxBarSize={MAX_BAR_SIZE}");
  });
});
