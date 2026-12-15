// The one rent-standing rule every payment display reads: Bookings > Active
// (Due, Overdue, Late), Drivers Payment column, Payments Outstanding, the late
// fee sweep and the rent reminders. Pure; no database or Stripe access.
//
// Why this exists (Schrita Thomas, Nov 19 2026): her Nov 16 rent row stayed
// "Overdue" with a late fee after she paid $350 through a Payment Link on Nov 18,
// because the Overdue badge counted from rentals.next_payment_due and the oldest
// unpaid row, while the Due cell showed the latest row of any type ("Paid").
// Here a rent week counts as settled when paid rent rows billed for that week
// (due -EARLY_PAYMENT_DAYS .. due+6) add up to what the week owes, whatever row
// the payment landed on. Late fees and waivers stay with the late fee ledger.
//
// Daily rent (Regina, Nov 16 2026: $50/day while her weekly autopay is paused):
// a rental with a daily plan owes dailyRate for every ET day from startsOn
// through today. Paid rent rows dated startsOn or later pay those days in order.
// Weekly rows due on or after startsOn are replaced by the plan and owe nothing.
//
// A daily-plan rent row is covered only by money that applies to that day
// (Dec 3 2026: a $100 payment due Nov 30 was covering the failed Dec 2 $50
// because Nov 30 sits inside the weekly window). A payment due on that day,
// an explicit day list, or a larger daily payment spread forward from its own
// due date one day at a time. A later day is not covered once earlier days
// have used the money. Weekly rent still uses the cover window below.
import { isRentRow, paymentCategory, type CategorizableRow } from "@/lib/payment-category";

export const COVER_EARLY_DAYS = 2; // same as EARLY_PAYMENT_DAYS in stripe-link.ts
export const COVER_LATE_DAYS = 6;

/** Statuses that mean a row still owes rent. A row in Collections ('collections') is a debt
 *  tracked on Payments > Collections: no late fees, reminders or Overdue for it. */
export const UNPAID_RENT_STATUSES = new Set(["failed", "overdue", "past_due", "late", "unpaid", "current"]);
/** Statuses that mean the row is closed and owes nothing. */
const EXCLUDED = new Set(["void", "waived", "cancelled", "canceled", "refunded"]);

export type StandingPayment = CategorizableRow & {
  status: string | null;
  amount: number | string | null;
  balanceDue?: number | string | null;
  lateFees?: number | string | null;
  dueDate: string | null;
  paidDate?: string | null;
  /**
   * Days this payment explicitly pays, in order. When set, a daily-plan
   * payment covers these days and no others (it does not also spill forward).
   */
  allocatedDates?: readonly string[] | null;
  createdAt?: string | null;
  stripeInvoiceId?: string | null;
  stripePaymentIntentId?: string | null;
};

export type DailyRentPlan = { dailyRate: number; startsOn: string; endsOn?: string | null; note?: string | null };

export type RentStanding = {
  cadence: "weekly" | "daily";
  /** Next rent due date after everything paid is applied (ET date), or null. */
  nextDue: string | null;
  /** Days past the oldest unsettled rent day/week. 0 = Current; null = no due date at all. */
  overdueDays: number | null;
  /** Due date of the oldest unsettled rent week or unpaid daily-rent day, or null. */
  oldestOwedDue: string | null;
  /** Rent still owed now (no late fees), dollars. Daily: includes today's day. */
  rentOwed: number;
  /** Unpaid rent rows that a later payment already covers (ledger rows to close). */
  coveredRows: StandingPayment[];
  /** Weekly rent rows the daily plan replaced (they owe nothing). */
  supersededRows: StandingPayment[];
  /** Daily plan only. */
  daily?: { rate: number; startsOn: string; daysCharged: number; paidSince: number; paidThrough: string | null };
  /** Late fees accrue only on weekly rent; a daily plan carries none. */
  lateFeesApply: boolean;
};

const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

export function day(value: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return m ? m[1] : null;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

export function addDaysISO(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function status(p: StandingPayment): string {
  return String(p.status ?? "").trim().toLowerCase();
}

export function isPaidRent(p: StandingPayment): boolean {
  return isRentRow(p) && status(p) === "paid";
}

export function isOpenRent(p: StandingPayment): boolean {
  return isRentRow(p) && UNPAID_RENT_STATUSES.has(status(p)) && !EXCLUDED.has(status(p));
}

/**
 * Paid rent billed for the week starting `due` (rows dated due-2 .. due+6).
 * A $0 row never counts. A payment dated inside a daily plan does not count
 * toward the first weekly period after that plan ends (Regina, Nov 23 2026:
 * Nov 21 and 22 $50s were making the Nov 23 $350 week read as $250).
 */
export function paidTowardWeek(
  due: string,
  payments: StandingPayment[],
  opts?: { dailyPlan?: DailyRentPlan | null },
): number {
  const plan = opts?.dailyPlan ?? null;
  const planEnd = plan?.endsOn ?? null;
  let total = 0;
  for (const p of payments) {
    if (!isPaidRent(p)) continue;
    if (n(p.amount) <= 0.004) continue;
    const d = day(p.dueDate) ?? day(p.paidDate);
    if (!d) continue;
    if (plan && planEnd && due > planEnd && d >= plan.startsOn && d <= planEnd) continue;
    const off = daysBetween(due, d);
    if (off >= -COVER_EARLY_DAYS && off <= COVER_LATE_DAYS) total += n(p.amount);
  }
  return r2(total);
}

function uniqueDays(values: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const d = day(value);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

/**
 * Days a payment names outright. `allocatedDates` wins. Notes may say
 * `allocated_days: 2026-11-30, 2026-12-01` or `for days: 2026-11-30, 2026-12-01`.
 * Absent when the payment does not name days, so the due-date spread applies.
 */
export function explicitDailyDates(p: StandingPayment): string[] | null {
  if (p.allocatedDates && p.allocatedDates.length) {
    const days = uniqueDays(p.allocatedDates);
    return days.length ? days : null;
  }
  const notes = typeof p.notes === "string" ? p.notes : "";
  const m = /(?:allocated[_ ]days|for days)\s*:\s*(\d{4}-\d{2}-\d{2}(?:[\s,;]+\d{4}-\d{2}-\d{2})*)/i.exec(notes);
  if (!m) return null;
  const days = uniqueDays(m[1].split(/[\s,;]+/));
  return days.length ? days : null;
}

function planContains(plan: DailyRentPlan, due: string): boolean {
  if (due < plan.startsOn) return false;
  if (plan.endsOn && due > plan.endsOn) return false;
  return true;
}

/** An open rent row billed as one or more days of a daily plan, on a day the plan covers. */
export function isDailyPlanRentRow(row: StandingPayment, plan: DailyRentPlan | null | undefined): boolean {
  if (!plan || !isDailyPlanCharge(row, plan)) return false;
  const due = day(row.dueDate);
  return !!due && planContains(plan, due);
}

/** Put `amount` on `dates` in order, one daily rate per day, the remainder on the last day. */
function sliceOntoDay(dates: readonly string[], amount: number, rate: number, target: string): number {
  let left = amount;
  for (let i = 0; i < dates.length; i++) {
    if (left <= 0.004) return 0;
    const take = i === dates.length - 1 ? left : Math.min(left, rate);
    if (dates[i] === target) return r2(Math.max(0, take));
    left = r2(left - take);
  }
  return 0;
}

/**
 * Paid rent that applies to one daily-plan day. A payment due on that day
 * counts. An explicit day list counts only those days. A paid daily charge
 * larger than one day is applied from its own due date, one day at a time
 * ($100 due Nov 30 at $50/day covers Nov 30 and Dec 1, and nothing after).
 * Money used on an earlier day does not cover a later one.
 */
export function paidTowardDailyDay(due: string, payments: StandingPayment[], plan: DailyRentPlan): number {
  let total = 0;
  for (const p of payments) {
    if (!isPaidRent(p) || n(p.amount) <= 0.004) continue;
    const explicit = explicitDailyDates(p);
    if (explicit) {
      total += sliceOntoDay(explicit, n(p.amount), plan.dailyRate, due);
      continue;
    }
    const d = day(p.dueDate) ?? day(p.paidDate);
    if (!d) continue;
    if (isDailyPlanCharge(p, plan)) {
      const count = Math.max(1, Math.round(n(p.amount) / plan.dailyRate));
      const dates = Array.from({ length: count }, (_, i) => addDaysISO(d, i));
      total += sliceOntoDay(dates, n(p.amount), plan.dailyRate, due);
      continue;
    }
    if (d === due) total += n(p.amount);
  }
  return r2(total);
}

/** Money that settles one open rent row: the day's share for a daily-plan charge, otherwise the weekly window. */
export function paidForOpenRent(
  row: StandingPayment,
  payments: StandingPayment[],
  opts?: { dailyPlan?: DailyRentPlan | null },
): number {
  const due = day(row.dueDate);
  if (!due) return 0;
  const plan = opts?.dailyPlan ?? null;
  if (plan && isDailyPlanRentRow(row, plan)) return paidTowardDailyDay(due, payments, plan);
  return paidTowardWeek(due, payments, opts);
}

/**
 * The week's rent is paid and only late fees are left on the row: balance_due
 * is positive and no more than late_fees (a multi-week Payment Link paid the
 * rent; Damon, Nov 22 2026). balance_due defaults to 0, so a 0 balance alone
 * never counts. The fees stay owed in the late fee ledger.
 */
export function onlyLateFeesLeft(row: StandingPayment): boolean {
  if (row.balanceDue == null || row.balanceDue === "" || row.lateFees == null || row.lateFees === "") return false;
  const bal = n(row.balanceDue), fees = n(row.lateFees);
  return fees > 0 && bal > 0 && bal <= fees + 0.005;
}

/**
 * An open rent row is settled when paid rent covers its rent amount.
 * Weekly rent uses the cover window. A daily-plan charge uses only the money
 * that applies to its day (paidForOpenRent).
 */
export function isRentRowCovered(
  row: StandingPayment,
  payments: StandingPayment[],
  opts?: { dailyPlan?: DailyRentPlan | null },
): boolean {
  const due = day(row.dueDate);
  if (!due || !isOpenRent(row)) return false;
  if (onlyLateFeesLeft(row)) return true;
  const owed = n(row.amount);
  return owed > 0 && paidForOpenRent(row, payments, opts) + 0.005 >= owed;
}

/**
 * The latest paid date (else due date) of rent that settled this row.
 * A daily-plan charge uses the payment that applied money to that day.
 * Weekly rent uses the same cover window as paidTowardWeek.
 */
export function coveringPaymentDate(
  row: StandingPayment,
  payments: StandingPayment[],
  opts?: { dailyPlan?: DailyRentPlan | null },
): string | null {
  const due = day(row.dueDate);
  if (!due || !isRentRowCovered(row, payments, opts)) return null;
  const plan = opts?.dailyPlan ?? null;
  if (plan && isDailyPlanRentRow(row, plan)) {
    let best: string | null = null;
    for (const p of payments) {
      if (paidTowardDailyDay(due, [p], plan) <= 0.004) continue;
      const when = day(p.paidDate) ?? day(p.dueDate);
      if (when && (!best || when > best)) best = when;
    }
    return best;
  }
  const planEnd = plan?.endsOn ?? null;
  let best: string | null = null;
  for (const p of payments) {
    if (!isPaidRent(p)) continue;
    if (n(p.amount) <= 0.004) continue;
    const d = day(p.dueDate) ?? day(p.paidDate);
    if (!d) continue;
    if (plan && planEnd && due > planEnd && d >= plan.startsOn && d <= planEnd) continue;
    const off = daysBetween(due, d);
    if (off < -COVER_EARLY_DAYS || off > COVER_LATE_DAYS) continue;
    const when = day(p.paidDate) ?? d;
    if (!best || when > best) best = when;
  }
  return best;
}

/**
 * A 1-3 day invoice at the daily rate (Regina's $50 or a $100/$150 catch-up).
 * A weekly $350 row is not this, even when $350 is a multiple of $50.
 */
export function isDailyPlanCharge(row: StandingPayment, plan: DailyRentPlan): boolean {
  const amt = n(row.amount);
  if (amt <= 0 || plan.dailyRate <= 0) return false;
  const days = amt / plan.dailyRate;
  return days >= 0.995 && days <= 3.005 && Math.abs(days - Math.round(days)) < 0.01;
}

/** Validated plan from app_settings.daily_rent_plans[rentalId]. Null when absent or malformed. */
export function readDailyPlan(value: unknown): DailyRentPlan | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const rate = Number(v.dailyRate ?? v.daily_rate);
  const startsOn = day(String(v.startsOn ?? v.starts_on ?? ""));
  if (!Number.isFinite(rate) || rate <= 0 || !startsOn) return null;
  const endsOn = day(String(v.endsOn ?? v.ends_on ?? "")) ?? null;
  return { dailyRate: rate, startsOn, endsOn, note: typeof v.note === "string" ? v.note : null };
}

export function readDailyPlans(value: unknown): Map<string, DailyRentPlan> {
  const out = new Map<string, DailyRentPlan>();
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [rentalId, plan] of Object.entries(value as Record<string, unknown>)) {
    const p = readDailyPlan(plan);
    if (p) out.set(rentalId, p);
  }
  return out;
}

/** The plan in force on `today` (started, not ended). */
export function activeDailyPlan(plan: DailyRentPlan | null | undefined, today: string): DailyRentPlan | null {
  if (!plan) return null;
  if (plan.startsOn > today) return null;
  if (plan.endsOn && plan.endsOn < today) return null;
  return plan;
}

/** A paid Reservation Fee already applied to week 1 rent (notes carry credited_week1). */
export function isCreditedWeek1Fee(p: StandingPayment): boolean {
  return paymentCategory(p) === "reservation" && status(p) === "paid" && /credited_week1/.test(String(p.notes ?? ""));
}

/**
 * Credited Reservation Fees count as paid rent for the rental's first week (Kameron, Dec 15 2026:
 * $300 balance + $50 credited fee read as $50 still owed). Dated on the start date when known.
 */
function creditedWeek1AsRent(payments: StandingPayment[], startDate: string | null | undefined): StandingPayment[] {
  const start = day(startDate ?? null);
  return payments.filter(isCreditedWeek1Fee).map((p) => ({
    ...p,
    type: "rent",
    reason: "rent",
    notes: null,
    status: "paid",
    dueDate: start ?? p.dueDate,
    paidDate: start ?? p.paidDate ?? null,
    stripeInvoiceId: null,
    stripePaymentIntentId: null,
  }));
}

export function rentStanding(args: {
  today: string;
  nextPaymentDue: string | null;
  weeklyRate: number | null;
  payments: StandingPayment[];
  dailyPlan?: DailyRentPlan | null;
  /** The rental's start date: a credited Reservation Fee pays toward the week starting here. */
  startDate?: string | null;
}): RentStanding {
  const { today } = args;
  const rent = [...args.payments.filter(isRentRow), ...creditedWeek1AsRent(args.payments, args.startDate)];
  const plan = activeDailyPlan(args.dailyPlan, today);
  const weekly = n(args.weeklyRate);
  const cover = { dailyPlan: args.dailyPlan ?? null };

  // Weekly invoices in the plan window are replaced by the daily plan. A
  // daily $50/$100/$150 invoice is not: it still bills that day (Regina Dec 2 2026).
  const supersededRows = plan
    ? rent.filter((p) => isOpenRent(p) && (day(p.dueDate) ?? "") >= plan.startsOn && !isDailyPlanCharge(p, plan))
    : [];
  const superseded = new Set(supersededRows);
  const open = rent.filter((p) => isOpenRent(p) && !superseded.has(p));
  const coveredRows = open.filter((p) => isRentRowCovered(p, rent, cover));
  const covered = new Set(coveredRows);
  const owedRows = open.filter((p) => !covered.has(p) && day(p.dueDate) != null);

  let oldestWeekly: string | null = null;
  let weeklyOwed = 0;
  for (const p of owedRows) {
    // Daily invoices are already in dailyOwed; do not add them as weekly rent.
    if (plan && isDailyPlanCharge(p, plan)) continue;
    const d = day(p.dueDate)!;
    if (d > today) continue;
    if (oldestWeekly == null || d < oldestWeekly) oldestWeekly = d;
    weeklyOwed += Math.max(0, n(p.amount) - paidTowardWeek(d, rent, cover));
  }

  if (plan) {
    const daysCharged = daysBetween(plan.startsOn, today) + 1;
    const paidSince = r2(rent.filter((p) => isPaidRent(p) && (day(p.dueDate) ?? day(p.paidDate) ?? "") >= plan.startsOn).reduce((s, p) => s + n(p.amount), 0));
    const daysPaid = Math.floor((paidSince + 0.005) / plan.dailyRate);
    const firstUnpaid = addDaysISO(plan.startsOn, daysPaid);
    const dailyOwed = Math.max(0, r2(daysCharged * plan.dailyRate - paidSince));
    const overdueFromDaily = Math.max(0, daysBetween(firstUnpaid, today));
    const overdueFromWeekly = oldestWeekly ? Math.max(0, daysBetween(oldestWeekly, today)) : 0;
    return {
      cadence: "daily",
      nextDue: firstUnpaid,
      overdueDays: Math.max(overdueFromDaily, overdueFromWeekly),
      oldestOwedDue: oldestWeekly ?? (dailyOwed > 0 ? firstUnpaid : null),
      rentOwed: r2(dailyOwed + weeklyOwed),
      coveredRows,
      supersededRows,
      daily: { rate: plan.dailyRate, startsOn: plan.startsOn, daysCharged, paidSince, paidThrough: daysPaid > 0 ? addDaysISO(plan.startsOn, daysPaid - 1) : null },
      lateFeesApply: false,
    };
  }

  // Weekly: next_payment_due moves past every week already paid for.
  let nextDue = day(args.nextPaymentDue);
  if (nextDue && weekly > 0) {
    for (let i = 0; i < 8 && nextDue <= addDaysISO(today, COVER_EARLY_DAYS); i++) {
      if (paidTowardWeek(nextDue, rent, cover) + 0.005 < weekly) break;
      nextDue = addDaysISO(nextDue, 7);
    }
  }
  const fromDue = nextDue ? Math.max(0, daysBetween(nextDue, today)) : null;
  const fromRows = oldestWeekly ? Math.max(0, daysBetween(oldestWeekly, today)) : null;
  const overdueDays = fromDue == null ? fromRows : fromRows == null ? fromDue : Math.max(fromDue, fromRows);
  // A due date reached with no open row for it still owes the week (manual payers).
  if (nextDue && nextDue <= today && !owedRows.some((p) => day(p.dueDate) === nextDue)) {
    weeklyOwed += Math.max(0, weekly - paidTowardWeek(nextDue, rent, cover));
  }
  const oldest = [oldestWeekly, nextDue && nextDue <= today ? nextDue : null].filter(Boolean).sort()[0] ?? null;
  return {
    cadence: "weekly",
    nextDue,
    overdueDays,
    oldestOwedDue: oldest,
    rentOwed: r2(weeklyOwed),
    coveredRows,
    supersededRows,
    lateFeesApply: true,
  };
}

/** Rent rows a display should treat as still owed (not covered, not replaced by a daily plan). */
export function rentRowStillOwed(row: StandingPayment, standing: Pick<RentStanding, "coveredRows" | "supersededRows">): boolean {
  if (!isOpenRent(row)) return false;
  return !standing.coveredRows.includes(row) && !standing.supersededRows.includes(row);
}

export function dailyRateLabel(rate: number): string {
  return `$${Number.isInteger(rate) ? rate : rate.toFixed(2)}/Day`;
}

export const DAILY_RENT_PLANS_KEY = "daily_rent_plans";
