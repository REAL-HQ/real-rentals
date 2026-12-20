import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useViewAsServerFn } from "@/components/portal/view-as-context";
import { ariaSortValue, vehicleSortText, type SortDir } from "@/lib/admin-table-sort";
import { DemoEmptyError } from "@/lib/driver-view-as";
import { getFleetPerformance, type PerformanceVehicle } from "@/lib/fleet-performance.functions";
import { getMyPartnerPerformance } from "@/lib/partner-portal.functions";
import { PERFORMANCE_PERIODS, formatWeeksRented, type FleetPerformance, type PerformancePeriod, type PerformanceRow, type PerformanceSort } from "@/lib/fleet-performance";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader, SortHeaderButton } from "../SortableColumnHeader";
import { HelpTip } from "./HelpTip";
import { VehicleRenterCell } from "../VehicleRenterCell";
import { VehicleCell } from "../VehicleCell";
import { SegmentPills } from "./AccountingToolbar";
import { CarCountPill } from "../CarCountPill";
import { KpiCard, type KpiCardTone } from "../KpiCard";
import { CollectionProgressBar } from "../CollectionProgressBar";
import { useActiveVehicleRenters, type VehicleRenterInfo } from "@/lib/use-active-vehicle-renters";
import { CalendarDays, Clock, Gauge, Percent, Timer, Wallet } from "lucide-react";

/** One Weekly Rate explanation, for Performance and Earnings > By Vehicle. */
export const WEEKLY_RATE_HELP = "Agreed weekly price for this car.";

/** Weekly Rate is staff only: the owner portal reads no rates, so the column is left out there. */
export const PERFORMANCE_COLS: { id: PerformanceSort; label: string; help: string; staffOnly?: boolean }[] = [
  { id: "utilizationPct", label: "Utilization", help: "Days rented out of the days in the period." },
  { id: "daysRented", label: "Days Rented", help: "Days a rental had this vehicle in the period." },
  { id: "weeksRented", label: "Weeks Rented", help: "Days rented divided by 7." },
  { id: "daysIdle", label: "Days Idle", help: "Days in the period minus days rented." },
  { id: "weeklyRate", label: "Weekly Rate", staffOnly: true, help: WEEKLY_RATE_HELP },
  { id: "avgDailyRate", label: "Daily Rate", help: "Rent collected in the period divided by days rented." },
  { id: "onTimePct", label: "On Time", help: "Rent due in the period that was paid by its due date." },
];
const pct = (v: number | null) => (v == null ? "None" : `${v}%`);
const dollars = (v: number | null) => (v == null ? "None" : formatEarnings(Math.round(v * 100), true));

/** Where a row's Weekly Rate came from, for the cell's hover text. */
export function weeklyRateNote(row: Pick<PerformanceRow, "weeklyRate" | "weeklyRateSource" | "weeklyRateCount">): string {
  if (row.weeklyRate == null || row.weeklyRateSource == null) return "No weekly rate is set.";
  if (row.weeklyRateSource === "listed") return "Listed weekly rate. No rented days in this period.";
  return row.weeklyRateCount > 1 ? `Average of ${row.weeklyRateCount} rental rates, weighted by days rented.` : "The rental's weekly rate.";
}

/** A sortable header with the (?) help beside it. Same sort state as SortableColumnHeader (sorted.header). */
function HelpHeader({ label, help, active, dir, onClick }: { label: string; help: string; active: boolean; dir?: SortDir; onClick: () => void }) {
  return (
    <th scope="col" aria-sort={ariaSortValue(active, dir)} className="px-3 py-2 text-center font-medium">
      <span className="inline-flex w-full items-center justify-center gap-1">
        <SortHeaderButton label={label} active={active} dir={dir} align="center" onClick={onClick} />
        <HelpTip label={label} help={help} />
      </span>
    </th>
  );
}

type PerformancePreview = FleetPerformance & { today: string; vehicles: PerformanceVehicle[] };

/**
 * Accounting > Performance (plan step 8, Dolmar t985u, Dec 4 2026). Turo's
 * Business > Performance, for our fleet: one row per vehicle with utilization,
 * days rented, daily rate and on time pay rate. Rent only. Read only.
 */
export function FleetPerformancePanel({ refreshKey = 0, owner, renderPhoto, preview, previewRenters }: {
  refreshKey?: number;
  /** Owner portal: the same table limited to this owner's vehicles. */
  owner?: { previewPartnerId?: string };
  /** Owner portal photos come from the portal's own vehicle list. */
  renderPhoto?: (vehicleId: string, name: string) => ReactNode;
  preview?: PerformancePreview;
  previewRenters?: Map<string, VehicleRenterInfo>;
}) {
  const load = useServerFn(getFleetPerformance);
  // View As aware: real owners read live, the Demo Owner gets the empty state instead of an error.
  const loadOwner = useViewAsServerFn(getMyPartnerPerformance);
  const [period, setPeriod] = useState<PerformancePeriod>("last_90");
  const liveRenters = useActiveVehicleRenters(!owner && !preview);
  const renters = previewRenters ?? liveRenters;
  const q = useQuery({
    queryKey: owner ? ["partner", "performance", period, owner.previewPartnerId ?? ""] : ["fleet-performance", period, refreshKey],
    queryFn: async () => {
      if (!owner) return load({ data: { period } });
      try {
        const r = await loadOwner({ data: { period, ...owner } });
        return "locked" in r ? null : r;
      } catch (e) {
        if (e instanceof DemoEmptyError) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    enabled: !preview,
  });
  const d = preview ?? q.data ?? undefined;
  const byId = new Map((d?.vehicles ?? []).map((v) => [v.id, v]));
  const sorted = useTableSort<PerformanceRow, "vehicle" | PerformanceSort>(d?.rows ?? [], {
    vehicle: { kind: "text", get: (r) => {
      const v = byId.get(r.vehicleId);
      const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
      return vehicleSortText({ year: v?.year, make: v?.make, model: v?.model, plate: v?.plate, vinLast6: v?.vinLast6, label: name });
    } },
    utilizationPct: { kind: "number", firstDir: "desc", get: (r) => r.utilizationPct },
    daysRented: { kind: "number", firstDir: "desc", get: (r) => r.daysRented },
    // Weeks Rented sorts by the days under it.
    weeksRented: { kind: "number", firstDir: "desc", get: (r) => r.daysRented },
    daysIdle: { kind: "number", firstDir: "desc", get: (r) => r.daysIdle },
    weeklyRate: { kind: "number", firstDir: "desc", get: (r) => r.weeklyRate },
    avgDailyRate: { kind: "number", firstDir: "desc", get: (r) => r.avgDailyRate },
    onTimePct: { kind: "number", firstDir: "desc", get: (r) => r.onTimePct },
  }, { initial: { key: "utilizationPct", dir: "desc" } });
  const rows = sorted.rows;
  const cols = PERFORMANCE_COLS.filter((c) => !(owner && c.staffOnly));
  const fleetCards: { label: string; value: string; cars?: number; tone: KpiCardTone; icon: typeof Percent }[] = d ? [
    { label: "Utilization", value: pct(d.fleet.utilizationPct), cars: rows.length, tone: "blue", icon: Percent },
    { label: "Days Rented", value: String(d.fleet.daysRented), tone: "blue", icon: CalendarDays },
    { label: "Weeks Rented", value: formatWeeksRented(d.fleet.daysRented), tone: "blue", icon: Timer },
    { label: "Days Idle", value: String(d.fleet.daysIdle), tone: "yellow", icon: Clock },
    { label: "Daily Rate", value: dollars(d.fleet.avgDailyRate), tone: "green", icon: Wallet },
    { label: "On Time", value: pct(d.fleet.onTimePct), tone: "green", icon: Gauge },
  ] : [];
  return (
    <section className="space-y-3" data-testid="fleet-performance">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentPills label="Period" testId="performance-period" items={PERFORMANCE_PERIODS} value={period} onChange={setPeriod} />
        {d ? <span className="text-[12.5px] text-muted-foreground">{formatEarningsDate(d.from)} – {formatEarningsDate(d.through)}</span> : null}
      </div>
      {!preview && q.isError ? <p className="text-sm text-[#D03020]">Could Not Load Performance.</p> : null}
      {!d && q.isLoading ? <p className="text-sm text-[#55555E]">Loading</p> : null}
      {d ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="performance-fleet">
            {fleetCards.map((c) => (
              <KpiCard
                key={c.label}
                title={c.label}
                titleExtra={c.cars != null ? <CarCountPill n={c.cars} help="Cars included in this utilization figure." testId="performance-cars" /> : null}
                value={c.value}
                icon={c.icon}
                tone={c.tone}
              />
            ))}
          </div>
          {rows.length === 0 ? <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Vehicles Yet</p> : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full min-w-[1080px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <SortableColumnHeader label="Vehicle & Renter" className="px-3 py-2 font-medium" {...sorted.header("vehicle")} />
                    {cols.map((c) => (
                      <HelpHeader key={c.id} label={c.label} help={c.help} {...sorted.header(c.id)} />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const v = byId.get(r.vehicleId);
                    const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
                    const renter = renters.get(r.vehicleId);
                    return (
                      <tr key={r.vehicleId} className="border-b border-[#F1F1F4] last:border-0" data-testid="performance-row">
                        <td className="px-3 py-2 align-middle">
                          {owner ? (
                            <VehicleCell
                              vehicle={{ year: v?.year, make: v?.make, model: v?.model, plate: v?.plate, vinLast6: v?.vinLast6, label: name }}
                              thumbnailPath={renderPhoto ? null : v?.thumbnailPath ?? null}
                              photo={renderPhoto ? renderPhoto(r.vehicleId, name || "Vehicle") ?? undefined : undefined}
                            />
                          ) : (
                            <VehicleRenterCell
                              vehicleId={preview ? null : r.vehicleId}
                              vehicle={{ year: v?.year, make: v?.make, model: v?.model, plate: v?.plate, vinLast6: v?.vinLast6, label: name }}
                              thumbnailPath={v?.thumbnailPath ?? null}
                              renterName={renter?.name ?? null}
                              renterId={renter?.renterId ?? null}
                              duration={renter?.duration ?? null}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2 text-center tabular-nums">
                          <div className="mx-auto flex w-32 items-center justify-center gap-2">
                            <CollectionProgressBar pct={r.utilizationPct} className="h-2 w-16" testId="performance-utilization-bar" />
                            {r.utilizationPct}%
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center tabular-nums">{r.daysRented}</td>
                        <td className="px-3 py-2 text-center tabular-nums" data-testid="performance-weeks">{formatWeeksRented(r.daysRented)}</td>
                        <td className="px-3 py-2 text-center tabular-nums" data-testid="performance-idle">{r.daysIdle}</td>
                        {owner ? null : <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]" data-testid="performance-weekly-rate" title={weeklyRateNote(r)}>{dollars(r.weeklyRate)}</td>}
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{dollars(r.avgDailyRate)}</td>
                        <td className="px-3 py-2 text-center tabular-nums">{r.onTimePct == null ? "None" : `${r.onTimePct}% (${r.paidOnTime} of ${r.rentDue})`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
