import { useQuery } from "@tanstack/react-query";
import { STATUS_COLORS, STATUS_PILL } from "@/lib/status-colors";
import type { CSSProperties } from "react";
import { useServerFn } from "@tanstack/react-start";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { getPricingSuggestions, type PricingVehicle } from "@/lib/pricing-suggestions.functions";
import { PRICING_SIGNAL_LABEL, type PricingRow, type PricingSignal } from "@/lib/pricing-suggestions";
import { formatEarnings } from "@/lib/earnings-hub";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader } from "../SortableColumnHeader";
import { VehicleRenterCell } from "../VehicleRenterCell";
import { KpiCard } from "../KpiCard";
import { useActiveVehicleRenters, type VehicleRenterInfo } from "@/lib/use-active-vehicle-renters";
import { ArrowDownRight, ArrowUpRight, Minus, Wallet } from "lucide-react";

const money = (v: number | null) => (v == null ? "None" : formatEarnings(Math.round(v * 100), v % 1 !== 0));
const TONE: Record<PricingSignal, string> = {
  raise: "",
  hold: "border-[#E4E4E8] bg-[#F6F6F8] text-[#55555E]",
  lower: "",
  no_rate: "border-[#E4E4E8] bg-white text-[#8A8A93]",
};
/** Raise is the shared green, Lower the shared yellow: tint, text tone and base-hue border from the one palette. */
const TONE_STYLE: Partial<Record<PricingSignal, CSSProperties>> = {
  raise: { ...STATUS_PILL.green, borderColor: STATUS_COLORS.green },
  lower: { ...STATUS_PILL.yellow, borderColor: STATUS_COLORS.yellow },
};

type PricingPreview = {
  today: string;
  from: string;
  through: string;
  premium: number;
  fleetMedianWeekly: number | null;
  rows: PricingRow[];
  vehicles: PricingVehicle[];
};

/**
 * Accounting > Pricing (Dolmar t993u, Dec 4 2026). Staff only, Owner tier.
 * Suggested weekly rates per vehicle from our last 90 days. Read only:
 * suggestions never change a price. Prices change only in the vehicle editor.
 */
export function PricingPanel({ refreshKey = 0, preview, previewRenters }: { refreshKey?: number; preview?: PricingPreview; previewRenters?: Map<string, VehicleRenterInfo> }) {
  const load = useServerFn(getPricingSuggestions);
  const liveRenters = useActiveVehicleRenters(!preview);
  const renters = previewRenters ?? liveRenters;
  const q = useQuery({ queryKey: ["pricing-suggestions", refreshKey], queryFn: () => load(), staleTime: 60_000, enabled: !preview });
  const d = preview ?? q.data;
  const byId = new Map((d?.vehicles ?? []).map((v) => [v.id, v]));
  const order: Record<PricingSignal, number> = { raise: 0, lower: 1, hold: 2, no_rate: 3 };
  const ordered = d ? [...d.rows].sort((a, b) => order[a.signal] - order[b.signal] || b.utilizationPct - a.utilizationPct) : [];
  const sorted = useTableSort(ordered, {
    vehicle: { kind: "text", get: (r) => {
      const v = byId.get(r.vehicleId);
      const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
      return vehicleSortText({ year: v?.year, make: v?.make, model: v?.model, plate: v?.plate, vinLast6: v?.vinLast6, label: name });
    } },
    utilization: { kind: "number", firstDir: "desc", get: (r) => r.utilizationPct },
    weekly: { kind: "number", firstDir: "desc", get: (r) => r.weeklyRate },
    suggestedWeekly: { kind: "number", firstDir: "desc", get: (r) => r.suggestedWeekly },
    signal: { kind: "status", get: (r) => PRICING_SIGNAL_LABEL[r.signal] },
  });
  const rows = sorted.rows;
  const count = (s: PricingSignal) => rows.filter((r) => r.signal === s).length;
  return (
    <section className="space-y-3" data-testid="pricing-suggestions">
      {!preview && q.isError ? <p className="text-sm text-[#D03020]">Could Not Load Pricing.</p> : null}
      {!d && q.isLoading ? <p className="text-sm text-[#55555E]">Loading</p> : null}
      {d ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="pricing-cards">
            {[
              { label: "Raise", value: String(count("raise")), tone: "green" as const, icon: ArrowUpRight },
              { label: "Lower", value: String(count("lower")), tone: "red" as const, icon: ArrowDownRight },
              { label: "Hold", value: String(count("hold")), tone: "yellow" as const, icon: Minus },
              { label: "Median Weekly", value: money(d.fleetMedianWeekly), tone: "blue" as const, icon: Wallet },
            ].map((c) => (
              <KpiCard key={c.label} title={c.label} value={c.value} icon={c.icon} tone={c.tone} />
            ))}
          </div>
          {rows.length === 0 ? <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Vehicles Yet</p> : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full min-w-[820px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <SortableColumnHeader label="Vehicle & Renter" className="px-3 py-2 font-medium" {...sorted.header("vehicle")} />
                    <SortableColumnHeader label="Utilization" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("utilization")} />
                    <SortableColumnHeader label="Weekly" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("weekly")} />
                    <SortableColumnHeader label="Suggested" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("suggestedWeekly")} />
                    <SortableColumnHeader label="Signal" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("signal")} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const v = byId.get(r.vehicleId);
                    const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
                    const renter = renters.get(r.vehicleId);
                    return (
                      <tr key={r.vehicleId} className="border-b border-[#F1F1F4] last:border-0" data-testid="pricing-row">
                        <td className="px-3 py-2 align-middle">
                          <VehicleRenterCell
                            vehicleId={preview ? null : r.vehicleId}
                            vehicle={{ year: v?.year, make: v?.make, model: v?.model, plate: v?.plate, vinLast6: v?.vinLast6, label: name }}
                            thumbnailPath={v?.thumbnailPath ?? null}
                            renterName={renter?.name ?? null}
                            renterId={renter?.renterId ?? null}
                            duration={renter?.duration ?? null}
                          />
                        </td>
                        <td className="px-3 py-2 text-center tabular-nums">{r.utilizationPct}%</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(r.weeklyRate)}</td>
                        <td className="px-3 py-2 text-center font-semibold tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(r.suggestedWeekly)}</td>
                        <td className="px-3 py-2 text-center">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11.5px] font-medium ${TONE[r.signal]}`} style={TONE_STYLE[r.signal]}>{PRICING_SIGNAL_LABEL[r.signal]}</span>
                        </td>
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
