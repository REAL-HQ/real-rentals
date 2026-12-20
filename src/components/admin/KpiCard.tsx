import type { LucideIcon } from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

/** White KPI cards. Color lives only on the icon badge. No pastel fills, no gradients, no top stripe. */
export type KpiCardTone = "green" | "yellow" | "red" | "blue" | "neutral";

export const KPI_CARD_SURFACE = {
  bg: "#FFFFFF",
  border: "#E5E7EB",
  title: "#374151",
  value: "#111827",
  hint: "#6B7280",
} as const;

export const KPI_CARD_TONES: Record<KpiCardTone, { bg: string; border: string; title: string; value: string; hint: string; iconBg: string; icon: string }> = {
  green: { ...KPI_CARD_SURFACE, iconBg: "#DCFCE7", icon: "#15803D" },
  yellow: { ...KPI_CARD_SURFACE, iconBg: "#FEF9C3", icon: "#A16207" },
  red: { ...KPI_CARD_SURFACE, iconBg: "#FEE2E2", icon: "#DC2626" },
  blue: { ...KPI_CARD_SURFACE, iconBg: "#EFF6FF", icon: "#1D4ED8" },
  neutral: { ...KPI_CARD_SURFACE, iconBg: "#F3F4F6", icon: "#4B5563" },
};

export const KPI_CARD_VALUE_CLASS = "mt-1.5 text-2xl font-bold tabular-nums tracking-tight whitespace-nowrap sm:text-[26px]";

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
}) {
  const palette = KPI_CARD_TONES[tone];
  const style: CSSProperties = {
    backgroundColor: palette.bg,
    borderColor: active ? "#9CA3AF" : palette.border,
  };
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold" style={{ color: palette.title }}>
          <span className="min-w-0">{title}</span>
          {titleExtra}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          <span
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: palette.iconBg, color: palette.icon }}
            data-testid={iconTestId}
            aria-hidden="true"
          >
            <Icon className="h-4 w-4" />
          </span>
        </div>
      </div>
      {loading ? (
        <div className="mt-1.5 h-7 w-28 animate-pulse rounded-md bg-[#F3F4F6]" aria-busy="true" />
      ) : valueNode ?? (
        <div className={KPI_CARD_VALUE_CLASS} style={{ color: palette.value }} data-testid={valueTestId} title={typeof value === "string" ? value : undefined}>
          {value}
        </div>
      )}
      {detail}
      {hint ? <div className="mt-1 truncate text-xs" style={{ color: palette.hint }}>{hint}</div> : null}
      {footer}
    </>
  );
  const cls = `min-w-0 overflow-hidden rounded-xl border px-4 py-3.5 text-left ${onClick ? "cursor-pointer" : ""} ${className}`.trim();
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
