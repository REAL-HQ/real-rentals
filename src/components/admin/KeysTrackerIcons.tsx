import type { MouseEvent, ReactNode } from "react";
import { KeyRound, MapPin } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { keysTrackerCheck, type KeysTrackerFacts } from "@/lib/vehicle-keys-tracker";
import { trackerHealth } from "@/lib/tracker-health";

/** Icon colors (Dolmar t1551u): green when good, red when missing, gray when unknown. */
export const KEYS_TRACKER_ICON_COLOR = { good: "#16A34A", missing: "#DC2626", unknown: "#9CA3AF" } as const;

/** One 14px icon with a hover tooltip and an aria-label carrying the same words. */
export function ReadinessIcon({
  label,
  color,
  testId,
  state,
  onClick,
  ariaLabel,
  children,
}: {
  label: ReactNode;
  color: string;
  testId: string;
  state: string;
  onClick?: (e: MouseEvent) => void;
  /** Used when the tooltip content is not plain text. */
  ariaLabel?: string;
  children: ReactNode;
}) {
  const text = typeof label === "string" ? label : undefined;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role={onClick ? "button" : "img"}
            tabIndex={onClick ? 0 : undefined}
            data-no-row-click={onClick ? true : undefined}
            data-testid={testId}
            data-state={state}
            aria-label={ariaLabel ?? text}
            onClick={onClick}
            onKeyDown={
              onClick
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onClick(e as unknown as MouseEvent);
                    }
                  }
                : undefined
            }
            className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center align-middle ${onClick ? "cursor-pointer" : "cursor-default"}`}
            style={{ color }}
          >
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Keys and tracker as two small colored icons right after the plate / VIN line
 * (Dolmar t1551u: "maybe its just colored icons that represent if it has a
 * tracker or key"). Replaces the Keys & Tracker column and pills from #916.
 * Display only.
 */
export function KeysTrackerIcons({ v, extra, className, now }: { v: KeysTrackerFacts & { gps_last_ping_at?: string | null }; extra?: ReactNode; className?: string; now?: Date }) {
  const c = keysTrackerCheck(v);
  // Tracker Health (#925): a tracker quiet for 24 hours showed a red Offline pill.
  // With icons, the tracker pin turns red and reads "Tracker Offline".
  const offline = c.tracker && trackerHealth(v, now ?? new Date()).state === "offline";
  const trackerText = offline ? "Tracker Offline" : c.trackerLabel;
  const keysState = c.keys === null ? "unknown" : c.keysOk ? "good" : "missing";
  return (
    <span data-testid="keys-tracker" data-ready={c.ready ? "yes" : "no"} className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap ${className ?? ""}`}>
      <ReadinessIcon label={c.keysLabel} color={KEYS_TRACKER_ICON_COLOR[keysState]} testId="keys-icon" state={keysState}>
        <KeyRound className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
      </ReadinessIcon>
      <ReadinessIcon label={trackerText} color={c.tracker && !offline ? KEYS_TRACKER_ICON_COLOR.good : KEYS_TRACKER_ICON_COLOR.missing} testId="tracker-icon" state={offline ? "offline" : c.tracker ? "good" : "missing"}>
        <MapPin className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
      </ReadinessIcon>
      {extra}
    </span>
  );
}
