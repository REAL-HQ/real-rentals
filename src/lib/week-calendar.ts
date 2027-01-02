// Accounting > Revenue period strip (Dolmar t899u, Nov 30 2026): day cells for a
// week, a month, or one day, with what is projected and what came in, and who pays.
// Pure: no database.
//
// Projected is expectedInRange itemized by day, the same Expected as
// Payments > Collected This Week: scheduled rent on each rent date, daily plan
// days, rent rows billed off the schedule, and one-off charges on their due date.
//
// Collected on this strip counts payments toward this period's dues: a late
// payment for a Thursday due stays on Thursday, so Projected - Collected =
// Remaining. totals.cashReceived stays cash by paid date. This is a Payments
// view, so tolls, citations and violations count at the full amount the renter
// owes. Profit views (Revenue, Actual Net) keep only our fee.
//
// Superseded due rows are removed first (superseded-charges.ts). Void, waived
// and Collections rows are never expected. Weeks run Sunday through Saturday.
// Months are calendar months. Every date is an Eastern Time calendar day
// (money-rules.ts). The same buildRangeCalendar covers a week, a month, or a day.
import {
  CHARGE_KINDS,
  chargeKindOf,
  coveredRentIds,
  money,
  collectedFullInRange,
  collectedRevenueInRange,
  paymentNet,
  rentalLedger,
  rentRowLateFeesInRange,
  scheduledRent,
  scheduledWeekRentAmount,
  type ChargeKind,
  type LedgerPayment,
  type LedgerRental,
} from "@/lib/rental-ledger";
import { paymentReasonNote } from "@/lib/payment-category";
import { addDays, COLLECTED_STATUSES, NOT_BILLED_STATUSES, collectedOn, creditedOn, monthRange, weekStart, withoutCoveringLumps } from "@/lib/money-rules";
import { revenueCentsOfCollected, type PassThroughIndex } from "@/lib/pass-through";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { paidTowardWeek, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";
import { paymentDealDue, parseSkippedWeeks, skippedRentWeeks } from "@/lib/payment-deal";
import { activeDeals, allocatedPaymentIds, applyDeals, dealsWithMatchedPayments, movedDueByPayment, rowsUnderDeals, type DealItem, type DealOverlay, type DealRecord } from "@/lib/deal-schedule";
import { isPickupHoldStatus, reservedExpectedRent } from "@/lib/earnings-expected";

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
  /** Payments applied to this due, including when they were actually paid. */
  applied: WeekAppliedPayment[];
  /** True only when a charge attempt on this due failed. An unpaid link is Overdue, not Failed. */
  chargeFailed?: boolean;
  /** Deals that changed or created this item (deal-schedule.ts). */
  dealIds?: string[];
  /** What staff typed for a fee, damage or other charge, when there is one. */
  note?: string;
};

/** One collected payment applied to a scheduled due. */
export type WeekAppliedPayment = {
  paymentId: string | null;
  /** Applied amount (net collected). A partial is less than the due. */
  amount: number;
  /** Eastern calendar day the money arrived. */
  paidDay: string;
  /** stripe_paid_at, or a timestamp paid_date. Null when only a date was stored. */
  paidAt: string | null;
  /** Days after the due. Positive is late, negative is early, 0 is the due's day, null is unlinked. */
  daysFromDue: number | null;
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
  /** Due this payment applies to. Null for an unlinked receipt, which falls back to its paid day. */
  dueDate: string | null;
  /** Eastern calendar day the money arrived. */
  paidDay: string;
  paidAt: string | null;
  /** Days after the due. Null when this receipt is not tied to a due. */
  daysFromDue: number | null;
  /** What staff typed for a fee, damage or other charge, when there is one. */
  note?: string;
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
  /**
   * Cash actually received on this day (paid date), through today, including toll and ticket
   * principal. Same basis as totals.collected, the header Collected. Month Week Totals add this.
   */
  cashReceived?: number;
  /**
   * Cash received on this day (paid date) for a due date outside the displayed month.
   * It is in the header Collected but on no day pill of this month. Month Week Totals add it
   * to the week it was received in, labeled "Incl. $X For <due date>".
   */
  outsideDueCash?: WeekOutsideItem[];
  /**
   * Money credited to this day (due date) that was received outside the displayed month.
   * It is on this day's pill but not in the header Collected. Month Week Totals take it
   * off the week of the due day, labeled "Excl. $X Paid <paid date>".
   */
  outsidePaidCredit?: WeekOutsideItem[];
};

/** One payment that crosses the displayed month boundary between its due date and its paid date. */
export type WeekOutsideItem = { amount: number; dueDate: string | null; paidDay: string };

export type WeekCalendar = {
  today: string;
  from: string;
  through: string;
  isCurrentWeek: boolean;
  days: WeekDay[];
  totals: {
    projected: number;
    collected: number;
    remaining: number;
    renters: number;
    projectedByKind: Record<ChargeKind, number>;
    /** Paid-day revenue that makes up `collected`. */
    collectedByKind: Record<ChargeKind, number>;
    /** Cash actually received in the week by paid date, through today, including pass-through principal. */
    cashReceived: number;
    /** Toll, citation and ticket principal inside collected: calendar cash minus the same cash counted as revenue. */
    collectedPassThrough: number;
    cashByKind: Record<ChargeKind, number>;
  };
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
 * A scheduled week that already has a reduced rent invoice uses that invoice
 * (scheduledWeekRentAmount), the same amount expectedInRange uses.
 */
type ScheduledDraft = Omit<WeekScheduledItem, "status" | "autopay" | "applied">;

export function expectedItemsInRange(args: {
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  from: string;
  through: string;
  dailyPlan?: DailyRentPlan | null;
  /** Rows before deal filtering, for the rent-row late fee "own late_fee row" check. */
  feeRows?: readonly LedgerPayment[] | null;
}): ScheduledDraft[] {
  const { rental, from, through } = args;
  const payments = withoutSupersededCharges(args.payments);
  const plan = args.dailyPlan ?? null;
  const out: ScheduledDraft[] = [];
  const mine = payments.filter((p) => !p.rentalId || p.rentalId === rental.id);
  // A week a payment deal skipped (payment-deal.ts [skip-week]) is not on the weekly schedule.
  const sched = scheduledRent(rental, from, through, plan, skippedRentWeeks(mine));
  const rentRows = mine.filter((p) => chargeKindOf(p) === "rent" && !NOT_EXPECTED.has(statusOf(p)) && statusOf(p) !== "refunded" && n(p.amount) > 0.004);
  for (const d of sched.dates) {
    // The rent row billed for this date, when there is one (shown as its status).
    // A reduced invoice (credit already billed, deal then settled) is the week's
    // rent. Otherwise the amount stays the weekly rate.
    const bill = scheduledWeekRentAmount({ rental, weekDate: d, rentRows, payments: mine, plan });
    out.push({ key: `${rental.id}:rent:${d}`, rentalId: rental.id, date: d, kind: "rent", label: "Rent", amount: bill.amount, paymentId: bill.paymentId });
  }
  if (plan && sched.dailyDays > 0) {
    const start = ymd(rental.startDate ?? null);
    const a = [from, plan.startsOn, start ?? from].sort().at(-1)!;
    let d = a;
    for (let i = 0; i < sched.dailyDays; i++) {
      const row = rentRows.find((p) => ymd(p.dueDate) === d);
      const billed = row ? money(n(row.amount) + n(row.lateFees)) : money(plan.dailyRate);
      out.push({ key: `${rental.id}:daily:${d}`, rentalId: rental.id, date: d, kind: "rent", label: "Daily Rent", amount: billed > 0.004 ? billed : money(plan.dailyRate), paymentId: row?.id ?? null });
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
  // Payment deals (payment-deal.ts): an open rent balance moved to an agreed date is scheduled
  // on that date, split into its rent and its late fees, instead of staying on its own due date.
  const movedIds = new Set<string>();
  for (const p of mine) {
    if (chargeKindOf(p) !== "rent" || NOT_EXPECTED.has(statusOf(p)) || PAID.has(statusOf(p)) || statusOf(p) === "refunded") continue;
    const deal = paymentDealDue(p);
    if (!deal) continue;
    const own = ymd(p.dueDate);
    const bal = p.balanceDue == null || p.balanceDue === "" ? n(p.amount) + n(p.lateFees) : n(p.balanceDue);
    if (bal <= 0.004) continue;
    const fees = money(Math.min(Math.max(0, n(p.lateFees)), bal));
    const rent = money(Math.max(0, bal - fees));
    // Drop the week as scheduled on its own due date, so it is counted once, on the deal date.
    if (own) {
      for (let i = out.length - 1; i >= 0; i--) {
        const x = out[i]!;
        if (x.kind === "rent" && (x.paymentId === p.id || Math.abs(daysBetween(x.date, own)) <= 2)) { out.splice(i, 1); }
      }
    }
    if (p.id) movedIds.add(p.id);
    if (deal < from || deal > through) continue;
    if (rent > 0.004) out.push({ key: `${rental.id}:deal-rent:${p.id ?? deal}`, rentalId: rental.id, date: deal, kind: "rent", label: "Rent", amount: rent, paymentId: p.id ?? null });
    if (fees > 0.004) out.push({ key: `${rental.id}:deal-fees:${p.id ?? deal}`, rentalId: rental.id, date: deal, kind: "fee", label: "Late Fee", amount: fees, paymentId: p.id ?? null });
  }

  // Late fees stored on open weekly rent rows, on the row's due date (same items expectedInRange counts).
  for (const f of rentRowLateFeesInRange({ rental, payments: mine, from, through, dailyPlan: plan, feeRows: args.feeRows ?? args.payments })) {
    out.push({ key: `${rental.id}:row-fees:${f.id ?? f.date}`, rentalId: rental.id, date: f.date, kind: "fee", label: "Late Fee", amount: f.amount, paymentId: f.id });
  }

  // One-off charges due in the window.
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== rental.id) continue;
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    if (NOT_EXPECTED.has(statusOf(p))) continue;
    const d = ymd(p.dueDate);
    if (!d || d < from || d > through) continue;
    const note = paymentReasonNote(p);
    out.push({ key: `${rental.id}:charge:${p.id ?? d}`, rentalId: rental.id, date: d, kind, label: oneOffLabel(p), amount: money(n(p.amount)), paymentId: p.id ?? null, ...(note ? { note } : {}) });
  }
  return out;
}

function collectedShape(p: LedgerPayment, day: string, amount: number, timing: { dueDate: string | null; paidDay: string; paidAt: string | null; daysFromDue: number | null }, index: number): WeekCollectedItem | null {
  const raw = chargeKindOf(p);
  if (raw === "deposit") return null;
  const kind: ChargeKind = raw === "reservation" ? "rent" : raw;
  return {
    key: `paid:${p.id ?? `${day}:${index}`}`,
    paymentId: p.id ?? null,
    rentalId: p.rentalId ?? null,
    driverId: p.driverId ?? null,
    date: day,
    kind,
    label: raw === "reservation" ? "Reservation Fee" : raw === "rent" ? "Rent" : oneOffLabel(p),
    amount,
    dueDate: timing.dueDate,
    paidDay: timing.paidDay,
    paidAt: timing.paidAt,
    daysFromDue: timing.daysFromDue,
    ...(paymentReasonNote(p) ? { note: paymentReasonNote(p)! } : {}),
  };
}

/**
 * Cash received with paid_date on each day of [from, through], including toll principal.
 * Collected revenue on the This Week strip uses creditedItemsInRange and counts only our fee.
 */
/** Cash received on the paid day: full net_collected, including pass-through toll principal. */
export function cashItemsInRange(payments: readonly LedgerPayment[], from: string, through: string): WeekCollectedItem[] {
  const out: WeekCollectedItem[] = [];
  for (const p of withoutCoveringLumps(payments)) {
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    const item = collectedShape(p, got.day, money(got.net), { dueDate: ymd(p.dueDate), paidDay: got.day, paidAt: p.stripePaidAt ?? null, daysFromDue: null }, out.length);
    if (item) out.push(item);
  }
  return out;
}

function revenueOfCollected(p: LedgerPayment, collected: number, passThrough?: PassThroughIndex | null): number {
  const amountCents = Math.round(Number(p.amount ?? collected) * 100);
  const collectedCents = Math.round(collected * 100);
  return revenueCentsOfCollected(
    { id: p.id ?? null, type: p.type == null ? null : String(p.type), notes: [p.notes, p.reason].map((v) => (v == null ? "" : String(v))).filter(Boolean).join(" ") || null },
    Number.isFinite(amountCents) ? amountCents : collectedCents,
    collectedCents,
    passThrough,
  ) / 100;
}

/** Payments calendar: the full amount collected, including toll and ticket principal. */
function owedOfCollected(_p: LedgerPayment, collected: number): number {
  return collected;
}

export function collectedItemsInRange(payments: readonly LedgerPayment[], from: string, through: string, passThrough?: PassThroughIndex | null): WeekCollectedItem[] {
  const out: WeekCollectedItem[] = [];
  for (const p of withoutCoveringLumps(payments)) {
    // The shared collected rule (money-rules.ts collectedOn), the same one Payments > Collected This Week uses.
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    // Payments views count the full amount the renter paid, including toll and ticket principal.
    const revenue = owedOfCollected(p, got.net);
    if (revenue <= 0) continue;
    const credit = creditedOn({
      status: p.status,
      dueDate: p.dueDate,
      paidDate: p.paidDate,
      stripePaidAt: p.stripePaidAt,
      netCollected: p.netCollected,
      amount: p.amount,
      refundedAmount: p.refundedAmount,
    });
    const item = collectedShape(p, got.day, money(revenue), { dueDate: ymd(p.dueDate), paidDay: got.day, paidAt: credit?.paidAt ?? p.stripePaidAt ?? null, daysFromDue: credit?.daysFromDue ?? null }, out.length);
    if (item) out.push(item);
  }
  return out;
}

/**
 * Payments applied to each day of [from, through]. A row with a due date counts
 * on that due's day (early, on time or late). A row with no due date counts on
 * its paid day. Partials contribute net collected.
 */
export function creditedItemsInRange(payments: readonly LedgerPayment[], from: string, through: string, passThrough?: import("@/lib/pass-through").PassThroughIndex | null, amounts: "revenue" | "owed" = "owed"): WeekCollectedItem[] {
  const out: WeekCollectedItem[] = [];
  for (const p of withoutCoveringLumps(payments)) {
    const got = creditedOn({
      status: p.status,
      dueDate: p.dueDate,
      paidDate: p.paidDate,
      stripePaidAt: p.stripePaidAt,
      netCollected: p.netCollected,
      amount: p.amount,
      refundedAmount: p.refundedAmount,
    });
    if (!got || got.day < from || got.day > through) continue;
    const revenue = amounts === "owed" ? owedOfCollected(p, got.net) : revenueOfCollected(p, got.net, passThrough);
    if (revenue <= 0) continue;
    const item = collectedShape(p, got.day, money(revenue), { dueDate: ymd(p.dueDate), paidDay: got.paidDay, paidAt: got.paidAt, daysFromDue: got.daysFromDue }, out.length);
    if (item) out.push(item);
  }
  return out;
}

function creditOf(p: LedgerPayment) {
  return creditedOn({
    status: p.status,
    dueDate: p.dueDate,
    paidDate: p.paidDate,
    stripePaidAt: p.stripePaidAt,
    netCollected: p.netCollected,
    amount: p.amount,
    refundedAmount: p.refundedAmount,
  });
}

/**
 * Match collected payments to the scheduled dues they pay. A payment is used
 * once: first by its payments id, then by the same rental, due day and kind.
 * Partials stack on one due until that due is covered.
 */
function appliedPayments(items: readonly ScheduledDraft[], payments: readonly LedgerPayment[]): Map<string, WeekAppliedPayment[]> {
  const credits: { id: string; p: LedgerPayment; day: string; net: number; paidDay: string; paidAt: string | null; daysFromDue: number | null }[] = [];
  payments.forEach((p, i) => {
    const got = creditOf(p);
    if (!got) return;
    const kind = chargeKindOf(p);
    if (kind === "deposit") return;
    credits.push({ id: p.id || `row:${i}`, p, day: got.day, net: got.net, paidDay: got.paidDay, paidAt: got.paidAt, daysFromDue: got.daysFromDue });
  });
  const used = new Set<string>();
  const out = new Map<string, WeekAppliedPayment[]>();
  const take = (itemKey: string, hit: (typeof credits)[number]) => {
    if (used.has(hit.id)) return false;
    used.add(hit.id);
    const list = out.get(itemKey) ?? [];
    list.push({ paymentId: hit.p.id ?? null, amount: money(hit.net), paidDay: hit.paidDay, paidAt: hit.paidAt, daysFromDue: hit.daysFromDue });
    out.set(itemKey, list);
    return true;
  };
  for (const item of items) {
    if (!item.paymentId) continue;
    const hit = credits.find((c) => c.p.id === item.paymentId);
    if (hit) take(item.key, hit);
  }
  for (const item of items) {
    let covered = (out.get(item.key) ?? []).reduce((sum, a) => sum + a.amount, 0);
    if (covered + 0.004 >= item.amount) continue;
    for (const hit of credits) {
      if (used.has(hit.id) || covered + 0.004 >= item.amount) continue;
      const due = ymd(hit.p.dueDate);
      if (!due || due !== item.date) continue;
      if (hit.p.rentalId && hit.p.rentalId !== item.rentalId) continue;
      const kind = chargeKindOf(hit.p);
      if (kind === "reservation" || kind === "deposit" || kind !== item.kind) continue;
      if (take(item.key, hit)) covered += hit.net;
    }
  }
  return out;
}

function unpaidPortion(item: WeekScheduledItem): number {
  if (item.status === "paid") return 0;
  const applied = item.applied.reduce((sum, a) => sum + a.amount, 0);
  return Math.max(0, item.amount - applied);
}

/** Paid, Due or Overdue for a scheduled item, read from its row, the rent paid toward its week, and the ledger. */
function statusFor(
  item: ScheduledDraft,
  ctx: { today: string; rows: ReadonlyMap<string, LedgerPayment>; covered: ReadonlySet<string>; paidRent: readonly LedgerPayment[]; nextRentDue: string | null; plan: DailyRentPlan | null; dealMovedOpen?: ReadonlySet<string> },
): WeekItemStatus {
  const row = item.paymentId ? ctx.rows.get(item.paymentId) ?? null : null;
  if (row) {
    // Rent settles by week (below), never by one row's status: a small daily-plan row is not the week.
    if (item.kind === "rent" && ctx.covered.has(item.paymentId!)) return "paid";
    // A row that carries a skipped-week deal is its own charge: the rent the schedule expects
    // before the next rent date was voided or replaced, so it is not "paid" by that date moving on.
    if (item.kind === "rent" && parseSkippedWeeks(row.notes).length > 0) {
      const bal = row.balanceDue == null || row.balanceDue === "" ? null : n(row.balanceDue);
      if (PAID.has(statusOf(row)) || (bal != null && bal <= 0.004 && n(row.amount) > 0)) return "paid";
      return item.date < ctx.today ? "overdue" : "due";
    }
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
    // The schedule has moved on past this week, so an old week reads Paid. A row an active deal moved
    // (Move Due) and that is still open is the exception: its money is still owed on the new date
    // (Schrita's Dec 9 row moved to Dec 16 read Paid while she owed $850, Dec 16 2026).
    // The same goes for a row whose own charge failed and that still owes: a failed charge is owed, not paid
    // (Schrita's declined Dec 16 week would have read Paid from Dec 17).
    const dealMoved = !!item.paymentId && !!ctx.dealMovedOpen?.has(item.paymentId);
    const failedOpen = !!row && statusOf(row) === "failed" && n(row.balanceDue ?? row.amount) > 0.004;
    if (ctx.nextRentDue && item.date < ctx.nextRentDue && !dealMoved && !failedOpen) return "paid";
  }
  return item.date < ctx.today ? "overdue" : "due";
}

/** Ids of the rows an active deal's Move Due line targets that still owe money (not paid, refunded or at a $0 balance). */
export function openDealMovedRows(deals: readonly DealRecord[], rentalId: string, rows: ReadonlyMap<string, LedgerPayment>): Set<string> {
  const out = new Set<string>();
  for (const id of movedDueByPayment(deals, rentalId).keys()) {
    const row = rows.get(id);
    if (!row || PAID.has(statusOf(row))) continue;
    const bal = row.balanceDue == null || row.balanceDue === "" ? null : n(row.balanceDue);
    if (bal != null && bal <= 0.004 && n(row.amount) > 0) continue;
    out.add(id);
  }
  return out;
}

/** A calendar item in the deal rules' shape (deal-schedule.ts). */
export function calendarItemToDeal(item: WeekScheduledItem): DealItem {
  return {
    key: item.key,
    date: item.date,
    kind: item.kind,
    label: item.label,
    amount: item.amount,
    paid: item.status === "paid" ? item.amount : 0,
    revenue: item.amount,
    credit: 0,
    paymentId: item.paymentId,
    status: item.status,
    dealIds: item.dealIds ?? [],
    lineIds: [],
    spanDays: item.label === "Daily Rent" ? 1 : 7,
    reason: item.note ?? item.label,
    notes: item.note ?? item.label,
  };
}

/** Back from the deal rules to a calendar item. */
export function dealItemToCalendar(item: DealItem, rentalId: string, autopay: boolean): WeekScheduledItem {
  return {
    key: item.key,
    rentalId,
    date: item.date,
    kind: item.kind,
    label: item.label,
    amount: item.amount,
    status: item.status,
    autopay: item.kind === "rent" && autopay && !item.lineIds.length,
    paymentId: item.paymentId,
    applied: [],
    ...(item.dealIds.length ? { dealIds: item.dealIds } : {}),
  };
}

/** How far outside the range deals may move a charge from or to. */
const DEAL_WINDOW_DAYS = 42;

/**
 * One rental's scheduled items in [from, through] with their status: the schedule (expectedItemsInRange,
 * statusFor), then its active deals (deal-schedule.ts applyDeals). With no active deal the result is the
 * schedule exactly as before. With deals, the schedule is read over a wider window first, so a charge a deal
 * moves into or out of the range lands on the right day.
 */
export function scheduledItemsForRental(input: {
  today: string;
  from: string;
  through: string;
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  dailyPlan?: DailyRentPlan | null;
  deals?: readonly DealRecord[] | null;
  /** Shared across rentals by buildRangeCalendar; built here when absent. */
  rowsById?: ReadonlyMap<string, LedgerPayment>;
  covered?: ReadonlySet<string>;
}): { items: WeekScheduledItem[]; overlay: DealOverlay | null } {
  const { today, rental } = input;
  const plan = input.dailyPlan ?? null;
  const mine = input.payments.filter((p) => !p.rentalId || p.rentalId === rental.id);
  // A paid row that is the money for a deal charge stays matched to it (dealsWithMatchedPayments).
  const live = dealsWithMatchedPayments(activeDeals(input.deals, rental.id), mine, rental.id, today);
  const claimed = allocatedPaymentIds(live);
  // buildRangeCalendar passes rows it already filtered (rowsById); a standalone call filters here.
  const filtered = input.rowsById ? mine : withoutSupersededCharges(mine);
  // With an active deal the deal record alone moves money (rowsUnderDeals, deal-schedule.ts).
  const all = live.length ? rowsUnderDeals(filtered, live, rental.id, { feeRows: true }) : filtered;
  const rows = claimed.size ? all.filter((p) => !p.id || !claimed.has(p.id)) : all;
  const shared = !claimed.size && !live.length;
  const rowsById = input.rowsById && shared ? input.rowsById : new Map(rows.filter((p) => p.id).map((p) => [p.id!, p]));
  const covered = input.covered && shared ? input.covered : coveredRentIds(rows, plan ? new Map([[rental.id, plan]]) : null);
  const from = live.length ? addDays(input.from, -DEAL_WINDOW_DAYS) : input.from;
  const through = live.length ? addDays(input.through, DEAL_WINDOW_DAYS) : input.through;
  const ledger = rentalLedger({ today, rental, payments: rows, dailyPlan: plan });
  const paidRent = rows.filter((p) => chargeKindOf(p) === "rent" && statusOf(p) === "paid" && n(p.amount) > 0.004);
  const dealMovedOpen = openDealMovedRows(live, rental.id, rowsById);
  const items: WeekScheduledItem[] = [];
  for (const item of expectedItemsInRange({ rental, payments: rows, from, through, dailyPlan: plan, feeRows: filtered })) {
    const status = statusFor(item, { today, rows: rowsById, covered, paidRent, nextRentDue: ledger.nextRentDue, plan, dealMovedOpen });
    const row = item.paymentId ? rowsById.get(item.paymentId) : undefined;
    const chargeFailed = !!row && (statusOf(row) === "failed" || !!String(row.failureReason ?? "").trim());
    items.push({ ...item, status, autopay: item.kind === "rent" && ledger.autopay, applied: [], ...(chargeFailed ? { chargeFailed: true } : {}) });
  }
  if (!live.length) return { items, overlay: null };
  // Active deals still start from the weekly rate. A week already invoiced
  // below that rate is put back only when the deal does not touch it.
  // Otherwise a still-active credit subtracts twice: the invoice is already
  // $272.05, then the credit takes another $77.95.
  const weeklyRent = n(rental.weeklyRate);
  const billedBelowWeekly = new Map<string, number>();
  const dealBase = items.map((item) => {
    if (item.kind === "rent" && item.label === "Rent" && item.key.includes(":rent:") && weeklyRent > item.amount + 0.004) {
      billedBelowWeekly.set(item.key, item.amount);
      return { ...item, amount: money(weeklyRent) };
    }
    return item;
  });
  const lateFeesByPayment = new Map<string, number>();
  const dueDateByPayment = new Map<string, string>();
  const paidByPayment = new Map<string, number>();
  for (const p of all) {
    if (!p.id) continue;
    lateFeesByPayment.set(p.id, Math.max(0, n(p.lateFees)));
    const d = ymd(p.dueDate);
    if (d) dueDateByPayment.set(p.id, d);
    if (statusOf(p) === "paid") paidByPayment.set(p.id, paymentNet(p));
  }
  const overlay = applyDeals(dealBase.map(calendarItemToDeal), live, { today, weeklyRate: weeklyRent, lateFeesByPayment, dueDateByPayment, paidByPayment });
  const out = overlay.items
    .filter((i) => i.date >= input.from && i.date <= input.through && i.amount > 0.004)
    .map((i) => {
      const cal = dealItemToCalendar(i, rental.id, ledger.autopay);
      if (!i.dealIds.length && billedBelowWeekly.has(i.key)) cal.amount = billedBelowWeekly.get(i.key)!;
      return cal;
    });
  return { items: out, overlay };
}

/** Month, week, or day. Week is the default and is left out of the URL. */
export const REVENUE_SPANS = ["month", "week", "day"] as const;
export type RevenueSpan = (typeof REVENUE_SPANS)[number];

export function revenueSpanOf(value: unknown): RevenueSpan {
  return value === "month" || value === "day" || value === "week" ? value : "week";
}

/** The Eastern calendar range a span covers around `anchor` (any day inside it). */
export function revenueRange(span: RevenueSpan, anchor: string): { from: string; through: string } {
  if (span === "month") return monthRange(anchor);
  if (span === "day") return { from: anchor, through: anchor };
  const from = weekStart(anchor);
  return { from, through: addDays(from, 6) };
}

/**
 * Move the anchor by one period. Weeks land on Sunday. Months keep the day of
 * month and clamp to the last day (Jan 31 then Feb 28, or Feb 29 in a leap year).
 */
export function shiftRevenueAnchor(span: RevenueSpan, anchor: string, direction: -1 | 1): string {
  if (span === "day") return addDays(anchor, direction);
  if (span === "week") return addDays(weekStart(anchor), direction * 7);
  const [y, m, d] = anchor.split("-").map(Number);
  const target = new Date(Date.UTC(y!, m! - 1 + direction, 1));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth();
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d!, last))).toISOString().slice(0, 10);
}

/**
 * Anchor day after picking a month in the Payments calendar month/year popover.
 * Month mode shows that month, week mode shows the week that contains its 1st
 * (the first week of that month), and day mode shows the 1st.
 */
export function revenueMonthJumpAnchor(year: number, month: number): string {
  const y = Math.trunc(year);
  const m = Math.min(12, Math.max(1, Math.trunc(month)));
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
}

/** Year and month (1 to 12) of a YYYY-MM-DD day. */
export function revenueMonthOf(day: string): { year: number; month: number } {
  const [y, m] = day.split("-").map(Number);
  return { year: y ?? 0, month: m ?? 1 };
}

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Section title. Week stays "This Week". Month is "December 2026". Day is "Thursday, December 3, 2026". */
export function revenuePeriodTitle(span: RevenueSpan, from: string): string {
  if (span === "week" || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return "This Week";
  const [y, m, d] = from.split("-").map(Number);
  const month = MONTHS_LONG[m! - 1] ?? "";
  if (span === "month") return `${month} ${y}`;
  const weekday = WEEKDAYS_LONG[new Date(`${from}T12:00:00Z`).getUTCDay()] ?? "";
  return `${weekday}, ${month} ${d}, ${y}`;
}

export function revenueNavLabels(span: RevenueSpan): { prev: string; current: string; next: string } {
  if (span === "month") return { prev: "Prev Month", current: "This Month", next: "Next Month" };
  if (span === "day") return { prev: "Prev Day", current: "Today", next: "Next Day" };
  return { prev: "Prev Week", current: "This Week", next: "Next Week" };
}

/** Secondary cash line. Week keeps its original words. Month and day say This Period. */
/**
 * Why Cash Received differs from Collected. Collected credits a payment to the day it was due; cash counts the day it
 * arrived. Money paid this week for an earlier due date is in cash only, and the other way round.
 * Null when they agree.
 */
export function cashGapNote(span: RevenueSpan, cashReceived: number, collected: number): string | null {
  const gap = Math.round(cashReceived * 100) - Math.round(collected * 100);
  if (gap === 0) return null;
  const dollars = Math.abs(gap) / 100;
  const amount = "$" + dollars.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2 });
  return gap > 0 ? `${amount} For Earlier Dates` : `${amount} Paid Earlier`;
}

export function cashReceivedLabel(span: RevenueSpan): string {
  return span === "week" ? "Cash Received This Week" : "Cash Received This Period";
}

/** A tab left open refetches on focus or visibility, at most this often. */
export const PERIOD_REFRESH_GAP_MS = 30_000;

/**
 * Whether a focus or visibility event should read the period again.
 * Hidden tabs wait. A read inside the gap waits too, so flurry of focus
 * events cannot stampede the ledger. `now` and `lastAt` are milliseconds.
 */
export function shouldRefreshPeriod(args: { now: number; lastAt: number; visible: boolean; gapMs?: number }): boolean {
  if (!args.visible) return false;
  return args.now - args.lastAt >= (args.gapMs ?? PERIOD_REFRESH_GAP_MS);
}

/**
 * The revenue strip's read clock. `start` is the read for a mount, a period
 * change, Retry, or refreshKey. `poke` is a later focus or visibility event:
 * it reads again only when the tab is visible and the gap has passed.
 * Month, week, and day share this clock.
 */
export function createPeriodRefresh(opts: {
  gapMs?: number;
  now?: () => number;
  visible?: () => boolean;
  onLoad: (background: boolean) => void;
}): { start: () => void; poke: () => void } {
  let lastAt = 0;
  const now = () => opts.now?.() ?? Date.now();
  const visible = () => opts.visible?.() ?? true;
  return {
    start() {
      lastAt = now();
      opts.onLoad(false);
    },
    poke() {
      const at = now();
      if (!shouldRefreshPeriod({ now: at, lastAt, visible: visible(), gapMs: opts.gapMs })) return;
      lastAt = at;
      opts.onLoad(true);
    },
  };
}

/**
 * One date range, itemized by Eastern calendar day. Inputs are the ledger
 * snapshot's rows (rental-ledger.functions.ts): active rentals, their payments,
 * and every row paid in the range. `buildWeekCalendar` is the Sunday..Saturday case.
 */
export function buildRangeCalendar(input: {
  today: string;
  from: string;
  through: string;
  rentals: readonly LedgerRental[];
  payments: readonly LedgerPayment[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  /** Deals on record (deal-schedule.ts): each rental's active deals reshape its dated items. None = as before. */
  deals?: readonly DealRecord[] | null;
  passThrough?: import("@/lib/pass-through").PassThroughIndex | null;
  /** Reserved and Pending Reservation rows, with reservation_deposit_* and optional signed-agreement pickup amounts. */
  reservedRows?: readonly Record<string, unknown>[] | null;
  reservedPayments?: readonly LedgerPayment[] | null;
}): WeekCalendar {
  const { today, from, through } = input;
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
    scheduled.push(...scheduledItemsForRental({ today, from, through, rental: r, payments: rows, dailyPlan: plan, rowsById, covered, deals: input.deals ?? null }).items);
  }
  const activeIds = new Set(active.map((r) => r.id));
  const holdRows = (input.reservedRows ?? []).filter((r) => isPickupHoldStatus(r.status) && !activeIds.has(String(r.id)));
  const holdPayments = input.reservedPayments ?? payments;
  for (const row of holdRows) {
    const rentalId = String(row.id);
    const { dates } = reservedExpectedRent(row, holdPayments, today, through);
    for (const d of dates) {
      if (d.date < from || d.date > through) continue;
      scheduled.push({
        key: `${rentalId}:pickup:${d.date}`,
        rentalId,
        date: d.date,
        kind: "rent",
        label: d.date === String(row.start_date ?? "").slice(0, 10) ? "Pickup" : "Rent",
        amount: money(d.cents / 100),
        paymentId: null,
        status: d.date < today ? "overdue" : "due",
        autopay: false,
        applied: [],
      });
    }
  }
  for (const p of payments) {
    if (p.rentalId && activeIds.has(p.rentalId)) continue;
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    // Collections and Recovery balances are never expected revenue (NOT_EXPECTED, as rental-ledger.ts and payments-cashflow.ts skip them).
    if (NOT_EXPECTED.has(statusOf(p)) || PAID.has(statusOf(p))) continue;
    const d = String(p.dueDate ?? "").slice(0, 10);
    if (!d || d < from || d > through) continue;
    const amount = money(p.balanceDue == null || p.balanceDue === "" ? Number(p.amount ?? 0) : Number(p.balanceDue));
    if (!(amount > 0.004) || !p.rentalId) continue;
    scheduled.push({ key: `${p.rentalId}:closed:${p.id ?? d}`, rentalId: p.rentalId, date: d, kind, label: kind === "toll" ? "Toll" : "Fee", amount, paymentId: p.id ?? null, status: d < today ? "overdue" : "due", autopay: false, applied: [] });
  }
  const applied = appliedPayments(scheduled, payments);
  for (const item of scheduled) item.applied = applied.get(item.key) ?? [];
  // Collected counts toward this period's dues. A late payment for a prior week
  // stays on that week's due day, so Projected - Collected = Remaining.
  // Collected counts toward this period's dues. A late payment for a prior week
  // stays on that week's due day, so Projected - Collected = Remaining.
  const received = creditedItemsInRange(payments, from, through, input.passThrough, "owed");
  // Cash is the paid date, through today, the same window as Collected This Week.
  const cashThrough = through < today ? through : today;
  const cash = cashItemsInRange(payments, from, cashThrough);

  const days: WeekDay[] = [];
  for (let date = from; date <= through; date = addDays(date, 1)) {
    const s = scheduled.filter((x) => x.date === date).sort((a, b) => a.rentalId.localeCompare(b.rentalId) || CHARGE_KINDS.indexOf(a.kind) - CHARGE_KINDS.indexOf(b.kind));
    const c = received.filter((x) => x.date === date);
    const k = cash.filter((x) => x.date === date);
    const outsideDueCash = k
      .filter((x) => !!x.dueDate && (x.dueDate < from || x.dueDate > through))
      .map((x) => ({ amount: x.amount, dueDate: x.dueDate, paidDay: x.paidDay }));
    const outsidePaidCredit = c
      .filter((x) => !!x.paidDay && (x.paidDay < from || x.paidDay > through))
      .map((x) => ({ amount: x.amount, dueDate: x.dueDate, paidDay: x.paidDay }));
    days.push({
      ...(outsideDueCash.length ? { outsideDueCash } : {}),
      ...(outsidePaidCredit.length ? { outsidePaidCredit } : {}),
      cashReceived: money(k.reduce((t, x) => t + x.amount, 0)),
      date,
      isToday: date === today,
      isPast: date < today,
      projected: money(s.reduce((t, x) => t + x.amount, 0)),
      collected: money(c.reduce((t, x) => t + x.amount, 0)),
      remaining: money(s.reduce((t, x) => t + unpaidPortion(x), 0)),
      renters: new Set(s.map((x) => x.rentalId)).size,
      scheduled: s,
      received: c,
    });
  }
  const projectedByKind = zero();
  for (const x of scheduled) projectedByKind[x.kind] = money(projectedByKind[x.kind] + x.amount);
  const collectedByKind = zero();
  for (const x of received) collectedByKind[x.kind] = money(collectedByKind[x.kind] + x.amount);
  const cashByKind = zero();
  for (const x of cash) cashByKind[x.kind] = money(cashByKind[x.kind] + x.amount);
  const remaining = money(days.reduce((t, d) => t + d.remaining, 0));
  const cashTotal = money(CHARGE_KINDS.reduce((t, k) => t + cashByKind[k], 0));
  // Pass-through principal in that cash, the same rows and paid days as the Payments Collected card's tolls line.
  const collectedPassThrough = money(Math.max(0, collectedFullInRange(payments, from, cashThrough).total - collectedRevenueInRange(payments, from, cashThrough, input.passThrough).total));
  // Collected is cash in the period, the same window as Payments Collected.
  // Projected is that cash plus what is still owed, so the three totals add up.
  const projected = money(cashTotal + remaining);
  return {
    today,
    from,
    through,
    isCurrentWeek: today >= from && today <= through,
    days,
    totals: {
      projected,
      collected: cashTotal,
      remaining,
      renters: new Set(scheduled.map((x) => x.rentalId)).size,
      projectedByKind,
      collectedByKind,
      cashReceived: cashTotal,
      collectedPassThrough,
      cashByKind,
    },
  };
}

/**
 * The week containing `day` (Sunday..Saturday ET). The same computation as any
 * other range: `buildRangeCalendar` with that week's bounds.
 */
export function buildWeekCalendar(input: {
  today: string;
  day: string;
  rentals: readonly LedgerRental[];
  payments: readonly LedgerPayment[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  deals?: readonly DealRecord[] | null;
  passThrough?: import("@/lib/pass-through").PassThroughIndex | null;
}): WeekCalendar {
  const { from, through } = revenueRange("week", input.day);
  return buildRangeCalendar({ today: input.today, from, through, rentals: input.rentals, payments: input.payments, dailyPlans: input.dailyPlans, deals: input.deals, passThrough: input.passThrough });
}

const usdExact = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Compact badge text for 6- and 7-figure calendar totals. Exact dollars stay in the tooltip. */
export function compactCalendarMoney(amount: number): { compact: string; exact: string } {
  const exact = usdExact(amount);
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    const millions = abs / 1_000_000;
    const text = millions >= 10 ? millions.toFixed(1).replace(/\.0$/, "") : millions.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    return { compact: `${sign}$${text}M`, exact };
  }
  if (abs >= 100_000) {
    const thousands = abs / 1000;
    const text = Number.isInteger(thousands) ? String(thousands) : thousands.toFixed(1).replace(/\.0$/, "");
    return { compact: `${sign}$${text}k`, exact };
  }
  const whole = Number.isInteger(amount) ? `$${Math.abs(amount).toLocaleString("en-US")}` : exact.replace(/\.00$/, "");
  return { compact: amount < 0 ? `-${whole.replace(/^-/, "")}` : whole, exact };
}

export type DayCashBadge = {
  kind: "paid" | "due" | "failed" | "overdue" | "none";
  label: string;
  title: string;
  amount: string;
};

/** Soft-tinted daily total badges for a cash-flow day cell. Due/Overdue always lead Paid. A failed attempt is a secondary note on the due day only. */
export function dayCashBadges(day: Pick<WeekDay, "collected" | "remaining" | "scheduled" | "received">): DayCashBadge[] {
  const badges: DayCashBadge[] = [];
  const unpaid = day.scheduled.filter((item) => item.status !== "paid" && unpaidPortion(item) > 0.004);
  const failed = unpaid.some((item) => item.chargeFailed);
  const overdue = unpaid.some((item) => item.status === "overdue");
  if (day.remaining > 0.004) {
    const money = compactCalendarMoney(day.remaining);
    if (overdue) badges.push({ kind: "overdue", label: `${money.compact} Overdue`, title: `${money.exact} Overdue`, amount: money.compact });
    else badges.push({ kind: "due", label: `${money.compact} Due`, title: `${money.exact} Due`, amount: money.compact });
    if (failed && !overdue) badges.push({ kind: "failed", label: "Failed", title: `${money.exact} Failed`, amount: "" });
  }
  if (day.collected > 0.004) {
    const money = compactCalendarMoney(day.collected);
    badges.push({ kind: "paid", label: `+${money.compact} Paid`, title: `+${money.exact} Paid`, amount: money.compact });
  }
  if (badges.length === 0) badges.push({ kind: "none", label: "No Payments", title: "No Payments", amount: "" });
  return badges;
}

export type MonthWeekExtra = {
  kind: "incl" | "excl";
  amount: number;
  /** Due date for "incl", paid date for "excl". */
  date: string;
  /** "Incl. $100 For Nov 30" or "Excl. $100 Paid Dec 3". */
  label: string;
};

export type MonthWeekTotal = {
  /** Sunday-start week index within the displayed month grid (0 = first row). */
  week: number;
  /** First and last displayed day of this week row (days inside the month only). */
  from: string;
  through: string;
  /** Days of this week that fall inside the displayed month. */
  daysInMonth: number;
  /** Days of this week (inside the month) with collected money, the "N Days" count. */
  collectedDays: number;
  /** Sum of this week's day "+$X Paid" pills, plus Incl extras, minus Excl extras. */
  collected: number;
  /** Sum of this week's day "+$X Paid" pills (due-date basis). */
  pills: number;
  /** Labeled money that crosses the month boundary between due date and paid date. */
  extras: MonthWeekExtra[];
  /** Unpaid overdue money on this week's days. */
  overdue: number;
  /** Still-due (not overdue) money on this week's days. */
  upcoming: number;
};

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortMonthDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return MONTHS_SHORT[(m ?? 1) - 1] + " " + d;
}
function extraAmount(amount: number): string {
  const cents = Math.round(amount * 100);
  return cents % 100 === 0 ? "$" + (cents / 100).toLocaleString("en-US") : usdExact(amount);
}

/**
 * Payments Month calendar: one Week Total per week row. The total starts from the same
 * day.collected the day pills render, so a week equals the sum of its pills. Cash received
 * in the month for a due outside it is added to the week it arrived in ("Incl."), and money
 * due in the month but received outside it is taken off the week of its due day ("Excl."),
 * so the week totals sum exactly to the header Collected.
 */
export function monthWeekTotals(days: readonly WeekDay[], lead: number): MonthWeekTotal[] {
  const out: MonthWeekTotal[] = [];
  const incl = new Map<number, Map<string, number>>();
  const excl = new Map<number, Map<string, number>>();
  const add = (map: Map<number, Map<string, number>>, week: number, date: string, amount: number) => {
    const m = map.get(week) ?? new Map<string, number>();
    m.set(date, (m.get(date) ?? 0) + amount);
    map.set(week, m);
  };
  days.forEach((day, i) => {
    const week = Math.floor((lead + i) / 7);
    let row = out[week];
    if (!row) {
      row = { week, from: day.date, through: day.date, daysInMonth: 0, collectedDays: 0, collected: 0, pills: 0, extras: [], overdue: 0, upcoming: 0 };
      out[week] = row;
    }
    row.through = day.date;
    row.daysInMonth += 1;
    if (day.collected > 0.004) row.collectedDays += 1;
    row.pills += day.collected;
    for (const x of day.outsideDueCash ?? []) add(incl, week, x.dueDate ?? x.paidDay, x.amount);
    for (const x of day.outsidePaidCredit ?? []) add(excl, week, x.paidDay, x.amount);
    for (const item of day.scheduled) {
      if (item.status === "paid") continue;
      const unpaid = unpaidPortion(item);
      if (!(unpaid > 0.004)) continue;
      if (item.status === "overdue") row.overdue += unpaid;
      else row.upcoming += unpaid;
    }
  });
  return out.filter(Boolean).map((row) => {
    const extras: MonthWeekExtra[] = [];
    for (const [date, amount] of [...(incl.get(row.week) ?? new Map<string, number>())].sort()) {
      if (amount > 0.004) extras.push({ kind: "incl", amount: money(amount), date, label: "Incl. " + extraAmount(amount) + " For " + shortMonthDay(date) });
    }
    for (const [date, amount] of [...(excl.get(row.week) ?? new Map<string, number>())].sort()) {
      if (amount > 0.004) extras.push({ kind: "excl", amount: money(amount), date, label: "Excl. " + extraAmount(amount) + " Paid " + shortMonthDay(date) });
    }
    const extra = extras.reduce((t, e) => t + (e.kind === "incl" ? e.amount : -e.amount), 0);
    return {
      ...row,
      pills: money(row.pills),
      extras,
      collected: money(row.pills + extra),
      overdue: money(row.overdue),
      upcoming: money(row.upcoming),
    };
  });
}

export function periodProgress(projected: number, collected: number): { remaining: number; pct: number } {
  const remaining = Math.max(0, money(projected - collected));
  const pct = projected > 0.004 ? Math.round((collected / projected) * 100) : 0;
  return { remaining, pct };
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

/** Week day boxes list at most this many renter rows. */
export const WEEK_DAY_ROW_CAP = 3;
/** Month day boxes are tighter, so they list fewer names. */
export const MONTH_DAY_ROW_CAP = 2;

export type DayCalendarRowKind = "overdue" | "due" | "paid";

/** One name on a week or month day box. Display only; totals stay on the day. */
export type DayCalendarRow = {
  key: string;
  paymentId: string | null;
  rentalId: string | null;
  driverId: string | null;
  amount: number;
  kind: DayCalendarRowKind;
  chargeFailed: boolean;
};

function dayRowRank(row: Pick<DayCalendarRow, "kind" | "chargeFailed">): number {
  if (row.kind === "overdue" || row.chargeFailed) return 0;
  if (row.kind === "due") return 1;
  return 2;
}

/**
 * Names listed on a day box: unpaid scheduled dues, then receipts.
 * Same items the box already showed. Order is overdue or failed, then due, then paid.
 * Within a group, larger amount first; original order breaks a tie.
 */
export function dayCalendarRows(day: Pick<WeekDay, "scheduled" | "received">): DayCalendarRow[] {
  const rows: DayCalendarRow[] = [];
  for (const item of day.scheduled) {
    if (item.status === "paid") continue;
    rows.push({
      key: item.key,
      paymentId: item.paymentId,
      rentalId: item.rentalId,
      driverId: null,
      amount: item.amount,
      kind: item.status === "overdue" ? "overdue" : "due",
      chargeFailed: !!item.chargeFailed,
    });
  }
  for (const item of day.received) {
    rows.push({
      key: item.key,
      paymentId: item.paymentId,
      rentalId: item.rentalId,
      driverId: item.driverId,
      amount: item.amount,
      kind: "paid",
      chargeFailed: false,
    });
  }
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => dayRowRank(a.row) - dayRowRank(b.row) || b.row.amount - a.row.amount || a.index - b.index)
    .map(({ row }) => row);
}

/** Visible rows and how many sit behind +N More. A cap of 0 shows every row. */
export function capDayCalendarRows<T>(rows: readonly T[], cap: number): { shown: T[]; hidden: number } {
  if (!(cap > 0) || rows.length <= cap) return { shown: [...rows], hidden: 0 };
  return { shown: rows.slice(0, cap), hidden: rows.length - cap };
}

/** Title Case link under a capped day box. */
export function morePaymentsLabel(hidden: number): string {
  return `+${hidden} More`;
}
