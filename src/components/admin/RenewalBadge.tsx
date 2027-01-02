import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { CalendarClock } from "lucide-react";
import { getRenewals } from "@/lib/renewals.functions";
import { renewalBadges, RENEWAL_VEHICLE_INDICATOR, type RenewalBadge } from "@/lib/renewals";
import { ReadinessIcon } from "./KeysTrackerIcons";

/** Vehicle id → badge when something on that car expires within 30 days. Manager+ (same read as the Renewals page). */
export function useRenewalBadges(enabled: boolean): Record<string, RenewalBadge> {
  const load = useServerFn(getRenewals);
  const q = useQuery({ queryKey: ["renewals"], queryFn: () => load(), staleTime: 60_000, enabled });
  return useMemo(() => (q.data ? renewalBadges(q.data.items) : {}), [q.data]);
}

/**
 * Indicator style: the RENEWAL_VEHICLE_INDICATOR constant, unless a local
 * preview asks for one with ?renewalIndicator=named|icon (mockups only).
 */
export function renewalIndicatorStyle(): "icon" | "named" {
  if (typeof window !== "undefined") {
    const q = new URLSearchParams(window.location.search).get("renewalIndicator");
    if (q === "named" || q === "icon") return q;
  }
  return RENEWAL_VEHICLE_INDICATOR;
}

const TONE = {
  expired: { bg: "#FEE2E2", border: "#FCA5A5", text: "#DC2626" },
  due: { bg: "#FEF9C3", border: "#FDE047", text: "#A16207" },
} as const;

const ICON_COLOR = { expired: "#DC2626", due: "#CA8A04" } as const;

function useOpenRenewals() {
  const navigate = useNavigate();
  return (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    void navigate({ to: "/admin", search: { tab: "renewals" } as never });
  };
}

/** Option A: a pill that names the soonest item, e.g. "Reg Expiring +1". Opens Renewals. */
export function RenewalVehicleBadge({ badge }: { badge: RenewalBadge }) {
  const open = useOpenRenewals();
  const c = TONE[badge.status];
  const label = badge.namedLabel ?? badge.label;
  return (
    <button
      type="button"
      data-no-row-click
      data-testid="vehicle-renewal-badge"
      data-status={badge.status}
      title={badge.title}
      aria-label={label + ": " + badge.title}
      onClick={open}
      className="shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4"
      style={{ backgroundColor: c.bg, borderColor: c.border, color: c.text }}
    >
      {label}
    </button>
  );
}

/** Option B: a 14px calendar icon beside the key and tracker icons. Yellow within 30 days, red when expired. Opens Renewals. */
export function RenewalVehicleIcon({ badge }: { badge: RenewalBadge }) {
  const open = useOpenRenewals();
  const lines = badge.lines?.length ? badge.lines : [badge.title];
  return (
    <span data-testid="vehicle-renewal-icon" data-status={badge.status} className="inline-flex shrink-0 items-center">
      <ReadinessIcon
        label={
          <span className="flex flex-col gap-0.5">
            {lines.map((l) => (
              <span key={l} className="whitespace-nowrap">{l}</span>
            ))}
          </span>
        }
        color={ICON_COLOR[badge.status]}
        ariaLabel={(badge.status === "expired" ? "Expired: " : "Expiring: ") + lines.join(", ")}
        testId="renewal-icon"
        state={badge.status}
        onClick={open}
      >
        <CalendarClock className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
      </ReadinessIcon>
    </span>
  );
}
