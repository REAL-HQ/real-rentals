import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type CardTint = "white" | "green" | "yellow" | "red";

const TINT: Record<CardTint, { box: string; icon: string }> = {
  white: { box: "border-[#EDEDF0] bg-card hover:border-[#D03020]", icon: "text-[#55555E]" },
  green: { box: "border-success/30 bg-success-soft hover:border-success", icon: "text-success" },
  yellow: { box: "border-warning/40 bg-warning-soft hover:border-warning", icon: "text-warning-foreground" },
  red: { box: "border-destructive/30 bg-danger-soft hover:border-destructive", icon: "text-destructive" },
};

/**
 * One Overview summary card, the same look as the back office Overview: a
 * rounded card with an icon, a small label, a big value, a sub line, a tint
 * and a View link. An optional dropdown slot sits top right (the period).
 */
export function SummaryCard({
  icon: Icon,
  label,
  value,
  sub,
  tint = "white",
  badge,
  onView,
  viewLabel,
  control,
  testId,
  iconSlot,
}: {
  icon: LucideIcon;
  /** Replaces the icon inside the round badge (a vehicle thumbnail). */
  iconSlot?: ReactNode;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tint?: CardTint;
  badge?: number | null;
  onView?: () => void;
  viewLabel?: string;
  control?: ReactNode;
  testId?: string;
}) {
  const t = TINT[tint];
  return (
    <div data-testid={testId} className={`relative min-w-0 rounded-2xl border shadow-sm px-5 py-4 text-foreground transition-colors ${t.box}`}>
      <div className="flex items-center justify-between gap-2">
        {iconSlot ? (
          <div className="h-9 shrink-0 overflow-hidden rounded-lg bg-[#F4F4F6] grid place-items-center">{iconSlot}</div>
        ) : (
          <div className={`h-9 w-9 rounded-full grid place-items-center bg-[#F4F4F6] shrink-0 ${t.icon}`}>
            <Icon className="w-4 h-4" strokeWidth={1.75} />
          </div>
        )}
        <div className="flex min-w-0 items-center gap-1">
          {control}
          {onView && (
            <button
              type="button"
              onClick={onView}
              aria-label={viewLabel ?? `View ${label}`}
              className="inline-flex h-7 items-center gap-0.5 px-1 text-[11px] text-muted-foreground hover:text-destructive"
            >
              View <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="mt-4 flex items-center gap-2 text-[10px] font-semibold text-muted-foreground">
        {label}
        {badge != null && badge > 0 && (
          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-semibold">{badge}</span>
        )}
      </div>
      <div className="mt-1 text-[22px] font-semibold tracking-tight tabular-nums leading-tight break-words">{value}</div>
      {sub != null && sub !== "" && <div className="mt-1 text-[11px] text-[#55555E] min-h-[1rem]">{sub}</div>}
    </div>
  );
}

/** A white section below the cards: a title, an optional View All link and a body. */
export function OverviewSection({ title, action, children, testId }: { title: string; action?: { label: string; onClick: () => void } | null; children: ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} className="min-w-0 h-full rounded-2xl border border-[#EDEDF0] bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-[#F4F4F6] px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold text-[#111114]">{title}</h2>
        {action && (
          <button type="button" onClick={action.onClick} className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-destructive">
            {action.label} <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** Small white dropdown for a card (the shared dropdown style, never a native select). */
export function CardDropdown<T extends string>({ value, options, onChange, label }: { value: T; options: ReadonlyArray<{ id: T; label: string }>; onChange: (v: T) => void; label: string }) {
  const current = options.find((o) => o.id === value)?.label ?? label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        className="inline-flex h-7 max-w-[10rem] items-center gap-1 rounded-md border border-[#EDEDF0] bg-transparent px-2 text-[11px] text-muted-foreground hover:bg-white focus:outline-none focus:ring-2 focus:ring-[#D03020]/20"
      >
        <span className="truncate">{current}</span>
        <ChevronDown className="w-3 h-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {options.map((o) => (
          <DropdownMenuItem key={o.id} onSelect={() => onChange(o.id)} className={`text-[12px] ${o.id === value ? "text-[#D03020] font-medium" : ""}`}>
            {o.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One row of a section list: dot or thumbnail slot, a title, a detail line and a right-side value. */
export function FeedRow({ title, detail, right, dot, onClick }: { title: string; detail?: string | null; right?: ReactNode; dot?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D03020]" />}
          <div className="truncate text-[13px] font-medium text-[#111114]">{title}</div>
        </div>
        {detail && <div className="mt-0.5 truncate text-[11px] text-[#55555E]">{detail}</div>}
      </div>
      {right != null && <div className="shrink-0 text-[13px] font-medium tabular-nums text-[#111114]">{right}</div>}
    </>
  );
  const cls = "flex w-full items-center gap-3 border-b border-[#F4F4F6] px-4 py-3 text-left last:border-0 sm:px-5";
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:bg-[#FAFAFB]`}>{body}</button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <div className="px-5 py-8 text-center text-xs text-[#9A9AA3]">{children}</div>;
}
