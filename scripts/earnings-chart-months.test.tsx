// Earnings chart: Jan through the selected month only, unless All Months is selected (Dolmar, Jan 1 2027).
// Run: bun test scripts/earnings-chart-months.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MONTH_LABELS, earningsChartMonths, earningsChartVisibleRows } from "../src/lib/earnings-hub";
import { EarningsChart } from "../src/components/admin/accounting/EarningsChart";

const months = (year: number) => earningsChartMonths([year]).map((key) => ({ key }));
const labels = (rows: readonly { key: string }[]) => rows.map((r) => MONTH_LABELS[Number(r.key.slice(5, 7)) - 1]);

describe("Earnings chart month range", () => {
  test("2027: Jan shows Jan, Feb shows Jan and Feb, Jun shows Jan through Jun", () => {
    expect(labels(earningsChartVisibleRows(months(2027), "2027-01"))).toEqual(["Jan"]);
    expect(labels(earningsChartVisibleRows(months(2027), "2027-02"))).toEqual(["Jan", "Feb"]);
    expect(labels(earningsChartVisibleRows(months(2027), "2027-06"))).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
  });

  test("All Months 2027 shows all 12 months", () => {
    expect(earningsChartVisibleRows(months(2027), null)).toHaveLength(12);
    expect(labels(earningsChartVisibleRows(months(2027), null)).at(-1)).toBe("Dec");
  });

  test("past year 2026: Dec shows Jan through Dec, Jun shows Jan through Jun", () => {
    expect(earningsChartVisibleRows(months(2026), "2026-12")).toHaveLength(12);
    expect(labels(earningsChartVisibleRows(months(2026), "2026-06"))).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
  });

  test("All Years (no month selected) keeps every month of every year", () => {
    const rows = [...months(2025), ...months(2026), ...months(2027)];
    expect(earningsChartVisibleRows(rows, null)).toHaveLength(36);
  });

  test("Week view: weeks after the selected week are not drawn; the current week keeps the chart as it was", () => {
    const weeks = ["2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"].map((key) => ({ key }));
    expect(earningsChartVisibleRows(weeks, "2026-12-27")).toHaveLength(12);
    expect(earningsChartVisibleRows(weeks, "2026-11-15").map((r) => r.key)).toEqual(["2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15"]);
  });
});

function hubFor(year: number) {
  return { months: earningsChartMonths([year]).map((month) => ({ month, label: MONTH_LABELS[Number(month.slice(5, 7)) - 1], totalCents: 50000, buckets: { rent: 50000, reservation: 0, reimbursements: 0, other: 0 } })) } as never;
}
const ticks = (svg: string) => [...svg.matchAll(/>(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)</g)].map((m) => m[1]);

describe("Earnings chart render", () => {
  test("Jan 2027 selected draws one bar column, labeled Jan, with the selected column marked", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2027)} outlook={null} selectedMonth="2027-01" currentMonth="2027-01" />);
    expect(ticks(svg)).toEqual(["Jan"]);
    expect(svg).toContain('data-selected-month="2027-01"');
  });

  test("Feb 2027 selected draws Jan and Feb", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2027)} outlook={null} selectedMonth="2027-02" currentMonth="2027-01" />);
    expect(ticks(svg)).toEqual(["Jan", "Feb"]);
    expect(svg).toContain('data-selected-month="2027-02"');
  });

  test("All Months 2027 draws Jan through Dec", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2027)} outlook={null} selectedMonth={null} currentMonth="2027-01" />);
    expect(ticks(svg)).toHaveLength(12);
  });

  test("Dec 2026 selected draws Jan through Dec", () => {
    const svg = renderToStaticMarkup(<EarningsChart fixedSize={{ width: 1200, height: 300 }} hub={hubFor(2026)} outlook={null} selectedMonth="2026-12" currentMonth="2027-01" />);
    expect(ticks(svg)).toHaveLength(12);
  });

  test("bars stay capped at 40px wide", () => {
    const src = require("node:fs").readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(src).toContain("const MAX_BAR_SIZE = 40;");
    expect(src).toContain("maxBarSize={MAX_BAR_SIZE}");
  });
});
