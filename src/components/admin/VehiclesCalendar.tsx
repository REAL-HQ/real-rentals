import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getVehiclesCalendar } from "@/lib/vehicles-calendar.functions";
import { CALENDAR_KINDS, OPS_EVENT_TYPES, dayLabel, presentOpsTypes, type OpsEvent, type OpsEventType } from "@/lib/vehicles-calendar";
import { formatEarningsDate } from "@/lib/earnings-hub";
import { VehicleCell } from "./VehicleCell";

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
  const [hidden, setHidden] = useState<ReadonlySet<OpsEventType>>(() => new Set());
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
  // Ops Calendar: one-day markers, grouped by vehicle, minus the types switched off.
  const events: OpsEvent[] = cal?.events ?? [];
  const types = presentOpsTypes(events);
  const eventsByVehicle = new Map<string, OpsEvent[]>();
  for (const e of events) {
    if (hidden.has(e.type)) continue;
    const list = eventsByVehicle.get(e.vehicleId) ?? [];
    list.push(e);
    eventsByVehicle.set(e.vehicleId, list);
  }
  const toggle = (t: OpsEventType) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  return (
    <section className="mt-3 rounded-xl border border-border bg-white p-4" data-testid="fleet-calendar" aria-label="Fleet Calendar">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="text-[15px] font-semibold">Fleet Calendar</div>
        <div className="text-[12.5px] text-muted-foreground">{cal ? `${formatEarningsDate(cal.days[0]!)} – ${formatEarningsDate(cal.days[cal.days.length - 1]!)}` : "Loading"}</div>
        <div className="ml-auto flex flex-wrap items-center gap-3">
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
      {types.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="ops-calendar-filters" role="group" aria-label="Event Filters">
          {OPS_EVENT_TYPES.filter((t) => types.includes(t.id)).map((t) => {
            const on = !hidden.has(t.id);
            return (
              <button key={t.id} type="button" aria-pressed={on} onClick={() => toggle(t.id)} data-testid={`ops-chip-${t.id}`}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${on ? "bg-white text-foreground" : "border-border bg-[#F4F4F6] text-muted-foreground"}`}
                style={on ? { borderColor: t.color } : undefined}>
                <span className="h-2 w-2 rounded-full" style={{ background: on ? t.color : "#C7C7CC" }} />
                {t.label}
              </button>
            );
          })}
        </div>
      ) : null}
      {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load The Calendar.</p> : null}
      <div className="overflow-x-auto">
        <div className="min-w-[920px]">
          <div className="grid items-end border-b border-border pb-1 text-[10.5px] text-muted-foreground" style={{ gridTemplateColumns: `300px repeat(${cols}, minmax(0, 1fr))` }}>
            <div className="pl-1 font-semibold">Vehicle</div>
            {(cal?.days ?? []).map((d, i) => (
              <div key={d} className={`text-center tabular-nums ${d === cal?.today ? "font-bold text-[#D03020]" : ""}`}>{dayLabel(d, i)}</div>
            ))}
          </div>
          {vehicles.map((v) => {
            const row = byId.get(v.id);
            return (
              <div key={v.id} className="grid items-center border-b border-[#F1F1F4] py-1.5" style={{ gridTemplateColumns: `300px repeat(${cols}, minmax(0, 1fr))` }} data-testid="fleet-calendar-row">
                <div onClick={() => onOpen?.(v.id)} className="min-w-0 cursor-pointer pl-1 text-left">
                  <VehicleCell
                    vehicle={{ year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin }}
                    thumbnailPath={v.thumbnailPath ?? null}
                  />
                </div>
                <div className="min-w-0" style={{ gridColumn: `2 / span ${cols}` }}>
                <div className="relative h-6">
                  {cal ? <div className="absolute inset-y-0 w-px bg-[#D03020]/40" style={{ left: `${((cal.days.indexOf(cal.today) + 0.5) / cols) * 100}%`, display: cal.days.includes(cal.today) ? undefined : "none" }} /> : null}
                  {(row?.segments ?? []).map((s) => {
                    const k = CALENDAR_KINDS.find((x) => x.id === s.kind)!;
                    return (
                      <div key={`${s.kind}-${s.start}`} title={`${k.label} ${formatEarningsDate(cal!.days[s.start]!)} – ${formatEarningsDate(cal!.days[s.start + s.span - 1]!)}`}
                        className="absolute inset-y-0.5 rounded-md text-[10.5px] font-semibold leading-5" style={{ left: `${(s.start / cols) * 100}%`, width: `${(s.span / cols) * 100}%`, background: k.color, color: k.text ?? "#FFFFFF" }}>
                        <span className="block truncate px-1.5">{s.span >= 3 ? k.label : ""}</span>
                      </div>
                    );
                  })}
                </div>
                {types.length ? (
                  <div className="grid h-3.5 items-center" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} data-testid="ops-calendar-lane">
                    {Array.from({ length: cols }, (_, i) => {
                      const here = (eventsByVehicle.get(v.id) ?? []).filter((e) => e.day === i);
                      return (
                        <div key={i} className="flex items-center justify-center gap-[2px]">
                          {here.map((e) => {
                            const t = OPS_EVENT_TYPES.find((x) => x.id === e.type)!;
                            return <span key={e.type} title={`${e.title} ${formatEarningsDate(cal!.days[i]!)}`} aria-label={`${e.title} ${formatEarningsDate(cal!.days[i]!)}`} data-testid={`ops-event-${e.type}`} className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: t.color }} />;
                          })}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
