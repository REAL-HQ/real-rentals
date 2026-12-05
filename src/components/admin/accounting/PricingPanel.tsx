import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getPricingSuggestions } from "@/lib/pricing-suggestions.functions";
import { PRICING_SIGNAL_LABEL, type PricingSignal } from "@/lib/pricing-suggestions";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { VehicleStaffPhoto } from "../VehicleStaffPhoto";

const money = (v: number | null) => (v == null ? "None" : formatEarnings(Math.round(v * 100), v % 1 !== 0));
const TONE: Record<PricingSignal, string> = {
  raise: "border-[#BBE5C8] bg-[#ECF8F0] text-[#1E7B3C]",
  hold: "border-[#E4E4E8] bg-[#F6F6F8] text-[#55555E]",
  lower: "border-[#FBD5B5] bg-[#FFF4EA] text-[#B45309]",
  no_rate: "border-[#E4E4E8] bg-white text-[#8A8A93]",
};

/**
 * Accounting > Pricing (Dolmar t993u, Dec 4 2026). Staff only, Owner tier.
 * Suggested weekly and daily rates per vehicle from our last 90 days. Read only:
 * suggestions never change a price. Prices change only in the vehicle editor.
 */
export function PricingPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const load = useServerFn(getPricingSuggestions);
  const q = useQuery({ queryKey: ["pricing-suggestions", refreshKey], queryFn: () => load(), staleTime: 60_000 });
  const d = q.data;
  const byId = new Map((d?.vehicles ?? []).map((v) => [v.id, v]));
  const order: Record<PricingSignal, number> = { raise: 0, lower: 1, hold: 2, no_rate: 3 };
  const rows = d ? [...d.rows].sort((a, b) => order[a.signal] - order[b.signal] || b.utilizationPct - a.utilizationPct) : [];
  const count = (s: PricingSignal) => rows.filter((r) => r.signal === s).length;
  return (
    <section className="space-y-3" data-testid="pricing-suggestions">
      {d ? <p className="text-[12.5px] text-muted-foreground">{formatEarningsDate(d.from)} to {formatEarningsDate(d.through)} · Suggestions Only</p> : null}
      {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load Pricing.</p> : null}
      {!d && q.isLoading ? <p className="text-sm text-[#55555E]">Loading</p> : null}
      {d ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="pricing-cards">
            {[
              { label: "Raise", value: String(count("raise")) },
              { label: "Lower", value: String(count("lower")) },
              { label: "Hold", value: String(count("hold")) },
              { label: "Median Weekly", value: money(d.fleetMedianWeekly) },
            ].map((c) => (
              <div key={c.label} className="rounded-xl border border-border bg-white px-4 py-3">
                <div className="text-[12px] text-muted-foreground">{c.label}</div>
                <div className="mt-1 text-[22px] font-semibold tabular-nums">{c.value}</div>
              </div>
            ))}
          </div>
          {rows.length === 0 ? <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Vehicles Yet</p> : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full min-w-[820px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Vehicle</th>
                    <th className="px-3 py-2 text-right font-medium" title="Days rented out of the last 90 days.">Utilization</th>
                    <th className="px-3 py-2 text-right font-medium" title="Rent collected divided by days rented.">Per Day</th>
                    <th className="px-3 py-2 text-right font-medium">Weekly</th>
                    <th className="px-3 py-2 text-right font-medium">Suggested</th>
                    <th className="px-3 py-2 text-right font-medium">Daily</th>
                    <th className="px-3 py-2 text-right font-medium">Suggested</th>
                    <th className="px-3 py-2 font-medium">Signal</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const v = byId.get(r.vehicleId);
                    const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
                    return (
                      <tr key={r.vehicleId} className="border-b border-[#F1F1F4] align-top last:border-0" data-testid="pricing-row">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <span className="h-8 w-11 shrink-0 overflow-hidden rounded bg-[#F1F1F4]"><VehicleStaffPhoto path={v?.thumbnailPath ?? null} name={name} className="h-full w-full object-cover" /></span>
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{v?.plate || "No Plate"}</span>
                              <span className="block truncate text-[11.5px] text-muted-foreground">{v?.vinLast6 ? `VIN ${v.vinLast6}` : name}</span>
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.utilizationPct}%</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(r.collectedPerDay)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(r.weeklyRate)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(r.suggestedWeekly)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(r.dailyRate)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(r.suggestedDaily)}</td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11.5px] font-medium ${TONE[r.signal]}`}>{PRICING_SIGNAL_LABEL[r.signal]}</span>
                          <div className="mt-1 max-w-[220px] text-[11.5px] text-muted-foreground">{r.reason}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11.5px] text-[#8A8A93]">Suggestions never change a price. Edit a vehicle to change its rate.</p>
        </>
      ) : null}
    </section>
  );
}
