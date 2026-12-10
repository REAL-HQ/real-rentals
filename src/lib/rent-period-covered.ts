// Is this rent period already covered? The one check every automatic renter
// rent notice runs before it goes out: the hourly rent reminders (every stage,
// text and email), the Stripe webhook's failed-payment email and team alert,
// and the Payment Failed Text.
//
// Why (Lisette, Dec 10 2026 10:05 AM ET): she paid $350 on Dec 9 for the week
// of Dec 11 through a one-time Payment Link. The site recorded it (a paid rent
// row due Dec 11, no invoice), her balance was $0, yet the scheduler sent the
// "due tomorrow" text and email, because the autopay heads-up never read the
// payments table; only the failed-invoice branch did.
//
// Covered when, for the week starting dueDate:
//   * paid rent rows billed for that week (due -2 .. +6 days, the same window
//     as rent-standing.ts and stripe-link.ts) add up to the weekly rate. Any
//     paid rent row counts: an early or one-time payment, cash, a paid invoice.
//     Void, waived, refunded and failed rows never count; a partial refund
//     counts only what was kept;
//   * or paid Stripe invoices for that week (including ones marked paid out of
//     band) not already recorded as a row add up to the rate;
//   * or, ONLY for a notice about money already owed (failed charge, overdue),
//     the renter's balance is $0. A week that is not due yet always shows a $0
//     balance, so that signal would silence every heads-up; it is ignored there.
// The invoice being decided on never covers itself (excludeInvoiceId).
//
// Pure and client-safe: no database, no Stripe.
import { EARLY_PAYMENT_DAYS } from "@/lib/stripe-link";

export type CoverRow = {
  amount: unknown;
  type?: unknown;
  status?: unknown;
  due_date?: unknown;
  stripe_invoice_id?: unknown;
  refunded_amount?: unknown;
};

export type CoverInvoice = {
  id: string;
  /** Stripe invoice status; only "paid" counts. Paid out of band is "paid" too. */
  status?: string | null;
  amountPaid: number;
  /** ET date Stripe created the invoice (the week it bills starts then). */
  createdOn: string;
};

export type CoverStage = "upcoming" | "owed";

export type CoverResult = {
  covered: boolean;
  reason: "paid_rows" | "paid_invoices" | "zero_balance" | null;
  /** Dollars already paid toward the week (rows + unrecorded paid invoices). */
  paid: number;
};

const LATE_DAYS = 6;

function dayDiff(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T12:00:00Z`);
  const b = Date.parse(`${toIso}T12:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function inWeek(billedOn: string, dueDate: string): boolean {
  const d = dayDiff(dueDate, billedOn);
  return d >= -EARLY_PAYMENT_DAYS && d <= LATE_DAYS;
}

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function isRentPeriodCovered(args: {
  dueDate: string | null | undefined;
  weeklyRate: number;
  stage: CoverStage;
  rows?: readonly CoverRow[] | null;
  invoices?: readonly CoverInvoice[] | null;
  excludeInvoiceId?: string | null;
  /** The renter's site balance in dollars, when known. Used only for stage "owed". */
  balanceOwed?: number | null;
}): CoverResult {
  const dueDate = typeof args.dueDate === "string" ? args.dueDate.slice(0, 10) : null;
  const rate = Number(args.weeklyRate ?? 0);
  if (args.stage === "owed" && typeof args.balanceOwed === "number" && Number.isFinite(args.balanceOwed) && args.balanceOwed <= 0.004) {
    return { covered: true, reason: "zero_balance", paid: 0 };
  }
  if (!dueDate || !(rate > 0)) return { covered: false, reason: null, paid: 0 };
  const exclude = args.excludeInvoiceId ? String(args.excludeInvoiceId) : null;
  const recorded = new Set<string>();
  let fromRows = 0;
  for (const r of args.rows ?? []) {
    const inv = r.stripe_invoice_id ? String(r.stripe_invoice_id) : null;
    if (inv) recorded.add(inv);
    if (exclude && inv === exclude) continue;
    if (String(r.status ?? "") !== "paid") continue;
    if (String(r.type ?? "rent") !== "rent") continue;
    const due = typeof r.due_date === "string" ? r.due_date.slice(0, 10) : null;
    if (!due || !inWeek(due, dueDate)) continue;
    fromRows += Math.max(0, num(r.amount) - num(r.refunded_amount));
  }
  let fromInvoices = 0;
  for (const inv of args.invoices ?? []) {
    if (!inv?.id || inv.id === exclude || recorded.has(inv.id)) continue;
    if (String(inv.status ?? "paid") !== "paid") continue;
    if (!(inv.amountPaid > 0) || !inv.createdOn || !inWeek(inv.createdOn, dueDate)) continue;
    fromInvoices += inv.amountPaid;
  }
  const paid = Math.round((fromRows + fromInvoices) * 100) / 100;
  if (fromRows + 0.005 >= rate) return { covered: true, reason: "paid_rows", paid };
  if (paid + 0.005 >= rate) return { covered: true, reason: "paid_invoices", paid };
  return { covered: false, reason: null, paid };
}

/** Staff bell when Stripe tried to charge a week the renter already paid another way. */
export const COVERED_CHARGE_BELL_TITLE = "Charged A Week Already Paid";
