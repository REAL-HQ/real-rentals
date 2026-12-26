/**
 * Fleet Performance (plan step 8, Dolmar t985u, Dec 4 2026). Pure. One row per
 * vehicle for a period: days rented, utilization, average daily rate (rent
 * collected divided by days rented) and the on time pay rate for rent due in
 * the period. Rent only, using the same collectedOn and creditedOn rules as
 * every cash total, so these figures agree with Earnings and Payments.
 */
import { addDays, collectedOn, creditedOn, etDay, isNotBilledStatus, statusOf, weekStart } from "@/lib/money-rules";
import { chargeKindOf, coveredRentIds, ledgerPaymentFromRow, OVERDUE_ROW_STATUSES, standingOf } from "@/lib/rental-ledger";
import { effectiveDueDate, parsePaymentDeal } from "@/lib/payment-deal";
import { COVER_EARLY_DAYS, COVER_LATE_DAYS, coveringPaymentDate, day, daysBetween, isDailyPlanRentRow, isPaidRent, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";

export const PERFORMANCE_PERIODS = [
  { id: "last_30", label: "Last 30 Days" },
  { id: "last_90", label: "Last 90 Days" },
  { id: "year", label: "This Year" },
] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number]["id"];

/** Rentals that put a vehicle on the road. Reservations and cancellations are not rented days. */
export const RENTED_STATUSES: ReadonlySet<string> = new Set(["active", "closed", "returned", "completed"]);

/**
 * Cars that belong in Performance (table, fleet cards, Pricing and the Owner view): not sold,
 * archived, or retired. Archived and retired cars are leaving the fleet, so counting their idle
 * days would drag fleet utilization down. Retired wins even when archived_at is also set.
 */
export function isPerformanceVehicle(v: { status?: unknown; archived_at?: unknown }): boolean {
  const status = String(v.status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (status === "retired" || status === "onboarding") return false;
  if (v.archived_at) return false;
  return status !== "sold" && status !== "archived";
}

/** Days this car has been in the fleet inside the window, from created_at through today. */
export function inFleetDays(createdAt: unknown, win: { from: string; through: string }, today: string): number {
  const born = etDay(createdAt == null ? null : String(createdAt));
  const start = born && born > win.from ? born : win.from;
  const end = win.through < today ? win.through : today;
  if (start > end) return 0;
  return Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000) + 1;
}

export function performanceWindow(today: string, period: PerformancePeriod): { from: string; through: string; days: number } {
  const from = period === "year" ? `${today.slice(0, 4)}-01-01` : addDays(today, period === "last_30" ? -29 : -89);
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
  return { from, through: today, days };
}

type Rent = { id?: unknown; vehicle_id?: unknown; status?: unknown; start_date?: unknown; end_date?: unknown; weekly_rate?: unknown };
export type PerformanceSwap = { rentalId?: unknown; rental_id?: unknown; fromVehicleId?: unknown; from_vehicle_id?: unknown; toVehicleId?: unknown; to_vehicle_id?: unknown; completedAt?: unknown; completed_at?: unknown; weeklyRate?: unknown; weekly_rate?: unknown };
type Pay = {
  id?: unknown; balance_due?: unknown; late_fees?: unknown;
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
  /** Days Rented / 7, one decimal. Sort and math use daysRented. */
  weeksRented: number;
  /** This car's in-fleet days inside the window. */
  windowDays?: number;
  /** Elapsed days in the period minus days rented. Never negative. Same day count Utilization divides by. */
  daysIdle: number;
  /**
   * The weekly price. From the rental(s) that had the car in the period (rentals.weekly_rate), averaged
   * by the days each one had it when there were several. A car with no rented day in the period shows
   * its listed rate (vehicles.weekly_rate). Null when neither is set, or when the reader sent no rates.
   */
  weeklyRate: number | null;
  weeklyRateSource: "rental" | "listed" | null;
  /** How many different rental rates went into the average. 0 for a listed rate. */
  weeklyRateCount: number;
};
export type FleetPerformance = { from: string; through: string; days: number; rows: PerformanceRow[]; fleet: Omit<PerformanceRow, "vehicleId"> };

/** A rent row whose notes say its Stripe invoice was voided and has no collected money: nothing came due on it. */
const VOIDED_INVOICE = /\binvoice\b[^.\n]{0,60}\bvoid(?:ed)?\b|\bvoid(?:ed)?\b[^.\n]{0,30}\binvoice\b/i;
function invoiceVoided(notes: unknown): boolean {
  return VOIDED_INVOICE.test(String(notes ?? ""));
}

const ymd = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const round2 = (v: number) => Math.round(v * 100) / 100;
const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : null);

const positive = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? round2(n) : null;
};

/** "7.6 wks": Days Rented / 7 to one decimal. One format everywhere. */
export function weeksRentedOf(daysRented: number): number {
  return Math.round((Math.max(0, daysRented) / 7) * 10) / 10;
}
export function formatWeeksRented(daysRented: number): string {
  return `${weeksRentedOf(daysRented).toFixed(1)} wks`;
}

/** Days in the period that have gone by, minus the days rented. Never below 0. */
export function daysIdleOf(periodDays: number, daysRented: number): number {
  return Math.max(0, periodDays - daysRented);
}

export type WeeklyRateSlot = { weighted: number; days: number; distinct: Set<number> };
export type WeeklyRateFact = Pick<PerformanceRow, "weeklyRate" | "weeklyRateSource" | "weeklyRateCount">;

/**
 * Rented days per vehicle inside a period, and each rental's weekly rate weighted by the days it
 * had the car there. The one Weekly Rate rule: Performance and Earnings > By Vehicle both use it.
 * Days after today, or after the period's last day, never count.
 */
export function rentedDaysAndRates(
  rentals: readonly Rent[],
  win: { from: string; through: string },
  today: string,
  swaps: readonly PerformanceSwap[] = [],
  listedWeeklyRates?: Readonly<Record<string, unknown>>,
): { days: Map<string, Set<string>>; rates: Map<string, WeeklyRateSlot> } {
  const days = new Map<string, Set<string>>();
  const rates = new Map<string, WeeklyRateSlot>();
  const cap = win.through < today ? win.through : today;
  const swapDay = (s: PerformanceSwap) => etDay(String(s.completedAt ?? s.completed_at ?? "")) ?? ymd(s.completedAt ?? s.completed_at);
  for (const r of rentals) {
    const st = statusOf(r);
    if (!RENTED_STATUSES.has(st) || r.vehicle_id == null) continue;
    const start = ymd(r.start_date);
    if (!start) continue;
    const end = st === "active" ? today : ymd(r.end_date) ?? start;
    const mine = swaps
      .filter((s) => String(s.rentalId ?? s.rental_id ?? "") === String(r.id) && swapDay(s))
      .slice()
      .sort((a, b) => String(swapDay(a)).localeCompare(String(swapDay(b))));
    const segments: { vehicleId: string; from: string; through: string; rate: number | null }[] = [];
    let cursor = start;
    let vehicleId = mine.length ? String(mine[0]!.fromVehicleId ?? mine[0]!.from_vehicle_id ?? r.vehicle_id) : String(r.vehicle_id);
    for (const swap of mine) {
      const on = swapDay(swap)!;
      const lastOld = addDays(on, -1);
      if (lastOld >= cursor) {
        const listed = positive(listedWeeklyRates?.[vehicleId]);
        const swapRate = positive(swap.weeklyRate ?? swap.weekly_rate);
        const rate = listed != null && swapRate != null && listed !== swapRate ? listed : positive(r.weekly_rate);
        segments.push({ vehicleId, from: cursor, through: lastOld, rate });
      }
      cursor = on;
      vehicleId = String(swap.toVehicleId ?? swap.to_vehicle_id ?? vehicleId);
    }
    segments.push({ vehicleId, from: cursor, through: end, rate: positive(mine.at(-1)?.weeklyRate ?? mine.at(-1)?.weekly_rate) ?? positive(r.weekly_rate) });
    for (const seg of segments) {
      let d = seg.from > win.from ? seg.from : win.from;
      const last = seg.through < cap ? seg.through : cap;
      if (d > last) continue;
      const set = days.get(seg.vehicleId) ?? new Set<string>();
      let own = 0;
      for (let i = 0; i < 370 && d <= last; i++, d = addDays(d, 1)) { set.add(d); own += 1; }
      days.set(seg.vehicleId, set);
      if (seg.rate != null && own > 0) {
        const slot = rates.get(seg.vehicleId) ?? { weighted: 0, days: 0, distinct: new Set<number>() };
        slot.weighted += seg.rate * own;
        slot.days += own;
        slot.distinct.add(seg.rate);
        rates.set(seg.vehicleId, slot);
      }
    }
  }
  return { days, rates };
}

/** A car's Weekly Rate: the day-weighted rental rate, else its listed rate, else none. */
export function weeklyRateOf(rated: WeeklyRateSlot | undefined, listedRate: unknown): WeeklyRateFact {
  const listed = rated ? null : positive(listedRate);
  return {
    weeklyRate: rated ? round2(rated.weighted / rated.days) : listed,
    weeklyRateSource: rated ? "rental" : listed != null ? "listed" : null,
    weeklyRateCount: rated ? rated.distinct.size : 0,
  };
}

export function buildFleetPerformance(input: {
  today: string; period: PerformancePeriod; vehicleIds: readonly string[]; rentals: readonly Rent[]; payments: readonly Pay[];
  /** vehicles.weekly_rate by vehicle id, for cars with no rented day in the period. Omit to leave Weekly Rate blank for them. */
  listedWeeklyRates?: Readonly<Record<string, unknown>>;
  /** Daily rent plans by rental id (app_settings.daily_rent_plans), so a daily-plan day is covered only by money applied to it, as in Bookings. Omit for none. */
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  /**
   * Recorded week covers (rental_payment_covers): payment id to the due date of the rent week it pays.
   * A covering payment is judged against that week's due date, so a week paid after it was due counts as
   * late even when the payment row carries a later date. Omit for none.
   */
  weekCovers?: ReadonlyMap<string, string> | null;
  /** Payment id to its active deal's Move Due date (deal-schedule.ts movedDueByPayment). */
  movedDue?: ReadonlyMap<string, string> | null;
  swaps?: readonly PerformanceSwap[] | null;
  /** vehicles.created_at by id, so utilization uses each car's own in-fleet days. */
  createdAt?: Readonly<Record<string, unknown>>;
}): FleetPerformance {
  const { today } = input;
  const win = performanceWindow(today, input.period);
  const rentalVehicle = new Map(input.rentals.map((r) => [String(r.id), r.vehicle_id == null ? null : String(r.vehicle_id)]));
  const vehicleOf = (p: Pay) => {
    const rentalId = p.rental_id == null ? "" : String(p.rental_id);
    const paid = p.paid_date == null ? null : String(p.paid_date).slice(0, 10);
    if (rentalId && paid && (input.swaps ?? []).length) {
      const mine = (input.swaps ?? []).filter((s) => String(s.rentalId ?? s.rental_id ?? "") === rentalId && (s.completedAt ?? s.completed_at));
      if (mine.length) {
        const done = mine.filter((s) => String(etDay(String(s.completedAt ?? s.completed_at ?? "")) ?? "").slice(0, 10) <= paid).sort((a, b) => String(a.completedAt ?? a.completed_at).localeCompare(String(b.completedAt ?? b.completed_at)));
        if (!done.length) return String(mine[0]!.fromVehicleId ?? mine[0]!.from_vehicle_id ?? p.vehicle_id ?? rentalVehicle.get(rentalId) ?? "") || null;
        return String(done[done.length - 1]!.toVehicleId ?? done[done.length - 1]!.to_vehicle_id ?? p.vehicle_id ?? "") || null;
      }
    }
    return p.vehicle_id != null ? String(p.vehicle_id) : rentalVehicle.get(rentalId) ?? null;
  };

  const { days, rates } = rentedDaysAndRates(input.rentals, win, today, input.swaps ?? [], input.listedWeeklyRates);

  // Open rent rows the rent ledger already treats as paid by another payment (a stale failed or overdue
  // row a later payment settled). One rent week is one due: the stale row counts once, on time only when
  // the covering payment came by its due date (or its deal date), late otherwise. A weekly paid row that
  // only settled that stale week is the same due, so it is not counted again.
  const plans = input.dailyPlans ?? null;
  const ledgerRows = input.payments.map((p) => ledgerPaymentFromRow(p as Record<string, unknown>));
  const standings: StandingPayment[] = ledgerRows.map(standingOf);
  const covered = coveredRentIds(ledgerRows, plans);
  const byRental = new Map<string, StandingPayment[]>();
  ledgerRows.forEach((lp, i) => { if (lp.rentalId) (byRental.get(lp.rentalId) ?? byRental.set(lp.rentalId, []).get(lp.rentalId)!).push(standings[i]!); });
  const dueDayOf = (p: Pay) => etDay(effectiveDueDate({ notes: p.notes, due_date: p.due_date == null ? null : String(p.due_date), status: p.status }) ?? null);
  const coverDay = new Map<number, string | null>();
  const absorbed = new Set<number>();
  input.payments.forEach((p, i) => {
    const lp = ledgerRows[i]!;
    if (!lp.id || !covered.has(lp.id) || creditedOn(p)) return;
    const plan = lp.rentalId ? plans?.get(lp.rentalId) ?? null : null;
    const peers = lp.rentalId ? byRental.get(lp.rentalId) ?? [] : [];
    coverDay.set(i, coveringPaymentDate(standings[i]!, peers, { dailyPlan: plan }));
    // A daily-plan day: the paying row is its own day's due, so nothing is folded in.
    if (plan && isDailyPlanRentRow(standings[i]!, plan)) return;
    const own = day(lp.dueDate);
    const eff = dueDayOf(p);
    if (!own || !eff || eff < win.from || eff > win.through) return;
    ledgerRows.forEach((q, j) => {
      if (j === i || q.rentalId !== lp.rentalId || !isPaidRent(standings[j]!) || !(Number(q.amount) > 0.004)) return;
      const qd = day(q.dueDate) ?? day(q.paidDate);
      if (!qd) return;
      const off = daysBetween(own, qd);
      if (off >= -COVER_EARLY_DAYS && off <= COVER_LATE_DAYS) absorbed.add(j);
    });
  });

  const collected = new Map<string, number>();
  const due = new Map<string, { due: number; onTime: number }>();
  const dailyWeeks = new Map<string, { vehicleId: string; lastDue: string; days: { paid: boolean; paidDay: string | null }[] }>();
  input.payments.forEach((p, i) => {
    if (chargeKindOf(p) !== "rent") return;
    const vid = vehicleOf(p);
    if (!vid) return;
    const got = collectedOn(p);
    if (got && got.day >= win.from && got.day <= win.through) collected.set(vid, (collected.get(vid) ?? 0) + got.net);
    // On time pay rate: rent that came due in the period and is either paid or overdue.
    // The due date Bookings uses: a payment deal moves an open row to the agreed day (payment-deal.ts).
    const coverDue = p.id != null ? input.weekCovers?.get(String(p.id)) ?? null : null;
    const dueDay = coverDue ?? dueDayOf(p);
    if (!dueDay || dueDay < win.from || dueDay > win.through || isNotBilledStatus(p.status)) return;
    // A $0 row (a zero-dollar record of a week settled elsewhere) is not a payment that came due.
    if (!(Number(p.amount) > 0.004)) return;
    // Already counted as the stale week it settled.
    if (absorbed.has(i)) return;
    // The agreed date: an active deal's Move Due line, else a legacy payment deal tag (rows before deals).
    const dealDue = (p.id != null ? input.movedDue?.get(String(p.id)) : undefined) ?? parsePaymentDeal(p.notes)?.due ?? null;
    const slot = due.get(vid) ?? { due: 0, onTime: 0 };
    const credit = creditedOn(p);
    // A recorded cover: one due, the week it pays, on time only when paid by that week's due date (or a later deal date).
    if (coverDue && credit) {
      const limit = dealDue && dealDue > coverDue ? dealDue : coverDue;
      slot.due += 1;
      if (credit.paidDay <= limit) slot.onTime += 1;
      due.set(vid, slot);
      return;
    }
    if (!credit && coverDay.has(i)) {
      const cover = coverDay.get(i) ?? null;
      const limit = dealDue && dealDue > dueDay ? dealDue : dueDay;
      slot.due += 1;
      if (cover && cover <= limit) slot.onTime += 1;
      due.set(vid, slot);
      return;
    }
    // Its Stripe invoice was voided: nothing came due on this row.
    if (!credit && invoiceVoided(p.notes)) return;
    // Due today is not late yet, even after a failed attempt (due-today.ts, Dolmar Dec 15 2026).
    const overdue = dueDay < today && (OVERDUE_ROW_STATUSES.has(statusOf(p)) || !credit);
    if (!credit && !overdue) return;
    const plan = ledgerRows[i]?.rentalId ? plans?.get(ledgerRows[i]!.rentalId!) ?? null : null;
    // A daily plan is one rent week, not seven dues. Autopay that posts just after
    // midnight still belongs to the day before only when the paid day is on or before
    // that week's last due day.
    if (plan && isDailyPlanRentRow(standings[i]!, plan) && ledgerRows[i]?.rentalId) {
      const key = `${ledgerRows[i]!.rentalId}|${weekStart(dueDay)}`;
      const week = dailyWeeks.get(key) ?? { vehicleId: vid, lastDue: dueDay, days: [] };
      if (dueDay > week.lastDue) week.lastDue = dueDay;
      week.days.push({ paid: credit != null, paidDay: credit?.paidDay ?? null });
      dailyWeeks.set(key, week);
      return;
    }
    slot.due += 1;
    // A paid row is on time when paid by its own due date, or by the date a payment deal moved it to.
    const late = credit != null && (credit.daysFromDue ?? 0) > 0 && !(dealDue && credit.paidDay <= dealDue);
    if (credit && !late) slot.onTime += 1;
    due.set(vid, slot);
  });
  for (const week of dailyWeeks.values()) {
    // The week is not a due until its last day has ended, unless every day is already paid.
    if (week.lastDue >= today && week.days.some((d) => !d.paid)) continue;
    const slot = due.get(week.vehicleId) ?? { due: 0, onTime: 0 };
    slot.due += 1;
    if (week.days.every((d) => d.paid && d.paidDay != null && d.paidDay <= week.lastDue)) slot.onTime += 1;
    due.set(week.vehicleId, slot);
  }

  const rows: PerformanceRow[] = input.vehicleIds.map((vehicleId) => {
    const rented = days.get(vehicleId)?.size ?? 0;
    const rent = round2(collected.get(vehicleId) ?? 0);
    const d = due.get(vehicleId) ?? { due: 0, onTime: 0 };
    const fleetDays = input.createdAt ? inFleetDays(input.createdAt[vehicleId], win, today) : win.days;
    return {
      weeksRented: weeksRentedOf(rented),
      daysIdle: daysIdleOf(fleetDays, rented),
      windowDays: fleetDays,
      ...weeklyRateOf(rates.get(vehicleId), input.listedWeeklyRates?.[vehicleId]),
      vehicleId,
      daysRented: rented,
      utilizationPct: pct(rented, fleetDays) ?? 0,
      rentCollected: rent,
      avgDailyRate: rented > 0 ? round2(rent / rented) : null,
      rentDue: d.due,
      paidOnTime: d.onTime,
      onTimePct: pct(d.onTime, d.due),
    };
  });
  const sum = (k: "daysRented" | "rentCollected" | "rentDue" | "paidOnTime") => rows.reduce((a, r) => a + r[k], 0);
  const fleetDays = sum("daysRented");
  const fleetWindow = rows.reduce((a, r) => a + (r.windowDays ?? win.days), 0);
  const fleetRent = round2(sum("rentCollected"));
  // Fleet Weekly Rate: every rental rate in the period, weighted by its rented days. Listed rates of idle cars stay out.
  const fleetRate = [...rates.values()].reduce((a, r) => ({ weighted: a.weighted + r.weighted, days: a.days + r.days }), { weighted: 0, days: 0 });
  return {
    ...win,
    rows,
    fleet: {
      daysRented: fleetDays,
      utilizationPct: pct(fleetDays, fleetWindow || win.days * Math.max(1, rows.length)) ?? 0,
      rentCollected: fleetRent,
      avgDailyRate: fleetDays > 0 ? round2(fleetRent / fleetDays) : null,
      rentDue: sum("rentDue"),
      paidOnTime: sum("paidOnTime"),
      onTimePct: pct(sum("paidOnTime"), sum("rentDue")),
      weeksRented: weeksRentedOf(fleetDays),
      daysIdle: daysIdleOf(fleetWindow || win.days * rows.length, fleetDays),
      weeklyRate: fleetRate.days > 0 ? round2(fleetRate.weighted / fleetRate.days) : null,
      weeklyRateSource: fleetRate.days > 0 ? "rental" : null,
      weeklyRateCount: new Set([...rates.values()].flatMap((r) => [...r.distinct])).size,
    },
  };
}

/** Sort keys for the table. */
export const PERFORMANCE_SORTS = ["utilizationPct", "daysRented", "weeksRented", "daysIdle", "weeklyRate", "avgDailyRate", "onTimePct"] as const;
export type PerformanceSort = (typeof PERFORMANCE_SORTS)[number];
export function sortPerformance(rows: readonly PerformanceRow[], key: PerformanceSort): PerformanceRow[] {
  // Weeks Rented sorts by the days under it, so 7.6 wks (53 d) and 7.6 wks (54 d) keep their order.
  const k = key === "weeksRented" ? "daysRented" : key;
  return [...rows].sort((a, b) => (b[k] ?? -1) - (a[k] ?? -1));
}
