// Earnings chart: one positive stack from $0. Actual Net, Expenses, Upcoming, Overdue.
// Run: bun test scripts/earnings-chart-groups.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  MONTH_BAR_SEGMENTS,
  actualNetBarCents,
  chartBarBottomCents,
  chartBarTopCents,
  chartCollectedCents,
  chartOutlookCents,
  chartScale,
  chartTopSegment,
  earningsChartRows,
  expensesBarCents,
  formatAxis,
} from "../src/lib/earnings-hub";
import { STATUS_COLORS } from "../src/lib/status-colors";
import { EarningsChart, MonthTip } from "../src/components/admin/accounting/EarningsChart";
import { ZERO_PARTS, earningsMetrics } from "../src/lib/earnings-metrics";

const cents = (dollars: number) => Math.round(dollars * 100);

describe("Earnings chart groups", () => {
  test("Nov vs Dec 2026: Actual Net bars follow net, Expenses stack on top, axis stays at $0", () => {
    const months = [
      { month: "2026-11", label: "Nov", totalCents: cents(6550), buckets: { rent: cents(6225), reservation: cents(300), reimbursements: cents(25), other: 0 } },
      { month: "2026-12", label: "Dec", totalCents: cents(6397), buckets: { rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(250) } },
    ];
    const metricsByMonth = [
      earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(6550), companyCents: cents(3347) }),
      earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(6397), companyCents: cents(2431), upcomingCents: cents(4150) }),
    ];
    const rows = earningsChartRows({
      hub: { months },
      outlook: { upcomingByMonth: [0, cents(4150)], overdueByMonth: [0, 0] },
      metricsByMonth,
    });
    const nov = rows[0]!;
    const dec = rows[1]!;
    expect(nov.actualNetBar).toBe(actualNetBarCents(cents(6550), cents(3347)));
    expect(dec.actualNetBar).toBe(actualNetBarCents(cents(6397), cents(2431)));
    expect(nov.actualNetBar).toBe(cents(3203));
    expect(dec.actualNetBar).toBe(cents(3966));
    expect(dec.actualNetBar).toBeGreaterThan(nov.actualNetBar);
    expect(nov.expensesBar).toBe(cents(3347));
    expect(dec.expensesBar).toBe(cents(2431));
    expect(nov.expensesBar).toBeGreaterThan(dec.expensesBar);
    expect(nov.actualNetBar + nov.expensesBar).toBe(cents(6550));
    expect(dec.actualNetBar + dec.expensesBar).toBe(cents(6397));
    expect(chartCollectedCents(nov)).toBe(cents(6550));
    expect(chartCollectedCents(dec)).toBe(cents(6397));
    expect(chartOutlookCents(dec)).toBe(cents(4150));
    expect(chartBarTopCents(nov)).toBe(cents(6550));
    expect(chartBarTopCents(dec)).toBe(cents(6397) + cents(4150));
    expect(chartBarTopCents(dec)).toBe(cents(10547));
    expect(chartBarBottomCents(nov)).toBe(0);
    expect(chartBarBottomCents(dec)).toBe(0);
    expect(nov.expenses).toBeGreaterThanOrEqual(0);
    expect(dec.expenses).toBeGreaterThanOrEqual(0);
    expect(chartTopSegment(nov)).toBe("expensesBar");
    expect(chartTopSegment(dec)).toBe("upcoming");
  });

  test("loss month: Actual Net bar is $0 and Expenses keep the full cost above $0", () => {
    const collected = cents(1000);
    const expenses = cents(1800);
    const rows = earningsChartRows({
      hub: { months: [{ month: "2026-01", label: "Jan", totalCents: collected, buckets: { rent: collected, reservation: 0, reimbursements: 0, other: 0 } }] },
      outlook: { upcomingByMonth: [0], overdueByMonth: [0] },
      metricsByMonth: [earningsMetrics({ ...ZERO_PARTS, collectedCents: collected, companyCents: expenses })],
    });
    const jan = rows[0]!;
    expect(jan.tipActualNet).toBe(collected - expenses);
    expect(jan.actualNetBar).toBe(0);
    expect(jan.expensesBar).toBe(expenses);
    expect(jan.expensesBar).toBe(expensesBarCents(expenses));
    expect(chartBarTopCents(jan)).toBe(expenses);
    expect(chartBarBottomCents(jan)).toBe(0);
    expect(chartTopSegment(jan)).toBe("expensesBar");
  });

  test("the chart is one upward stack from $0: no negative Expenses, no signed axis", () => {
    const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(chart).not.toContain("stackOffset");
    expect(chart).toContain("stackId={MONTH_STACK}");
    expect(chart).toContain("MONTH_BAR_SEGMENTS.map");
    expect(chart).toContain("domain={[0, scale.maxCents]}");
    expect(chart).toContain("<ReferenceLine y={0}");
    expect(chart).not.toContain("expensesNeg");
    expect(chart).not.toContain("chartScaleSigned");
    expect(chart.match(/<Bar /g)!.length).toBe(1);
    expect(chart).not.toContain("COLLECTED_STACK");
    expect(chart).not.toContain("EXPENSES_STACK");
    const scale = chartScale(cents(10547));
    expect(scale.minCents).toBeUndefined();
    expect(scale.ticks[0]).toBe(0);
    expect(scale.ticks.every((tick) => tick >= 0)).toBe(true);
    expect(formatAxis(scale.ticks[0]!)).toBe("$0");
    const svg = renderToStaticMarkup(
      <EarningsChart
        fixedSize={{ width: 800, height: 300 }}
        outlook={{ upcomingByMonth: [0, cents(4150)], overdueByMonth: [0, 0] }}
        expensesByMonth={[cents(3347), cents(2431)]}
        hub={{ months: [
          { month: "2026-11", label: "Nov", totalCents: cents(6550), buckets: { rent: cents(6225), reservation: cents(300), reimbursements: cents(25), other: 0 } },
          { month: "2026-12", label: "Dec", totalCents: cents(6397), buckets: { rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(250) } },
        ] } as never}
      />,
    );
    expect(svg).toContain('data-stack="up"');
    expect(svg).toContain('data-axis-min="0"');
    expect(svg).not.toContain("-$");
    const segments = [...svg.matchAll(/<(?:path|rect)\b[^>]*>/g)].map((m) => m[0]).filter((tag) => /fill="#/.test(tag));
    expect(segments.length).toBeGreaterThan(0);
    expect(svg).toContain(`fill="${STATUS_COLORS.green}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.red}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.yellow}"`);
    const greens = [...svg.matchAll(/<rect\b[^>]*fill="#4CD964"[^>]*>/g)].map((m) => Number(/height="([\d.]+)"/.exec(m[0])?.[1] ?? 0));
    expect(greens).toHaveLength(2);
    expect(greens[1]!).toBeGreaterThan(greens[0]!);
  });

  test("legend, bars and tooltip share the same series colors", () => {
    expect(MONTH_BAR_SEGMENTS.map((s) => s.id)).toEqual(["actualNetBar", "expensesBar", "upcoming", "overdue"]);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "actualNetBar")!.color).toBe(STATUS_COLORS.green);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "expensesBar")!.color).toBe(STATUS_COLORS.red);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "upcoming")!.color).toBe(STATUS_COLORS.yellow);
    expect(MONTH_BAR_SEGMENTS.find((s) => s.id === "overdue")!.color).toBe(STATUS_COLORS.orange);
    const row = { label: "Dec", month: "2026-12", total: cents(6397), rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(250), upcoming: cents(4150), overdue: 0, expenses: cents(2431) };
    const tip = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} currentMonth="2026-12" />);
    expect(tip).toContain(`background:${STATUS_COLORS.green}`);
    expect(tip).toContain(`background:${STATUS_COLORS.red}`);
    expect(tip).toContain(`background:${STATUS_COLORS.yellow}`);
    expect(tip).not.toContain(`background:${STATUS_COLORS.blue}`);
    expect(tip).not.toContain(`data-swatch="rent"`);
    expect(tip).not.toContain(`data-swatch="reimbursements"`);
    const svg = renderToStaticMarkup(
      <EarningsChart
        fixedSize={{ width: 800, height: 300 }}
        outlook={{ upcomingByMonth: [cents(4150)], overdueByMonth: [0] }}
        expensesByMonth={[cents(2431)]}
        hub={{ months: [{ month: "2026-12", label: "Dec", totalCents: cents(6397), buckets: { rent: cents(5372), reservation: cents(100), reimbursements: cents(675), other: cents(250) } }] } as never}
      />,
    );
    expect(svg).toContain(`fill="${STATUS_COLORS.green}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.red}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.yellow}"`);
  });

  test("Week mode uses the same positive stack", () => {
    const rows = earningsChartRows({
      hub: { months: [
        { month: "2026-12-06", label: "Dec 6", totalCents: cents(1200), buckets: { rent: cents(1200), reservation: 0, reimbursements: 0, other: 0 } },
        { month: "2026-12-13", label: "Dec 13", totalCents: cents(900), buckets: { rent: cents(900), reservation: 0, reimbursements: 0, other: 0 } },
      ] },
      outlook: { upcomingByMonth: [0, cents(400)], overdueByMonth: [0, 0] },
      metricsByMonth: [
        earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(1200), companyCents: cents(500) }),
        earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(900), companyCents: cents(300), upcomingCents: cents(400) }),
      ],
    });
    expect(rows[0]!.actualNetBar).toBe(cents(700));
    expect(rows[0]!.expensesBar).toBe(cents(500));
    expect(rows[1]!.actualNetBar + rows[1]!.expensesBar).toBe(cents(900));
    expect(chartBarTopCents(rows[1]!)).toBe(cents(1300));
    const svg = renderToStaticMarkup(
      <EarningsChart
        fixedSize={{ width: 800, height: 300 }}
        outlook={{ upcomingByMonth: [0, cents(400)], overdueByMonth: [0, 0] }}
        metricsByMonth={[
          earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(1200), companyCents: cents(500) }),
          earningsMetrics({ ...ZERO_PARTS, collectedCents: cents(900), companyCents: cents(300), upcomingCents: cents(400) }),
        ]}
        hub={{ months: [
          { month: "2026-12-06", label: "Dec 6", totalCents: cents(1200), buckets: { rent: cents(1200), reservation: 0, reimbursements: 0, other: 0 } },
          { month: "2026-12-13", label: "Dec 13", totalCents: cents(900), buckets: { rent: cents(900), reservation: 0, reimbursements: 0, other: 0 } },
        ] } as never}
      />,
    );
    expect(svg).toContain('data-axis-min="0"');
    expect(svg).toContain("Dec 6");
    expect(svg).toContain("Dec 13");
    expect(svg).toContain(`fill="${STATUS_COLORS.green}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.red}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.yellow}"`);
  });
});
