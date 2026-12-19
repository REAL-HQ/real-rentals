// Earnings chart: Collected height is collected revenue; Expenses never inflate it.
// Run: bun test scripts/earnings-chart-groups.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COLLECTED_BAR_SEGMENTS,
  MONTH_BAR_SEGMENTS,
  chartBarTopCents,
  chartCollectedCents,
  chartOutlookCents,
  earningsChartRows,
} from "../src/lib/earnings-hub";
import { STATUS_COLORS } from "../src/lib/status-colors";
import { EarningsChart, MonthTip } from "../src/components/admin/accounting/EarningsChart";
import { ZERO_PARTS, earningsMetrics } from "../src/lib/earnings-metrics";

const cents = (dollars: number) => Math.round(dollars * 100);

describe("Earnings chart groups", () => {
  test("Nov vs Dec 2026 screenshot figures: Collected bar follows collected, not expenses", () => {
    const months = [
      { month: "2026-11", label: "Nov", totalCents: cents(6550), buckets: { rent: cents(6225), reservation: cents(300), reimbursements: cents(25), other: 0 } },
      { month: "2026-12", label: "Dec", totalCents: cents(6347), buckets: { rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(200) } },
    ];
    const metricsByMonth = [
      earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(6550), companyCents: cents(3347) }),
      earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(6347), companyCents: cents(2429), upcomingCents: cents(4150), overdueCents: cents(50) }),
    ];
    const rows = earningsChartRows({
      hub: { months },
      outlook: { upcomingByMonth: [0, cents(4150)], overdueByMonth: [0, cents(50)] },
      metricsByMonth,
    });
    const nov = rows[0]!;
    const dec = rows[1]!;
    expect(chartCollectedCents(nov)).toBe(cents(6550));
    expect(chartCollectedCents(dec)).toBe(cents(6347));
    expect(chartCollectedCents(nov)).toBeGreaterThan(chartCollectedCents(dec));
    // Old stacked height would have made November taller because of expenses; grouped Collected does not.
    expect(chartCollectedCents(nov) + nov.expenses).toBeGreaterThan(chartCollectedCents(dec) + dec.expenses);
    expect(chartBarTopCents(nov)).toBe(cents(6550));
    expect(chartOutlookCents(dec)).toBe(cents(4200));
    expect(chartBarTopCents(dec)).toBe(Math.max(cents(6347), cents(2429), cents(4200)));
  });

  test("legend, bars and tooltip share the same series colors", () => {
    expect(COLLECTED_BAR_SEGMENTS.map((s) => s.color)).toEqual([STATUS_COLORS.green, STATUS_COLORS.gray, STATUS_COLORS.blue, STATUS_COLORS.grayLight]);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "expenses")!.color).toBe(STATUS_COLORS.red);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "upcoming")!.color).toBe(STATUS_COLORS.yellow);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "overdue")!.color).toBe(STATUS_COLORS.orange);
    const row = { label: "Dec", month: "2026-12", total: cents(6347), rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(200), upcoming: cents(4150), overdue: cents(50), expenses: cents(2429) };
    const tip = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} currentMonth="2026-12" />);
    expect(tip).toContain(`background:${STATUS_COLORS.green}`);
    expect(tip).toContain(`background:${STATUS_COLORS.blue}`);
    expect(tip).toContain(`background:${STATUS_COLORS.red}`);
    expect(tip).toContain(`background:${STATUS_COLORS.yellow}`);
    const svg = renderToStaticMarkup(
      <EarningsChart
        fixedSize={{ width: 800, height: 300 }}
        outlook={{ upcomingByMonth: [cents(4150)], overdueByMonth: [cents(50)] }}
        expensesByMonth={[cents(2429)]}
        hub={{ months: [{ month: "2026-12", label: "Dec", totalCents: cents(6347), buckets: { rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(200) } }] } as never}
      />,
    );
    expect(svg).toContain(`fill="${STATUS_COLORS.green}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.red}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.yellow}"`);
    expect(svg).toContain('name="Expenses"');
    expect(svg).toContain('name="Rent"');
  });
});
