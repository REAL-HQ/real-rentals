import type { DealRecord } from "@/lib/deal-schedule";
// The money figure the FLEET status API reports, read from the shared ledger
// (rental-ledger.ts) that Bookings, Payments and Overview read: rent from
// rentStanding, plus late fees, one-off charges and a return balance, so a toll
// or a final balance is not dropped and a daily plan with no open payment row
// is not reported as $0. Collections rows are not owed here; an unpaid Reservation Fee
// is in total_owed (and in holds) but never overdue.
import { type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";
import { rentalLedger, type ChargeKind, type LedgerPayment } from "@/lib/rental-ledger";

const SETTLED = new Set(["paid", "void", "voided", "refunded", "cancelled", "canceled", "waived", "entered_in_error"]);

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const money = (n: number) => Math.round(n * 100) / 100;

export function paymentOwed(p: { status?: unknown; balance_due?: unknown; amount?: unknown; late_fees?: unknown }): number {
  if (SETTLED.has(String(p.status ?? "").toLowerCase())) return 0;
  if (p.balance_due != null && p.balance_due !== "") return Math.max(0, num(p.balance_due));
  return Math.max(0, num(p.amount) + num(p.late_fees));
}

/**
 * Unpaid late fees still on this payment row. Forgiveness already lowers
 * payments.late_fees, so forgiven dollars are not counted. Settled rows
 * (paid, void, waived, refunded, cancelled) show none, even if the column
 * still holds a historical figure.
 */
export function unpaidLateFeeOnPayment(p: {
  status?: unknown;
  lateFees?: unknown;
  late_fees?: unknown;
}): number {
  if (SETTLED.has(String(p.status ?? "").toLowerCase())) return 0;
  const raw = p.lateFees ?? p.late_fees;
  const n = raw == null || raw === "" ? 0 : Number(raw);
  return Number.isFinite(n) && n > 0.004 ? money(n) : 0;
}

export type ReportedOwes = {
  total_owed: number;
  overdue_owed: number;
  rent_owed: number;
  late_fees_owed: number;
  /** The part of a return balance no open row already shows. Rows open at return are inside it, never added on top. */
  return_balance: number;
  overdue_days: number | null;
  next_due: string | null;
  cadence: "weekly" | "daily";
  /** Owed now by kind on the shared ledger: rent, fees (late fees included), tolls, other. */
  owed_by_kind: Record<ChargeKind, number>;
  /** The next rent not charged yet, e.g. { date: "2026-11-30", amount: 350 }. */
  upcoming: { date: string; amount: number } | null;
  /** Earliest date anything is due and the total due by then. */
  next_due_amount: { date: string; amount: number } | null;
  /** Unpaid Reservation Fees (holds), not part of total_owed. */
  holds: number;
};

/**
 * Shared owes / overdue for one rental, read from the one ledger (rental-ledger.ts)
 * that Bookings, Payments and Overview read. `today` is the Eastern calendar day.
 * Pass the raw daily plan (active or ended): an ended plan still decides which
 * payments count toward the first weekly period after it.
 */
export function reportedOwes(args: {
  today: string;
  payments: readonly StandingPayment[];
  rental: { id?: string | null; status?: string | null; weekly_rate?: unknown; next_payment_due?: string | null; balance_due_cents?: unknown; autopay_active?: unknown; stripe_subscription_id?: unknown; start_date?: string | null; end_date?: string | null } | null;
  dailyPlan?: DailyRentPlan | null;
  /** Active deals on record (deal-schedule.ts); none = the schedule as before. */
  deals?: readonly DealRecord[] | null;
}): ReportedOwes {
  const rentalId = String(args.rental?.id ?? "rental");
  const ledger = rentalLedger({
    today: args.today,
    rental: {
      id: rentalId,
      status: args.rental?.status ?? "active",
      startDate: args.rental?.start_date ?? null,
      endDate: args.rental?.end_date ?? null,
      weeklyRate: args.rental?.weekly_rate == null || args.rental.weekly_rate === "" ? null : Number(args.rental.weekly_rate),
      nextPaymentDue: args.rental?.next_payment_due ?? null,
      autopayActive: args.rental?.autopay_active === true,
      stripeSubscriptionId: (args.rental?.stripe_subscription_id as string | null | undefined) ?? null,
      balanceDueCents: args.rental ? num(args.rental.balance_due_cents) : 0,
    },
    payments: args.payments.map((p) => ledgerFromStanding(p)),
    dailyPlan: args.dailyPlan ?? null,
    deals: args.deals ?? null,
  });
  const lateFees = money(ledger.charges.filter((c) => c.label === "Late Fee").reduce((s, c) => s + c.amount, 0));
  const returnBalance = money(ledger.charges.filter((c) => c.label === "Final Balance").reduce((s, c) => s + c.amount, 0));
  return {
    // FLEET's total still names an unpaid Reservation Fee (it is the next thing the renter pays);
    // it is never overdue and is not part of Bookings Owes (holds stay separate there).
    total_owed: money(ledger.owedNow + ledger.holds),
    overdue_owed: ledger.overdueNow,
    rent_owed: ledger.owedByKind.rent,
    late_fees_owed: lateFees,
    return_balance: returnBalance,
    overdue_days: ledger.overdueDays,
    next_due: ledger.nextRentDue,
    cadence: ledger.cadence,
    owed_by_kind: ledger.owedByKind,
    upcoming: ledger.upcoming,
    next_due_amount: ledger.nextDue,
    holds: ledger.holds,
  };
}

function ledgerFromStanding(p: StandingPayment & { id?: string | null }): LedgerPayment {
  return {
    id: p.id ?? null,
    type: p.type ?? null,
    reason: p.reason ?? null,
    notes: p.notes ?? null,
    status: p.status,
    amount: p.amount,
    balanceDue: p.balanceDue ?? null,
    lateFees: p.lateFees ?? null,
    dueDate: p.dueDate,
    paidDate: p.paidDate ?? null,
    createdAt: p.createdAt ?? null,
    stripeInvoiceId: p.stripeInvoiceId ?? null,
    stripePaymentIntentId: p.stripePaymentIntentId ?? null,
  };
}

export function standingFromPaymentRow(p: Record<string, unknown>): StandingPayment {
  return {
    type: p.type as string | null,
    reason: (p.reason as string | null) ?? null,
    notes: (p.notes as string | null) ?? null,
    status: (p.status as string | null) ?? null,
    amount: p.amount as number | string | null,
    balanceDue: p.balance_due as number | string | null,
    lateFees: p.late_fees as number | string | null,
    dueDate: (p.due_date as string | null) ?? null,
    paidDate: (p.paid_date as string | null) ?? null,
    ...(p.id ? { id: String(p.id) } : {}),
  } as StandingPayment;
}
