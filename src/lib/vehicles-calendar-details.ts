/**
 * Fleet Calendar details (VIB-332). Pure, read only. Adds to each Booked or
 * Reserved bar the renter and weekly rate ("Lisette · $350/wk"), to each
 * Service bar its reason and expected return, and gives every Rent Due marker
 * a state: paid (gray), upcoming (blue) or overdue (red). A payment due today
 * is never overdue until that day ends (ET).
 */
import { addDaysISO } from "@/lib/rent-standing";
import { calendarYmd, rentDueDates, type CalendarRow, type OpsEvent, type OpsRental } from "@/lib/vehicles-calendar";

export type RentDueState = "paid" | "upcoming" | "overdue";

export type SegmentDetail = {
  kind: "booked" | "reserved" | "service";
  start: number;
  span: number;
  /** Text drawn on the bar. */
  label: string;
  /** Hover text, with the booking dates. */
  title: string;
  /** Service: expected return (vehicles.available_from), for the dated marker. */
  availableFrom?: string | null;
};

export type DetailRental = OpsRental & {
  id?: unknown;
  driver_name?: unknown;
  weekly_rate?: unknown;
};

export type DetailDowntime = { vehicle_id?: unknown; started_at?: unknown; ended_at?: unknown; reason?: unknown };
export type DetailVehicle = { id?: unknown; available_from?: unknown; status?: unknown };
export type RentPayment = { rental_id?: unknown; type?: unknown; status?: unknown; due_date?: unknown };

const BOOKED = new Set(["active", "closed", "returned", "completed"]);
const RESERVED = new Set(["reserved", "on_hold", "pending_reservation"]);

export function firstName(name: unknown): string {
  const s = typeof name === "string" ? name.trim() : "";
  return s ? s.split(/\s+/)[0]! : "";
}

export function rateLabel(rate: unknown): string {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0) return "";
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 }) + "/wk";
}

function reasonLabel(reason: unknown): string {
  const s = typeof reason === "string" ? reason.trim() : "";
  if (!s) return "Service";
  if (s.toLowerCase() === "maintenance") return "Maintenance";
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
}

const shortDate = (d: string) => {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return months[Number(d.slice(5, 7)) - 1] + " " + Number(d.slice(8, 10)) + ", " + d.slice(0, 4);
};

export function buildSegmentDetails(input: {
  days: readonly string[];
  rows: readonly CalendarRow[];
  rentals: readonly DetailRental[];
  downtime: readonly DetailDowntime[];
  vehicles: readonly DetailVehicle[];
  fmtDate: (d: string) => string;
}): Map<string, SegmentDetail[]> {
  const days = input.days;
  const from = days[0]!;
  const last = days[days.length - 1]!;
  const index = new Map(days.map((d, i) => [d, i]));
  const clipStart = (d: string) => (d < from ? 0 : index.get(d) ?? days.length);
  const out = new Map<string, SegmentDetail[]>();
  const veh = new Map(input.vehicles.map((v) => [String(v.id ?? ""), v]));
  for (const row of input.rows) {
    const list: SegmentDetail[] = [];
    for (const seg of row.segments) {
      const segEnd = seg.start + seg.span - 1;
      const overlaps = (a: number, b: number) => a <= segEnd && b >= seg.start;
      if (seg.kind === "service") {
        const d = input.downtime.find((x) => {
          if (String(x.vehicle_id ?? "") !== row.vehicleId) return false;
          const s = calendarYmd(x.started_at);
          if (!s) return false;
          const e = calendarYmd(x.ended_at) ?? last;
          return overlaps(clipStart(s), e > last ? days.length - 1 : index.get(e) ?? -1);
        });
        const v = veh.get(row.vehicleId);
        const af = calendarYmd(v?.available_from);
        const reason = reasonLabel(d?.reason);
        const ended = d ? calendarYmd(d.ended_at) : null;
        const back = af && af >= from ? af : ended;
        const label = back ? reason + " · Back " + shortDate(back) : reason;
        const s0 = d ? calendarYmd(d.started_at) : null;
        list.push({ kind: "service", start: seg.start, span: seg.span, label, title: label + (s0 ? " · Since " + input.fmtDate(s0) : ""), availableFrom: af });
        continue;
      }
      const want = seg.kind === "reserved" ? RESERVED : BOOKED;
      const match = input.rentals.find((r) => {
        if (String(r.vehicle_id ?? "") !== row.vehicleId) return false;
        const st = String(r.status ?? "").toLowerCase();
        if (!want.has(st)) return false;
        const s = calendarYmd(r.start_date);
        if (!s) return false;
        const e = calendarYmd(r.end_date) ?? (st === "active" ? last : s);
        return overlaps(clipStart(s), e > last ? days.length - 1 : index.get(e) ?? -1);
      });
      const kindLabel = seg.kind === "reserved" ? "Reserved" : "Booked";
      if (!match) {
        list.push({ kind: seg.kind, start: seg.start, span: seg.span, label: kindLabel, title: kindLabel });
        continue;
      }
      const who = firstName(match.driver_name);
      const rate = rateLabel(match.weekly_rate);
      const label = [who || kindLabel, rate].filter(Boolean).join(" · ");
      const s = calendarYmd(match.start_date)!;
      const e = calendarYmd(match.end_date);
      const dates = input.fmtDate(s) + " – " + (e ? input.fmtDate(e) : "Open");
      const fullName = typeof match.driver_name === "string" && match.driver_name.trim() ? match.driver_name.trim() : kindLabel;
      list.push({ kind: seg.kind, start: seg.start, span: seg.span, label: seg.kind === "reserved" ? "Reserved · " + label : label, title: fullName + " · " + kindLabel + " " + dates + (rate ? " · " + rate : "") });
    }
    out.set(row.vehicleId, list);
  }
  return out;
}

/** Rent due state for one due date. */
export function rentDueState(due: string, today: string, paid: boolean): RentDueState {
  if (paid) return "paid";
  return due < today ? "overdue" : "upcoming";
}

/**
 * Rent Due markers for the window, past dates included so paid weeks show.
 * Paid: a paid rent payment with that due date, or a date before the rental's
 * next payment due. Otherwise overdue when before today, else upcoming.
 */
export function buildRentDueMarkers(input: {
  today: string;
  days: readonly string[];
  rentals: readonly DetailRental[];
  payments: readonly RentPayment[];
}): Array<OpsEvent & { state: RentDueState }> {
  const index = new Map(input.days.map((d, i) => [d, i]));
  const from = input.days[0]!;
  const through = input.days[input.days.length - 1]!;
  const paidKeys = new Set<string>();
  for (const p of input.payments) {
    if (String(p.status ?? "").toLowerCase() !== "paid") continue;
    const t = String(p.type ?? "rent").toLowerCase();
    if (t !== "rent") continue;
    const d = calendarYmd(p.due_date);
    if (d) paidKeys.add(String(p.rental_id ?? "") + "|" + d);
  }
  const out: Array<OpsEvent & { state: RentDueState }> = [];
  for (const r of input.rentals) {
    const vid = String(r.vehicle_id ?? "");
    if (!vid) continue;
    // rentDueDates starts at today; start it at the window start to include past weeks.
    const dates = rentDueDates(r, from, through, from);
    const next = calendarYmd(r.next_payment_due);
    for (const d of dates) {
      const i = index.get(d);
      if (i == null) continue;
      const paid = paidKeys.has(String(r.id ?? "") + "|" + d) || (!!next && d < next);
      const state = rentDueState(d, input.today, paid);
      const word = state === "paid" ? "Paid" : state === "overdue" ? "Overdue" : d === input.today ? "Due Today" : "Upcoming";
      out.push({ vehicleId: vid, day: i, type: "rent_due", title: "Rent Due · " + word, state });
    }
  }
  void addDaysISO;
  return out;
}
