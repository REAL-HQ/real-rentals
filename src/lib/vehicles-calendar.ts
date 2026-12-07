/**
 * Fleet Calendar (plan step 9, Dolmar t985u, Dec 4 2026). Pure. Vehicles by
 * days: Booked (an active or past rental), Reserved (reserved, on hold or
 * pending reservation), Service (vehicle downtime), or Open. Renter names
 * never appear. Pricing suggestions stay for a later phase.
 */
import { addDaysISO } from "@/lib/rent-standing";
import { MONTH_LABELS } from "@/lib/earnings-hub";
import { STATUS_COLORS } from "@/lib/status-colors";

export type CalendarKind = "booked" | "reserved" | "service" | "open";
export const CALENDAR_KINDS: readonly { id: Exclude<CalendarKind, "open">; label: string; color: string; text?: string }[] = [
  { id: "booked", label: "Booked", color: STATUS_COLORS.green },
  { id: "reserved", label: "Reserved", color: STATUS_COLORS.yellow, text: "#111114" },
  { id: "service", label: "Service", color: STATUS_COLORS.red },
];
export const RESERVED_STATUSES: ReadonlySet<string> = new Set(["reserved", "on_hold", "pending_reservation"]);
const BOOKED_STATUSES: ReadonlySet<string> = new Set(["active", "closed", "returned", "completed"]);

export type CalendarRental = { vehicle_id?: unknown; status?: unknown; start_date?: unknown; end_date?: unknown };
export type CalendarDowntime = { vehicle_id?: unknown; started_at?: unknown; ended_at?: unknown };
export type CalendarSegment = { kind: Exclude<CalendarKind, "open">; start: number; span: number };
export type CalendarRow = { vehicleId: string; cells: CalendarKind[]; segments: CalendarSegment[]; bookedDays: number };
export type FleetCalendar = { from: string; days: string[]; rows: CalendarRow[] };

const ymd = (v: unknown): string | null => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  if (v.length === 10) return v;
  // Timestamps are read on the Eastern calendar.
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v.slice(0, 10);
  return d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
};

/** Service beats Booked beats Reserved when they overlap on one day. */
const RANK: Record<CalendarKind, number> = { open: 0, reserved: 1, booked: 2, service: 3 };

export function buildFleetCalendar(input: {
  today: string;
  from: string;
  dayCount: number;
  vehicleIds: readonly string[];
  rentals: readonly CalendarRental[];
  downtime: readonly CalendarDowntime[];
}): FleetCalendar {
  const days = Array.from({ length: Math.max(1, Math.min(62, input.dayCount)) }, (_, i) => addDaysISO(input.from, i));
  const last = days[days.length - 1]!;
  const index = new Map(days.map((d, i) => [d, i]));
  const rows = new Map<string, CalendarKind[]>(input.vehicleIds.map((id) => [id, days.map(() => "open" as CalendarKind)]));
  const paint = (vid: unknown, start: string | null, end: string | null, kind: CalendarKind) => {
    const cells = rows.get(String(vid ?? ""));
    if (!cells || !start) return;
    const a = start < input.from ? input.from : start;
    const b = !end || end > last ? last : end;
    for (let d = a; d <= b; d = addDaysISO(d, 1)) {
      const i = index.get(d);
      if (i == null) break;
      if (RANK[kind] > RANK[cells[i]!]) cells[i] = kind;
    }
  };
  for (const r of input.rentals) {
    const s = String(r.status ?? "").toLowerCase();
    const start = ymd(r.start_date);
    if (RESERVED_STATUSES.has(s)) paint(r.vehicle_id, start, ymd(r.end_date) ?? start, "reserved");
    else if (BOOKED_STATUSES.has(s)) paint(r.vehicle_id, start, s === "active" ? ymd(r.end_date) ?? last : ymd(r.end_date) ?? start, "booked");
  }
  for (const d of input.downtime) paint(d.vehicle_id, ymd(d.started_at), ymd(d.ended_at) ?? last, "service");
  return {
    from: input.from,
    days,
    rows: input.vehicleIds.map((vehicleId) => {
      const cells = rows.get(vehicleId)!;
      return { vehicleId, cells, segments: segmentsOf(cells), bookedDays: cells.filter((c) => c === "booked").length };
    }),
  };
}

export function segmentsOf(cells: readonly CalendarKind[]): CalendarSegment[] {
  const out: CalendarSegment[] = [];
  for (let i = 0; i < cells.length; i++) {
    const k = cells[i]!;
    if (k === "open") continue;
    const prev = out[out.length - 1];
    if (prev && prev.kind === k && prev.start + prev.span === i) prev.span += 1;
    else out.push({ kind: k, start: i, span: 1 });
  }
  return out;
}

/** Header labels: "Dec 4" on the first day and the 1st of a month, else the day number. */
export function dayLabel(day: string, i: number): string {
  const d = Number(day.slice(8, 10));
  return i === 0 || d === 1 ? `${MONTH_LABELS[Number(day.slice(5, 7)) - 1]} ${d}` : String(d);
}

/** The window: a week back and three weeks ahead, 28 days. */
export function calendarWindow(today: string, offsetWeeks = 0): { from: string; dayCount: number } {
  return { from: addDaysISO(today, -7 + offsetWeeks * 7), dayCount: 28 };
}
