import { dueBadge, etDateISO, overdueLabel } from "@/lib/active-rentals";
import { DANGER_BADGE } from "@/lib/badge-tone";
import { STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";


/**
 * Status column on Active Rentals. Overdue keeps the deliberate DANGER_BADGE.
 * Due today is a flat yellow pill. A future due date stays the green Current pill.
 */
const GREEN = { backgroundColor: STATUS_TINT.green, color: STATUS_TEXT.green };

export function OverdueStatus({
  days,
  due = null,
  today,
}: {
  days: number | null;
  due?: string | null;
  today?: string;
}) {
  const state = dueBadge(days, due, today ?? etDateISO());
  if (state === "none") {
    return <span className="text-muted-foreground">{overdueLabel(days)}</span>;
  }
  if (state === "overdue") {
    return (
      <span
        data-testid="overdue-pill"
        className={`inline-flex items-center rounded-full ${DANGER_BADGE} px-2 py-0.5 text-[11px] font-semibold`}
      >
        {overdueLabel(days)}
      </span>
    );
  }
  if (state === "due") {
    return (
      <span
        data-testid="overdue-due-pill"
        className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
        style={{ backgroundColor: STATUS_TINT.yellow, color: STATUS_TEXT.yellow }}
      >
        Due Today
      </span>
    );
  }
  return (
    <span
      data-testid="overdue-current-pill"
      className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={GREEN}
    >
      Current
    </span>
  );
}
