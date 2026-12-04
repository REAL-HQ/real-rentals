/**
 * Fleet Performance (plan step 8, Dolmar t985u, Dec 4 2026). Pure. One row per
 * vehicle for a period: days rented, utilization, average daily rate (rent
 * collected divided by days rented) and the on time pay rate for rent due in
 * the period. Rent only, using the same collectedOn and creditedOn rules as
 * every cash total, so these figures agree with Earnings and Payments.
 */
import { addDays, collectedOn, creditedOn, etDay, isNotBilledStatus, statusOf } from "@/lib/money-rules";
import { chargeKindOf, OVERDUE_ROW_STATUSES } from "@/lib/rental-ledger";

export const PERFORMANCE_PERIODS = [
  { id: "last_30", label: "Last 30 Days" },
  { id: "last_90", label: "Last 90 Days" },
  { id: "year", label: "This Year" },
] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number]["id"];

/** Rentals that put a vehicle on the road. Reservations and cancellations are not rented days. */
export const RENTED_STATUSES: ReadonlySet<string> = new Set(["active", "closed", "returned", "completed"]);

export function performanceWindow(today: string, period: PerformancePeriod): { from: string; through: string; days: number } {
  const from = period === "year" ? `${today.slice(0, 4)}-01-01` : addDays(today, period === "last_30" ? -29 : -89);
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
  return { from, through: today, days };
}

type Rent = { id?: unknown; vehicle_id?: unknown; status?: unknown; start_date?: unknown; end_date?: unknown };
type Pay = {
  vehicle_id?: unknown; rental_id?: unknown; status?: unknown; type?: unknown; reason?: unknown; notes?: unknown;
  due_date?: unknown; paid_date?: unknown; stripe_paid_at?: unknown; net_collected?: unknown; amount?: unknown; refunded_amount?: unknown;
};

export type PerformanceRow = {
  vehicleId: string;
  daysRented: number;
  utilizationPct: number;
  rentCollected: number;
  /** Null when the vehicle had no rented days in the period. */
  avgDailyRate: number | null;
  rentDue: number;
  paidOnTime: number;
  /** Null when no rent came due in the period. */
  onTimePct: number | null;
};
export type FleetPerformance = { from: string; through: string; days: number; rows: PerformanceRow[]; fleet: Omit<PerformanceRow, "vehicleId"> };

const ymd = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const round2 = (v: number) => Math.round(v * 100) / 100;
const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : null);

export function buildFleetPerformance(input: { today: string; period: PerformancePeriod; vehicleIds: readonly string[]; rentals: readonly Rent[]; payments: readonly Pay[] }): FleetPerformance {
  const { today } = input;
  const win = performanceWindow(today, input.period);
  const rentalVehicle = new Map(input.rentals.map((r) => [String(r.id), r.vehicle_id == null ? null : String(r.vehicle_id)]));
  const vehicleOf = (p: Pay) => (p.vehicle_id != null ? String(p.vehicle_id) : rentalVehicle.get(String(p.rental_id ?? "")) ?? null);

  const days = new Map<string, Set<string>>();
  for (const r of input.rentals) {
    const st = statusOf(r);
    if (!RENTED_STATUSES.has(st) || r.vehicle_id == null) continue;
    const start = ymd(r.start_date);
    if (!start) continue;
    const end = st === "active" ? today : ymd(r.end_date) ?? start;
    let d = start > win.from ? start : win.from;
    const last = end < today ? end : today;
    const set = days.get(String(r.vehicle_id)) ?? new Set<string>();
    for (let i = 0; i < 370 && d <= last; i++, d = addDays(d, 1)) set.add(d);
    days.set(String(r.vehicle_id), set);
  }

  const collected = new Map<string, number>();
  const due = new Map<string, { due: number; onTime: number }>();
  for (const p of input.payments) {
    if (chargeKindOf(p) !== "rent") continue;
    const vid = vehicleOf(p);
    if (!vid) continue;
    const got = collectedOn(p);
    if (got && got.day >= win.from && got.day <= win.through) collected.set(vid, (collected.get(vid) ?? 0) + got.net);
    // On time pay rate: rent that came due in the period and is either paid or overdue.
    const dueDay = etDay(String(p.due_date ?? "") || null);
    if (!dueDay || dueDay < win.from || dueDay > win.through || isNotBilledStatus(p.status)) continue;
    const credit = creditedOn(p);
    const overdue = OVERDUE_ROW_STATUSES.has(statusOf(p)) || (!credit && dueDay < today);
    if (!credit && !overdue) continue;
    const slot = due.get(vid) ?? { due: 0, onTime: 0 };
    slot.due += 1;
    if (credit && (credit.daysFromDue ?? 0) <= 0) slot.onTime += 1;
    due.set(vid, slot);
  }

  const rows: PerformanceRow[] = input.vehicleIds.map((vehicleId) => {
    const rented = days.get(vehicleId)?.size ?? 0;
    const rent = round2(collected.get(vehicleId) ?? 0);
    const d = due.get(vehicleId) ?? { due: 0, onTime: 0 };
    return {
      vehicleId,
      daysRented: rented,
      utilizationPct: pct(rented, win.days) ?? 0,
      rentCollected: rent,
      avgDailyRate: rented > 0 ? round2(rent / rented) : null,
      rentDue: d.due,
      paidOnTime: d.onTime,
      onTimePct: pct(d.onTime, d.due),
    };
  });
  const sum = (k: "daysRented" | "rentCollected" | "rentDue" | "paidOnTime") => rows.reduce((a, r) => a + r[k], 0);
  const fleetDays = sum("daysRented");
  const fleetRent = round2(sum("rentCollected"));
  return {
    ...win,
    rows,
    fleet: {
      daysRented: fleetDays,
      utilizationPct: pct(fleetDays, win.days * Math.max(1, rows.length)) ?? 0,
      rentCollected: fleetRent,
      avgDailyRate: fleetDays > 0 ? round2(fleetRent / fleetDays) : null,
      rentDue: sum("rentDue"),
      paidOnTime: sum("paidOnTime"),
      onTimePct: pct(sum("paidOnTime"), sum("rentDue")),
    },
  };
}

/** Sort keys for the table. */
export const PERFORMANCE_SORTS = ["utilizationPct", "daysRented", "avgDailyRate", "onTimePct"] as const;
export type PerformanceSort = (typeof PERFORMANCE_SORTS)[number];
export function sortPerformance(rows: readonly PerformanceRow[], key: PerformanceSort): PerformanceRow[] {
  return [...rows].sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
}
