// One renter balance for Admin UI and the Fleet API.
//
// Payments, Bookings, Overview, Manage Late Fees, renter summaries and
// POST /api/public/fleet/status {action:balance} all read this. The figures
// come from rentalLedger (the same ledger Bookings already uses), so a settled
// Payment Link cannot leave a phantom late fee on one surface while another
// shows $0, and open_rows cannot be empty while total_owed is not.
//
// Pure: no database, no Stripe. Loaders live in renter-balance.server.ts.

import type { DealRecord } from "@/lib/deal-schedule";
import {
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  rentalLedger,
  type ChargeKind,
  type LedgerCharge,
  type LedgerPayment,
  type LedgerRental,
  type RentalLedger,
} from "@/lib/rental-ledger";
import type { DailyRentPlan } from "@/lib/rent-standing";
import { isPastDueDay } from "@/lib/due-today";

const money = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));

export type RenterBalanceOpenRow = {
  payment_id: string | null;
  type: string | null;
  due_date: string | null;
  status: string | null;
  amount: number;
  late_fees: number;
  owed: number;
  failure_reason: string | null;
  attempts: number | null;
  invoice_url: string | null;
  label: string;
};

export type RenterBalance = {
  total_owed: number;
  overdue_owed: number;
  rent_owed: number;
  late_fees_owed: number;
  return_balance: number;
  overdue_days: number | null;
  next_due: string | null;
  cadence: "weekly" | "daily";
  owed_by_kind: Record<ChargeKind, number>;
  upcoming: { date: string; amount: number } | null;
  next_due_amount: { date: string; amount: number } | null;
  holds: number;
  open_rows: RenterBalanceOpenRow[];
  /** Derived from the ledger, never from rentals.payment_status (that field turns past_due on a due-today failure). */
  payment_status: "current" | "past_due" | "due_today";
  oldest_overdue_due_date: string | null;
  failed_attempts: number;
  ledger: RentalLedger;
};

export type RenterBalanceInput = {
  today: string;
  rental: LedgerRental | Record<string, unknown>;
  payments: readonly (LedgerPayment | Record<string, unknown>)[];
  dailyPlan?: DailyRentPlan | null;
  deals?: readonly DealRecord[] | null;
};

function asLedgerPayment(p: LedgerPayment | Record<string, unknown>): LedgerPayment {
  if ("dueDate" in p || "balanceDue" in p || "lateFees" in p) return p as LedgerPayment;
  return ledgerPaymentFromRow(p as Record<string, unknown>);
}

function asLedgerRental(r: LedgerRental | Record<string, unknown>): LedgerRental {
  if ("weeklyRate" in r || "nextPaymentDue" in r) return r as LedgerRental;
  return ledgerRentalFromRow(r as Record<string, unknown>);
}

function chargeType(c: LedgerCharge): string {
  if (c.kind === "rent") return "rent";
  if (c.label === "Late Fee") return "late_fee";
  if (c.kind === "toll") return "toll";
  if (c.kind === "fee") return "fee";
  return "other";
}

/**
 * Shared owes / overdue / open rows / payment status for one rental.
 * `today` is the Eastern calendar day. Due today is never overdue.
 */
export function renterBalance(args: RenterBalanceInput): RenterBalance {
  const rental = asLedgerRental(args.rental);
  const payments = args.payments.map(asLedgerPayment);
  const ledger = rentalLedger({
    today: args.today,
    rental,
    payments,
    dailyPlan: args.dailyPlan ?? null,
    deals: args.deals ?? null,
  });
  const byId = new Map(payments.filter((p) => p.id).map((p) => [String(p.id), p]));
  const lateFees = money(ledger.charges.filter((c) => c.label === "Late Fee").reduce((s, c) => s + c.amount, 0));
  const returnBalance = money(ledger.charges.filter((c) => c.label === "Final Balance").reduce((s, c) => s + c.amount, 0));
  const open_rows: RenterBalanceOpenRow[] = ledger.charges
    .filter((c) => c.amount > 0.004)
    .map((c) => {
      const row = c.paymentId ? byId.get(c.paymentId) : undefined;
      const raw = row as (LedgerPayment & Record<string, unknown>) | undefined;
      return {
        payment_id: c.paymentId,
        type: (row?.type as string | null | undefined) ?? chargeType(c),
        due_date: c.dueDate,
        status: row?.status ?? (c.overdue ? "overdue" : "unpaid"),
        amount: money(c.amount),
        late_fees: c.label === "Late Fee" ? money(c.amount) : money(Math.max(0, num(row?.lateFees))),
        owed: money(c.amount),
        failure_reason: (raw?.failure_reason as string | null | undefined) ?? (raw as any)?.failureReason ?? null,
        attempts: raw && (raw as any).attempt_count != null ? Number((raw as any).attempt_count) : null,
        invoice_url: (raw as any)?.stripe_hosted_invoice_url ?? (raw as any)?.stripeHostedInvoiceUrl ?? null,
        label: c.label,
      };
    })
    .sort((a, b) => String(a.due_date ?? "").localeCompare(String(b.due_date ?? "")));

  const overdueRows = open_rows.filter((r) => r.due_date && isPastDueDay(r.due_date, args.today));
  const dueToday = ledger.charges.some((c) => c.dueDate === args.today && c.amount > 0.004);
  const payment_status: RenterBalance["payment_status"] =
    ledger.overdueNow > 0.004 ? "past_due" : dueToday ? "due_today" : "current";

  return {
    // Holds (unpaid Reservation Fees) stay in FLEET's total_owed, never overdue.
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
    open_rows,
    payment_status,
    oldest_overdue_due_date: overdueRows[0]?.due_date ?? null,
    failed_attempts: open_rows.filter((r) => String(r.status ?? "").toLowerCase() === "failed").length,
    ledger,
  };
}

/** Net amount a renter should be quoted: owed now, or the next payment after credits and deals. */
export function netBalanceDue(balance: RenterBalance): number {
  if (balance.total_owed > 0.004) return balance.total_owed;
  if (balance.ledger.owedNow > 0.004) return balance.ledger.owedNow;
  if (balance.upcoming && balance.upcoming.amount > 0.004) return money(balance.upcoming.amount);
  if (balance.next_due_amount && balance.next_due_amount.amount > 0.004) return money(balance.next_due_amount.amount);
  return 0;
}
