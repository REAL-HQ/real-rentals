import { STATUS_COLORS } from "@/lib/status-colors";

/**
 * The thin colored line along the top edge of an Earnings summary card. Earnings > Overview's cards
 * started it; every Earnings tab uses this same bar (Dolmar t1164u, Dec 15 2026).
 * Green: revenue and profit. Red: expenses (and a loss). Yellow: upcoming or remaining. Orange: overdue.
 * Neutral: nothing above fits. The card must be `relative overflow-hidden` with rounded corners.
 */
export type KpiBarTone = "green" | "red" | "yellow" | "orange" | "neutral";

export const KPI_BAR_COLOR: Record<KpiBarTone, string> = {
  green: STATUS_COLORS.green,
  red: STATUS_COLORS.red,
  yellow: STATUS_COLORS.yellow,
  orange: STATUS_COLORS.orange,
  neutral: STATUS_COLORS.grayLight,
};

/** Classes a card needs so the bar sits flush inside its rounded top edge. */
export const KPI_BAR_HOST_CLASS = "relative overflow-hidden";

export function KpiTopBar({ tone }: { tone: KpiBarTone }) {
  return <span aria-hidden="true" data-kpi-bar="true" data-kpi-bar-tone={tone} className="absolute inset-x-0 top-0 h-1" style={{ background: KPI_BAR_COLOR[tone] }} />;
}
