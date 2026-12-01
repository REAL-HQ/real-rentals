// Accounting > Revenue > This Week (Dolmar t899u, Nov 30 2026): seven day tiles with
// what is projected and what came in each day, and who pays. Pure: no database.
//
// Every number comes from the shared ledger (rental-ledger.ts), the same rules the
// Payments cards read, so the week never disagrees with them:
// - Projected for a week is expectedInRange summed over active rentals, the
//   Expected on Payments > Collected This Week. Here it is itemized by day:
//   scheduled rent on each rent date (autopay subscriptions and manual payers
//   alike), daily plan days, rent rows billed off the schedule, and one-off
//   fees, tolls and other charges on their due date.
// - Collected is collectedInRange (paid and refunded rows, net, every type but
//   deposits; Reservation Fees count as rent), on the day it was paid.
// - Superseded due rows (a separate paid row settled them) are removed first
//   (superseded-charges.ts), and void, waived and Collections rows are never
//   expected, so nothing is counted twice.
// Weeks run Sunday through Saturday, Eastern Time (money-rules.ts), the same week
// as Collected This Week.
import {
  CHARGE_KINDS,
  chargeKindOf,
  coveredRentIds,
  money,
  paymentNet,
  rentalLedger,
  scheduledRent,
  type ChargeKind,
  type LedgerPayment,
  type LedgerRental,
} from "@/lib/rental-ledger";
import { addDays, COLLECTED_STATUSES, NOT_BILLED_STATUSES, collectedOn, weekStart } from "@/lib/money-rules";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { paidTowardWeek, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";

/** A ledger row in rent-standing's shape (rental-ledger.ts standingOf). */
function standingOf(p: LedgerPayment): StandingPayment {
  return {
    type: p.type ?? "rent",
    reason: p.reason ?? null,
    notes: p.notes ?? null,
    status: p.status,
    amount: p.amount ?? 0,
    balanceDue: p.balanceDue ?? null,
    lateFees: p.lateFees ?? null,
    dueDate: p.dueDate,
    paidDate: p.paidDate ?? null,
    createdAt: p.createdAt ?? null,
    stripeInvoiceId: p.stripeInvoiceId ?? null,
    stripePaymentIntentId: p.stripePaymentIntentId ?? null,
  };
}

export type WeekItemStatus = "paid" | "due" | "overdue";
export const WEEK_ITEM_STATUS_LABEL: Record<WeekItemStatus, string> = { paid: "Paid", due: "Due", overdue: "Overdue" };

/** One charge scheduled on a day. */
export type WeekScheduledItem = {
  key: string;
  rentalId: string;
  date: string;
  kind: ChargeKind;
  /** Rent, Daily Rent, Late Fee, Fee, Toll, Damage, Other. */
  label: string;
  amount: number;
  status: WeekItemStatus;
  autopay: boolean;
  /** The payments row behind it, when one was billed. */
  paymentId: string | null;
};

/** Money received on a day. */
export type WeekCollectedItem = {
  key: string;
  paymentId: string | null;
  rentalId: string | null;
  driverId: string | null;
  date: string;
  /** Like for like with Projected: a Reservation Fee counts as rent. */
  kind: ChargeKind;
  label: string;
  amount: number;
};

export type WeekDay = {
  date: string;
  isToday: boolean;
  isPast: boolean;
  projected: number;
  collected: number;
  /** Scheduled money on this day not paid yet (Due plus Overdue). */
  remaining: number;
  /** Renters with something scheduled this day. */
  renters: number;
  scheduled: WeekScheduledItem[];
  received: WeekCollectedItem[];
};

export type WeekCalendar = {
  today: string;
  from: string;
  through: string;
  isCurrentWeek: boolean;
  days: WeekDay[];
  totals: { projected: number; collected: number; remaining: number; renters: number; projectedByKind: Record<ChargeKind, number>; collectedByKind: Record<ChargeKind, number> };
};

const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const statusOf = (p: { status?: unknown }) => String(p.status ?? "").trim().toLowerCase();
const ymd = (v: string | null | undefined) => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;
const zero = (): Record<ChargeKind, number> => ({ rent: 0, fee: 0, toll: 0, other: 0 });
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
/** Never expected (rental-ledger.ts NOT_EXPECTED). */
const NOT_EXPECTED: ReadonlySet<string> = new Set([...NOT_BILLED_STATUSES, "collections"]);
const PAID: ReadonlySet<string> = COLLECTED_STATUSES;

function oneOffLabel(p: LedgerPayment): string {
  const k = chargeKindOf(p);
  if (k === "toll") return "Toll";
  const type = String(p.type ?? "").toLowerCase();
  if (type === "late_fee") return "Late Fee";
  if (k === "fee") return "Fee";
  if (type === "damage") return "Damage";
  return "Other";
}

/**
 * The same items expectedInRange totals for one rental in [from, through], each on
 * its own day. Sum by kind equals expectedInRange(...).byKind (tested).
 */
export function expectedItemsInRange(args: {
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  from: string;
  through: string;
  dailyPlan?: DailyRentPlan | null;
}): Omit<WeekScheduledItem, "status" | "autopay">[] {
  const { rental, from, through } = args;
  const payments = withoutSupersededCharges(args.payments);
  const plan = args.dailyPlan ?? null;
  const out: Omit<WeekScheduledItem, "status" | "autopay">[] = [];
  const sched = scheduledRent(rental, from, through, plan);
  const weekly = n(rental.weeklyRate);
  const mine = payments.filter((p) => !p.rentalId || p.rentalId === rental.id);
  const rentRows = mine.filter((p) => chargeKindOf(p) === "rent" && !NOT_EXPECTED.has(statusOf(p)) && statusOf(p) !== "refunded" && n(p.amount) > 0.004);
  for (const d of sched.dates) {
    // The rent row billed for this date, when there is one (shown as its status).
    const inPlan = (x: string) => !!plan && x >= plan.startsOn && (!plan.endsOn || x <= plan.endsOn);
    const row = rentRows.find((p) => { const due = ymd(p.dueDate); return !!due && !inPlan(due) && Math.abs(daysBetween(d, due)) <= 2; }) ?? null;
    out.push({ key: `${rental.id}:rent:${d}`, rentalId: rental.id, date: d, kind: "rent", label: "Rent", amount: money(weekly), paymentId: row?.id ?? null });
  }
  if (plan && sched.dailyDays > 0) {
    const start = ymd(rental.startDate ?? null);
    const a = [from, plan.startsOn, start ?? from].sort().at(-1)!;
    let d = a;
    for (let i = 0; i < sched.dailyDays; i++) {
      out.push({ key: `${rental.id}:daily:${d}`, rentalId: rental.id, date: d, kind: "rent", label: "Daily Rent", amount: money(plan.dailyRate), paymentId: null });
      d = addDays(d, 1);
    }
  }
  // Rent rows billed on a week the schedule does not know about (expectedInRange, once per week).
  const weeks = [...sched.dates];
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== rental.id) continue;
    if (chargeKindOf(p) !== "rent" || NOT_EXPECTED.has(statusOf(p)) || statusOf(p) === "refunded") continue;
    const d = ymd(p.dueDate);
    if (!d || d < from || d > through || n(p.amount) <= 0.004) continue;
    if (plan && d >= plan.startsOn && (!plan.endsOn || d <= plan.endsOn)) continue;
    if (weeks.some((w) => Math.abs(daysBetween(w, d)) <= 2)) continue;
    weeks.push(d);
    out.push({ key: `${rental.id}:row:${p.id ?? d}`, rentalId: rental.id, date: d, kind: "rent", label: "Rent", amount: money(n(p.amount)), paymentId: p.id ?? null });
  }
  // One-off charges due in the window.
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== rental.id) continue;
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    if (NOT_EXPECTED.has(statusOf(p))) continue;
    const d = ymd(p.dueDate);
    if (!d || d < from || d > through) continue;
    out.push({ key: `${rental.id}:charge:${p.id ?? d}`, rentalId: rental.id, date: d, kind, label: oneOffLabel(p), amount: money(n(p.amount)), paymentId: p.id ?? null });
  }
  return out;
}

/** Money received with paid_date on each day of [from, through] (collectedInRange, itemized). */
export function collectedItemsInRange(payments: readonly LedgerPayment[], from: string, through: string): WeekCollectedItem[] {
  const out: WeekCollectedItem[] = [];
  for (const p of payments) {
    // The shared collected rule (money-rules.ts collectedOn), the same one Payments > Collected This Week uses.
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    const kind = chargeKindOf(p);
    if (kind === "deposit") continue;
    const d = got.day;
    const amount = money(got.net);
    out.push({
      key: `paid:${p.id ?? `${d}:${out.length}`}`,
      paymentId: p.id ?? null,
      rentalId: p.rentalId ?? null,
      driverId: p.driverId ?? null,
      date: d,
      kind: kind === "reservation" ? "rent" : kind,
      label: kind === "reservation" ? "Reservation Fee" : kind === "rent" ? "Rent" : oneOffLabel(p),
      amount,
    });
  }
  return out;
}

/** Paid, Due or Overdue for a scheduled item, read from its row, the rent paid toward its week, and the ledger. */
function statusFor(
  item: Omit<WeekScheduledItem, "status" | "autopay">,
  ctx: { today: string; rows: Map<string, LedgerPayment>; covered: ReadonlySet<string>; paidRent: readonly LedgerPayment[]; nextRentDue: string | null; plan: DailyRentPlan | null },
): WeekItemStatus {
  const row = item.paymentId ? ctx.rows.get(item.paymentId) ?? null : null;
  if (row) {
    // Rent settles by week (below), never by one row's status: a small daily-plan row is not the week.
    if (item.kind === "rent" && ctx.covered.has(item.paymentId!)) return "paid";
    if (item.kind !== "rent") {
      if (PAID.has(statusOf(row))) return "paid";
      const bal = row.balanceDue == null || row.balanceDue === "" ? null : n(row.balanceDue);
      if (bal != null && bal <= 0.004 && n(row.amount) > 0) return "paid";
      return item.date < ctx.today ? "overdue" : "due";
    }
  }
  if (item.kind === "rent") {
    if (item.label === "Daily Rent") {
      // A daily plan day is paid by a rent row paid for that day.
      const paid = ctx.paidRent.filter((p) => (ymd(p.dueDate) ?? ymd(p.paidDate)) === item.date).reduce((t, p) => t + n(p.amount), 0);
      if (paid + 0.004 >= item.amount) return "paid";
    } else if (paidTowardWeek(item.date, ctx.paidRent.map(standingOf), { dailyPlan: ctx.plan }) + 0.004 >= item.amount) {
      // Rent paid toward this week: the rent-standing rule (2 days early, 6 late; daily plan payments stay on their days).
      return "paid";
    }
    if (ctx.nextRentDue && item.date < ctx.nextRentDue) return "paid";
  }
  return item.date < ctx.today ? "overdue" : "due";
}

/**
 * The week containing `day` (Sunday..Saturday ET). Inputs are the ledger snapshot's
 * rows (rental-ledger.functions.ts): active rentals, their payments, and every row
 * paid in the week.
 */
export function buildWeekCalendar(input: {
  today: string;
  day: string;
  rentals: readonly LedgerRental[];
  payments: readonly LedgerPayment[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
}): WeekCalendar {
  const { today } = input;
  const from = weekStart(input.day);
  const through = addDays(from, 6);
  const plans = input.dailyPlans ?? new Map<string, DailyRentPlan>();
  // The snapshot's rule: superseded due rows are gone before anything is read.
  const payments = withoutSupersededCharges(input.payments);
  const rowsById = new Map(payments.filter((p) => p.id).map((p) => [p.id!, p]));
  const covered = coveredRentIds(payments, plans);
  const active = input.rentals.filter((r) => String(r.status ?? "active").trim().toLowerCase() === "active");
  const byRental = new Map<string, LedgerPayment[]>();
  for (const p of payments) if (p.rentalId) (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)!).push(p);

  const scheduled: WeekScheduledItem[] = [];
  for (const r of active) {
    const rows = byRental.get(r.id) ?? [];
    const plan = plans.get(r.id) ?? null;
    const ledger = rentalLedger({ today, rental: r, payments: rows, dailyPlan: plan });
    const paidRent = rows.filter((p) => chargeKindOf(p) === "rent" && statusOf(p) === "paid" && n(p.amount) > 0.004);
    for (const item of expectedItemsInRange({ rental: r, payments: rows, from, through, dailyPlan: plan })) {
      const status = statusFor(item, { today, rows: rowsById, covered, paidRent, nextRentDue: ledger.nextRentDue, plan });
      scheduled.push({ ...item, status, autopay: item.kind === "rent" && ledger.autopay });
    }
  }
  // Money in runs through today at most, like Collected This Week (Sunday..today).
  const received = collectedItemsInRange(payments, from, through < today ? through : today);

  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(from, i);
    const s = scheduled.filter((x) => x.date === date).sort((a, b) => a.rentalId.localeCompare(b.rentalId) || CHARGE_KINDS.indexOf(a.kind) - CHARGE_KINDS.indexOf(b.kind));
    const c = received.filter((x) => x.date === date);
    days.push({
      date,
      isToday: date === today,
      isPast: date < today,
      projected: money(s.reduce((t, x) => t + x.amount, 0)),
      collected: money(c.reduce((t, x) => t + x.amount, 0)),
      remaining: money(s.filter((x) => x.status !== "paid").reduce((t, x) => t + x.amount, 0)),
      renters: new Set(s.map((x) => x.rentalId)).size,
      scheduled: s,
      received: c,
    });
  }
  const projectedByKind = zero();
  for (const x of scheduled) projectedByKind[x.kind] = money(projectedByKind[x.kind] + x.amount);
  const collectedByKind = zero();
  for (const x of received) collectedByKind[x.kind] = money(collectedByKind[x.kind] + x.amount);
  return {
    today,
    from,
    through,
    isCurrentWeek: today >= from && today <= through,
    days,
    totals: {
      projected: money(CHARGE_KINDS.reduce((t, k) => t + projectedByKind[k], 0)),
      collected: money(CHARGE_KINDS.reduce((t, k) => t + collectedByKind[k], 0)),
      remaining: money(days.reduce((t, d) => t + d.remaining, 0)),
      renters: new Set(scheduled.map((x) => x.rentalId)).size,
      projectedByKind,
      collectedByKind,
    },
  };
}

/** "Tue" for a calendar date. */
export function weekdayShort(date: string): string {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${date}T12:00:00Z`).getUTCDay()]!;
}
/** "Dec 1" for a calendar date. */
export function monthDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m! - 1]} ${d}`;
}
