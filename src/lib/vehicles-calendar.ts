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

export const calendarYmd = (v: unknown): string | null => {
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
  const days = Array.from({ length: Math.max(1, Math.min(92, input.dayCount)) }, (_, i) => addDaysISO(input.from, i));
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
    const start = calendarYmd(r.start_date);
    if (RESERVED_STATUSES.has(s)) paint(r.vehicle_id, start, calendarYmd(r.end_date) ?? start, "reserved");
    else if (BOOKED_STATUSES.has(s)) paint(r.vehicle_id, start, s === "active" ? calendarYmd(r.end_date) ?? last : calendarYmd(r.end_date) ?? start, "booked");
  }
  for (const d of input.downtime) paint(d.vehicle_id, calendarYmd(d.started_at), calendarYmd(d.ended_at) ?? last, "service");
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
export type CalendarSpan = "2w" | "month" | "quarter";
export const CALENDAR_SPAN_DAYS: Record<CalendarSpan, number> = { "2w": 14, month: 28, quarter: 91 };

/**
 * The window: a week back and three weeks ahead, 28 days (Month). Zoom presets
 * (VIB-332): 2 Weeks shows 3 days back, Quarter 14 days back. anchorShiftDays
 * moves the whole window, for jumping to a date.
 */
export function calendarWindow(today: string, offsetWeeks = 0, span: CalendarSpan = "month", anchorShiftDays = 0): { from: string; dayCount: number } {
  const back = span === "2w" ? 3 : span === "quarter" ? 14 : 7;
  return { from: addDaysISO(today, -back + offsetWeeks * 7 + anchorShiftDays), dayCount: CALENDAR_SPAN_DAYS[span] };
}

/** Days from `today` to `day`, for turning a picked date into a window shift. */
export function daysBetweenISO(today: string, day: string): number {
  const a = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)));
  const b = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return Math.round((b - a) / 86400000);
}

/**
 * Ops Calendar events (VIB-326, Jan 2 2027): one-day markers on the Fleet
 * Calendar for Pickup, Return, Rent Due, Registration Expires, Service Due
 * and Available. Read only and pure. Renter names never appear. A type
 * shows (and gets a filter chip) only when it has at least one event in the
 * window.
 */
export type OpsEventType = "pickup" | "return" | "rent_due" | "registration" | "service_due" | "available";
export const OPS_EVENT_TYPES: readonly { id: OpsEventType; label: string; color: string }[] = [
  { id: "pickup", label: "Pickup", color: "#15803D" },
  { id: "return", label: "Return", color: "#475569" },
  { id: "rent_due", label: "Rent Due", color: "#1D4ED8" },
  { id: "registration", label: "Registration Expires", color: "#7C3AED" },
  { id: "service_due", label: "Service Due", color: "#DC2626" },
  { id: "available", label: "Available", color: "#A16207" },
];
export type OpsRental = CalendarRental & {
  next_payment_due?: unknown;
  weekly_rate?: unknown;
  billing_cadence?: unknown;
  pause_started_on?: unknown;
  pause_resume_on?: unknown;
};
export type OpsVehicle = { id?: unknown; registration_expires_on?: unknown; available_from?: unknown };
export type OpsSchedule = { vehicle_id?: unknown; next_due_on?: unknown; item?: unknown; is_active?: unknown };
export type OpsEvent = { vehicleId: string; day: number; type: OpsEventType; title: string };

const PICKUP_STATUSES: ReadonlySet<string> = new Set(["active", "closed", "returned", "completed", "reserved", "on_hold", "pending_reservation"]);
const ENDED_STATUSES: ReadonlySet<string> = new Set(["closed", "returned", "completed"]);

/** Weekly rent dates from rentals.next_payment_due, today onward, skipping a pause. */
export function rentDueDates(r: OpsRental, from: string, through: string, today: string): string[] {
  if (String(r.status ?? "").toLowerCase() !== "active") return [];
  if (String(r.billing_cadence ?? "weekly").toLowerCase() === "daily") return [];
  const due = calendarYmd(r.next_payment_due);
  const weekly = Number(r.weekly_rate ?? 0);
  if (!due || !(weekly > 0)) return [];
  const start = calendarYmd(r.start_date);
  const end = calendarYmd(r.end_date);
  const pauseFrom = calendarYmd(r.pause_started_on);
  const pauseTo = calendarYmd(r.pause_resume_on);
  const lo = [from, today, start ?? from].sort().at(-1)!;
  // Step back from the next due date in whole weeks to the first date on or after lo.
  let d = due;
  while (d > lo) d = addDaysISO(d, -7);
  while (d < lo) d = addDaysISO(d, 7);
  const out: string[] = [];
  for (let i = 0; i < 20 && d <= through; i++, d = addDaysISO(d, 7)) {
    if (end && d > end) break;
    if (pauseFrom && d >= pauseFrom && (!pauseTo || d < pauseTo)) continue;
    out.push(d);
  }
  return out;
}

export function buildOpsEvents(input: {
  today: string;
  days: readonly string[];
  vehicleIds: readonly string[];
  rentals: readonly OpsRental[];
  vehicles: readonly OpsVehicle[];
  schedules: readonly OpsSchedule[];
}): OpsEvent[] {
  const index = new Map(input.days.map((d, i) => [d, i]));
  const from = input.days[0]!;
  const through = input.days[input.days.length - 1]!;
  const wanted = new Set(input.vehicleIds);
  const out: OpsEvent[] = [];
  const seen = new Set<string>();
  const add = (vid: unknown, day: string | null, type: OpsEventType, title: string) => {
    const vehicleId = String(vid ?? "");
    if (!day || !wanted.has(vehicleId)) return;
    const i = index.get(day);
    if (i == null) return;
    const key = vehicleId + "|" + i + "|" + type;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ vehicleId, day: i, type, title });
  };
  const label = (t: OpsEventType) => OPS_EVENT_TYPES.find((x) => x.id === t)!.label;
  for (const r of input.rentals) {
    const s = String(r.status ?? "").toLowerCase();
    const start = calendarYmd(r.start_date);
    if (PICKUP_STATUSES.has(s)) add(r.vehicle_id, start, "pickup", label("pickup"));
    const end = calendarYmd(r.end_date);
    if (end && (ENDED_STATUSES.has(s) || s === "active")) add(r.vehicle_id, end, "return", label("return"));
    for (const d of rentDueDates(r, from, through, input.today)) add(r.vehicle_id, d, "rent_due", label("rent_due"));
  }
  for (const v of input.vehicles) {
    add(v.id, calendarYmd(v.registration_expires_on), "registration", label("registration"));
    const af = calendarYmd(v.available_from);
    if (af && af >= input.today) add(v.id, af, "available", label("available"));
  }
  for (const m of input.schedules) {
    if (m.is_active === false) continue;
    const item = typeof m.item === "string" && m.item.trim() ? m.item.trim() : "";
    add(m.vehicle_id, calendarYmd(m.next_due_on), "service_due", item ? label("service_due") + " · " + item : label("service_due"));
  }
  const order = new Map(OPS_EVENT_TYPES.map((t, i) => [t.id, i]));
  return out.sort((a, b) => a.day - b.day || order.get(a.type)! - order.get(b.type)!);
}

/** Types with at least one event, in display order: only these get a chip. */
export function presentOpsTypes(events: readonly OpsEvent[]): OpsEventType[] {
  const have = new Set(events.map((e) => e.type));
  return OPS_EVENT_TYPES.filter((t) => have.has(t.id)).map((t) => t.id);
}
