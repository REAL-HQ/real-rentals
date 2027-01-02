import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { bodyTypeLabel } from "@/lib/vehicle-defaults";
import { displayVehicleWord } from "@/lib/display-normalize";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { nextPaymentTone } from "@/lib/vehicle-ai-photo";
import type { VehicleCardStat } from "@/lib/vehicle-card-stats";
import type { VehicleListRow } from "@/lib/vehicles-list";
import { KeysTrackerIcons } from "./KeysTrackerIcons";
import { VehicleCardPhoto } from "./VehicleCardPhoto";
import { Availability, ReadinessPill, SwapNotice, type ListingMenu } from "./VehiclesPanel";

/**
 * Vehicles Cards view (VIB-332). Top to bottom: AI photo with one status pill,
 * title with the weekly rate, one spec line with the plate copy button and the
 * key / tracker / renewal icons, then the stats strip. Same data as before.
 */
export function VehicleGridCard({
  v,
  index,
  name,
  stat,
  statYear,
  today,
  reminder,
  renewal,
  listingMenu,
  availabilityMenu,
  openProps,
  actions,
}: {
  v: VehicleListRow;
  index: number;
  name: string;
  stat: VehicleCardStat | undefined;
  statYear: string;
  today: string;
  reminder?: ReactNode;
  renewal?: ReactNode;
  listingMenu?: ListingMenu;
  availabilityMenu?: ListingMenu;
  openProps: Record<string, unknown>;
  actions?: ReactNode;
}) {
  const specs = [
    v.body_type ? bodyTypeLabel(v.body_type) : null,
    displayVehicleWord(v.color ?? "") || null,
  ].filter(Boolean) as string[];
  const tone = stat?.next.kind === "on_rent" ? nextPaymentTone(stat.next.nextPaymentDue, today) : "none";
  const util = stat ? Math.max(0, Math.min(100, stat.utilizationPct)) : 0;
  const rate = v.weekly_rate;
  return (
    <div
      {...openProps}
      data-testid="vehicle-grid-card"
      className="flex h-full min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border border-[#ECECF0] bg-white shadow-[0_1px_2px_rgba(17,17,20,0.04),0_4px_14px_rgba(17,17,20,0.05)] transition-shadow hover:shadow-[0_2px_4px_rgba(17,17,20,0.06),0_10px_24px_rgba(17,17,20,0.08)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F1F2F5]">
        <VehicleCardPhoto path={v.aiPhotoPath ?? null} name={name} />
        <div className="absolute left-3 top-3 flex items-center gap-1.5" data-testid="vehicle-card-status" onClick={(e) => e.stopPropagation()}>
          <span className="inline-flex rounded-full shadow-[0_1px_3px_rgba(17,17,20,0.18)]">
            <Availability v={v} menu={availabilityMenu} />
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground">
          <span className="tabular-nums">#{index}</span>
          <span>{v.unit_number ?? ""}</span>
          <span className="ml-auto inline-flex items-center gap-1 normal-case tracking-normal" data-testid="vehicle-card-listing">
            <ReadinessPill v={v} menu={listingMenu} />
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between gap-3">
          <div className="min-w-0 truncate text-[17px] font-semibold tracking-tight" title={name}>
            {name}
            {reminder}
          </div>
          <div className="shrink-0 whitespace-nowrap text-[16px] font-bold tabular-nums text-foreground" data-testid="vehicle-card-rate">
            {rate == null ? <span className="text-[13px] font-medium text-muted-foreground">Rate Not Set</span> : <>{"$" + rate.toLocaleString("en-US")}<span className="text-[12px] font-semibold text-muted-foreground">/wk</span></>}
          </div>
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground" data-testid="vehicle-card-specs">
          {specs.map((s) => (
            <span key={s} className="whitespace-nowrap">{s}<span className="ml-1.5 text-[#C7C7CC]">·</span></span>
          ))}
          <span className="whitespace-nowrap font-mono text-foreground/80">{v.license_plate || "No Plate"}</span>
          {v.license_plate ? (
            <button
              type="button"
              aria-label={"Copy plate " + v.license_plate}
              title={"Copy " + v.license_plate}
              onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(v.license_plate!); toast.success("Plate copied: " + v.license_plate); }}
              className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-[#F4F4F6] hover:text-foreground"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <KeysTrackerIcons v={v} extra={renewal} className="ml-0.5" />
        </div>
        {stat ? (
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-3 rounded-lg bg-[#F7F7F9] px-3 py-2.5" data-testid="vehicle-card-stats">
            <div className="min-w-0">
              <div className="whitespace-nowrap text-[10.5px] text-muted-foreground">{stat.earnedYearCents != null ? "Earned " + statYear : "Status"}</div>
              {stat.earnedYearCents != null ? (
                <div className="whitespace-nowrap text-[13px] font-semibold tabular-nums">{formatEarnings(stat.earnedYearCents)}</div>
              ) : (
                <div className="whitespace-nowrap text-[13px] font-semibold">{stat.next.kind === "on_rent" ? "Rented" : "Available"}</div>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-1 whitespace-nowrap text-[10.5px] text-muted-foreground">
                <span>Utilization</span>
                <span className="text-[12px] font-semibold tabular-nums text-foreground">{stat.utilizationPct}%</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4EA]" role="progressbar" aria-label="Utilization" aria-valuenow={util} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-[#2563EB]" style={{ width: util + "%" }} />
              </div>
            </div>
            <div className="min-w-0 text-right">
              <div className="whitespace-nowrap text-[10.5px] text-muted-foreground">{stat.next.kind === "on_rent" ? "Next Payment" : "Next Rental"}</div>
              <div
                className="whitespace-nowrap text-[13px] font-semibold tabular-nums"
                data-testid="vehicle-card-next"
                data-tone={tone}
                style={{ color: tone === "overdue" ? "#DC2626" : tone === "upcoming" ? "#15803D" : undefined }}
              >
                {stat.next.kind === "on_rent" ? (stat.next.nextPaymentDue ? formatEarningsDate(stat.next.nextPaymentDue) : "Not Set") : "Available"}
              </div>
            </div>
          </div>
        ) : null}
        {v.swap_notice ? <div className="mt-2"><SwapNotice v={v} /></div> : null}
        <div className="mt-auto flex items-center justify-end gap-2 pt-3 max-lg:flex-wrap" onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
      </div>
    </div>
  );
}
