import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useViewAsServerFn } from "@/components/portal/view-as-context";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { DemoEmptyError } from "@/lib/driver-view-as";
import { getFleetPerformance } from "@/lib/fleet-performance.functions";
import { getMyPartnerPerformance } from "@/lib/partner-portal.functions";
import { PERFORMANCE_PERIODS, type PerformancePeriod, type PerformanceRow, type PerformanceSort } from "@/lib/fleet-performance";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader } from "../SortableColumnHeader";
import { VehicleCell } from "../VehicleCell";
import { SegmentedGauge } from "@/components/SegmentedGauge";
import { SegmentPills } from "./AccountingToolbar";

const COLS: { id: PerformanceSort; label: string; help: string }[] = [
  { id: "utilizationPct", label: "Utilization", help: "Days rented out of the days in the period." },
  { id: "daysRented", label: "Days Rented", help: "Days a rental had this vehicle in the period." },
  { id: "avgDailyRate", label: "Daily Rate", help: "Rent collected in the period divided by days rented." },
  { id: "onTimePct", label: "On Time", help: "Rent due in the period that was paid by its due date." },
];
const pct = (v: number | null) => (v == null ? "None" : `${v}%`);
const dollars = (v: number | null) => (v == null ? "None" : formatEarnings(Math.round(v * 100), true));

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
    avgDailyRate: { kind: "number", firstDir: "desc", get: (r) => r.avgDailyRate },
    onTimePct: { kind: "number", firstDir: "desc", get: (r) => r.onTimePct },
  }, { initial: { key: "utilizationPct", dir: "desc" } });
  const rows = sorted.rows;
  const fleetCards = d ? [
    { label: "Utilization", value: pct(d.fleet.utilizationPct) },
    { label: "Days Rented", value: String(d.fleet.daysRented) },
    { label: "Daily Rate", value: dollars(d.fleet.avgDailyRate) },
    { label: "On Time", value: pct(d.fleet.onTimePct) },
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="performance-fleet">
            {fleetCards.map((c) => (
              c.label === "Utilization" ? (
                <div key={c.label} className="flex items-center justify-center rounded-xl border border-border bg-white px-4 py-3">
                  <SegmentedGauge value={d.fleet.utilizationPct} label="Utilization" size="sm" />
                </div>
              ) : (
                <div key={c.label} className="rounded-xl border border-border bg-white px-4 py-3">
                  <div className="text-[12px] text-muted-foreground">{c.label}</div>
                  <div className="mt-1 text-[22px] font-semibold tabular-nums">{c.value}</div>
                </div>
              )
            ))}
          </div>
          {rows.length === 0 ? <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Vehicles Yet</p> : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full min-w-[680px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <SortableColumnHeader label="Vehicle" className="px-3 py-2 font-medium" {...sorted.header("vehicle")} />
                    {COLS.map((c) => (
                      <SortableColumnHeader key={c.id} label={c.label} title={c.help} align="right" className="px-3 py-2 text-right font-medium" {...sorted.header(c.id)} />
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
                            <span className="h-1.5 w-14 overflow-hidden rounded-full bg-[#F1F1F4]"><span className="block h-full rounded-full bg-[#16A34A]" style={{ width: `${Math.min(100, r.utilizationPct)}%` }} /></span>
                            {r.utilizationPct}%
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.daysRented}</td>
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
