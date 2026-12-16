// Driver portal balance card. Money figures are the shared rental ledger
// (rental-ledger.ts): the same owed-now, charge lines and next rent Bookings
// and Payments read. This file does not add a second balance formula.
//
// openChargeAmount is the one row helper for a charge that is already on a
// payments row. A balance_due of 0 is settled and owes nothing. Do not write
// Number(balance_due) || Number(amount): 0 is falsy, so that expression counts
// a settled row at its original amount. A daily plan day with no open row is
// not a row balance at all. rentalLedger reports it, and the card reads that.

import { isReservationRow } from "@/lib/payment-category";
import {
  creditExpiresAt,
  creditStillOpen,
  DEFAULT_RESERVATION_FEE_CREDIT_DAYS,
  hasCreditNote,
  isCreditedToWeek1,
  isOfferedCreditNote,
} from "@/lib/rental-hold";
import { rentalLedger, type LedgerPayment, type LedgerRental } from "@/lib/rental-ledger";
import type { DailyRentPlan } from "@/lib/rent-standing";
import { SETTLED_STATUSES } from "@/lib/money-rules";

/** How long a Reservation Fee credit lasts when the row has no expires_at. */
export const CREDIT_WINDOW_DAYS = DEFAULT_RESERVATION_FEE_CREDIT_DAYS;

const COLLECTIONS = "collections";

const money = (n: number) => Math.round(n * 100) / 100;

function num(v: unknown): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function statusOf(status: unknown): string {
  return String(status ?? "").trim().toLowerCase();
}

/** The row's balance_due, when the caller sent the field (including 0 and ""). */
function statedBalance(row: { balance_due?: unknown; balanceDue?: unknown }): unknown {
  if ("balance_due" in row && row.balance_due !== undefined) return row.balance_due;
  if ("balanceDue" in row && row.balanceDue !== undefined) return row.balanceDue;
  return undefined;
}

function statedLateFee(row: { late_fees?: unknown; lateFees?: unknown }): number {
  if ("late_fees" in row && row.late_fees !== undefined) return Math.max(0, num(row.late_fees));
  if ("lateFees" in row && row.lateFees !== undefined) return Math.max(0, num(row.lateFees));
  return 0;
}

/**
 * What one charge row still owes.
 * Settled statuses and Collections owe nothing. A present balance_due of 0 is
 * settled too, even when status is still failed or unpaid and amount is not.
 * A blank balance_due is the amount plus any late fee not yet folded into a balance.
 */
export function openChargeAmount(row: {
  status?: unknown;
  balance_due?: unknown;
  balanceDue?: unknown;
  amount?: unknown;
  late_fees?: unknown;
  lateFees?: unknown;
}): number {
  const status = statusOf(row.status);
  if (SETTLED_STATUSES.has(status) || status === COLLECTIONS) return 0;
  const stated = statedBalance(row);
  if (stated != null && stated !== "") return money(Math.max(0, num(stated)));
  return money(Math.max(0, num(row.amount) + statedLateFee(row)));
}

export type BalanceCreditInput = {
  id?: string | null;
  sourcePaymentId?: string | null;
  amount?: unknown;
  status?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  createdAt?: string | null;
  reason?: string | null;
};

export type DriverBalanceLine = { label: string; amount: number };

export type DriverBalanceSummary = {
  /** rentalLedger owedNow: open charges, late fees included. */
  balanceDueNow: number;
  /** The ledger's charge lines, late fees on their own line. */
  items: DriverBalanceLine[];
  /** The next rent that is not part of the balance yet. */
  nextPayment: { amount: number; date: string } | null;
  creditsTotal: number;
  credits: DriverBalanceLine[];
};

function blank(value: string | null | undefined): boolean {
  return value == null || String(value).trim() === "";
}

/** When this credit stops being usable. A stored expires_at wins. Otherwise paid or created plus 90 days. */
export function creditWindowEnd(credit: BalanceCreditInput, now: Date, days = CREDIT_WINDOW_DAYS): string | null {
  if (!blank(credit.expiresAt)) return String(credit.expiresAt).trim();
  const start = !blank(credit.paidAt) ? credit.paidAt : !blank(credit.createdAt) ? credit.createdAt : null;
  if (!start) return null;
  return creditExpiresAt(start, days, now);
}

/** Available, amount above zero, and still inside the 90-day window. The expiry instant itself is closed. */
export function creditUsable(credit: BalanceCreditInput, now: Date, days = CREDIT_WINDOW_DAYS): boolean {
  if (num(credit.amount) <= 0) return false;
  const expiresAt = creditWindowEnd(credit, now, days);
  return creditStillOpen({ status: credit.status ?? null, expires_at: expiresAt }, now);
}

function creditLabel(reason: string | null | undefined): string {
  return /reservation/i.test(String(reason ?? "")) ? "Reservation Fee" : "Credit";
}

/** A paid Reservation Fee still held as a credit (not already applied to a week). */
export function reservationFeeCreditInputs(payments: readonly LedgerPayment[]): BalanceCreditInput[] {
  const out: BalanceCreditInput[] = [];
  for (const p of payments) {
    if (!isReservationRow(p)) continue;
    if (statusOf(p.status) !== "paid") continue;
    const notes = String(p.notes ?? "");
    if (isCreditedToWeek1(notes)) continue;
    if (!hasCreditNote(notes) && !isOfferedCreditNote(notes)) continue;
    out.push({
      id: p.id ?? null,
      sourcePaymentId: p.id ?? null,
      amount: p.amount,
      status: "available",
      paidAt: p.paidDate ?? null,
      createdAt: p.createdAt ?? null,
      reason: "Reservation Fee",
    });
  }
  return out;
}

/** Stored renter credits, plus fee rows that are a credit and not already stored. */
export function mergeBalanceCredits(
  stored: readonly BalanceCreditInput[],
  payments: readonly LedgerPayment[],
): BalanceCreditInput[] {
  const covered = new Set(
    stored.map((row) => String(row.sourcePaymentId ?? "").trim()).filter(Boolean),
  );
  const extra = reservationFeeCreditInputs(payments).filter((row) => {
    const id = String(row.sourcePaymentId ?? row.id ?? "").trim();
    return !id || !covered.has(id);
  });
  return [...stored, ...extra];
}

/**
 * Balance Due Now, its lines, the next payment and open credits.
 * Balance, lines and next payment are rentalLedger. Credits are the open
 * Reservation Fee credits still inside 90 days. They are not subtracted here.
 */
export function driverBalanceSummary(args: {
  today: string;
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  dailyPlan?: DailyRentPlan | null;
  credits?: readonly BalanceCreditInput[];
  now?: Date;
  /** Active deals on record (deal-schedule.ts); none = the schedule as before. */
  deals?: readonly import("@/lib/deal-schedule").DealRecord[] | null;
}): DriverBalanceSummary {
  const ledger = rentalLedger({
    today: args.today,
    rental: args.rental,
    payments: args.payments,
    dailyPlan: args.dailyPlan ?? null,
    deals: args.deals ?? null,
  });
  const now = args.now ?? new Date(`${args.today}T12:00:00.000Z`);
  const open = (args.credits ?? []).filter((credit) => creditUsable(credit, now));
  const credits = open.map((credit) => ({ label: creditLabel(credit.reason), amount: money(num(credit.amount)) }));
  return {
    balanceDueNow: ledger.owedNow,
    items: ledger.charges.map((charge) => ({ label: charge.label, amount: charge.amount })),
    nextPayment: ledger.upcoming,
    creditsTotal: money(credits.reduce((sum, line) => sum + line.amount, 0)),
    credits,
  };
}
