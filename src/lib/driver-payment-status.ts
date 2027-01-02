import { isRentRowCovered, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";
import { ledgerToday } from "@/lib/rental-ledger";
import { dueDayEt, isDueToday, isPastDueDay } from "@/lib/due-today";
import { paymentDealDue } from "@/lib/payment-deal";
import { paymentCategory } from "@/lib/payment-category";

/**
 * The single driver Payment / Deposit status calculation. Derived only from
 * real rentals and payments rows — never from applications.payment_status,
 * whose column default ("current") made every new applicant look paid up.
 */
export type PayRental = {
  id: string;
  status: string | null;
  deposit_amount: number | string | null;
  deposit_held: boolean | null;
  deposit_status: string | null;
  deposit_refund_amount: number | string | null;
};
export type PayRow = {
  id?: string | null;
  rental_id: string | null;
  type: string | null;
  amount: number | string | null;
  balance_due: number | string | null;
  net_collected: number | string | null;
  refunded_amount: number | string | null;
  status: string | null;
  due_date: string | null;
  /** Tells a daily-plan charge from other rent (rent-standing.ts isDailyPlanCharge). */
  reason?: string | null;
  notes?: string | null;
  paid_date?: string | null;
};

export type PaymentStatus = "none" | "not_due" | "due" | "due_today" | "partial" | "current" | "overdue" | "failed";
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  none: "—",
  not_due: "Not Due",
  due: "Due",
  due_today: "Due Today",
  partial: "Partial",
  current: "Current",
  overdue: "Overdue",
  failed: "Failed",
};

const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);
// Excluded entirely: not an obligation (any more).
const EXCLUDED = new Set(["void", "waived", "cancelled", "canceled"]);
const CLOSED = new Set(["paid", "refunded"]);
const FAILED = new Set(["failed", "unpaid"]);
const LATE = new Set(["late", "overdue", "past_due", "collections"]);
const ACTIVE_RENTAL = new Set(["active", "pending", "reserved"]);

/** A toll, ticket, citation or violation bill: owed on Payments, never part of the renter's rent status. */
export function isSeparateBill(p: { type?: string | null; reason?: string | null; notes?: string | null }): boolean {
  const cat = paymentCategory({ type: p.type ?? null, reason: p.reason ?? null, notes: p.notes ?? null });
  if (cat === "toll" || cat === "ticket") return true;
  const text = `${p.type ?? ""} ${p.reason ?? ""} ${p.notes ?? ""}`.toLowerCase();
  return /\b(violation|citation)s?\b/.test(text);
}

/**
 * Precedence: Failed > Overdue > Partial > Due > Not Due > Current > —.
 * A problem anywhere on the account wins over good standing elsewhere.
 */
export function derivePaymentStatus(
  rentals: PayRental[],
  payments: PayRow[],
  today = new Date(),
  /** Daily rent plans by rental id (app_settings.daily_rent_plans). A daily-plan day is covered only by money applied to that day, the same rule Bookings uses. */
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null,
  /** Payment id to its active deal's Move Due date (deal-schedule.ts movedDueByPayment). */
  moved?: ReadonlyMap<string, string> | null,
): PaymentStatus {
  // The America/New_York calendar day, the same "today" the shared ledger uses
  // (rental-ledger.ts), so a row due today is not Overdue after 7 PM ET.
  const day = ledgerToday(today);
  // A renter's status (Current, Due Today, Overdue) is based on rent only (Dolmar, Dec 30 2026). An unpaid
  // toll, ticket, citation or violation bill is a separate charge: the bill can be past due on Payments,
  // but it never makes the renter past due on rent (James Smith Jr read Overdue from his $66.47 toll alone).
  const rows = payments.filter((p) => (p.type ?? "rent") !== "deposit" && !EXCLUDED.has(p.status ?? "") && !isSeparateBill(p));
  // A payments row is one charge; a retry that succeeds moves the same row to
  // paid. A row still marked failed but with nothing left owing is resolved too.
  // Rent paid on another row for the same week (a Payment Link, cash) settles it too,
  // the same rule Bookings > Active uses (rent-standing.ts).
  const asStanding = (p: PayRow): StandingPayment => ({ type: p.type ?? "rent", reason: p.reason ?? null, notes: p.notes ?? null, status: p.status, amount: p.amount, dueDate: p.due_date, paidDate: p.paid_date ?? null });
  const standingRows = rows.map(asStanding);
  const resolved = (p: PayRow) =>
    CLOSED.has(p.status ?? "") || (FAILED.has(p.status ?? "") && p.balance_due != null && n(p.balance_due) <= 0)
    || isRentRowCovered(
      asStanding(p),
      standingRows.filter((_, i) => (rows[i].rental_id ?? null) === (p.rental_id ?? null)),
      { dailyPlan: p.rental_id ? dailyPlans?.get(p.rental_id) ?? null : null },
    );
  const open = rows.filter((p) => !resolved(p));
  // The due date every view uses: a payment deal (payment-deal.ts) moves an open row to the agreed day,
  // so a Dec 9 row moved to Dec 16 is not overdue on Dec 15, exactly as Bookings reads it.
  // An active deal's Move Due line comes first; the legacy tag covers rows from before deals.
  const dueOf = (p: PayRow) => (p.id ? moved?.get(String(p.id)) : undefined) ?? paymentDealDue({ notes: p.notes, due_date: p.due_date, status: p.status }) ?? p.due_date;
  // Due today is not late until the ET day ends (due-today.ts, Dolmar Dec 15 2026).
  const pastDue = (p: PayRow) => isPastDueDay(dueOf(p), day);
  // A row due after today has not come due yet, whatever its status says: it is open, not failed.
  const notDueYet = (p: PayRow) => { const d = dueDayEt(dueOf(p)); return d != null && d > day; };
  const failed = open.filter((p) => FAILED.has(p.status ?? "") && !notDueYet(p));
  if (failed.some(pastDue)) return "failed";
  if (open.some((p) => (LATE.has(p.status ?? "") && (p.due_date == null || pastDue(p))) || pastDue(p))) return "overdue";
  // A failed attempt whose due date is today, with nothing older owed: Due Today.
  if (failed.length && failed.every((p) => isDueToday(dueOf(p), day))) return "due_today";
  if (failed.length) return "failed";
  const dueNow = open.filter((p) => p.due_date == null || !notDueYet(p));
  if (dueNow.some((p) => n(p.balance_due) > 0 && n(p.balance_due) < n(p.amount))) return "partial";
  if (dueNow.length) return "due";
  const hasActiveRental = rentals.some((r) => ACTIVE_RENTAL.has(r.status ?? ""));
  const anyPaid = rows.some(resolved);
  if (open.length || (hasActiveRental && !anyPaid)) return "not_due";
  if (anyPaid) return "current";
  return "none";
}

export type DepositDisplay = { text: string; detail: string | null };
const money = (v: number) => `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** Deposit from rentals (required amount, held, disposition) plus deposit payments (collected). */
export function deriveDepositDisplay(rentals: PayRental[], payments: PayRow[]): DepositDisplay {
  const required = rentals.reduce((s, r) => s + n(r.deposit_amount), 0);
  const deps = payments.filter((p) => p.type === "deposit" && !EXCLUDED.has(p.status ?? ""));
  const collected = deps.reduce((s, p) => s + (p.status === "paid" ? n(p.net_collected ?? p.amount) || n(p.amount) : 0), 0);
  const heldOnRental = rentals.some((r) => r.deposit_held);
  if (required <= 0 && collected <= 0 && !heldOnRental) return { text: "—", detail: null };
  const refunded = rentals.reduce((s, r) => s + n(r.deposit_refund_amount), 0);
  const disp = rentals.map((r) => r.deposit_status).find((s) => s && s !== "none" && s !== "held") ?? null;
  if (disp === "refunded" || disp === "partially_refunded") return { text: money(refunded), detail: disp === "refunded" ? "Refunded" : "Partly Refunded" };
  if (disp === "applied" || disp === "forfeited") return { text: money(required), detail: "Applied" };
  if (disp === "pending_disposition") return { text: money(collected || required), detail: "Awaiting Disposition" };
  if (heldOnRental || (required > 0 && collected >= required)) return { text: money(collected || required), detail: "Held" };
  if (collected > 0) return { text: money(collected), detail: `Partial Of ${money(required)}` };
  return { text: money(0), detail: `Unpaid · ${money(required)} Due` };
}

export type PayCells = { pay: string; dep: DepositDisplay };
/** Group rentals (by application_id) and payments (by driver_id) and compute both cells per driver. */
export function computePayCells(
  rentals: (PayRental & { application_id: string | null })[],
  payments: (PayRow & { driver_id: string | null })[],
  today = new Date(),
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null,
  moved?: ReadonlyMap<string, string> | null,
): Record<string, PayCells> {
  const idx: Record<string, { rentals: PayRental[]; payments: PayRow[] }> = {};
  const slot = (k: string) => (idx[k] ??= { rentals: [], payments: [] });
  for (const r of rentals) if (r.application_id) slot(r.application_id).rentals.push(r);
  for (const p of payments) if (p.driver_id) slot(p.driver_id).payments.push(p);
  const out: Record<string, PayCells> = {};
  for (const [k, v] of Object.entries(idx))
    out[k] = { pay: PAYMENT_STATUS_LABEL[derivePaymentStatus(v.rentals, v.payments, today, dailyPlans, moved)], dep: deriveDepositDisplay(v.rentals, v.payments) };
  return out;
}
export const NO_PAY_CELLS: PayCells = { pay: "—", dep: { text: "—", detail: null } };
