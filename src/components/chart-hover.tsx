import { monthHasData } from "@/lib/chart-month";

/** Series on the admin Earnings stacked bars, including money not collected yet. */
export const EARNINGS_MONTH_SERIES = ["actualNetBar", "expensesBar", "expenses", "rent", "reservation", "reimbursements", "other", "upcoming", "overdue"] as const;

/** The owner Earnings bar is rent share only. */
export const OWNER_EARNINGS_MONTH_SERIES = ["shareCents"] as const;

/** Same solid gray the earnings charts used for the category hover band. */
export const CHART_HOVER_BAND = "#F3F3F5";

type TipItem = { payload?: object; dataKey?: unknown; value?: unknown };

/** True when the tooltip payload's month has any non-zero series. */
export function payloadMonthHasData(payload: readonly TipItem[] | undefined, series: readonly string[]): boolean {
  const row = payload?.[0]?.payload;
  if (row) return monthHasData(row, series);
  if (!payload?.length) return false;
  const built: Record<string, unknown> = {};
  for (const item of payload) {
    if (item.dataKey != null) built[String(item.dataKey)] = item.value;
  }
  return monthHasData(built, series);
}

type BandProps = {
  series: readonly string[];
  payload?: readonly TipItem[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

/**
 * Category hover band behind a bar. Recharts draws this for every month the
 * pointer is over, including months whose bars are all zero. Those months
 * render nothing here, so the gray band stays off.
 */
export function HoverBand({ series, payload, x, y, width, height }: BandProps) {
  if (!payloadMonthHasData(payload, series)) return null;
  if (x == null || y == null || width == null || height == null || width <= 0 || height <= 0) return null;
  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      fill={CHART_HOVER_BAND}
      stroke="none"
      pointerEvents="none"
      className="recharts-tooltip-cursor"
    />
  );
}
