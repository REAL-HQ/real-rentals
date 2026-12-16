/**
 * Money the Earnings projections expect that no active rental's schedule holds yet
 * (Dolmar t1110u, Dec 14 2026: "they're projected to happen, we adjust down if it
 * doesn't happen"). Pure: no database, no Stripe. Two sources:
 *
 * 1. Reserved rentals (rentals.status = reserved, car held, not picked up yet).
 *    From the pickup date (start_date): the first week on the pickup date, then
 *    the weekly rate every 7 days through the end of the year (or end_date). The
 *    first week is the weekly rate minus a paid Reservation Fee that is not yet
 *    credited to week 1 (reservation-fee.ts: the fee is applied in full to week 1,
 *    once, at activation), because the fee is already in Revenue. A first week
 *    already paid (a rent row on the rental) is not projected again. A reservation
 *    with no valid pickup date, no weekly rate, or a pickup date already past is
 *    left out and reported (a stale or released hold is not a promise of rent).
 * 2. Scheduled one-off charges (scheduled_charges, proposed/scheduled-charges-v1.sql):
 *    a charge staff or FLEET will run on a set day that does not exist in Stripe
 *    yet. It counts in Upcoming from today through its charge day. It is dropped the
 *    moment a payments row for the same amount appears on or after that day (paid,
 *    failed or open: Revenue or Overdue then holds it), when its status leaves
 *    "scheduled", or after its day passes, so it is never in Upcoming and Revenue
 *    (or Overdue) together.
 */
import { chargeKindOf, type LedgerPayment } from "@/lib/rental-ledger";
import { COLLECTED_STATUSES, NOT_BILLED_STATUSES } from "@/lib/money-rules";
import { reservationPickupDate, RESERVATION_STATUS } from "@/lib/reservations";
import { addDaysISO } from "@/lib/rent-standing";

const cents = (dollars: unknown) => Math.round((Number(dollars) || 0) * 100);
const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

export type ReservedSkip = { rentalId: string; why: "no_pickup_date" | "pickup_passed" | "no_rate" | "paid_through" };
export type ExpectedDate = { date: string; cents: number };

/** Reservation Fee dollars, in cents, still waiting to be credited to week 1 on this reservation. */
export function uncreditedFeeCents(row: Record<string, unknown>, payments: readonly LedgerPayment[]): number {
  const feePaymentId = row.reservation_deposit_payment_id == null ? null : String(row.reservation_deposit_payment_id);
  const fees = payments.filter((p) => (p.rentalId === String(row.id) || (feePaymentId && p.id === feePaymentId)) && chargeKindOf(p) === "reservation");
  const open = fees.filter((p) => COLLECTED_STATUSES.has(lower(p.status)) && !/credited_week1|\bkept:/.test(String(p.notes ?? "")));
  if (open.length) return open.reduce((s, p) => s + Math.max(0, cents(p.amount) - cents(p.refundedAmount)), 0);
  // No fee row loaded: the rental's own record of an applied fee.
  if (!fees.length && lower(row.reservation_deposit_status) === "applied") return Math.max(0, cents(row.reservation_deposit_amount));
  return 0;
}

/**
 * The rent a reserved rental is expected to bring, by due date, from its pickup
 * date through `through`. Nothing before `today`.
 */
export function reservedExpectedRent(
  row: Record<string, unknown>,
  payments: readonly LedgerPayment[],
  today: string,
  through: string,
): { dates: ExpectedDate[]; skip: ReservedSkip | null } {
  const rentalId = String(row.id);
  const pickup = reservationPickupDate(row.start_date == null ? null : String(row.start_date).slice(0, 10));
  if (!pickup) return { dates: [], skip: { rentalId, why: "no_pickup_date" } };
  const weekly = cents(row.weekly_rate);
  if (weekly <= 0) return { dates: [], skip: { rentalId, why: "no_rate" } };
  if (pickup < today) return { dates: [], skip: { rentalId, why: "pickup_passed" } };
  const end = reservationPickupDate(row.end_date == null ? null : String(row.end_date).slice(0, 10));
  const last = end && end < through ? end : through;
  const mine = payments.filter((p) => p.rentalId === rentalId);
  const firstWeekPaid = mine.some((p) => chargeKindOf(p) === "rent" && COLLECTED_STATUSES.has(lower(p.status)));
  const dates: ExpectedDate[] = [];
  let d = pickup;
  for (let i = 0; i < 60 && d <= last; i++, d = addDaysISO(d, 7)) {
    if (i === 0) {
      if (firstWeekPaid) continue;
      const first = Math.max(0, weekly - uncreditedFeeCents(row, payments));
      if (first > 0) dates.push({ date: d, cents: first });
      continue;
    }
    dates.push({ date: d, cents: weekly });
  }
  return { dates, skip: firstWeekPaid && dates.length === 0 ? { rentalId, why: "paid_through" } : null };
}

export type ScheduledCharge = {
  id: string;
  rentalId: string;
  amountCents: number;
  /** YYYY-MM-DD, Eastern: the day the charge will run. */
  chargeOn: string;
  status: string;
  reason: string | null;
  forDate: string | null;
  paymentId: string | null;
  stripePaymentIntentId: string | null;
};

/** A raw scheduled_charges row in the shape above. */
export function scheduledChargeFromRow(r: Record<string, unknown>): ScheduledCharge {
  const text = (v: unknown) => (v == null || v === "" ? null : String(v));
  return {
    id: String(r.id),
    rentalId: String(r.rental_id),
    amountCents: cents(r.amount),
    chargeOn: String(r.charge_on ?? "").slice(0, 10),
    status: lower(r.status) || "scheduled",
    reason: text(r.reason),
    forDate: text(r.for_date)?.slice(0, 10) ?? null,
    paymentId: text(r.payment_id),
    stripePaymentIntentId: text(r.stripe_payment_intent_id),
  };
}

export type ScheduledSkip = { id: string; rentalId: string; why: "not_scheduled" | "day_passed" | "after_year" | "no_rental" | "already_recorded" | "no_amount" };

/**
 * The scheduled charges still to come: status scheduled, charge day today or
 * later, on a rental the projections know, and with no payments row for the same
 * amount on or after the charge day (a row consumed by one charge cannot clear a second).
 */
export function pendingScheduledCharges(
  charges: readonly ScheduledCharge[],
  payments: readonly LedgerPayment[],
  today: string,
  through: string,
  knownRentals: ReadonlySet<string>,
): { due: ScheduledCharge[]; skipped: ScheduledSkip[] } {
  const due: ScheduledCharge[] = [];
  const skipped: ScheduledSkip[] = [];
  const used = new Set<string>();
  const sorted = [...charges].sort((a, b) => a.chargeOn.localeCompare(b.chargeOn) || a.id.localeCompare(b.id));
  for (const c of sorted) {
    const skip = (why: ScheduledSkip["why"]) => skipped.push({ id: c.id, rentalId: c.rentalId, why });
    if (c.status !== "scheduled") { skip("not_scheduled"); continue; }
    if (c.amountCents <= 0) { skip("no_amount"); continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.chargeOn) || c.chargeOn < today) { skip("day_passed"); continue; }
    if (c.chargeOn > through) { skip("after_year"); continue; }
    if (!knownRentals.has(c.rentalId)) { skip("no_rental"); continue; }
    const hit = payments.find((p) => {
      if (!p.id || used.has(p.id) || p.rentalId !== c.rentalId) return false;
      if (NOT_BILLED_STATUSES.has(lower(p.status))) return false;
      if ((c.paymentId && p.id === c.paymentId) || (c.stripePaymentIntentId && p.stripePaymentIntentId === c.stripePaymentIntentId)) return true;
      if (cents(p.amount) !== c.amountCents) return false;
      const seen = [p.paidDate, p.createdAt].map((v) => (v ? String(v).slice(0, 10) : "")).filter(Boolean);
      // A row already due on the charge day counts through the ledger from that day on (Adam Waez, Dec 16
      // 2026: the $100 row was made the day before the $100 charge), so the charge is not held twice.
      if (c.chargeOn <= today && String(p.dueDate ?? "").slice(0, 10) === c.chargeOn) return true;
      return seen.some((day) => day >= c.chargeOn);
    });
    if (hit?.id) { used.add(hit.id); skip("already_recorded"); continue; }
    due.push(c);
  }
  return { due, skipped };
}
