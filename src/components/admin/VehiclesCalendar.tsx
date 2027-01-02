import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getVehiclesCalendar } from "@/lib/vehicles-calendar.functions";
import { OPS_EVENT_TYPES, dayLabel, presentOpsTypes, type OpsEvent, type OpsEventType } from "@/lib/vehicles-calendar";
import type { RentDueState, SegmentDetail } from "@/lib/vehicles-calendar-details";
import { formatEarningsDate } from "@/lib/earnings-hub";
import { VehicleCardPhoto } from "./VehicleCardPhoto";
import { DateNav, type DateZoom } from "./DateNav";

type CalVehicle = { id: string; year?: number | null; make?: string | null; model?: string | null; license_plate?: string | null; vin?: string | null; thumbnailPath?: string | null; aiPhotoPath?: string | null; available_from?: string | null; unit_number?: string | null };

const BAR: Record<string, { bg: string; text: string; label: string }> = {
  booked: { bg: "#DCFCE7", text: "#166534", label: "Booked" },
  reserved: { bg: "#FEF9C3", text: "#854D0E", label: "Reserved" },
  service: { bg: "#FFEDD5", text: "#9A3412", label: "Service" },
};
const RENT_DUE_COLOR: Record<RentDueState, string> = { paid: "#9CA3AF", upcoming: "#2563EB", overdue: "#DC2626" };
const PICKUP_COLOR = "#7C3AED";

const weekdayOf = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))).getUTCDay();

/**
 * Fleet Calendar (plan step 9, Dolmar t985u, Dec 4 2026): one grid, vehicles
 * by days. VIB-332 redesign: bars name the renter and weekly rate, one compact
 * legend, rent-due markers on the bar (paid gray, upcoming blue, overdue red),
 * pickup markers in their own color, muted orange service bars, today line,
 * weekend shading, month dividers, AI thumbnails, and the shared date jump
 * with zoom.
 */
export function VehiclesCalendar({ vehicles, onOpen }: { vehicles: CalVehicle[]; onOpen?: (id: string) => void }) {
  const load = useServerFn(getVehiclesCalendar);
  const [offset, setOffset] = useState(0);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [span, setSpan] = useState<DateZoom>("month");
  const [hidden, setHidden] = useState<ReadonlySet<OpsEventType>>(() => new Set());
  const ids = vehicles.map((v) => v.id);
  const q = useQuery({
    queryKey: ["fleet-calendar", ids.join(","), offset, anchor, span],
    queryFn: () => load({ data: { vehicleIds: ids, offsetWeeks: offset, span, anchor } }),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  const cal = q.data;
  const byId = new Map((cal?.rows ?? []).map((r) => [r.vehicleId, r]));
  const detailById = new Map((cal?.details ?? []).map((r) => [r.vehicleId, r.segments]));
  const cols = cal?.days.length ?? 28;
  const events: OpsEvent[] = cal?.events ?? [];
  const rentDue = cal?.rentDue ?? [];
  const types = presentOpsTypes(events);
  const eventsByVehicle = new Map<string, OpsEvent[]>();
  for (const e of events) {
    if (hidden.has(e.type) || e.type === "rent_due") continue;
    const list = eventsByVehicle.get(e.vehicleId) ?? [];
    list.push(e);
    eventsByVehicle.set(e.vehicleId, list);
  }
  const dueByVehicle = new Map<string, typeof rentDue>();
  if (!hidden.has("rent_due")) {
    for (const e of rentDue) {
      const list = dueByVehicle.get(e.vehicleId) ?? [];
      list.push(e);
      dueByVehicle.set(e.vehicleId, list);
    }
  }
  const toggle = (t: OpsEventType) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  const today = cal?.today ?? new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const viewedDay = cal?.days?.[Math.min(cal.days.length - 1, span === "2w" ? 3 : span === "quarter" ? 14 : 7)] ?? today;
  const jump = (day: string) => { setAnchor(day); setOffset(0); };
  const goToday = () => { setAnchor(null); setOffset(0); };
  const step = span === "2w" ? 2 : span === "quarter" ? 13 : 4;
  const days = cal?.days ?? [];
  const todayIdx = days.indexOf(today);
  const pct = (i: number) => (i / cols) * 100;
  return (
    <section className="mt-3 rounded-xl border border-border bg-white p-4" data-testid="fleet-calendar" aria-label="Fleet Calendar">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="text-[15px] font-semibold">Fleet Calendar</div>
        <DateNav
          testId="fleet-calendar-nav"
          label={cal ? formatEarningsDate(cal.days[0]!) + " – " + formatEarningsDate(cal.days[cal.days.length - 1]!) : "Loading"}
          viewedDay={viewedDay}
          today={today}
          onJump={jump}
          onPrev={() => setOffset((o) => o - step)}
          onNext={() => setOffset((o) => o + step)}
          onToday={goToday}
          todayActive={!anchor && offset === 0}
          zoom={span}
          onZoom={(z) => setSpan(z)}
          prevLabel="Previous"
          nextLabel="Next"
        />
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="fleet-calendar-legend" role="group" aria-label="Legend">
          {(["booked", "reserved", "service"] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground"><span className="h-2.5 w-2.5 rounded-[3px] border" style={{ background: BAR[k]!.bg, borderColor: BAR[k]!.text + "55" }} />{BAR[k]!.label}</span>
          ))}
          {types.includes("pickup") ? (
            <button type="button" aria-pressed={!hidden.has("pickup")} onClick={() => toggle("pickup")} data-testid="ops-chip-pickup" className={"inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] " + (hidden.has("pickup") ? "text-muted-foreground/50 line-through" : "text-muted-foreground")}>
              <span className="inline-block h-0 w-0 border-x-[4px] border-t-[6px] border-x-transparent" style={{ borderTopColor: PICKUP_COLOR }} />Pickup
            </button>
          ) : null}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground"><span className="h-2 w-2 rounded-full" style={{ background: RENT_DUE_COLOR.paid }} />Paid</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground"><span className="h-2 w-2 rounded-full" style={{ background: RENT_DUE_COLOR.upcoming }} />Rent Due</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground"><span className="h-2 w-2 rounded-full" style={{ background: RENT_DUE_COLOR.overdue }} />Overdue</span>
          {OPS_EVENT_TYPES.filter((t) => types.includes(t.id) && t.id !== "pickup" && t.id !== "rent_due").map((t) => {
            const on = !hidden.has(t.id);
            return (
              <button key={t.id} type="button" aria-pressed={on} onClick={() => toggle(t.id)} data-testid={"ops-chip-" + t.id}
                className={"inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] " + (on ? "text-muted-foreground" : "text-muted-foreground/50 line-through")}>
                <span className="h-2 w-2 rounded-full" style={{ background: on ? t.color : "#C7C7CC" }} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>
      {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load The Calendar.</p> : null}
      <div className="overflow-x-auto">
        <div className={"[--fleet-label-w:196px] sm:[--fleet-label-w:260px] " + (span === "quarter" ? "min-w-[1100px] sm:min-w-[1500px]" : "min-w-[760px] sm:min-w-[920px]")}>
          <div className="grid items-end border-b border-border pb-1 text-[10.5px] text-muted-foreground" style={{ gridTemplateColumns: "var(--fleet-label-w) repeat(" + cols + ", minmax(0, 1fr))" }}>
            <div className="pl-1 font-semibold">Vehicle</div>
            {days.map((d, i) => {
              const wk = weekdayOf(d);
              const isToday = d === today;
              const monthStart = i > 0 && d.slice(8, 10) === "01";
              return (
                <div key={d} data-today={isToday ? "true" : undefined} className={"relative py-0.5 text-center tabular-nums " + (isToday ? "rounded-md bg-[#111114] font-bold text-white" : wk === 0 || wk === 6 ? "text-[#9CA3AF]" : "") + (monthStart ? " border-l border-[#C7C7CC]" : "")}>
                  {dayLabel(d, i)}
                </div>
              );
            })}
          </div>
          {vehicles.map((v) => {
            const row = byId.get(v.id);
            const details: SegmentDetail[] = detailById.get(v.id) ?? [];
            const name = [v.year, v.make, v.model].filter(Boolean).join(" ");
            const dues = dueByVehicle.get(v.id) ?? [];
            return (
              <div key={v.id} className="grid items-center border-b border-[#F1F1F4] py-1.5" style={{ gridTemplateColumns: "var(--fleet-label-w) repeat(" + cols + ", minmax(0, 1fr))" }} data-testid="fleet-calendar-row">
                <div onClick={() => onOpen?.(v.id)} className="flex min-w-0 cursor-pointer items-center gap-2 pl-1 text-left">
                  <span className="h-9 w-12 shrink-0 overflow-hidden rounded-md bg-[#F1F2F5]">
                    <VehicleCardPhoto path={v.aiPhotoPath ?? null} name={name} compact />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-semibold text-foreground">{name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{[v.unit_number, v.license_plate].filter(Boolean).join(" · ")}</span>
                  </span>
                </div>
                <div className="relative min-w-0" style={{ gridColumn: "2 / span " + cols }}>
                  <div className="pointer-events-none absolute inset-0 grid" style={{ gridTemplateColumns: "repeat(" + cols + ", minmax(0, 1fr))" }} aria-hidden="true">
                    {days.map((d, i) => {
                      const wk = weekdayOf(d);
                      const monthStart = i > 0 && d.slice(8, 10) === "01";
                      return <div key={d} className={(wk === 0 || wk === 6 ? "bg-[#F6F6F8] " : "") + (monthStart ? "border-l border-[#D4D4DA]" : "")} />;
                    })}
                  </div>
                  <div className="relative h-7">
                    {(row?.segments ?? []).map((s, si) => {
                      const d = details.find((x) => x.start === s.start && x.kind === s.kind) ?? details[si];
                      const b = BAR[s.kind]!;
                      const label = d?.label ?? b.label;
                      const title = d?.title ?? b.label + " " + formatEarningsDate(days[s.start]!) + " – " + formatEarningsDate(days[s.start + s.span - 1]!);
                      const segDues = s.kind === "service" ? [] : dues.filter((e) => e.day >= s.start && e.day < s.start + s.span);
                      return (
                        <div key={s.kind + "-" + s.start} title={title}
                          data-testid={"fleet-bar-" + s.kind}
                          className="absolute inset-y-0.5 overflow-hidden rounded-md text-[10.5px] font-semibold leading-6"
                          style={{ left: "calc(" + pct(s.start) + "% + 1px)", width: "calc(" + pct(s.span) + "% - 2px)", background: b.bg, color: b.text, boxShadow: "inset 0 0 0 1px " + b.text + "33" }}>
                          <span className="block truncate px-1.5">{s.span >= 2 ? label : ""}</span>
                          {segDues.map((e) => (
                            <span key={"due-" + e.day} title={e.title + " " + formatEarningsDate(days[e.day]!)} aria-label={e.title + " " + formatEarningsDate(days[e.day]!)} data-testid="rent-due-marker" data-state={e.state}
                              className="absolute bottom-[3px] h-[6px] w-[6px] -translate-x-1/2 rounded-full ring-1 ring-white"
                              style={{ left: ((e.day - s.start + 0.5) / s.span) * 100 + "%", background: RENT_DUE_COLOR[e.state] }} />
                          ))}
                        </div>
                      );
                    })}
                    {dues.filter((e) => !(row?.segments ?? []).some((s) => s.kind !== "service" && e.day >= s.start && e.day < s.start + s.span)).map((e) => (
                      <span key={"due-off-" + e.day} title={e.title + " " + formatEarningsDate(days[e.day]!)} data-testid="rent-due-marker" data-state={e.state}
                        className="absolute bottom-[3px] h-[6px] w-[6px] -translate-x-1/2 rounded-full"
                        style={{ left: pct(e.day) + pct(1) / 2 + "%", background: RENT_DUE_COLOR[e.state] }} />
                    ))}
                    {(eventsByVehicle.get(v.id) ?? []).filter((e) => e.type === "pickup").map((e) => (
                      <span key={"pickup-" + e.day} title={"Pickup " + formatEarningsDate(days[e.day]!)} aria-label={"Pickup " + formatEarningsDate(days[e.day]!)} data-testid="ops-event-pickup"
                        className="absolute top-0 h-0 w-0 -translate-x-1/2 border-x-[4px] border-t-[6px] border-x-transparent" style={{ left: pct(e.day) + pct(1) / 2 + "%", borderTopColor: PICKUP_COLOR }} />
                    ))}
                    {(() => {
                      const af = typeof v.available_from === "string" ? v.available_from.slice(0, 10) : "";
                      if (!af || af < today || !days.includes(af)) return null;
                      const i = days.indexOf(af);
                      const d = { availableFrom: af };
                      const dt = new Date(d.availableFrom! + "T12:00:00");
                      const text = "Available: " + dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
                      return (
                        <span key={"avail-" + i} data-testid="fleet-available-marker" title={text}
                          className="absolute top-1/2 z-[2] -translate-y-1/2 whitespace-nowrap rounded-full border border-[#FDE047] bg-[#FEF9C3] px-1.5 text-[10px] font-semibold leading-4 text-[#854D0E]"
                          style={{ left: "calc(" + (pct(i) + pct(1) / 2) + "% - 4px)" }}>
                          {text}
                        </span>
                      );
                    })()}
                  </div>
                  {types.some((t) => t !== "pickup" && t !== "rent_due") ? (
                    <div className="relative grid h-3 items-center" style={{ gridTemplateColumns: "repeat(" + cols + ", minmax(0, 1fr))" }} data-testid="ops-calendar-lane">
                      {Array.from({ length: cols }, (_, i) => {
                        const here = (eventsByVehicle.get(v.id) ?? []).filter((e) => e.day === i && e.type !== "pickup");
                        return (
                          <div key={i} className="flex items-center justify-center gap-[2px]">
                            {here.map((e) => {
                              const t = OPS_EVENT_TYPES.find((x) => x.id === e.type)!;
                              return <span key={e.type} title={e.title + " " + formatEarningsDate(days[i]!)} aria-label={e.title + " " + formatEarningsDate(days[i]!)} data-testid={"ops-event-" + e.type} className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ background: t.color }} />;
                            })}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {todayIdx >= 0 ? <div className="pointer-events-none absolute inset-y-0 z-[1] w-[2px] -translate-x-1/2 bg-[#D03020]" style={{ left: pct(todayIdx) + pct(1) / 2 + "%" }} data-testid="fleet-today-line" /> : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
