import { snapshotWithDeals } from "@/lib/deal-resolver";
import type { DealRecord } from "@/lib/deal-schedule";
import { paymentDealDue } from "@/lib/payment-deal";
import { dealRowDue, movedDueByPayment } from "@/lib/deal-schedule";
// The summary cards at the top of Payments (Overdue Now, Due This Week, Collected This Week,
// In Collections, Failed Payments). Pure: PaymentsPanel passes the same rows, covered-row set
// and owed rule it uses for the table and the Outstanding total, so the cards and the rows
// always agree. Collections rows (status 'collections') are never Overdue.
import { COLLECTIONS_WATCH_STATUSES } from "@/lib/collections-watch";
import { collectionsTotal, type CollectionItemLike } from "@/lib/collections";
import { isReservationRow } from "@/lib/payment-category";
import { onlyLateFeesLeft, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";
import {
  buildLedgerSnapshot,
  fleetOverdue,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  type ChargeKind,
  type DueItem,
} from "@/lib/rental-ledger";
import { OWED_STATUSES as SHARED_OWED_STATUSES, etToday, weekStart } from "@/lib/money-rules";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { isPastDueDay } from "@/lib/due-today";

/** Statuses the Overdue filter and the Overdue Now card count (no 'collections'). */
export const OVERDUE_STATUSES: ReadonlySet<string> = new Set<string>(COLLECTIONS_WATCH_STATUSES);
/** Owed now (the Outstanding total). Upcoming isn't due yet; Collections is tracked on its own tab. */
export const OWED_STATUSES: ReadonlySet<string> = SHARED_OWED_STATUSES;
/** Filter value the Failed Payments alert applies. */
export const FAILED_RECENT_FILTER = "failed_recent";
export const FAILED_RECENT_DAYS = 3;

export type SummaryPayment = {
  id: string;
  driver_id?: string | null;
  rental_id?: string | null;
  type?: string | null;
  reason?: string | null;
  notes?: string | null;
  status?: string | null;
  amount?: number | string | null;
  balance_due?: number | string | null;
  late_fees?: number | string | null;
  net_collected?: number | string | null;
  refunded_amount?: number | string | null;
  due_date?: string | null;
  paid_date?: string | null;
  failure_reason?: string | null;
  last_attempt_at?: string | null;
  updated_at?: string | null;
  stripe_invoice_id?: string | null;
  stripe_subscription_id?: string | null;
};

export type SummaryRental = {
  id: string;
  status?: string | null;
  next_payment_due?: string | null;
  weekly_rate?: number | string | null;
  autopay_active?: boolean | null;
  stripe_subscription_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  balance_due_cents?: number | string | null;
};

const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const day = (v: string | null | undefined) => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;

export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function daysBetweenYmd(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}
/** Today's calendar date in Eastern Time. */
export function easternToday(now: Date = new Date()): string {
  return etToday(now);
}
/** First day (Sunday) of the ET business week containing `ymd` (money-rules.ts). */
export function weekStartSunday(ymd: string): string {
  return weekStart(ymd);
}

/** What a row still owes, exactly as the Outstanding total reads it. A settled balance of 0 is 0. */
export function rowOwed(p: SummaryPayment): number {
  return p.balance_due == null || p.balance_due === "" ? num(p.amount) : num(p.balance_due);
}

/**
 * Balance the Payments table shows. A row another payment already covered
 * (or a weekly row a daily plan replaced) reads $0, so the cell and Outstanding agree.
 * Late fees left on a covered rent row still show.
 */
export function displayRowBalance(p: SummaryPayment, coveredIds: ReadonlySet<string>): number {
  if (p.id && coveredIds.has(p.id) && !feesOnlyLeft(p)) return 0;
  return rowOwed(p);
}

/**
 * A $0.00 row, such as the invoice Stripe writes when a subscription is paused.
 * Hidden from the Payments list. It owes nothing, so Outstanding is unchanged.
 */
export function isZeroMoneyRow(p: { amount?: unknown; balance_due?: unknown }): boolean {
  return num(p.amount) === 0 && rowOwed(p as SummaryPayment) === 0;
}

/**
 * A Reservation Fee that is not paid, refunded, void, waived, or expired.
 * Checkout leaves the row unpaid while the renter still holds the car; that
 * is a pending hold, not money owed. Expired is a released hold (the 24-hour
 * window, or staff Release). isReservationRow reads type, reason and notes.
 */
const RESERVATION_FEE_SETTLED = new Set(["paid", "refunded", "void", "waived", "expired"]);
export function isUnpaidReservationFee(row: { type?: unknown; reason?: unknown; notes?: unknown; status?: unknown }): boolean {
  if (!isReservationRow(row)) return false;
  return !RESERVATION_FEE_SETTLED.has(String(row.status ?? "").trim().toLowerCase());
}

/** Holds in this set: total still on the rows, and how many rows. Not part of Outstanding. */
export function awaitingReservationFee(payments: readonly SummaryPayment[]): { total: number; count: number } {
  const rows = payments.filter((p) => isUnpaidReservationFee(p));
  return { total: r2(rows.reduce((s, p) => s + rowOwed(p), 0)), count: rows.length };
}

/** True when the row counts toward Outstanding (owed status, not paid on another row). */
export function countsAsOwed(p: SummaryPayment, coveredIds: ReadonlySet<string>): boolean {
  if (isUnpaidReservationFee(p)) return false;
  return OWED_STATUSES.has(String(p.status ?? "")) && (!coveredIds.has(p.id) || feesOnlyLeft(p));
}

/**
 * Still open for the Due tab, the Overdue filter and the Failed Payments banner.
 * A row another payment already covered (unless only late fees remain) is not
 * open, and neither is a row that owes $0. The stored status is not enough.
 */
export function rowStillOpen(p: SummaryPayment, coveredIds?: ReadonlySet<string>): boolean {
  if (isUnpaidReservationFee(p)) return false;
  if (coveredIds && p.id && coveredIds.has(p.id) && !feesOnlyLeft(p)) return false;
  if ((p.balance_due != null || p.amount != null) && rowOwed(p) <= 0 && !feesOnlyLeft(p)) return false;
  return true;
}

/** A covered rent row still owes its late fees when only fees are left on it (Damon, Nov 22 2026). */
export function feesOnlyLeft(p: SummaryPayment): boolean {
  return onlyLateFeesLeft({ type: p.type, status: p.status, amount: p.amount, dueDate: p.due_date, balanceDue: p.balance_due, lateFees: p.late_fees } as StandingPayment);
}

export function isOverdueRow(p: SummaryPayment, coveredIds?: ReadonlySet<string>, today: string = etToday(), moved?: ReadonlyMap<string, string>): boolean {
  if (!OVERDUE_STATUSES.has(String(p.status ?? ""))) return false;
  // Due today is not overdue until the ET day ends, even after a failed attempt (due-today.ts).
  // An active deal's Move Due line (else a legacy payment-deal tag) moves the due date to the agreed day.
  if (!isPastDueDay(moved ? dealRowDue(p as any, moved) : (paymentDealDue(p as any) ?? p.due_date), today)) return false;
  return rowStillOpen(p, coveredIds);
}

/** A charge that failed or a card declined in the last FAILED_RECENT_DAYS days and is still unpaid. An unpaid Reservation Fee is not on the Payments list, so it is not a Failed Payment either. A covered row, or one that owes $0, is not still unpaid. */
export function isRecentFailure(p: SummaryPayment, now: Date = new Date(), coveredIds?: ReadonlySet<string>, moved?: ReadonlyMap<string, string>): boolean {
  if (!rowStillOpen(p, coveredIds)) return false;
  // A row an active deal moved to today or later is rescheduled, not a failed payment, until the deal date ends.
  const dealDue = moved && p.id ? moved.get(p.id) : undefined;
  if (dealDue && dealDue >= etToday(now)) return false;
  const s = String(p.status ?? "");
  if (s !== "failed" && !(s === "unpaid" && p.failure_reason)) return false;
  // Due today is not overdue until the ET day ends, even after a failed attempt.
  const due = moved && p.id ? (moved.get(p.id) ?? paymentDealDue(p as any) ?? p.due_date) : (paymentDealDue(p as any) ?? p.due_date);
  if (due && !isPastDueDay(due, etToday(now))) return false;
  const at = Date.parse(String(p.last_attempt_at ?? p.updated_at ?? ""));
  if (!Number.isFinite(at)) return false;
  return now.getTime() - at <= FAILED_RECENT_DAYS * 86400000 && now.getTime() >= at - 60000;
}

export type PaymentsSummary = {
  overdue: { total: number; renters: number; oldestDaysLate: number | null; rows: number };
  /** From the shared ledger (rental-ledger.ts): upcoming rent plus one-off charges falling due today..today+6. */
  dueThisWeek: { total: number; autopay: number; manual: number; count: number; byKind: Record<ChargeKind, number>; items: DueItem[] };
  /**
   * Sunday..today money in vs the week's expected money, like for like: every type but deposits
   * collected, against scheduled rent plus one-off charges due this week (Reservation Fees count as rent).
   */
  collectedThisWeek: { collected: number; expected: number; weekStart: string; collectedByKind: Record<ChargeKind, number>; expectedByKind: Record<ChargeKind, number> };
  inCollections: { total: number; renters: number } | null;
  failedRecent: { count: number; total: number };
};

export function buildPaymentsSummary(input: {
  payments: readonly SummaryPayment[];
  coveredIds: ReadonlySet<string>;
  rentals?: readonly SummaryRental[];
  collectionItems?: readonly (CollectionItemLike & { application_id?: string | null })[] | null;
  now?: Date;
  /** Daily rent plans by rental id (from the ledger snapshot), so daily days are scheduled by the day. */
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  /** Active deals (sent with the ledger snapshot), so the cards match Bookings and the calendar. */
  deals?: readonly DealRecord[] | null;
  /** Toll and ticket bills, so Collected This Week counts only our fee. */
  passThrough?: import("@/lib/pass-through").PassThroughIndex | null;
}): PaymentsSummary {
  const now = input.now ?? new Date();
  const today = easternToday(now);
  // A due row a separate paid row already settled counts nowhere (superseded-charges.ts),
  // the same rows the Payments list and Outstanding read.
  const payments = withoutSupersededCharges(input.payments);

  // 2 and 3. Due This Week and Collected vs Expected: the shared ledger, the same
  // numbers Overview and the FLEET status read (rental-ledger.ts).
  const snapshot = snapshotWithDeals({
    today,
    deals: input.deals ?? null,
    rentals: (input.rentals ?? []).map((r) => ledgerRentalFromRow(r as Record<string, unknown>)),
    payments: payments.map((p) => ledgerPaymentFromRow(p as Record<string, unknown>)),
    dailyPlans: input.dailyPlans ?? null,
    passThrough: input.passThrough ?? null,
  });
  // 1. Overdue Now: one rule with Overview's Collections card and Bookings (rental-ledger.ts
  // fleetOverdue): an active rental's ledger overdue, or its overdue rows when they say more;
  // other rentals' overdue rows that still owe (same owed rule as Outstanding).
  const overdue = fleetOverdue(snapshot.rentals, payments.map((p) => ledgerPaymentFromRow(p as Record<string, unknown>)), input.coveredIds, today, input.deals ?? null);

  const { from: _f, through: _t, renters: _r, ...due } = snapshot.dueThisWeek;
  const dueThisWeek = due;
  const collectedByKind = {
    rent: snapshot.thisWeek.collected.byKind.rent + snapshot.thisWeek.collected.byKind.reservation,
    fee: snapshot.thisWeek.collected.byKind.fee,
    toll: snapshot.thisWeek.collected.byKind.toll,
    other: snapshot.thisWeek.collected.byKind.other,
  };
  const collectedThisWeek = {
    collected: snapshot.thisWeek.collected.total,
    expected: snapshot.thisWeek.expected.total,
    weekStart: snapshot.thisWeek.from,
    collectedByKind,
    expectedByKind: snapshot.thisWeek.expected.byKind,
  };

  // 4. In Collections: open Collections lines (never part of Outstanding).
  const items = input.collectionItems;
  const inCollections = items == null
    ? null
    : { total: collectionsTotal(items), renters: new Set(items.filter((i) => collectionsTotal([i]) > 0).map((i) => i.application_id ?? "")).size };

  // 5. Failed Payments (last 3 days) that are still owed. A covered failure
  // leaves the banner; the total is the balance still owed, not a settled row.
  const moved = movedDueByPayment(input.deals ?? null);
  const failed = payments.filter((p) => isRecentFailure(p, now, input.coveredIds, moved));
  const failedRecent = { count: failed.length, total: r2(failed.reduce((s, p) => s + rowOwed(p), 0)) };

  return { overdue, dueThisWeek, collectedThisWeek, inCollections, failedRecent };
}
