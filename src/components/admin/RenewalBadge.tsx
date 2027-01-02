import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { getRenewals } from "@/lib/renewals.functions";
import { renewalBadges, type RenewalBadge } from "@/lib/renewals";

/** Vehicle id → badge when something on that car expires within 30 days. Manager+ (same read as the Renewals page). */
export function useRenewalBadges(enabled: boolean): Record<string, RenewalBadge> {
  const load = useServerFn(getRenewals);
  const q = useQuery({ queryKey: ["renewals"], queryFn: () => load(), staleTime: 60_000, enabled });
  return useMemo(() => (q.data ? renewalBadges(q.data.items) : {}), [q.data]);
}

const TONE = {
  expired: { bg: "#FEE2E2", border: "#FCA5A5", text: "#DC2626" },
  due: { bg: "#FEF9C3", border: "#FDE047", text: "#A16207" },
} as const;

export function RenewalVehicleBadge({ badge }: { badge: RenewalBadge }) {
  const navigate = useNavigate();
  const c = TONE[badge.status];
  return (
    <button
      type="button"
      data-no-row-click
      data-testid="vehicle-renewal-badge"
      data-status={badge.status}
      title={badge.title}
      aria-label={badge.label + ": " + badge.title}
      onClick={(e) => {
        e.stopPropagation();
        void navigate({ to: "/admin", search: { tab: "renewals" } as never });
      }}
      className="shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4"
      style={{ backgroundColor: c.bg, borderColor: c.border, color: c.text }}
    >
      {badge.label}
    </button>
  );
}
