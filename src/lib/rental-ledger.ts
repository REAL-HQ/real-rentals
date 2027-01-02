// The one balance and due-date ledger for a rental. Pure: no database, no Stripe.
//
// Why (Nov 29 2026): Bookings Owes, the Payments cards, the Overview cards, the
// FLEET status API, renewals, the renter portal, the driver profile and the
// projected rent each worked out "what is owed and when is it due" on their own
// and drifted apart. Bookings counted rent rows only (Regina's $100 Other row
// and Damon's toll never showed), "Unpaid" really meant "next week not charged
// yet", Due This Week ignored one-off charges, and Collected (every money type,
// refunds taken off twice) was compared with Expected (rent only).
//
// Every surface now reads this module. Rent still comes from rentStanding (the
// one rent rule: payments applied to their weeks, daily plans honored); this
// module adds the one-off charges, the not-yet-charged week, and the money in
// and expected for a date range, all on the Eastern calendar.
import { paymentCategory, paymentReasonNote, type CategorizableRow } from "@/lib/payment-category";
import { revenueCentsOfCollected, type PassThroughIndex } from "@/lib/pass-through";
import {
  activeDailyPlan,
  addDaysISO,
  day as ymd,
  daysBetween,
  isDailyPlanCharge,
  isOpenRent,
  isRentRowCovered,
  onlyLateFeesLeft,
  paidForOpenRent,
  paidTowardWeek,
  rentStanding,
  type DailyRentPlan,
  type RentStanding,
  type StandingPayment,
} from "@/lib/rent-standing";
import { COLLECTED_STATUSES, NOT_BILLED_STATUSES, SETTLED_STATUSES, collectedNet, collectedOn, etToday, weekStart, withoutCoveringLumps } from "@/lib/money-rules";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
const NOT_BILLED_FOR_DEAL: ReadonlySet<string> = new Set([...NOT_BILLED_STATUSES]);
import { isPastDueDay } from "@/lib/due-today";
import { paymentDealDue, skippedRentWeeks, withPaymentDealDates } from "@/lib/payment-deal";
import { autopayNextCharge, isAutopayOn } from "@/lib/autopay-status";
import { activeDeals, allocatedPaymentIds, applyDeals, type DealItem, type DealRecord, rowsUnderDeals, withDealDueDates, dealsWithMatchedPayments, dealCarriedRowIds } from "@/lib/deal-schedule";
import { feeTypeOfCharge, waiverAlreadyApplied } from "@/lib/fee-waiver";

// ---------------------------------------------------------------------------
// Inputs

/** A payments row in the shape the ledger reads. Use ledgerPaymentFromRow for a raw row. */
export type LedgerPayment = CategorizableRow & {
  id?: string | null;
  rentalId?: string | null;
  driverId?: string | null;
  status: string | null;
  amount: number | string | null;
  balanceDue?: number | string | null;
  lateFees?: number | string | null;
  netCollected?: number | string | null;
  refundedAmount?: number | string | null;
  dueDate: string | null;
  paidDate?: string | null;
  /** payments.stripe_paid_at. The This Week strip uses it for the paid clock; cash totals still use paidDate. */
  stripePaidAt?: string | null;
  createdAt?: string | null;
  stripeInvoiceId?: string | null;
  stripePaymentIntentId?: string | null;
  /** payments.vehicle_id, when the row names the car it was charged against. */
  vehicleId?: string | null;
  /** payments.failure_reason. Set only after a charge attempt failed. */
  failureReason?: string | null;
};

export type LedgerRental = {
  id: string;
  status?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  weeklyRate: number | string | null;
  /** rentals.next_payment_due, which the weekly subscription keeps on its next charge date. */
  nextPaymentDue: string | null;
  autopayActive?: boolean | null;
  stripeSubscriptionId?: string | null;
  /** rentals.autopay_next_charge_on: Stripe's next charge date, kept by the payments webhook. */
  autopayNextChargeOn?: string | null;
  /** Final balance left after a return (rentals.balance_due_cents). */
  balanceDueCents?: number | string | null;
  /** rentals.reservation_deposit_status: "applied" when the Reservation Fee was credited to week 1. */
  reservationDepositStatus?: string | null;
};

const str = (v: unknown): string | null => (v == null ? null : String(v));

/** A raw payments row (snake_case, as Supabase returns it) in the ledger's shape. */
export function ledgerPaymentFromRow(p: Record<string, unknown>): LedgerPayment {
  return {
    id: str(p.id),
    rentalId: str(p.rental_id),
    driverId: str(p.driver_id),
    type: (p.type as string | null) ?? null,
    reason: (p.reason as string | null) ?? null,
    notes: (p.notes as string | null) ?? null,
    status: (p.status as string | null) ?? null,
    amount: (p.amount as number | string | null) ?? null,
    balanceDue: (p.balance_due as number | string | null) ?? null,
    lateFees: (p.late_fees as number | string | null) ?? null,
    netCollected: (p.net_collected as number | string | null) ?? null,
    refundedAmount: (p.refunded_amount as number | string | null) ?? null,
    dueDate: str(p.due_date),
    paidDate: str(p.paid_date),
    stripePaidAt: str(p.stripe_paid_at),
    createdAt: str(p.created_at),
    stripeInvoiceId: str(p.stripe_invoice_id),
    stripePaymentIntentId: str(p.stripe_payment_intent_id),
    vehicleId: str(p.vehicle_id),
    failureReason: str(p.failure_reason),
  };
}

/** A raw rentals row in the ledger's shape. */
export function ledgerRentalFromRow(r: Record<string, unknown>): LedgerRental {
  return {
    id: String(r.id),
    status: str(r.status),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    weeklyRate: (r.weekly_rate as number | string | null) ?? null,
    nextPaymentDue: str(r.next_payment_due),
    autopayActive: (r.autopay_active as boolean | null) ?? null,
    stripeSubscriptionId: str(r.stripe_subscription_id),
    autopayNextChargeOn: str(r.autopay_next_charge_on),
    balanceDueCents: (r.balance_due_cents as number | string | null) ?? null,
    reservationDepositStatus: str(r.reservation_deposit_status),
  };
}

/** Columns every ledger read selects from payments. */
export const LEDGER_PAYMENT_COLUMNS =
  "id,rental_id,driver_id,vehicle_id,type,reason,notes,status,amount,balance_due,late_fees,net_collected,refunded_amount,due_date,paid_date,stripe_paid_at,created_at,stripe_invoice_id,stripe_payment_intent_id,failure_reason";
/** Columns every ledger read selects from rentals. */
export const LEDGER_RENTAL_COLUMNS =
  "id,status,driver_id,application_id,vehicle_id,start_date,end_date,weekly_rate,next_payment_due,autopay_active,stripe_subscription_id,autopay_next_charge_on,balance_due_cents,reservation_deposit_status";

// ---------------------------------------------------------------------------
// Charge kinds

/** How the ledger groups money owed: Rent, Fees (late fees and other fees), Tolls, Other one-off charges. */
export type ChargeKind = "rent" | "fee" | "toll" | "other";
export const CHARGE_KINDS: readonly ChargeKind[] = ["rent", "fee", "toll", "other"];
export const CHARGE_KIND_LABEL: Record<ChargeKind, string> = { rent: "Rent", fee: "Fees", toll: "Tolls", other: "Other" };

/** Ledger group of a payments row. Reservation Fees and deposits are not charges the renter owes on this ledger. */
export function chargeKindOf(row: CategorizableRow): ChargeKind | "reservation" | "deposit" {
  const cat = paymentCategory(row);
  if (cat === "rent") return "rent";
  if (cat === "late_fee" || cat === "fee" || cat === "ticket") return "fee";
  if (cat === "toll") return "toll";
  if (cat === "reservation") return "reservation";
  if (cat === "deposit") return "deposit";
  return "other"; // damage, other
}

const SETTLED: ReadonlySet<string> = SETTLED_STATUSES;
/** Rows in Collections are tracked on Payments > Collections, never in Owes, Overdue or Outstanding. */
const COLLECTIONS = "collections";
const NOT_EXPECTED: ReadonlySet<string> = new Set([...NOT_BILLED_STATUSES, COLLECTIONS]);

const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
export const money = (v: number) => Math.round(v * 100) / 100;
const statusOf = (p: { status?: unknown }) => String(p.status ?? "").trim().toLowerCase();

/** What an open row still owes: balance_due when set, else amount plus late fees. Settled and Collections rows owe 0 here. */
export function openRowOwed(p: { status?: unknown; balanceDue?: unknown; amount?: unknown; lateFees?: unknown }): number {
  const s = statusOf(p);
  if (SETTLED.has(s) || s === COLLECTIONS) return 0;
  if (p.balanceDue != null && p.balanceDue !== "") return Math.max(0, n(p.balanceDue));
  return Math.max(0, n(p.amount) + n(p.lateFees));
}

/** An unpaid Reservation Fee is a hold on the car, not money owed. */
export function isReservationHold(p: LedgerPayment): boolean {
  return chargeKindOf(p) === "reservation" && !SETTLED.has(statusOf(p));
}

export function standingOf(p: LedgerPayment): StandingPayment {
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

// ---------------------------------------------------------------------------
// One rental

export type LedgerCharge = {
  kind: ChargeKind;
  /** Title Case, 1-2 words: Rent, Daily Rent, Late Fee, Fee, Toll, Other, Final Balance. */
  label: string;
  amount: number;
  dueDate: string | null;
  overdue: boolean;
  paymentId: string | null;
  /** What staff typed for a fee, damage or other charge (payments.reason), when there is one. */
  note?: string;
};

/** Status of the rent period shown in a Due column. */
export type RentDueStatus = "none" | "paid" | "upcoming" | "due" | "due_today" | "overdue" | "billed" | "failed";
export const RENT_DUE_STATUS_LABEL: Record<RentDueStatus, string> = {
  none: "None",
  paid: "Paid",
  upcoming: "Upcoming",
  due: "Due",
  due_today: "Due Today",
  overdue: "Overdue",
  billed: "Billed",
  failed: "Failed",
};

export type RentalLedger = {
  rentalId: string;
  today: string;
  cadence: "weekly" | "daily";
  /** Money owed now, oldest first: already charged (or a rent date reached) and not paid. */
  charges: LedgerCharge[];
  owedNow: number;
  overdueNow: number;
  /** Late fees already inside overdueNow. A display split, not an extra total. */
  overdueLateFees: number;
  owedByKind: Record<ChargeKind, number>;
  overdueByKind: Record<ChargeKind, number>;
  /** Days past the oldest overdue rent (from rentStanding). 0 = current; null = no due date. */
  overdueDays: number | null;
  /** Next rent date after everything paid is applied. */
  nextRentDue: string | null;
  /** The next rent not charged yet (date after today). Null while a daily plan or rent is already owed for it. */
  upcoming: { date: string; amount: number } | null;
  /** Earliest date money is due (an open charge, or the upcoming rent), and everything due by then. */
  nextDue: { date: string; amount: number } | null;
  rentStatus: RentDueStatus;
  /** Whether the period on nextRentDue was paid through Stripe (for the "· Stripe" note). */
  rentViaStripe: boolean;
  /** Unpaid Reservation Fees (holds). Not in owedNow. */
  holds: number;
  /** Open rows in Collections. Not in owedNow. */
  inCollections: number;
  /** Autopay On (autopay-status.ts isAutopayOn). */
  autopay: boolean;
  /** The next date autopay charges the card (autopay-status.ts autopayNextCharge). Separate from Due. Null when autopay is off. */
  nextCharge: string | null;
  dailyRate: number | null;
  /** Last day of the daily plan in force (null = open-ended or no plan). */
  dailyEndsOn?: string | null;
  /** Late fees apply only on weekly rent. */
  lateFeesApply: boolean;
  standing: RentStanding;
};

const zero = (): Record<ChargeKind, number> => ({ rent: 0, fee: 0, toll: 0, other: 0 });

function rentLabel(p: LedgerPayment | null, cadence: "weekly" | "daily"): string {
  return cadence === "daily" && !p ? "Daily Rent" : "Rent";
}

function chargeLabel(p: LedgerPayment): string {
  const cat = paymentCategory(p);
  if (cat === "late_fee") return "Late Fee";
  if (cat === "fee") return "Fee";
  if (cat === "toll") return "Toll";
  if (cat === "damage") return "Damage";
  return "Other";
}

/**
 * Rent standing owes this much with no row yet. Weekly: one charge on the reached
 * week. Daily: past unbilled days are overdue; today's rate is due today. Days
 * that already have an open rent row are skipped so they are not counted twice.
 */
function appendUnbilledRent(
  charges: LedgerCharge[],
  standing: RentStanding,
  plan: DailyRentPlan | null,
  today: string,
  rentGap: number,
) {
  if (rentGap <= 0.004) return;
  const rate = standing.daily?.rate ?? plan?.dailyRate ?? 0;
  if (standing.cadence === "daily" && rate > 0) {
    const billed = new Set(charges.filter((c) => c.kind === "rent" && c.paymentId && c.dueDate).map((c) => c.dueDate as string));
    let cursor = standing.nextDue && standing.nextDue <= today ? standing.nextDue : today;
    let left = rentGap;
    let overdueAmount = 0;
    let overdueOn: string | null = null;
    for (let guard = 0; left > 0.004 && cursor < today && guard < 400; guard++) {
      if (!billed.has(cursor)) {
        const take = money(Math.min(left, rate));
        if (!overdueOn) overdueOn = cursor;
        overdueAmount = money(overdueAmount + take);
        left = money(left - take);
      }
      cursor = addDaysISO(cursor, 1);
    }
    let todayAmount = 0;
    if (left > 0.004) {
      if (!billed.has(today) && (cursor === today || cursor > today)) {
        todayAmount = left;
      } else if (overdueOn) {
        overdueAmount = money(overdueAmount + left);
      } else {
        todayAmount = left;
      }
    }
    if (overdueAmount > 0.004 && overdueOn) {
      charges.push({ kind: "rent", label: "Daily Rent", amount: overdueAmount, dueDate: overdueOn, overdue: true, paymentId: null });
    }
    if (todayAmount > 0.004) {
      charges.push({ kind: "rent", label: "Daily Rent", amount: todayAmount, dueDate: today, overdue: false, paymentId: null });
    }
    return;
  }
  const due = standing.cadence === "daily" ? standing.nextDue : standing.nextDue && standing.nextDue <= today ? standing.nextDue : standing.oldestOwedDue;
  charges.push({ kind: "rent", label: rentLabel(null, standing.cadence), amount: rentGap, dueDate: due, overdue: !!due && due < today, paymentId: null });
}

/**
 * The ledger for one rental on `today` (Eastern calendar day, YYYY-MM-DD).
 * `payments` may include other rentals' rows; only this rental's are read
 * (rows with no rentalId are kept, so a caller may pass one rental's rows).
 * `dailyPlan` is the raw plan from app_settings.daily_rent_plans, active or not:
 * an ended plan still decides which payments count toward the first week after it.
 */
/** Live weekly/daily schedule applies only while the rental is active. */
function rentalIsOnSchedule(rental: LedgerRental): boolean {
  return String(rental.status ?? "active").trim().toLowerCase() === "active";
}

export function rentalLedger(args: {
  today: string;
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  dailyPlan?: DailyRentPlan | null;
  /** Deals on record (deal-schedule.ts). Only this rental's active deals are applied; none = the schedule as before. */
  deals?: readonly DealRecord[] | null;
}): RentalLedger {
  const live = activeDeals(args.deals, args.rental.id);
  if (!live.length) return rentalLedgerBase(args);
  // A payment a deal line claims is applied to that line, not to the weekly schedule.
  // The deal record is the only thing that moves this rental's money (legacy tags stop, an open row a
  // deal charge carries is not a second charge): rowsUnderDeals in deal-schedule.ts.
  const viewed = rowsUnderDeals(args.payments, live, args.rental.id);
  // A paid row that is the money for a deal charge stays matched to it (dealsWithMatchedPayments).
  const matched = dealsWithMatchedPayments(live, viewed, args.rental.id, args.today);
  const carried = dealCarriedRowIds(args.payments, live, args.rental.id);
  const claimed = allocatedPaymentIds(matched);
  const payments = claimed.size ? viewed.filter((p) => !p.id || !claimed.has(p.id)) : viewed;
  const base = rentalLedgerBase({ ...args, payments });
  const out = applyDealsToLedger(base, matched, { today: args.today, rental: args.rental, payments: viewed });
  if (!carried.size) return out;
  // An open row a deal charge carries keeps its link on that charge (Adam's $100 row, Dec 16).
  const rows = args.payments.filter((p) => p.id && carried.has(p.id));
  const used = new Set<string>();
  return {
    ...out,
    charges: out.charges.map((c) => {
      if (c.paymentId || c.kind !== "rent") return c;
      const row = rows.find((p) => !used.has(p.id!) && ymd(p.dueDate) === c.dueDate && Math.round(n(p.balanceDue ?? p.amount) * 100) === Math.round(c.amount * 100));
      if (!row) return c;
      used.add(row.id!);
      return { ...c, paymentId: row.id! };
    }),
  };
}

/**
 * A ledger with deals applied (deal-schedule.ts applyDeals): the open charges, the next rent and a few
 * weeks after it go through the deal rules, then the totals, Next Due and the Due status are read
 * again from the result. Fields the deals do not change (autopay, holds, Collections) stay as they were.
 */
export function applyDealsToLedger(base: RentalLedger, deals: readonly DealRecord[], ctx: { today: string; rental: LedgerRental; payments: readonly LedgerPayment[] }): RentalLedger {
  const { today } = ctx;
  const weekly = n(ctx.rental.weeklyRate);
  const payById = new Map(ctx.payments.filter((p) => p.id).map((p) => [String(p.id), p]));
  const items: DealItem[] = base.charges.map((c, i) => {
    const p = c.paymentId ? payById.get(c.paymentId) : undefined;
    return {
      key: "charge:" + i,
      date: c.dueDate ?? today,
      kind: c.kind,
      label: c.label,
      amount: c.amount,
      paid: 0,
      revenue: c.amount,
      credit: 0,
      paymentId: c.paymentId,
      status: c.overdue ? "overdue" : "due",
      dealIds: [],
      lineIds: [],
      spanDays: c.label === "Daily Rent" ? 1 : 7,
      waiverApplied: p ? waiverAlreadyApplied(p.notes) : false,
      reason: p?.reason == null ? c.note ?? c.label : String(p.reason),
      notes: p?.notes == null ? c.note ?? c.label : String(p.notes),
      feeType: feeTypeOfCharge({ type: p?.type ?? (c.label === "Late Fee" ? "late_fee" : c.kind), reason: p?.reason ?? c.note ?? c.label, notes: p?.notes ?? c.label }, { lateFeeSlice: c.label === "Late Fee" }),
    };
  });
  if (base.upcoming) {
    const daily = base.cadence === "daily";
    items.push({ key: "upcoming", date: base.upcoming.date, kind: "rent", label: daily ? "Daily Rent" : "Rent", amount: base.upcoming.amount, paid: 0, revenue: base.upcoming.amount, credit: 0, paymentId: null, status: "due", dealIds: [], lineIds: [], spanDays: daily ? 1 : 7 });
    // The weeks after it, so a deal that waives the next week still leaves a next rent.
    if (!daily && weekly > 0) {
      for (let w = 1; w <= 8; w++) {
        const date = addDaysISO(base.upcoming.date, 7 * w);
        items.push({ key: "future:" + w, date, kind: "rent", label: "Rent", amount: money(weekly), paid: 0, revenue: money(weekly), credit: 0, paymentId: null, status: "due", dealIds: [], lineIds: [], spanDays: 7 });
      }
    }
  }
  // A deal that moves an owed week to a Move Due date also moves the rent weeks after it, up to that date, that have no
  // row yet (Schrita: the Dec 9 row and the unbilled Dec 16 week are both due Dec 16, $850 with the $150 fees). Once
  // those weeks are behind today the schedule below no longer lists them, so they stay owed on the deal date here:
  // overdue only after that day ends, never dropped (Dec 16, 2026).
  if (base.cadence === "weekly" && weekly > 0 && String(ctx.rental.status ?? "active").trim().toLowerCase() === "active") {
    const rentRows = ctx.payments.filter((p) => chargeKindOf(p) === "rent");
    for (const d of deals) {
      for (const l of d.lines) {
        if (l.kind !== "move_due" || !l.dueOn) continue;
        const own = l.targetDueDate ?? (l.targetPaymentId ? ymd(ctx.payments.find((p) => p.id === l.targetPaymentId)?.dueDate) : null);
        if (!own) continue;
        for (let w = addDaysISO(own, 7), guard = 0; w <= l.dueOn && guard < 60; w = addDaysISO(w, 7), guard++) {
          if (w >= today) continue;
          if (rentRows.some((p) => ymd(p.dueDate) === w && !NOT_BILLED_FOR_DEAL.has(statusOf(p)))) continue;
          if (items.some((i) => i.kind === "rent" && !i.paymentId && i.date === l.dueOn)) continue;
          items.push({ key: "dealweek:" + l.id + ":" + w, date: l.dueOn, kind: "rent", label: "Rent", amount: money(weekly), paid: 0, revenue: money(weekly), credit: 0, paymentId: null, status: l.dueOn < today ? "overdue" : "due", dealIds: [], lineIds: [], spanDays: 7 });
        }
      }
    }
  }
  const lateFeesByPayment = new Map<string, number>();
  const dueDateByPayment = new Map<string, string>();
  const paidByPayment = new Map<string, number>();
  for (const p of ctx.payments) {
    if (!p.id) continue;
    lateFeesByPayment.set(p.id, Math.max(0, n(p.lateFees)));
    const d = ymd(p.dueDate);
    if (d) dueDateByPayment.set(p.id, d);
    if (statusOf(p) === "paid") paidByPayment.set(p.id, paymentNet(p));
  }
  if (!base.upcoming && base.cadence === "weekly" && weekly > 0 && base.nextRentDue && String(ctx.rental.status ?? "active").trim().toLowerCase() === "active") {
    // Rent is owed (so the ledger shows no next rent): the weeks after today still come, and a deal may move
    // the owed week next to one of them (Schrita: Dec 9 moved to Dec 16, with the Dec 16 week).
    let date = base.nextRentDue;
    // A week due today that the ledger has no charge for yet is still to come (Schrita on Dec 16: the Dec 9 row is owed, the Dec 16 week is not billed).
    for (let guard = 0; date <= today && guard < 60; guard++) {
      if (date === today && !base.charges.some((c) => c.kind === "rent" && c.dueDate === today)) break;
      date = addDaysISO(date, 7);
    }
    for (let w = 0; w < 8; w++) {
      const d = addDaysISO(date, 7 * w);
      items.push({ key: "future:" + w, date: d, kind: "rent", label: "Rent", amount: money(weekly), paid: 0, revenue: money(weekly), credit: 0, paymentId: null, status: "due", dealIds: [], lineIds: [], spanDays: 7 });
    }
  }
  const overlay = applyDeals(items, deals, { today, weeklyRate: weekly, lateFeesByPayment, dueDateByPayment, paidByPayment });
  if (!overlay.applied) return base;
  const open = overlay.items.map((i) => ({ ...i, open: money(i.amount - i.paid) })).filter((i) => i.open > 0.004);
  // Owed now: a date reached, or a billed row (a deal that moves a billed row later keeps it owed, due on the new date).
  const isCharge = (i: { date: string; paymentId: string | null }) => i.date <= today || !!i.paymentId;
  const charges: LedgerCharge[] = open
    .filter(isCharge)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((i) => ({ kind: i.kind, label: i.label, amount: i.open, dueDate: i.date, overdue: i.date < today, paymentId: i.paymentId }));
  const future = open.filter((i) => !isCharge(i)).sort((a, b) => a.date.localeCompare(b.date));
  let upcoming = future.length ? { date: future[0]!.date, amount: money(future.filter((i) => i.date === future[0]!.date).reduce((t, i) => t + i.open, 0)) } : null;
  const owedByKind = zero();
  const overdueByKind = zero();
  for (const c of charges) {
    owedByKind[c.kind] = money(owedByKind[c.kind] + c.amount);
    if (c.overdue) overdueByKind[c.kind] = money(overdueByKind[c.kind] + c.amount);
  }
  const owedNow = money(charges.reduce((t, c) => t + c.amount, 0));
  const overdueNow = money(charges.filter((c) => c.overdue).reduce((t, c) => t + c.amount, 0));
  const overdueLateFees = money(charges.filter((c) => c.overdue && c.label === "Late Fee").reduce((t, c) => t + c.amount, 0));
  const dated = charges.map((c) => c.dueDate ?? today);
  if (upcoming) dated.push(upcoming.date);
  let nextDue: { date: string; amount: number } | null = null;
  if (dated.length) {
    const earliest = dated.sort()[0]!;
    const date = earliest < today ? today : earliest;
    const fromCharges = charges.filter((c) => (c.dueDate ?? today) <= date).reduce((t, c) => t + c.amount, 0);
    const fromUpcoming = upcoming && upcoming.date <= date ? upcoming.amount : 0;
    nextDue = { date, amount: money(fromCharges + fromUpcoming) };
  }
  // Under a deal that moved owed money to a date, the next payment is everything due that day (the
  // legacy payment deal rule): the Next Payment line reads the deal total, not just the week's rent.
  const movedDates = open.filter((i) => isCharge(i) && (i.date > today || (i.date === today && i.paymentId)) && i.lineIds.length).map((i) => i.date).sort();
  if (nextDue && movedDates[0] === nextDue.date) upcoming = { date: nextDue.date, amount: nextDue.amount };
  // Days overdue count the rent (a toll or fee alone keeps the ledger's own count).
  const oldestOverdue = charges.filter((c) => c.overdue && c.dueDate && c.kind === "rent").map((c) => c.dueDate as string).sort()[0] ?? null;
  let rentStatus: RentDueStatus = base.rentStatus;
  // A rental on autopay with its charge due today stays Upcoming until the day ends (the base ledger's chip).
  const autopayHolds = !!base.autopay && ["upcoming", "billed"].includes(base.rentStatus);
  if (charges.some((c) => c.overdue && c.kind === "rent")) {
    // Judged per due date: when the base ledger reads the oldest owed day as a failed charge,
    // the Due cell keeps that Failed label instead of switching to Overdue under a deal.
    rentStatus = base.rentStatus === "failed" && base.nextRentDue && base.nextRentDue < today ? "failed" : "overdue";
  }
  else if (autopayHolds) rentStatus = base.rentStatus;
  else if (charges.some((c) => (c.dueDate ?? today) === today)) rentStatus = "due_today";
  // The chip is about rent: a fee owed on a later day (Damon's Dec 19 late fee) keeps Upcoming.
  else if (charges.some((c) => c.kind === "rent" && c.amount > 0.004)) rentStatus = "due";
  else if (["overdue", "failed", "due", "due_today"].includes(base.rentStatus)) rentStatus = upcoming ? "upcoming" : "paid";
  // The Due column names the oldest rent still owed, as the base ledger does: an earlier unpaid
  // day stays the due date (Regina, Dec 29 2026: Dec 28 is owed, so the Due cell reads Dec 28).
  // Only when no rent is overdue is a rent charge due today the next rent due.
  const oldestOverdueRent = charges.filter((c) => c.kind === "rent" && c.overdue && c.dueDate).map((c) => c.dueDate as string).sort()[0] ?? null;
  const nextRent = oldestOverdueRent
    ? null
    : charges.find((c) => c.kind === "rent" && !c.overdue && c.dueDate === today)
      ? { date: today }
      : future.find((i) => i.kind === "rent") ?? null;
  return {
    ...base,
    charges,
    owedNow,
    overdueNow,
    overdueLateFees,
    owedByKind,
    overdueByKind,
    overdueDays: oldestOverdue ? Math.max(1, daysBetween(oldestOverdue, today)) : overdueNow > 0.004 ? base.overdueDays : 0,
    nextRentDue: nextRent ? nextRent.date : base.nextRentDue,
    upcoming,
    nextDue,
    rentStatus,
  };
}

function rentalLedgerBase(args: {
  today: string;
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  dailyPlan?: DailyRentPlan | null;
}): RentalLedger {
  const { today, rental } = args;
  // A due row a separate paid row already settled is not a charge (superseded-charges.ts).
  const rows = withoutSupersededCharges(args.payments.filter((p) => !p.rentalId || p.rentalId === rental.id));
  const pendingDealWeeks: { date: string; amount: number; deal: string }[] = [];
  const standingRows = rows.map(standingOf);
  const weekly = n(rental.weeklyRate);
  const plan = args.dailyPlan ?? null;
  const standing = rentStanding({
    today,
    nextPaymentDue: rental.nextPaymentDue,
    weeklyRate: rental.weeklyRate == null || rental.weeklyRate === "" ? null : weekly,
    payments: standingRows,
    dailyPlan: plan,
    startDate: rental.startDate ?? null,
  });
  const cover = { dailyPlan: plan };
  const rentRows = standingRows.filter((p) => chargeKindOf(p) === "rent");
  const superseded = new Set(standing.supersededRows);
  const covered = new Set(standing.coveredRows);

  const charges: LedgerCharge[] = [];
  let holds = 0;
  let inCollections = 0;

  // Rent rows still owed on or before today, net of rent paid toward their week.
  let rentFromRows = 0;
  rows.forEach((p, i) => {
    const s = standingRows[i];
    if (chargeKindOf(p) !== "rent") return;
    if (statusOf(p) === COLLECTIONS) {
      inCollections += openRowOwedIgnoringCollections(p);
      return;
    }
    if (!isOpenRent(s) || superseded.has(s) || covered.has(s)) return;
    const due = ymd(p.dueDate);
    if (!due || due > today) return;
    // A daily-plan row subtracts only the money that applies to its day, so a
    // catch-up payment used on earlier days does not wipe a later failed day.
    const owed = money(Math.max(0, n(p.amount) - paidForOpenRent(s, rentRows, cover)));
    if (owed <= 0) return;
    rentFromRows += owed;
    charges.push({ kind: "rent", label: "Rent", amount: owed, dueDate: due, overdue: due < today, paymentId: p.id ?? null });
  });
  // What rentStanding owes beyond those rows: a reached week with no row (manual payers) or daily-plan days.
  // The daily remainder is dated on the unbilled days themselves. A day that already
  // has a row is not billed again, and today's daily amount is due today, not overdue.
  // A reached week with no open row still owes the weekly rate, minus what was
  // paid toward it. A subscription invoice already billed below that rate (the
  // credit is in the invoice, and the deal may since have settled) is the whole
  // week: paying it does not leave the difference still owed. Partials have no
  // such invoice, so their gap stays the weekly rate.
  let rentGap = money(standing.rentOwed - rentFromRows);
  if (rentGap > 0.004 && standing.cadence !== "daily" && rentalIsOnSchedule(rental)) {
    const due = standing.nextDue;
    const weekly = n(rental.weeklyRate);
    if (due && due <= today && weekly > 0) {
      const bill = scheduledWeekRentAmount({ rental, weekDate: due, rentRows: rows, payments: rows, plan });
      if (bill.amount + 0.004 < weekly) rentGap = money(Math.max(0, bill.amount - paidTowardWeek(due, standingRows, cover)));
    }
  }
  // A closed rental must not accrue the next week's rent from a leftover
  // next_payment_due (James Smith Jr, Dec 3 2026: $375 for Nov 26 after a
  // Nov 25 return, while Stripe had nothing open). Bookings already uses
  // rows plus the return balance after close; keep the ledger in step.
  if (rentalIsOnSchedule(rental)) {
    appendUnbilledRent(charges, standing, plan, today, rentGap);
  }

  // Late fees left on rent rows (weekly only), the same rule as the late fee ledger.
  if (standing.lateFeesApply) {
    rows.forEach((p, i) => {
      if (chargeKindOf(p) !== "rent") return;
      const s = standingRows[i];
      const owedRow = openRowOwed(p);
      const due = ymd(p.dueDate);
      if (owedRow <= 0 || !due || due >= today) return;
      const fees = money(Math.max(0, n(p.lateFees)));
      if (fees <= 0) return;
      // A covered row with only fees left still owes them; other covered rows owe nothing.
      if (covered.has(s) && !onlyLateFeesLeft(s)) return;
      charges.push({ kind: "fee", label: "Late Fee", amount: fees, dueDate: due, overdue: true, paymentId: p.id ?? null });
    });
  }

  // One-off charges: fees, tolls, damage, other. Owed once posted; overdue after their due date.
  for (const p of rows) {
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "deposit") continue;
    if (kind === "reservation") {
      if (isReservationHold(p)) holds += openRowOwedIgnoringCollections(p);
      continue;
    }
    if (statusOf(p) === COLLECTIONS) {
      inCollections += openRowOwedIgnoringCollections(p);
      continue;
    }
    const owed = money(openRowOwed(p));
    if (owed <= 0) continue;
    const due = ymd(p.dueDate);
    const note = paymentReasonNote(p);
    charges.push({ kind, label: chargeLabel(p), amount: owed, dueDate: due, overdue: !!due && due < today, paymentId: p.id ?? null, ...(note ? { note } : {}) });
  }

  const returnBalance = money(Math.max(0, n(rental.balanceDueCents) / 100));
  if (returnBalance > 0) {
    // After a return the balance is the closeout total and already includes the rows that were open
    // at return, so the rows above are part of it, never added on top (Heather, $600 read as $1,200).
    // Only what the rows do not cover is the Final Balance; a row posted after the return still adds.
    const rowsTotal = !rentalIsOnSchedule(rental) ? money(charges.reduce((sum, c) => sum + c.amount, 0)) : 0;
    const leftover = money(returnBalance - rowsTotal);
    if (leftover > 0.004) charges.push({ kind: "other", label: "Final Balance", amount: leftover, dueDate: null, overdue: false, paymentId: null });
  }

  // Payment deals (payment-deal.ts): an open balance moved to an agreed date is due on that
  // date, not overdue, until that day ends. The rent weeks from the row's own due date up to
  // the deal date that have no row yet are owed on the deal date too (they are part of the deal).
  const dealByRow = new Map<string, { deal: string; own: string | null }>();
  for (const p of rows) {
    const d = paymentDealDue(p);
    if (d && p.id) dealByRow.set(p.id, { deal: d, own: ymd(p.dueDate) });
  }
  if (dealByRow.size) {
    for (const c of charges) {
      const d = c.paymentId ? dealByRow.get(c.paymentId) : undefined;
      if (!d) continue;
      c.dueDate = d.deal;
      c.overdue = d.deal < today;
    }
    if (standing.cadence !== "daily" && weekly > 0 && rentalIsOnSchedule(rental)) {
      for (const { deal, own } of dealByRow.values()) {
        const nd = ymd(rental.nextPaymentDue);
        if (!nd || !own) continue;
        for (let w = nd, i = 0; i < 60 && w <= deal; w = addDaysISO(w, 7), i++) {
          if (w <= own) continue;
          const hasRow = rows.some((p) => chargeKindOf(p) === "rent" && ymd(p.dueDate) === w && !NOT_BILLED_FOR_DEAL.has(statusOf(p)));
          if (hasRow) continue;
          if (charges.some((c) => c.kind === "rent" && c.dueDate === w && !(c.paymentId && dealByRow.has(c.paymentId)))) continue;
          const owed = money(Math.max(0, weekly - paidTowardWeek(w, rentRows, cover)));
          if (owed <= 0.004) continue;
          if (w > today) {
            pendingDealWeeks.push({ date: w, amount: owed, deal });
          } else {
            charges.push({ kind: "rent", label: "Rent", amount: owed, dueDate: deal, overdue: deal < today, paymentId: null });
            rentFromRows += owed;
          }
        }
      }
    }
  }

  charges.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || CHARGE_KINDS.indexOf(a.kind) - CHARGE_KINDS.indexOf(b.kind));

  const owedByKind = zero();
  const overdueByKind = zero();
  for (const c of charges) {
    owedByKind[c.kind] = money(owedByKind[c.kind] + c.amount);
    if (c.overdue) overdueByKind[c.kind] = money(overdueByKind[c.kind] + c.amount);
  }
  const owedNow = money(charges.reduce((s, c) => s + c.amount, 0));
  const overdueNow = money(charges.filter((c) => c.overdue).reduce((s, c) => s + c.amount, 0));
  const overdueLateFees = money(charges.filter((c) => c.overdue && c.label === "Late Fee").reduce((s, c) => s + c.amount, 0));

  // The next rent not yet owed.
  const activePlan = activeDailyPlan(plan, today);
  const nextRentDue = rentalIsOnSchedule(rental) ? standing.nextDue : null;
  let upcoming: { date: string; amount: number } | null = null;
  if (!rentalIsOnSchedule(rental)) {
    // No upcoming rent after the rental has ended.
  } else if (activePlan) {
    const tomorrow = addDaysISO(today, 1);
    if (!activePlan.endsOn || activePlan.endsOn >= tomorrow) upcoming = { date: tomorrow, amount: money(activePlan.dailyRate) };
    else if (nextRentDue && weekly > 0) upcoming = { date: nextRentDue > today ? nextRentDue : tomorrow, amount: weekly };
  } else if (nextRentDue && nextRentDue > today && weekly > 0) {
    const openRow = rows.find((p, i) => chargeKindOf(p) === "rent" && ymd(p.dueDate) === nextRentDue && isOpenRent(standingRows[i]));
    const base = openRow ? n(openRow.amount) : weekly;
    const amount = money(Math.max(0, base - paidTowardWeek(nextRentDue, rentRows, cover)));
    if (amount > 0) upcoming = { date: nextRentDue, amount };
  }

  // An open rent row dated after today but before the next rent date is the next payment (Adam Waez,
  // Dec 15 2026: weekly rent skipped, $100 prorated rent due Wed Dec 16, then $350 from Dec 21).
  // It is not a late charge yet, so it is upcoming on its own date until that day ends.
  let aheadRentDue: string | null = null;
  if (rentalIsOnSchedule(rental) && !activePlan && standing.cadence !== "daily") {
    const aheadRows = rows
      .map((p, i) => ({ p, s: standingRows[i]! }))
      .filter(({ p, s }) => {
        if (chargeKindOf(p) !== "rent" || !isOpenRent(s) || superseded.has(s) || covered.has(s)) return false;
        if (p.id && dealByRow.has(p.id)) return false;
        const due = ymd(p.dueDate);
        return !!due && due > today && (!upcoming || due < upcoming.date) && openRowOwed(p) > 0.004;
      })
      .sort((a, b) => String(ymd(a.p.dueDate)).localeCompare(String(ymd(b.p.dueDate))));
    const next = aheadRows[0];
    if (next) {
      upcoming = { date: ymd(next.p.dueDate)!, amount: money(openRowOwed(next.p)) };
      aheadRentDue = upcoming.date;
    }
  }

  // An open rent row due today is the next payment until the day ends (Adam Waez, Dec 16 2026: the
  // $100 row is due today, so the Due column reads Dec 16, not the Dec 21 week).
  const todayRentDue = rentalIsOnSchedule(rental) && !activePlan && standing.cadence !== "daily" && charges.some((c) => c.kind === "rent" && !c.overdue && c.dueDate === today && !!c.paymentId && !dealByRow.has(c.paymentId)) ? today : null;

  // A deal week still ahead: show it as the upcoming rent on its own date when nothing else is.
  if (!upcoming && pendingDealWeeks.length) {
    const pw = pendingDealWeeks.filter((x) => x.date > today).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (pw) upcoming = { date: pw.date, amount: pw.amount };
  }

  // Earliest date anything is due, and the total due by that date.
  const dated = charges.map((c) => c.dueDate ?? today);
  if (upcoming) dated.push(upcoming.date);
  let nextDue: { date: string; amount: number } | null = null;
  if (dated.length) {
    const earliest = dated.sort()[0];
    const date = earliest < today ? today : earliest;
    const fromCharges = charges.filter((c) => (c.dueDate ?? today) <= date).reduce((s, c) => s + c.amount, 0);
    const fromUpcoming = upcoming && upcoming.date <= date ? upcoming.amount : 0;
    nextDue = { date, amount: money(fromCharges + fromUpcoming) };
  }

  // Under an open payment deal, the next payment is everything due on the deal date (the moved
  // balance, its late fees, the deal week and any toll or fee due that day), so the Next Payment
  // line reads the deal total, not just the deal week's rent.
  const dealDatesOpen = [...dealByRow.values()].map((d) => d.deal).filter((d) => d >= today).sort();
  const dealNext = dealDatesOpen.length > 0 && !!nextDue && nextDue.date === dealDatesOpen[0];
  if (dealNext && nextDue) upcoming = { date: nextDue.date, amount: nextDue.amount };

  const autopay = isAutopayOn(rental);

  // Rent period status for the Due column.
  let rentStatus: RentDueStatus = "none";
  let rentViaStripe = false;
  if (nextRentDue) {
    const period = rows.filter((p) => chargeKindOf(p) === "rent" && ymd(p.dueDate) === nextRentDue && (p.amount == null || p.amount === "" || n(p.amount) > 0.004));
    const paid = period.filter((p) => statusOf(p) === "paid");
    const pick = (paid.length ? paid : period).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))[0] ?? null;
    if (pick && statusOf(pick) === "failed") {
      // A failed attempt on the due date itself is "Due Today" until the ET day ends,
      // unless an earlier charge is already overdue (due-today.ts, Dolmar Dec 15 2026).
      rentStatus = nextRentDue === today && !((standing.overdueDays ?? 0) > 0) ? "due_today" : "failed";
    }
    else if ((standing.overdueDays ?? 0) > 0) rentStatus = "overdue";
    else if (pick && statusOf(pick) === "paid") rentStatus = "paid";
    else if (nextRentDue > today) rentStatus = pick ? "billed" : "upcoming";
    else rentStatus = "due";
    rentViaStripe = !!pick && Boolean(pick.stripeInvoiceId || pick.stripePaymentIntentId);
  } else if ((standing.overdueDays ?? 0) > 0) {
    rentStatus = "overdue";
  }

  // Under an open payment deal nothing is overdue until the deal date ends.
  if (dealByRow.size && rentStatus === "overdue" && !charges.some((c) => c.overdue)) {
    const dealDates = [...dealByRow.values()].map((d) => d.deal).sort();
    rentStatus = dealDates[0] === today ? "due_today" : "due";
  }


  return {
    rentalId: rental.id,
    today,
    cadence: standing.cadence,
    charges,
    owedNow,
    overdueNow,
    overdueLateFees,
    owedByKind,
    overdueByKind,
    overdueDays: dealByRow.size ? (overdueNow > 0.004 ? Math.max(1, daysBetween([...dealByRow.values()].map((d) => d.deal).sort()[0]!, today)) : 0) : standing.overdueDays,
    // The Due column shows the next payment: a deal date, or an open rent row dated before the schedule's next week (Adam, Dec 16 before Dec 21).
    nextRentDue: dealNext && nextDue ? nextDue.date : [aheadRentDue, todayRentDue, nextRentDue].filter((d): d is string => !!d).sort()[0] ?? null,
    upcoming,
    nextDue,
    rentStatus,
    rentViaStripe,
    holds: money(holds),
    inCollections: money(inCollections),
    autopay,
    nextCharge: autopayNextCharge({
      autopay,
      today,
      cadence: standing.cadence,
      storedNextChargeOn: rental.autopayNextChargeOn ?? null,
      nextRentDue,
      upcomingDate: upcoming?.date ?? null,
      dailyEndsOn: activePlan?.endsOn ?? null,
    }),
    dailyRate: standing.daily?.rate ?? null,
    dailyEndsOn: activePlan?.endsOn ?? null,
    lateFeesApply: standing.lateFeesApply,
    standing,
  };
}

function openRowOwedIgnoringCollections(p: LedgerPayment): number {
  const s = statusOf(p);
  if (SETTLED.has(s)) return 0;
  if (p.balanceDue != null && p.balanceDue !== "") return Math.max(0, n(p.balanceDue));
  return Math.max(0, n(p.amount) + n(p.lateFees));
}

/** "Rent $350 · Tolls $135.23": the owed-now breakdown, kinds with money only. */
export function owedBreakdownLabel(byKind: Record<ChargeKind, number>): string {
  return CHARGE_KINDS.filter((k) => byKind[k] > 0.004).map((k) => `${CHARGE_KIND_LABEL[k]} ${usd(byKind[k])}`).join(" · ");
}

export function usd(v: number): string {
  return `$${money(v).toLocaleString("en-US", { minimumFractionDigits: Math.abs(v % 1) > 0.004 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

// ---------------------------------------------------------------------------
// Due in a window (Payments: Due This Week)

export type DueItem = { rentalId: string; kind: ChargeKind; label: string; amount: number; dueDate: string; autopay: boolean; upcoming: boolean };

/**
 * Money falling due in [from, through]: open charges not yet overdue with a due
 * date in the window, plus the upcoming rent when its date is in the window.
 * Overdue money is not here; it is on Overdue Now.
 */
export function dueInWindow(ledger: RentalLedger, from: string, through: string): DueItem[] {
  const out: DueItem[] = [];
  for (const c of ledger.charges) {
    if (c.overdue) continue;
    const d = c.dueDate ?? ledger.today;
    if (d < from || d > through) continue;
    out.push({ rentalId: ledger.rentalId, kind: c.kind, label: c.label, amount: c.amount, dueDate: d, autopay: c.kind === "rent" && ledger.autopay, upcoming: false });
  }
  const daily = ledger.cadence === "daily" && ledger.dailyRate != null && ledger.dailyRate > 0 && ledger.upcoming != null && ledger.upcoming.amount === ledger.dailyRate;
  if (daily) {
    // A daily plan bills every day: each unpaid day in the window after today, through the plan's last day.
    const rate = ledger.dailyRate as number;
    const firstUnpaid = ledger.nextRentDue && ledger.nextRentDue > ledger.upcoming!.date ? ledger.nextRentDue : ledger.upcoming!.date;
    let day = firstUnpaid > from ? firstUnpaid : from;
    const last = ledger.dailyEndsOn && ledger.dailyEndsOn < through ? ledger.dailyEndsOn : through;
    for (let i = 0; i < 400 && day <= last; i++) {
      out.push({ rentalId: ledger.rentalId, kind: "rent", label: "Daily Rent", amount: money(rate), dueDate: day, autopay: ledger.autopay, upcoming: true });
      day = addDaysISO(day, 1);
    }
  } else if (ledger.upcoming && ledger.upcoming.date >= from && ledger.upcoming.date <= through) {
    // Under a payment deal the upcoming line is the deal total, which already holds the charges
    // listed above (Schrita, Dec 16 2026: $882.62 was counted twice). Add only what is not a charge.
    const up = ledger.upcoming;
    const isDealTotal = !!ledger.nextDue && ledger.nextDue.date === up.date && Math.abs(ledger.nextDue.amount - up.amount) < 0.005;
    const inCharges = isDealTotal ? ledger.charges.filter((c) => (c.dueDate ?? ledger.today) <= up.date).reduce((s, c) => s + c.amount, 0) : 0;
    const rest = money(up.amount - inCharges);
    if (rest > 0.004) out.push({
      rentalId: ledger.rentalId,
      kind: "rent",
      label: ledger.cadence === "daily" ? "Daily Rent" : "Rent",
      amount: rest,
      dueDate: ledger.upcoming.date,
      autopay: ledger.autopay && ledger.cadence === "weekly",
      upcoming: true,
    });
  }
  return out;
}

export type DueSummary = { total: number; autopay: number; manual: number; count: number; renters: number; byKind: Record<ChargeKind, number>; items: DueItem[] };

export function summarizeDue(items: readonly DueItem[]): DueSummary {
  const byKind = zero();
  let autopay = 0;
  for (const i of items) {
    byKind[i.kind] = money(byKind[i.kind] + i.amount);
    if (i.autopay) autopay += i.amount;
  }
  const total = money(items.reduce((s, i) => s + i.amount, 0));
  return { total, autopay: money(autopay), manual: money(total - autopay), count: items.length, renters: new Set(items.map((i) => i.rentalId)).size, byKind, items: [...items] };
}

// ---------------------------------------------------------------------------
// Money in and money expected for a date range (ET calendar days, inclusive)

export type CollectedKind = ChargeKind | "reservation";
export type CollectedSummary = { total: number; byKind: Record<CollectedKind, number> };

/**
 * Money received with paid_date in [from, through]: paid and refunded rows,
 * net_collected (already net of refunds; it is a generated column), every
 * type except deposits. The same money the Overview Revenue card counts.
 */
export function collectedInRange(payments: readonly LedgerPayment[], from: string, through: string, passThrough?: PassThroughIndex | null): CollectedSummary {
  const byKind: Record<CollectedKind, number> = { rent: 0, fee: 0, toll: 0, other: 0, reservation: 0 };
  for (const p of withoutCoveringLumps(payments)) {
    // The shared collected rule (money-rules.ts collectedOn): every money page counts the same rows.
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    const kind = chargeKindOf(p);
    if (kind === "deposit") continue;
    // Toll and ticket money: only our fee is collected revenue. Principal is pass-through.
    const amountCents = Math.round(Number(p.amount ?? got.net) * 100);
    const collectedCents = Math.round(got.net * 100);
    const revenue = revenueCentsOfCollected(
      { id: p.id ?? null, type: p.type == null ? null : String(p.type), notes: [p.notes, p.reason].map((v) => (v == null ? "" : String(v))).filter(Boolean).join(" ") || null },
      Number.isFinite(amountCents) ? amountCents : collectedCents,
      collectedCents,
      passThrough,
    ) / 100;
    byKind[kind] = money(byKind[kind] + revenue);
  }
  const total = money(Object.values(byKind).reduce((s, v) => s + v, 0));
  return { total, byKind };
}

/**
 * Collected as Revenue: same rows as collectedInRange, but toll and ticket payments
 * count only our fee (lib/pass-through.ts). Payments Collected This Week and the
 * Overview weekly chart use this so a $32.62 pass-through toll is not revenue.
 */
/**
 * Payments views (cards, calendar, ledger, Outstanding): tolls, citations and
 * violations count at the full amount the renter paid. Profit views keep using
 * collectedRevenueInRange, which keeps only our fee.
 */
export function collectedFullInRange(payments: readonly LedgerPayment[], from: string, through: string): CollectedSummary {
  const byKind: Record<CollectedKind, number> = { rent: 0, fee: 0, toll: 0, other: 0, reservation: 0 };
  for (const p of withoutCoveringLumps(payments)) {
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    const kind = chargeKindOf(p);
    if (kind === "deposit") continue;
    byKind[kind] = money(byKind[kind] + got.net);
  }
  const total = money(Object.values(byKind).reduce((s, v) => s + v, 0));
  return { total, byKind };
}

export function collectedRevenueInRange(payments: readonly LedgerPayment[], from: string, through: string, passThrough?: PassThroughIndex | null): CollectedSummary {
  const byKind: Record<CollectedKind, number> = { rent: 0, fee: 0, toll: 0, other: 0, reservation: 0 };
  for (const p of withoutCoveringLumps(payments)) {
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    const kind = chargeKindOf(p);
    if (kind === "deposit") continue;
    const amountCents = Math.round(Number(p.amount ?? got.net) * 100);
    const collectedCents = Math.round(got.net * 100);
    const revenue = revenueCentsOfCollected(
      { id: p.id ?? null, type: p.type == null ? null : String(p.type), notes: [p.notes, p.reason].map((v) => (v == null ? "" : String(v))).filter(Boolean).join(" ") || null },
      Number.isFinite(amountCents) ? amountCents : collectedCents,
      collectedCents,
      passThrough,
    ) / 100;
    byKind[kind] = money(byKind[kind] + revenue);
  }
  const total = money(Object.values(byKind).reduce((s, v) => s + v, 0));
  return { total, byKind };
}

/** What a paid row brought in: net_collected, or charge gross less refunds when net_collected is absent. */
export function paymentNet(p: LedgerPayment): number {
  return collectedNet({
    status: p.status ?? "paid",
    netCollected: p.netCollected,
    amount: p.amount,
    refundedAmount: p.refundedAmount,
    lateFees: p.lateFees,
    type: p.type,
    reason: p.reason,
  });
}

/**
 * Rent dates on the rental's 7-day schedule inside [from, through], anchored to
 * next_payment_due, running back to the start date (weeks already paid count).
 * Nothing before start_date or after end_date. Days a daily plan covers are
 * charged by the day instead.
 */
export function scheduledRent(rental: LedgerRental, from: string, through: string, plan?: DailyRentPlan | null, skipWeeks?: readonly string[] | null): { amount: number; dates: string[]; dailyDays: number } {
  if (String(rental.status ?? "active").trim().toLowerCase() !== "active") return { amount: 0, dates: [], dailyDays: 0 };
  const weekly = n(rental.weeklyRate);
  const due = ymd(rental.nextPaymentDue);
  const start = ymd(rental.startDate ?? null);
  const end = ymd(rental.endDate ?? null);
  const inPlan = (d: string) => !!plan && d >= plan.startsOn && (!plan.endsOn || d <= plan.endsOn);
  const dates: string[] = [];
  if (due && weekly > 0) {
    const floor = start && start > from ? start : from;
    const notBefore = start ? floor : due > from ? due : from;
    const delta = daysBetween(due, notBefore);
    let cursor = delta <= 0 ? addDaysISO(due, -Math.floor(-delta / 7) * 7) : addDaysISO(due, Math.ceil(delta / 7) * 7);
    for (let i = 0; i < 60 && cursor <= through; i++) {
      if (end && cursor > end) break;
      if (cursor >= from && (!start || cursor >= start) && !inPlan(cursor) && !skipWeeks?.includes(cursor)) dates.push(cursor);
      cursor = addDaysISO(cursor, 7);
    }
  }
  let dailyDays = 0;
  if (plan) {
    const a = [from, plan.startsOn, start ?? from].sort().at(-1)!;
    const b = [through, plan.endsOn ?? through, end ?? through].sort()[0]!;
    if (a <= b) dailyDays = daysBetween(a, b) + 1;
  }
  return { amount: money(dates.length * weekly + dailyDays * (plan?.dailyRate ?? 0)), dates, dailyDays };
}

export type ExpectedSummary = { total: number; rent: number; byKind: Record<ChargeKind, number> };

/**
 * A paid Reservation Fee already applied to week 1 (notes carry credited_week1),
 * in dollars, when `weekDate` is that first week. Zero on every later week.
 * The fee is still expected rent: it was taken off the week-1 invoice, and
 * collected Reservation Fees count toward rent.
 */
function creditedWeek1Dollars(rental: LedgerRental, payments: readonly LedgerPayment[], weekDate: string): number {
  const start = ymd(rental.startDate ?? null);
  if (!start || Math.abs(daysBetween(weekDate, start)) > 2) return 0;
  let total = 0;
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== rental.id) continue;
    if (chargeKindOf(p) !== "reservation" || statusOf(p) !== "paid") continue;
    if (!/credited_week1/.test(String(p.notes ?? ""))) continue;
    total += Math.max(0, n(p.amount) - n(p.refundedAmount));
  }
  return money(total);
}

/**
 * Rent expected on one scheduled week.
 *
 * The weekly rate, unless this week already has a billed rent charge below
 * that rate. Lisette (ED40NC), Dec 18 2026: a $50 tow credit and a $27.95 Lyft
 * credit were billed onto the rent invoice ($272.05), then the deal was marked
 * settled. Settled deals no longer change money, so the schedule was falling
 * back to the $350 weekly rate while Bookings still read the invoice.
 *
 * A week-1 reservation credit is added back onto that invoice: the $300 balance
 * plus the $50 fee is still $350 of expected rent. Paid partials (several paid
 * rows, no open bill) are not the week's charge. A row at or above the weekly
 * rate (late days or several weeks on one row) keeps the weekly rate. Late fees
 * stay on their own field and are not added here.
 */
export function scheduledWeekRentAmount(args: {
  rental: LedgerRental;
  weekDate: string;
  /** Rent rows for this rental. Void, waived and refunded rows are ignored. */
  rentRows: readonly LedgerPayment[];
  /** All of the rental's payments, so a credited week-1 fee can be added back. */
  payments: readonly LedgerPayment[];
  plan?: DailyRentPlan | null;
}): { amount: number; paymentId: string | null } {
  const weekly = money(n(args.rental.weeklyRate));
  const plan = args.plan ?? null;
  const inPlan = (x: string) => !!plan && x >= plan.startsOn && (!plan.endsOn || x <= plan.endsOn);
  const nearby = args.rentRows.filter((p) => {
    if (chargeKindOf(p) !== "rent") return false;
    const due = ymd(p.dueDate);
    const status = statusOf(p);
    return !!due && !inPlan(due) && Math.abs(daysBetween(args.weekDate, due)) <= 2 && !NOT_EXPECTED.has(status) && status !== "refunded" && n(p.amount) > 0.004;
  });
  // Status still follows a row billed within two days (the old match). The
  // amount changes only for a row due on the week itself. A prorated charge
  // two days later is a different bill (Adam, Dec 16 2026: $100 due Dec 16
  // must not replace the Dec 14 week).
  const onDate = nearby.filter((p) => ymd(p.dueDate) === args.weekDate);
  const anchor = nearby[0] ?? null;
  const keep = { amount: weekly, paymentId: anchor?.id ?? null };
  if (!(weekly > 0) || !onDate.length) return keep;
  const credit = creditedWeek1Dollars(args.rental, args.payments, args.weekDate);
  const paid = onDate.filter((p) => statusOf(p) === "paid");
  const open = onDate.filter((p) => statusOf(p) !== "paid");
  // The bill: one open rent charge, or one paid subscription invoice once that
  // charge has been paid. Partials are paid rows with no invoice of their own.
  const bill = open.length === 1 ? open[0] : open.length === 0 && paid.length === 1 && paid[0]!.stripeInvoiceId ? paid[0] : null;
  if (!bill) return keep;
  const billed = money(n(bill.amount));
  if (billed + 0.004 >= weekly) return keep;
  const amount = money(Math.min(weekly, billed + credit));
  if (amount + 0.004 >= weekly) return keep;
  return { amount, paymentId: bill.id ?? anchor?.id ?? null };
}

/**
 * Late fees stored on open weekly rent rows (payments.late_fees) due in [from, through], for an active rental.
 * The ledger (Bookings, Overview, profiles) already owes them as a "Late Fee" charge on the row's due date
 * (Damon Sykes, Dec 31 2026: $350 rent + $100 late fee = $450), so the calendar and expectedInRange count them too.
 *
 * Left out, so a fee is never counted twice or brought back:
 * - closed rentals (their balances are the return balance or Collections: Heather Bell's $100),
 * - paid, void, waived, refunded and Collections rows,
 * - rows under a payment deal or a late-fee deal (their fees are scheduled on the deal date),
 * - daily-plan days (the billed day already includes its late fees),
 * - a fee that also has its own late_fee row for the same rent week, even a void one: that row carries it,
 *   and a void row means it was settled or dropped (Damon's $200 for the Dec 10 week, row 9c66b2bf, void).
 */
export function rentRowLateFeesInRange(args: {
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  from: string;
  through: string;
  dailyPlan?: DailyRentPlan | null;
  /**
   * The rental's rows before deal filtering. An active deal takes the late_fee row it carries off the
   * rows the calendar reads, so the "own late_fee row" check reads these instead (Damon's $200, Dec 15).
   */
  feeRows?: readonly LedgerPayment[] | null;
}): { id: string | null; date: string; amount: number }[] {
  const status = String(args.rental.status ?? "active").trim().toLowerCase();
  if (status !== "active") return [];
  const plan = args.dailyPlan ?? null;
  const mine = args.payments.filter((p) => !p.rentalId || p.rentalId === args.rental.id);
  const out: { id: string | null; date: string; amount: number }[] = [];
  for (const p of mine) {
    if (chargeKindOf(p) !== "rent" || NOT_EXPECTED.has(statusOf(p)) || statusOf(p) === "refunded") continue;
    if (COLLECTED_STATUSES.has(statusOf(p))) continue;
    const fees = money(Math.max(0, n(p.lateFees)));
    if (fees <= 0.004) continue;
    const bal = p.balanceDue == null || p.balanceDue === "" ? n(p.amount) + fees : n(p.balanceDue);
    if (bal <= 0.004) continue;
    const fee = money(Math.min(fees, bal));
    const d = ymd(p.dueDate);
    if (!d || d < args.from || d > args.through) continue;
    if (plan && d >= plan.startsOn && (!plan.endsOn || d <= plan.endsOn)) continue;
    const notes = String(p.notes ?? "");
    if (paymentDealDue(p) || /\[(payment-deal|late-fee-deal)\b/.test(notes)) continue;
    const pool = args.feeRows ? args.feeRows.filter((q) => !q.rentalId || q.rentalId === args.rental.id) : mine;
    const ownRow = pool.some((q) => {
      if (q === p || String(q.type ?? "").toLowerCase() !== "late_fee") return false;
      const qd = ymd(q.dueDate);
      if (qd && qd >= d && qd <= addDaysISO(d, 21)) return true;
      return String(q.notes ?? "").includes(d) || String(q.reason ?? "").includes(d);
    });
    if (ownRow) continue;
    out.push({ id: p.id ?? null, date: d, amount: fee });
  }
  return out;
}

/**
 * Money expected in [from, through] for one rental: scheduled rent plus one-off
 * charges (fees, tolls, other) due in the window that are not void, waived or
 * in Collections. Reservation Fees are credited to week 1 rent, so they are
 * not expected on top of it; collected Reservation Fees count toward rent.
 * A scheduled week that already has a reduced rent invoice uses that invoice
 * (scheduledWeekRentAmount), not the weekly rate.
 */
export function expectedInRange(args: {
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  from: string;
  through: string;
  dailyPlan?: DailyRentPlan | null;
}): ExpectedSummary {
  const byKind = zero();
  const payments = withoutSupersededCharges(args.payments);
  const mine = payments.filter((p) => !p.rentalId || p.rentalId === args.rental.id);
  const sched = scheduledRent(args.rental, args.from, args.through, args.dailyPlan, skippedRentWeeks(mine));
  // A rent row billed in the window on a week the schedule does not know about (no start
  // date, or a moved billing day) is still expected: count it once per week.
  const plan = args.dailyPlan ?? null;
  const weeks = [...sched.dates];
  const rentRows = mine.filter((p) => chargeKindOf(p) === "rent" && !NOT_EXPECTED.has(statusOf(p)) && statusOf(p) !== "refunded" && n(p.amount) > 0.004);
  const weekAmounts: { date: string; amount: number; id: string | null }[] = sched.dates.map((d) => {
    const bill = scheduledWeekRentAmount({ rental: args.rental, weekDate: d, rentRows, payments: mine, plan });
    return { date: d, amount: bill.amount, id: bill.paymentId };
  });
  let dailyRent = 0;
  if (plan && sched.dailyDays > 0) {
    const start = ymd(args.rental.startDate ?? null);
    let d = [args.from, plan.startsOn, start ?? args.from].sort().at(-1)!;
    for (let i = 0; i < sched.dailyDays; i++, d = addDaysISO(d, 1)) {
      const row = rentRows.find((p) => ymd(p.dueDate) === d && !NOT_EXPECTED.has(statusOf(p)));
      dailyRent += row ? n(row.amount) + n(row.lateFees) : (plan.dailyRate ?? 0);
    }
  }
  byKind.rent = money(weekAmounts.reduce((sum, w) => sum + w.amount, 0) + dailyRent);
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== args.rental.id) continue;
    if (chargeKindOf(p) !== "rent" || NOT_EXPECTED.has(statusOf(p)) || statusOf(p) === "refunded") continue;
    const d = ymd(p.dueDate);
    if (!d || d < args.from || d > args.through || n(p.amount) <= 0.004) continue;
    if (plan && d >= plan.startsOn && (!plan.endsOn || d <= plan.endsOn)) continue;
    if (weeks.some((w) => Math.abs(daysBetween(w, d)) <= 2)) continue;
    weeks.push(d);
    weekAmounts.push({ date: d, amount: n(p.amount), id: p.id ?? null });
    byKind.rent = money(byKind.rent + n(p.amount));
  }
  // Payment deals: an open rent balance moved to an agreed date counts on that date, as rent and
  // late fees, not on its own week (the same rule as the week calendar's expectedItemsInRange).
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== args.rental.id) continue;
    if (chargeKindOf(p) !== "rent" || NOT_EXPECTED.has(statusOf(p)) || COLLECTED_STATUSES.has(statusOf(p)) || statusOf(p) === "refunded") continue;
    const deal = paymentDealDue(p);
    if (!deal) continue;
    const bal = p.balanceDue == null || p.balanceDue === "" ? n(p.amount) + n(p.lateFees) : n(p.balanceDue);
    if (bal <= 0.004) continue;
    const fees = money(Math.min(Math.max(0, n(p.lateFees)), bal));
    const rent = money(Math.max(0, bal - fees));
    const own = ymd(p.dueDate);
    if (own) {
      for (let i = weekAmounts.length - 1; i >= 0; i--) {
        const w = weekAmounts[i]!;
        if (w.id === p.id || Math.abs(daysBetween(w.date, own)) <= 2) { byKind.rent = money(byKind.rent - w.amount); weekAmounts.splice(i, 1); }
      }
    }
    if (deal < args.from || deal > args.through) continue;
    byKind.rent = money(byKind.rent + rent);
    byKind.fee = money(byKind.fee + fees);
  }
  // Late fees on open weekly rent rows, on the row's due date (same items as the week calendar).
  for (const f of rentRowLateFeesInRange({ rental: args.rental, payments: mine, from: args.from, through: args.through, dailyPlan: plan, feeRows: args.payments })) {
    byKind.fee = money(byKind.fee + f.amount);
  }
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== args.rental.id) continue;
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    if (NOT_EXPECTED.has(statusOf(p))) continue;
    const d = ymd(p.dueDate);
    if (!d || d < args.from || d > args.through) continue;
    byKind[kind] = money(byKind[kind] + n(p.amount));
  }
  return { total: money(CHARGE_KINDS.reduce((s, k) => s + byKind[k], 0)), rent: byKind.rent, byKind };
}

/** Collected compared like-for-like with expected: Reservation Fees count as rent (credited to week 1). */
export function comparableCollected(c: CollectedSummary): Record<ChargeKind, number> & { total: number } {
  const rent = money(c.byKind.rent + c.byKind.reservation);
  return { rent, fee: c.byKind.fee, toll: c.byKind.toll, other: c.byKind.other, total: money(rent + c.byKind.fee + c.byKind.toll + c.byKind.other) };
}

// ---------------------------------------------------------------------------
// Overdue rows across the fleet (Payments: Overdue Now, Overview: Collections)

/** Statuses the Overdue filter and the Overdue Now card count. */
export const OVERDUE_ROW_STATUSES: ReadonlySet<string> = new Set(["late", "past_due", "failed", "overdue", "unpaid"]);

/**
 * Ids of open rent rows a later payment already paid for (or that a daily plan
 * replaced). The same rule Bookings uses, so Payments and Overview never call
 * a paid week overdue.
 */
export function coveredRentIds(payments: readonly LedgerPayment[], plans?: ReadonlyMap<string, DailyRentPlan> | null): Set<string> {
  const byRental = new Map<string, { row: LedgerPayment; s: StandingPayment }[]>();
  for (const p of payments) {
    if (!p.rentalId || !p.id) continue;
    (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)!).push({ row: p, s: standingOf(p) });
  }
  const out = new Set<string>();
  for (const [rentalId, list] of byRental) {
    const plan = plans?.get(rentalId) ?? null;
    const rent = list.map((x) => x.s);
    for (const x of list) {
      if (isRentRowCovered(x.s, rent, { dailyPlan: plan })) out.add(x.row.id!);
      // Weekly rows a daily plan replaced owe nothing. A daily $50/$100/$150
      // invoice in the same window is not replaced: it is owed until another
      // payment actually covers it (Regina Dec 2 2026 $50 failed autopay).
      else if (
        plan
        && isOpenRent(x.s)
        && !isDailyPlanCharge(x.s, plan)
        && (ymd(x.s.dueDate) ?? "") >= plan.startsOn
        && (!plan.endsOn || (ymd(x.s.dueDate) ?? "") <= plan.endsOn)
      ) out.add(x.row.id!);
    }
  }
  return out;
}

export type OverdueSummary = {
  total: number;
  renters: number;
  rows: number;
  oldestDaysLate: number | null;
  /** Late fees already included in total. Production stores them inside balance_due. */
  lateFees: number;
};

/** Late fees already inside a row balance. Zero when balance_due is unset, so they are not added twice. */
export function lateFeesInsideBalance(p: LedgerPayment): number {
  const late = Math.max(0, n(p.lateFees));
  if (late <= 0) return 0;
  const owed = rowBalance(p);
  if (owed <= 0) return 0;
  if (p.balanceDue == null || p.balanceDue === "") return 0;
  return money(Math.min(late, owed));
}

/** Overdue rows that still owe (covered rent rows only when late fees are left). Reservation holds are never overdue. */
export function overdueRows<T extends LedgerPayment>(payments: readonly T[], covered: ReadonlySet<string>, today: string): T[] {
  return withPaymentDealDates(payments).filter((p) => {
    if (isReservationHold(p)) return false;
    if (!OVERDUE_ROW_STATUSES.has(statusOf(p))) return false;
    // Due today is not overdue until the ET day ends, even after a failed attempt (due-today.ts).
    // A payment deal moves the due date to the agreed day (payment-deal.ts).
    if (!isPastDueDay(p.dueDate, today)) return false;
    if (p.id && covered.has(p.id) && !onlyLateFeesLeft(standingOf(p))) return false;
    return rowBalance(p) > 0;
  });
}

/** A row's balance as the Payments table reads it: balance_due when set, else amount. */
export function rowBalance(p: { balanceDue?: unknown; amount?: unknown }): number {
  return p.balanceDue == null || p.balanceDue === "" ? n(p.amount) : n(p.balanceDue);
}

export function summarizeOverdue(payments: readonly LedgerPayment[], covered: ReadonlySet<string>, today: string): OverdueSummary {
  const list = overdueRows(payments, covered, today);
  let oldest: number | null = null;
  for (const p of list) {
    const d = ymd(p.dueDate);
    if (!d) continue;
    const late = daysBetween(d, today);
    if (late > 0 && (oldest == null || late > oldest)) oldest = late;
  }
  return {
    total: money(list.reduce((s, p) => s + rowBalance(p), 0)),
    renters: new Set(list.map((p) => p.driverId ?? p.rentalId ?? p.id)).size,
    rows: list.length,
    oldestDaysLate: oldest,
    lateFees: money(list.reduce((s, p) => s + lateFeesInsideBalance(p), 0)),
  };
}

/**
 * Overdue across the fleet, one rule for Payments (Overdue Now), Overview
 * (Collections) and Bookings: an active rental's overdue is its ledger's
 * overdueNow (rent past its due date even before Stripe wrote a row), or its
 * overdue-status rows when those say more (a failed charge due today). Rows on
 * rentals that are not active count by their status, as before.
 */
export function fleetOverdue(
  ledgers: readonly Pick<RentalLedger, "rentalId" | "overdueNow" | "overdueDays" | "overdueLateFees" | "charges">[],
  payments: readonly LedgerPayment[],
  covered: ReadonlySet<string>,
  today: string,
  /** Active deals: a deal-moved row is overdue only after its deal date (withDealDueDates). */
  deals?: readonly DealRecord[] | null,
): OverdueSummary {
  const activeIds = new Set(ledgers.map((l) => l.rentalId));
  const rows = overdueRows(withDealDueDates(withoutSupersededCharges(payments), deals), covered, today);
  const rowsByRental = new Map<string, LedgerPayment[]>();
  const other: LedgerPayment[] = [];
  for (const p of rows) {
    if (p.rentalId && activeIds.has(p.rentalId)) (rowsByRental.get(p.rentalId) ?? rowsByRental.set(p.rentalId, []).get(p.rentalId)!).push(p);
    else other.push(p);
  }
  const rest = summarizeOverdue(other, covered, today);
  let total = rest.total;
  let renters = rest.renters;
  let count = rest.rows;
  let oldest = rest.oldestDaysLate;
  let lateFees = rest.lateFees;
  for (const l of ledgers) {
    const mine = rowsByRental.get(l.rentalId) ?? [];
    const fromRows = summarizeOverdue(mine, covered, today);
    const amount = Math.max(l.overdueNow, fromRows.total);
    if (amount <= 0) continue;
    total += amount;
    renters += 1;
    count += Math.max(mine.length, 1);
    const days = Math.max(l.overdueDays ?? 0, fromRows.oldestDaysLate ?? 0);
    if (days > 0 && (oldest == null || days > oldest)) oldest = days;
    // The winning side already includes its late fees. Take that side's fee
    // slice, never both, and never more than the overdue total.
    const feeSlice = l.overdueNow >= fromRows.total ? Math.max(l.overdueLateFees ?? 0, fromRows.lateFees) : fromRows.lateFees;
    lateFees += Math.min(amount, feeSlice);
  }
  return { total: money(total), renters, rows: count, oldestDaysLate: oldest, lateFees: money(lateFees) };
}

/**
 * How many overdue items make up fleetOverdue(...).total, for the Overdue card subtitle.
 * An active rental counted by its ledger counts each overdue ledger charge once per
 * payment row (a late fee stored inside its rent row is part of that row, not a second
 * item) plus each unbilled overdue charge (rent with no row yet). This includes unpaid
 * overdue toll and ticket bills whose status is not an overdue status, which the
 * overdue-status row count (fleetOverdue rows) misses. A rental counted by its
 * overdue-status rows, and rows on rentals that are not active, count those rows.
 */
export function fleetOverdueItemCount(
  ledgers: readonly Pick<RentalLedger, "rentalId" | "overdueNow" | "charges">[],
  payments: readonly LedgerPayment[],
  covered: ReadonlySet<string>,
  today: string,
  deals?: readonly DealRecord[] | null,
): number {
  const activeIds = new Set(ledgers.map((l) => l.rentalId));
  const rows = overdueRows(withDealDueDates(withoutSupersededCharges(payments), deals), covered, today);
  const rowsByRental = new Map<string, LedgerPayment[]>();
  let count = 0;
  for (const p of rows) {
    if (p.rentalId && activeIds.has(p.rentalId)) (rowsByRental.get(p.rentalId) ?? rowsByRental.set(p.rentalId, []).get(p.rentalId)!).push(p);
    else count += 1;
  }
  for (const l of ledgers) {
    const mine = rowsByRental.get(l.rentalId) ?? [];
    const fromRows = summarizeOverdue(mine, covered, today);
    const amount = Math.max(l.overdueNow, fromRows.total);
    if (amount <= 0) continue;
    if (l.overdueNow >= fromRows.total) {
      const billed = new Set<string>();
      let unbilled = 0;
      for (const c of l.charges ?? []) {
        if (!c.overdue || c.amount <= 0.004) continue;
        if (c.paymentId) billed.add(c.paymentId);
        else unbilled += 1;
      }
      count += Math.max(billed.size + unbilled, mine.length, 1);
    } else {
      count += mine.length;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Fleet snapshot (Payments cards, Overview cards, shared refresh)

/**
 * First day of the ET business week containing `day`: Sunday (money-rules.ts).
 * Was Monday until Nov 30 2026, so Sunday's payments fell out of
 * Payments > Collected This Week while the Overview chart counted them (t866u).
 */
export function weekStartOf(dayYmd: string): string {
  return weekStart(dayYmd);
}

export type LedgerRentalSummary = Pick<
  RentalLedger,
  "rentalId" | "cadence" | "charges" | "owedNow" | "overdueNow" | "overdueLateFees" | "owedByKind" | "overdueByKind" | "overdueDays" | "nextRentDue" | "upcoming" | "nextDue" | "rentStatus" | "rentViaStripe" | "holds" | "inCollections" | "autopay" | "nextCharge" | "dailyRate"
>;

export type LedgerSnapshot = {
  today: string;
  rentals: LedgerRentalSummary[];
  owedNow: number;
  dueThisWeek: DueSummary & { from: string; through: string };
  thisWeek: { from: string; through: string; collected: CollectedSummary; comparable: ReturnType<typeof comparableCollected>; expected: ExpectedSummary };
  overdue: OverdueSummary;
  /** Daily plans by rental id, so a page computing covered rows uses the same plans. */
  dailyPlans: Record<string, DailyRentPlan>;
  /** Active deals the snapshot applied (deal-schedule.ts), when it was built with them. */
  deals?: DealRecord[];
};

export function summarizeLedger(l: RentalLedger): LedgerRentalSummary {
  const { standing: _s, today: _t, lateFeesApply: _l, ...rest } = l;
  return rest;
}

/**
 * Open toll, ticket, fee and other charges on rentals that are not active (closed, returned,
 * ended), due in [from, through]. The same rows the week calendar lists for closed rentals
 * (week-calendar.ts): not rent, reservation or deposit, not settled, void or in Collections,
 * with a balance left. Active rentals are left out because their ledgers already count them.
 */
function closedRentalOpenCharges(
  payments: readonly LedgerPayment[],
  activeIds: ReadonlySet<string>,
  from: string,
  through: string,
): { rentalId: string; kind: ChargeKind; label: string; amount: number; dueDate: string }[] {
  const out: { rentalId: string; kind: ChargeKind; label: string; amount: number; dueDate: string }[] = [];
  for (const p of payments) {
    if (!p.rentalId || activeIds.has(p.rentalId)) continue;
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    const st = statusOf(p);
    if (SETTLED.has(st) || st === COLLECTIONS) continue;
    const d = paymentDealDue(p) ?? ymd(p.dueDate);
    if (!d || d < from || d > through) continue;
    const amount = money(openRowOwed(p));
    if (!(amount > 0.004)) continue;
    out.push({ rentalId: p.rentalId, kind, label: chargeLabel(p), amount, dueDate: d });
  }
  return out;
}

/**
 * Everything the money cards read, from one set of rows:
 * - rentals: active rentals' ledgers
 * - payments: every payments row for those rentals, plus open rows and this week's paid rows for anyone else
 * - dailyPlans: app_settings.daily_rent_plans
 * Due This Week is today..today+6; This Week (collected vs expected) is Sunday..Saturday ET (money-rules.ts).
 */
export function buildLedgerSnapshot(input: {
  today: string;
  rentals: readonly LedgerRental[];
  payments: readonly LedgerPayment[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  /** Deals on record (deal-schedule.ts); each rental's active deals shape its ledger. None = as before. */
  deals?: readonly DealRecord[] | null;
  /** Toll and ticket bills, so This Week Collected counts only our fee. */
  passThrough?: PassThroughIndex | null;
  /**
   * Expected in a range for a rental with an active deal (deal-resolver.ts snapshotWithDeals passes the
   * calendar's dated items, so This Week Expected matches the calendar). Not called for rentals with none.
   */
  expectedFor?: (args: { rental: LedgerRental; payments: readonly LedgerPayment[]; from: string; through: string; dailyPlan: DailyRentPlan | null }) => ExpectedSummary;
}): LedgerSnapshot {
  const { today } = input;
  // Every card reads the rows with superseded due rows removed (superseded-charges.ts).
  input = { ...input, payments: withoutSupersededCharges(input.payments) };
  const plans = input.dailyPlans ?? new Map<string, DailyRentPlan>();
  const active = input.rentals.filter((r) => String(r.status ?? "active").trim().toLowerCase() === "active");
  const byRental = new Map<string, LedgerPayment[]>();
  for (const p of input.payments) if (p.rentalId) (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)!).push(p);
  const ledgers = active.map((r) => rentalLedger({ today, rental: r, payments: byRental.get(r.id) ?? [], dailyPlan: plans.get(r.id) ?? null, deals: input.deals ?? null }));

  const dueFrom = today;
  const dueThrough = addDaysISO(today, 6);
  const activeIds = new Set(active.map((r) => r.id));
  const due = summarizeDue([
    ...ledgers.flatMap((l) => dueInWindow(l, dueFrom, dueThrough)),
    ...closedRentalOpenCharges(input.payments, activeIds, dueFrom, dueThrough).map((c) => ({
      rentalId: c.rentalId, kind: c.kind, label: c.label, amount: c.amount, dueDate: c.dueDate, autopay: false, upcoming: false,
    })),
  ]);

  const weekFrom = weekStartOf(today);
  const weekThrough = addDaysISO(weekFrom, 6);
  // Payments This Week is what renters paid, including toll and ticket principal.
  const collected = collectedFullInRange(input.payments, weekFrom, today);
  const expectedByKind = zero();
  for (const r of active) {
    const withDeal = input.expectedFor && activeDeals(input.deals, r.id).length > 0;
    const e = withDeal
      ? input.expectedFor!({ rental: r, payments: byRental.get(r.id) ?? [], from: weekFrom, through: weekThrough, dailyPlan: plans.get(r.id) ?? null })
      : expectedInRange({ rental: r, payments: byRental.get(r.id) ?? [], from: weekFrom, through: weekThrough, dailyPlan: plans.get(r.id) ?? null });
    for (const k of CHARGE_KINDS) expectedByKind[k] = money(expectedByKind[k] + e.byKind[k]);
  }
  // Open tolls, tickets and fees on a closed rental due this week are still expected
  // (the week calendar and Payments Upcoming count them: James Smith Jr's $91.22 toll, due Dec 30).
  for (const c of closedRentalOpenCharges(input.payments, activeIds, weekFrom, weekThrough)) {
    expectedByKind[c.kind] = money(expectedByKind[c.kind] + c.amount);
  }
  const expected: ExpectedSummary = { total: money(CHARGE_KINDS.reduce((s, k) => s + expectedByKind[k], 0)), rent: expectedByKind.rent, byKind: expectedByKind };

  const covered = coveredRentIds(input.payments, plans);
  return {
    today,
    rentals: ledgers.map(summarizeLedger),
    owedNow: money(ledgers.reduce((s, l) => s + l.owedNow, 0)),
    dueThisWeek: { ...due, from: dueFrom, through: dueThrough },
    thisWeek: { from: weekFrom, through: weekThrough, collected, comparable: comparableCollected(collected), expected },
    overdue: fleetOverdue(ledgers, input.payments, covered, today, input.deals ?? null),
    dailyPlans: Object.fromEntries(plans),
    // Sent with the snapshot so a client-side rebuild (Payments cards) applies the same deals.
    ...(input.deals ? { deals: activeDeals(input.deals) } : {}),
  };
}

/** Eastern calendar day. */
export function ledgerToday(now: Date = new Date()): string {
  return etToday(now);
}

// ---------------------------------------------------------------------------
// A booking's balance (Bookings > All / Past, the driver profile)

/**
 * What a rental owes from its rows alone, for a booking that is not active (no
 * rent schedule is assumed after it ended): open charges, net of rent a later
 * payment covered, plus a return balance. Reservation Fee holds, deposits and
 * Collections rows are not part of it. An active rental reads rentalLedger instead.
 */
export function rowsOwedTotal(payments: readonly LedgerPayment[], opts?: { balanceDueCents?: unknown; dailyPlan?: DailyRentPlan | null; rentalId?: string }): number {
  const plans = opts?.dailyPlan && opts.rentalId ? new Map([[opts.rentalId, opts.dailyPlan]]) : null;
  payments = withoutSupersededCharges(payments);
  const covered = coveredRentIds(payments, plans);
  let total = 0;
  for (const p of payments) {
    const kind = chargeKindOf(p);
    if (kind === "deposit" || kind === "reservation") continue;
    if (p.id && covered.has(p.id) && !onlyLateFeesLeft(standingOf(p))) continue;
    total += openRowOwed(p);
  }
  // The return balance (rentals.balance_due_cents) is the closeout total, and it
  // already includes the rows still open at return. Adding both counted
  // Heather's $600 twice ($1,200, t866u). Owed is the larger of the two.
  return money(Math.max(total, Math.max(0, n(opts?.balanceDueCents) / 100)));
}

/** The balance a Bookings row and the driver profile show: the full ledger while active, rows alone after. */
export function bookingBalance(args: { today: string; rental: LedgerRental; payments: readonly LedgerPayment[]; dailyPlan?: DailyRentPlan | null; deals?: readonly DealRecord[] | null }): number {
  const rows = args.payments.filter((p) => !p.rentalId || p.rentalId === args.rental.id);
  if (String(args.rental.status ?? "").trim().toLowerCase() === "active") {
    return rentalLedger({ today: args.today, rental: args.rental, payments: rows, dailyPlan: args.dailyPlan ?? null, deals: args.deals ?? null }).owedNow;
  }
  return rowsOwedTotal(rows, { balanceDueCents: args.rental.balanceDueCents, dailyPlan: args.dailyPlan ?? null, rentalId: args.rental.id });
}

/**
 * Owed now with no payments row yet: a daily plan's unbilled days (Regina, Nov 30 2026:
 * $50 for today) or a weekly rent date reached with no invoice. These are the same
 * ledger charges Bookings "Owes" counts (paymentId null), so a row-based Outstanding
 * total plus this equals the ledger. Once a row is billed or paid the ledger charge
 * points at that row (or is gone), so it is never counted twice.
 */
export function unbilledOwed(
  rentals: readonly Pick<LedgerRentalSummary, "rentalId" | "charges">[],
  opts: { overdueOnly?: boolean; kinds?: readonly ChargeKind[] } = {},
): { total: number; byRental: Record<string, number> } {
  const byRental: Record<string, number> = {};
  let total = 0;
  for (const r of rentals) {
    for (const c of r.charges) {
      if (c.paymentId) continue;
      if (opts.overdueOnly && !c.overdue) continue;
      if (opts.kinds && !opts.kinds.includes(c.kind)) continue;
      byRental[r.rentalId] = money((byRental[r.rentalId] ?? 0) + c.amount);
      total = money(total + c.amount);
    }
  }
  return { total, byRental };
}
