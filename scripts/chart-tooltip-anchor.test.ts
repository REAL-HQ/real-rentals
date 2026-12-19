// Earnings monthly chart: the hover tooltip sits beside the hovered bar and never animates
// (Dolmar, Dec 8 2026). Run: bun test scripts/chart-tooltip-anchor.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { barTooltipAnchor } from "../src/lib/chart-tooltip-anchor";

// A 960 x 300 chart: 44 px Y axis, 4 px right margin, 8 px top, 30 px X axis. 12 months, 76 px each.
const base = { chartWidth: 960, chartHeight: 300, plotLeft: 44, plotRight: 4, plotTop: 8, plotBottom: 30, categories: 12, categoryGap: 0.28, maxBarSize: 56, axisMin: -100_000, axisMax: 400_000, tipWidth: 220, tipHeight: 200 };
const centre = (index: number) => 44 + 76 * index + 38;

describe("bar tooltip anchor", () => {
  test("to the right of the bar, level with its top", () => {
    const a = barTooltipAnchor({ ...base, centerX: centre(2), topValue: 200_000 });
    expect(a.side).toBe("right");
    expect(a.barWidth).toBeCloseTo(33.44, 2);
    // Right edge of the bar plus the 8 px gap.
    expect(a.x).toBe(Math.round(centre(2) + 33.44 / 2 + 8));
    // $2,000 on a -$1,000 to $4,000 axis: 40% down a 262 px plot that starts at 8.
    expect(a.barTop).toBeCloseTo(8 + 0.4 * 262, 5);
    expect(a.y).toBe(100);
  });

  test("to the left when the right has no room: x is the bar's left edge less the gap", () => {
    const a = barTooltipAnchor({ ...base, centerX: centre(11), topValue: 200_000 });
    expect(a.side).toBe("left");
    expect(a.x).toBe(Math.round(centre(11) - 33.44 / 2 - 8));
    // The last month that still fits on the right stays on the right.
    expect(barTooltipAnchor({ ...base, centerX: centre(8), topValue: 0 }).side).toBe("right");
    expect(barTooltipAnchor({ ...base, centerX: centre(9), topValue: 0 }).side).toBe("left");
  });

  test("it depends on the bar, never the pointer: the same month gives the same place", () => {
    const one = barTooltipAnchor({ ...base, centerX: centre(5), topValue: 123_400 });
    expect(barTooltipAnchor({ ...base, centerX: centre(5), topValue: 123_400 })).toEqual(one);
    expect(barTooltipAnchor({ ...base, centerX: centre(6), topValue: 123_400 }).x - one.x).toBe(76);
  });

  test("a tooltip taller than the space under the bar sits as high as it can, never above the chart", () => {
    expect(barTooltipAnchor({ ...base, centerX: centre(1), topValue: 0, tipHeight: 200 }).y).toBe(100);
    expect(barTooltipAnchor({ ...base, centerX: centre(1), topValue: 0, tipHeight: 380 }).y).toBe(0);
    // It may hang below the chart by the allowance to stay level with a short bar.
    expect(barTooltipAnchor({ ...base, centerX: centre(1), topValue: 200_000, tipHeight: 325, overflowBelow: 150 }).y).toBe(113);
    expect(barTooltipAnchor({ ...base, centerX: centre(1), topValue: 0, tipHeight: 325, overflowBelow: 150 }).y).toBe(125);
    expect(barTooltipAnchor({ ...base, centerX: centre(1), topValue: 900_000 }).y).toBe(8);
  });
});

describe("the chart: no fly-in", () => {
  const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
  const tooltip = chart.slice(chart.indexOf("<ChartTooltip"), chart.indexOf("One stack, upward from $0"));
  test("animation off, no transition, placed by the bar", () => {
    expect(tooltip).toContain("isAnimationActive={false}");
    expect(tooltip).toContain("animationDuration={0}");
    expect(tooltip).toContain('transition: "none"');
    expect(tooltip).toContain("position: { x: anchor.x, y: anchor.y }");
    expect(chart).toContain("barTooltipAnchor({");
    // Re-anchored only when the hovered month changes, so it never follows the cursor.
    expect(chart).toContain("if (anchor?.index === index) return;");
    expect(chart).not.toMatch(/transition-|animate-/);
  });
});
