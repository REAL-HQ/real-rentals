import type { LucideIcon } from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

/** Full-color pastel KPI fills from Payments PR #824. No gradients, no top accent stripe. */
export type KpiCardTone = "green" | "yellow" | "red" | "blue" | "neutral";

export const KPI_CARD_TONES: Record<KpiCardTone, { bg: string; border: string; title: string; value: string; iconBg: string }> = {
  green: { bg: "#DCFCE7", border: "#86EFAC", title: "#166534", value: "#15803D", iconBg: "#BBF7D0" },
  yellow: { bg: "#FEF9C3", border: "#FDE047", title: "#854D0E", value: "#A16207", iconBg: "#FEF08A" },
  red: { bg: "#FEE2E2", border: "#FCA5A5", title: "#991B1B", value: "#DC2626", iconBg: "#FECACA" },
  blue: { bg: "#EFF6FF", border: "#BFDBFE", title: "#1E40AF", value: "#1D4ED8", iconBg: "#DBEAFE" },
  neutral: { bg: "#FFFFFF", border: "#E5E7EB", title: "#111827", value: "#111827", iconBg: "#F3F4F6" },
};

export const KPI_CARD_VALUE_CLASS = "mt-1.5 text-2xl font-bold tabular-nums tracking-tight whitespace-nowrap sm:text-[26px]";
/** Shared shell: 20px padding on every side so titles and 28px icons sit clear of the rounded edge. Flex column + justify-start keeps title and value on the same vertical offset whether or not a card has subtext. Grid-stretched buttons otherwise center their content. */
export const KPI_CARD_SHELL_CLASS = "min-w-0 rounded-xl border p-5 text-left flex flex-col items-stretch justify-start";
/** Title row height matches the 28px icon, so every card in a row shares one baseline. */
export const KPI_CARD_TITLE_ROW_CLASS = "flex h-7 items-center justify-between gap-2";

/**
 * Shared admin KPI / summary metric card. Title and icon share the first row,
 * the primary figure sits directly underneath, and optional subtext is last.
 */
export function KpiCard({
  title,
  value,
  hint,
  icon: Icon,
  tone,
  testId,
  valueTestId,
  iconTestId,
  titleExtra,
  actions,
  footer,
  detail,
  loading = false,
  onClick,
  active = false,
  className = "",
  titleAttr,
  valueNode,
  titleColor,
  iconColor,
}: {
  title: ReactNode;
  value?: ReactNode;
  hint?: ReactNode;
  icon: LucideIcon;
  tone: KpiCardTone;
  testId?: string;
  valueTestId?: string;
  iconTestId?: string;
  titleExtra?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  detail?: ReactNode;
  loading?: boolean;
  onClick?: () => void;
  active?: boolean;
  className?: string;
  titleAttr?: string;
  valueNode?: ReactNode;
  /** Optional label color. Performance uses gray labels on white cards. */
  titleColor?: string;
  /** Optional icon color. Performance uses gray Lucide icons on white cards. */
  iconColor?: string;
}) {
  const palette = KPI_CARD_TONES[tone];
  const labelColor = titleColor ?? palette.title;
  const glyphColor = iconColor ?? palette.value;
  const style: CSSProperties = {
    backgroundColor: palette.bg,
    borderColor: active ? palette.value : palette.border,
  };
  const body = (
    <>
      <div className={KPI_CARD_TITLE_ROW_CLASS}>
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold" style={{ color: labelColor }}>
          <span className="min-w-0">{title}</span>
          {titleExtra}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          <span
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: palette.iconBg, color: glyphColor }}
            data-testid={iconTestId}
            aria-hidden="true"
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
      {loading ? (
        <div className="mt-1.5 h-7 w-28 animate-pulse rounded-md" style={{ backgroundColor: palette.iconBg }} aria-busy="true" />
      ) : valueNode ?? (
        <div className={KPI_CARD_VALUE_CLASS} style={{ color: palette.value }} data-testid={valueTestId} title={typeof value === "string" ? value : undefined}>
          {value}
        </div>
      )}
      {detail}
      {hint ? <div className="mt-1 truncate text-xs" style={{ color: labelColor }}>{hint}</div> : null}
      {footer}
    </>
  );
  const cls = `${KPI_CARD_SHELL_CLASS} ${onClick ? "cursor-pointer" : ""} ${className}`.trim();
  if (!onClick) {
    return (
      <div className={cls} style={style} data-testid={testId} data-tone={tone} title={titleAttr}>
        {body}
      </div>
    );
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick();
    }
  };
  return (
    <button type="button" onClick={onClick} onKeyDown={onKeyDown} aria-pressed={active} className={cls} style={style} data-testid={testId} data-tone={tone} title={titleAttr}>
      {body}
    </button>
  );
}
