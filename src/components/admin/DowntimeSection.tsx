import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarX2, TrendingDown, Wrench } from "lucide-react";
import { getVehicleDowntime, type DowntimeResponse } from "@/lib/vehicle-downtime.functions";
import { monthLabel } from "@/lib/vehicle-downtime";
import { fmtDate } from "@/lib/date-format";
import { KpiCard } from "./KpiCard";
import { SectionCard } from "./ui";

const money = (n: number | null) => (n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD" }));
const TH = "px-3 py-2 text-center text-[11px] font-medium uppercase tracking-wide text-[#6B6B75] whitespace-nowrap";
const TD = "px-3 py-2 text-center tabular-nums whitespace-nowrap";

/**
 * Downtime on the vehicle profile (Dolmar t1544u): days out of service per
 * month and estimated lost rent (days x weekly rate / 7). Managers only.
 */
export function DowntimeSection({ vehicleId, preview }: { vehicleId: string; preview?: DowntimeResponse }) {
  const load = useServerFn(getVehicleDowntime);
  const q = useQuery({ queryKey: ["vehicle-downtime", vehicleId], queryFn: () => load({ data: { vehicleId } }), enabled: !preview, staleTime: 60_000, retry: 1 });
  const res = preview ?? q.data;
  return (
    <SectionCard title="Downtime" subtitle="Estimate" icon={<Wrench className="w-4 h-4" strokeWidth={1.75} />}>
      {!res ? <div className="text-[13px] text-[#9A9AA3]">Loading</div> : res.status !== "ready" ? (
        <div className="text-[13px] text-[#9A9AA3]">{res.reason}</div>
      ) : !res.report.trackedFrom ? (
        <div className="text-[13px] text-[#9A9AA3]" data-testid="downtime-empty">No Downtime Recorded</div>
      ) : (
        <div className="space-y-4" data-testid="downtime">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <KpiCard title="Downtime Days" tone="red" icon={CalendarX2} value={res.report.totalDays.toLocaleString("en-US")} testId="downtime-days" />
            <KpiCard title="Lost Rent" tone="red" icon={TrendingDown} value={money(res.report.totalLostRent)} testId="downtime-lost" />
          </div>
          <div className="text-[11px] text-[#9A9AA3]">Since {fmtDate(res.report.trackedFrom.slice(0, 10))}</div>
          <div className="overflow-x-auto rounded-lg border border-[#EDEDF0]">
            <table className="w-full text-[13px]" data-testid="downtime-months">
              <thead className="bg-[#FAFAFB]"><tr><th className={TH}>Month</th><th className={TH}>Downtime Days</th><th className={TH}>Lost Rent</th></tr></thead>
              <tbody>
                {res.report.months.map((m) => (
                  <tr key={m.month} className="border-t border-[#F1F1F4]">
                    <td className={TD}>{monthLabel(m.month)}</td>
                    <td className={TD}>{m.days}</td>
                    <td className={`${TD} ${m.lostRent ? "text-[#DC2626]" : ""}`}>{money(m.lostRent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
