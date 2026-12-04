import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getVehiclesCalendar } from "@/lib/vehicles-calendar.functions";
import { CALENDAR_KINDS, dayLabel } from "@/lib/vehicles-calendar";
import { formatEarningsDate } from "@/lib/earnings-hub";
import { vinLast6 } from "@/lib/vehicle-label";
import { VehicleStaffPhoto } from "./VehicleStaffPhoto";

type CalVehicle = { id: string; year?: number | null; make?: string | null; model?: string | null; license_plate?: string | null; vin?: string | null; thumbnailPath?: string | null };

/**
 * Fleet Calendar (plan step 9, Dolmar t985u, Dec 4 2026): one grid, vehicles
 * by days, like Turo's trips calendar. Booked, Reserved and Service blocks for
 * the vehicles on this page. Read only. Each vehicle shows its thumbnail,
 * plate and the last 6 of the VIN.
 */
export function VehiclesCalendar({ vehicles, onOpen }: { vehicles: CalVehicle[]; onOpen?: (id: string) => void }) {
  const load = useServerFn(getVehiclesCalendar);
  const [offset, setOffset] = useState(0);
  const ids = vehicles.map((v) => v.id);
  const q = useQuery({
    queryKey: ["fleet-calendar", ids.join(","), offset],
    queryFn: () => load({ data: { vehicleIds: ids, offsetWeeks: offset } }),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  const cal = q.data;
  const byId = new Map((cal?.rows ?? []).map((r) => [r.vehicleId, r]));
  const cols = cal?.days.length ?? 28;
  return (
    <section className="mt-3 rounded-xl border border-border bg-white p-4" data-testid="fleet-calendar" aria-label="Fleet Calendar">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="text-[15px] font-semibold">Fleet Calendar</div>
        <div className="text-[12.5px] text-muted-foreground">{cal ? `${formatEarningsDate(cal.days[0]!)} to ${formatEarningsDate(cal.days[cal.days.length - 1]!)}` : "Loading"}</div>
        <div className="ml-auto flex items-center gap-3">
          {CALENDAR_KINDS.map((k) => (
            <span key={k.id} className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: k.color }} />{k.label}</span>
          ))}
          <div className="inline-flex rounded-lg border border-border">
            <button type="button" aria-label="Previous Week" onClick={() => setOffset((o) => o - 1)} className="px-2 py-1"><ChevronLeft className="h-4 w-4" /></button>
            <button type="button" onClick={() => setOffset(0)} className="border-x border-border px-2.5 py-1 text-[12px]">Today</button>
            <button type="button" aria-label="Next Week" onClick={() => setOffset((o) => o + 1)} className="px-2 py-1"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      </div>
      {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load The Calendar.</p> : null}
      <div className="overflow-x-auto">
        <div className="min-w-[920px]">
          <div className="grid items-end border-b border-border pb-1 text-[10.5px] text-muted-foreground" style={{ gridTemplateColumns: `220px repeat(${cols}, minmax(0, 1fr))` }}>
            <div className="pl-1 font-semibold">Vehicle</div>
            {(cal?.days ?? []).map((d, i) => (
              <div key={d} className={`text-center tabular-nums ${d === cal?.today ? "font-bold text-[#D03020]" : ""}`}>{dayLabel(d, i)}</div>
            ))}
          </div>
          {vehicles.map((v) => {
            const row = byId.get(v.id);
            return (
              <div key={v.id} className="grid items-center border-b border-[#F1F1F4] py-1.5" style={{ gridTemplateColumns: `220px repeat(${cols}, minmax(0, 1fr))` }} data-testid="fleet-calendar-row">
                <button type="button" onClick={() => onOpen?.(v.id)} className="flex min-w-0 items-center gap-2 pl-1 text-left">
                  <span className="h-8 w-11 shrink-0 overflow-hidden rounded bg-[#F1F1F4]"><VehicleStaffPhoto path={v.thumbnailPath ?? null} name={[v.year, v.make, v.model].filter(Boolean).join(" ")} className="h-full w-full object-cover" /></span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-semibold">{v.license_plate || "No Plate"}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{v.vin ? `VIN ${vinLast6(v.vin)}` : [v.year, v.make, v.model].filter(Boolean).join(" ")}</span>
                  </span>
                </button>
                <div className="relative h-6" style={{ gridColumn: `2 / span ${cols}` }}>
                  {cal ? <div className="absolute inset-y-0 w-px bg-[#D03020]/40" style={{ left: `${((cal.days.indexOf(cal.today) + 0.5) / cols) * 100}%`, display: cal.days.includes(cal.today) ? undefined : "none" }} /> : null}
                  {(row?.segments ?? []).map((s) => {
                    const k = CALENDAR_KINDS.find((x) => x.id === s.kind)!;
                    return (
                      <div key={`${s.kind}-${s.start}`} title={`${k.label} ${formatEarningsDate(cal!.days[s.start]!)} to ${formatEarningsDate(cal!.days[s.start + s.span - 1]!)}`}
                        className="absolute inset-y-0.5 rounded-md text-[10.5px] font-semibold leading-5" style={{ left: `${(s.start / cols) * 100}%`, width: `${(s.span / cols) * 100}%`, background: k.color, color: k.text ?? "#FFFFFF" }}>
                        <span className="block truncate px-1.5">{s.span >= 3 ? k.label : ""}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
