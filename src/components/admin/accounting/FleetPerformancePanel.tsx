import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useViewAsServerFn } from "@/components/portal/view-as-context";
import { ariaSortValue, vehicleSortText, type SortDir } from "@/lib/admin-table-sort";
import { DemoEmptyError } from "@/lib/driver-view-as";
import { getFleetPerformance } from "@/lib/fleet-performance.functions";
import { getMyPartnerPerformance } from "@/lib/partner-portal.functions";
import { PERFORMANCE_PERIODS, formatWeeksRented, type PerformancePeriod, type PerformanceRow, type PerformanceSort } from "@/lib/fleet-performance";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader, SortHeaderButton } from "../SortableColumnHeader";
import { HelpTip } from "./HelpTip";
import { VehicleCell } from "../VehicleCell";
import { SegmentPills } from "./AccountingToolbar";
import { STATUS_COLORS } from "@/lib/status-colors";
import { KPI_BAR_HOST_CLASS, KpiTopBar, type KpiBarTone } from "./KpiTopBar";
import { CarCountPill } from "../CarCountPill";

/** One Weekly Rate explanation, for Performance and Earnings > By Vehicle. */
export const WEEKLY_RATE_HELP = "Agreed weekly price for this car.";

/** Weekly Rate is staff only: the owner portal reads no rates, so the column is left out there. */
export const PERFORMANCE_COLS: { id: PerformanceSort; label: string; help: string; staffOnly?: boolean }[] = [
  { id: "utilizationPct", label: "Utilization", help: "Days rented out of the days in the period." },
  { id: "daysRented", label: "Days Rented", help: "Days a rental had this vehicle in the period." },
  { id: "weeksRented", label: "Weeks Rented", help: "Days Rented divided by 7, to one decimal. 10 days is 1.4 wks. Sorts by the days." },
  { id: "daysIdle", label: "Days Idle", help: "Days in the period so far minus Days Rented. Never below zero. A period still running counts only the days that have gone by, the same days Utilization uses." },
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
    <th scope="col" aria-sort={ariaSortValue(active, dir)} className="px-3 py-2 text-right font-medium">
      <span className="inline-flex w-full items-center justify-end gap-1">
        <SortHeaderButton label={label} active={active} dir={dir} align="left" onClick={onClick} />
        <HelpTip label={label} help={help} />
      </span>
    </th>
  );
}

/**
 * Accounting > Performance (plan step 8, Dolmar t985u, Dec 4 2026). Turo's
 * Business > Performance, for our fleet: one row per vehicle with utilization,
 * days rented, daily rate and on time pay rate. Rent only. Read only.
 */
export function FleetPerformancePanel({ refreshKey = 0, owner, renderPhoto }: {
  refreshKey?: number;
  /** Owner portal: the same table limited to this owner's vehicles. */
  owner?: { previewPartnerId?: string };
  /** Owner portal photos come from the portal's own vehicle list. */
  renderPhoto?: (vehicleId: string, name: string) => ReactNode;
}) {
  const load = useServerFn(getFleetPerformance);
  // View As aware: real owners read live, the Demo Owner gets the empty state instead of an error.
  const loadOwner = useViewAsServerFn(getMyPartnerPerformance);
  const [period, setPeriod] = useState<PerformancePeriod>("last_90");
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
  });
  const d = q.data ?? undefined;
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
  const fleetCards: { label: string; value: string; cars?: number; bar?: KpiBarTone }[] = d ? [
    { label: "Utilization", value: pct(d.fleet.utilizationPct), cars: rows.length },
    { label: "Days Rented", value: String(d.fleet.daysRented) },
    { label: "Weeks Rented", value: formatWeeksRented(d.fleet.daysRented) },
    { label: "Days Idle", value: String(d.fleet.daysIdle), bar: "neutral" },
    { label: "Daily Rate", value: dollars(d.fleet.avgDailyRate) },
    { label: "On Time", value: pct(d.fleet.onTimePct), bar: "neutral" },
  ] : [];
  return (
    <section className="space-y-3" data-testid="fleet-performance">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentPills label="Period" testId="performance-period" items={PERFORMANCE_PERIODS} value={period} onChange={setPeriod} />
        {d ? <span className="text-[12.5px] text-muted-foreground">{formatEarningsDate(d.from)} to {formatEarningsDate(d.through)} · Rent Only</span> : null}
      </div>
      {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load Performance.</p> : null}
      {!d && q.isLoading ? <p className="text-sm text-[#55555E]">Loading</p> : null}
      {d ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="performance-fleet">
            {fleetCards.map((c) => (
              <div key={c.label} className={`${KPI_BAR_HOST_CLASS} rounded-xl border border-border bg-white px-4 py-3`}>
                <KpiTopBar tone={c.bar ?? "green"} />
                <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <span className="min-w-0 whitespace-nowrap">{c.label}</span>
                  {c.cars != null ? <span className="ml-auto"><CarCountPill n={c.cars} help="Cars included in this utilization figure." testId="performance-cars" /></span> : null}
                </div>
                <div className="mt-1 text-[22px] font-semibold tabular-nums">{c.value}</div>
              </div>
            ))}
          </div>
          {rows.length === 0 ? <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Vehicles Yet</p> : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full min-w-[980px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <SortableColumnHeader label="Vehicle" className="px-3 py-2 font-medium" {...sorted.header("vehicle")} />
                    {cols.map((c) => (
                      <HelpHeader key={c.id} label={c.label} help={c.help} {...sorted.header(c.id)} />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const v = byId.get(r.vehicleId);
                    const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
                    return (
                      <tr key={r.vehicleId} className="border-b border-[#F1F1F4] last:border-0" data-testid="performance-row">
                        <td className="px-3 py-2 align-middle">
                          <VehicleCell
                            vehicle={{ year: v?.year, make: v?.make, model: v?.model, plate: v?.plate, vinLast6: v?.vinLast6, label: name }}
                            thumbnailPath={renderPhoto ? null : v?.thumbnailPath ?? null}
                            photo={renderPhoto ? renderPhoto(r.vehicleId, name || "Vehicle") ?? undefined : undefined}
                          />
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          <div className="ml-auto flex w-28 items-center justify-end gap-2">
                            <span className="h-1.5 w-14 overflow-hidden rounded-full bg-[#F1F1F4]"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, r.utilizationPct)}%`, backgroundColor: STATUS_COLORS.green }} /></span>
                            {r.utilizationPct}%
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.daysRented}</td>
                        <td className="px-3 py-2 text-right tabular-nums" data-testid="performance-weeks">{formatWeeksRented(r.daysRented)}</td>
                        <td className="px-3 py-2 text-right tabular-nums" data-testid="performance-idle">{r.daysIdle}</td>
                        {owner ? null : <td className="px-3 py-2 text-right tabular-nums" data-testid="performance-weekly-rate" title={weeklyRateNote(r)}>{dollars(r.weeklyRate)}</td>}
                        <td className="px-3 py-2 text-right tabular-nums">{dollars(r.avgDailyRate)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.onTimePct == null ? "None" : `${r.onTimePct}% (${r.paidOnTime} of ${r.rentDue})`}</td>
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
