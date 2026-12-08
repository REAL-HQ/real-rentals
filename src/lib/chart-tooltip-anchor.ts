/**
 * Where a bar chart's hover tooltip goes (Dolmar, Dec 8 2026): beside the hovered bar, not under
 * the cursor, with no movement. To the bar's right, or to its left when the right has no room;
 * level with the top of the bar, raised only as far as needed so a tall tooltip does not run
 * more than `overflowBelow` past the bottom of the chart. Pure.
 */
export type BarTipInput = {
  /** Centre of the hovered category, px from the chart's left edge. */
  centerX: number;
  /** Index of the hovered category and how many there are. */
  chartWidth: number;
  chartHeight: number;
  /** The plot area: space taken by the Y axis and margins on each side, and the X axis below. */
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  categories: number;
  /** Share of a category Recharts leaves empty on EACH side of the bar (0.28 for barCategoryGap="28%") and the widest a bar may be. */
  categoryGap: number;
  maxBarSize: number;
  /** The value at the top of the hovered bar, and the axis range. Same unit. */
  topValue: number;
  axisMin: number;
  axisMax: number;
  tipWidth: number;
  tipHeight: number;
  /** Space between the bar and the tooltip. */
  gap?: number;
  /** How far past the bottom of the chart a tall tooltip may reach. */
  overflowBelow?: number;
};

export type BarTipAnchor = {
  side: "right" | "left";
  /** Left edge of a right-side tooltip, or the RIGHT edge of a left-side one. */
  x: number;
  y: number;
  barWidth: number;
  barTop: number;
};

export function barTooltipAnchor(input: BarTipInput): BarTipAnchor {
  const gap = input.gap ?? 8;
  const plotWidth = Math.max(0, input.chartWidth - input.plotLeft - input.plotRight);
  const plotHeight = Math.max(0, input.chartHeight - input.plotTop - input.plotBottom);
  const band = input.categories > 0 ? plotWidth / input.categories : 0;
  const barWidth = Math.max(0, Math.min(input.maxBarSize, band * (1 - 2 * input.categoryGap)));
  const range = input.axisMax - input.axisMin;
  const clamped = Math.min(input.axisMax, Math.max(input.axisMin, input.topValue));
  const barTop = input.plotTop + (range > 0 ? ((input.axisMax - clamped) / range) * plotHeight : plotHeight);
  const right = input.centerX + barWidth / 2 + gap;
  const side = right + input.tipWidth <= input.chartWidth ? "right" : "left";
  const x = side === "right" ? right : input.centerX - barWidth / 2 - gap;
  const y = Math.max(0, Math.min(barTop, input.chartHeight + (input.overflowBelow ?? 0) - input.tipHeight));
  return { side, x: Math.round(x), y: Math.round(y), barWidth, barTop };
}
