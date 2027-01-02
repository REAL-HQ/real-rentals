// Quick Payment (CRC Fleet Manager review, Jan 2 2027): staff record money a renter
// paid outside Stripe (cash, Zelle, Cash App, check, or a card run outside Stripe)
// against one open charge. It only RECORDS a payment after staff confirm. It never
// charges a card and never texts or emails anyone.
//
// The save goes through markPaymentPaid (payment-mark-paid.server.ts), the same path
// as Payments -> Mark Paid and FLEET mark-paid, so every page (Payments, Overview,
// Earnings, profiles) reads the same updated row. A toll or ticket is recorded at the
// full amount the renter owes; revenue still counts only our fee (pass-through.ts).
import { OPEN_STATUSES } from "@/lib/payment-status-rules";
import { paymentCategory, type CategorizableRow } from "@/lib/payment-category";

export const QUICK_PAYMENT_TYPES = ["rent", "late_fee", "toll", "ticket", "damage", "other"] as const;
export type QuickPaymentType = (typeof QUICK_PAYMENT_TYPES)[number];

export const QUICK_PAYMENT_TYPE_LABEL: Record<QuickPaymentType, string> = {
  rent: "Rent",
  late_fee: "Late Fee",
  toll: "Toll",
  ticket: "Ticket",
  damage: "Damage",
  other: "Other",
};

export const QUICK_PAYMENT_METHODS = ["cash", "zelle", "cash_app", "check", "card_outside_stripe"] as const;
export type QuickPaymentMethod = (typeof QUICK_PAYMENT_METHODS)[number];

export const QUICK_PAYMENT_METHOD_LABEL: Record<QuickPaymentMethod, string> = {
  cash: "Cash",
  zelle: "Zelle",
  cash_app: "Cash App",
  check: "Check",
  card_outside_stripe: "Card Outside Stripe",
};

/** Oldest date staff may back-date a payment to. */
export const QUICK_PAYMENT_MAX_BACKDATE_DAYS = 90;

export type QuickChargeRow = CategorizableRow & {
  id: string;
  driver_id?: string | null;
  rental_id?: string | null;
  vehicle_id?: string | null;
  status?: string | null;
  amount?: number | string | null;
  balance_due?: number | string | null;
  late_fees?: number | string | null;
  due_date?: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** What the renter still owes on this row (balance_due, or the amount when no balance is stored). */
export function quickChargeOwed(row: QuickChargeRow): number {
  return r2(row.balance_due == null || row.balance_due === "" ? num(row.amount) : num(row.balance_due));
}

/** The Quick Payment type a row belongs to. Fee, deposit and anything else read as Other. */
export function quickPaymentTypeOf(row: QuickChargeRow): QuickPaymentType {
  const cat = paymentCategory(row);
  return (QUICK_PAYMENT_TYPES as readonly string[]).includes(cat) ? (cat as QuickPaymentType) : "other";
}

function isOpenStatus(status: unknown): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(String(status ?? ""));
}

/**
 * Open charges staff can record a payment against, oldest due first.
 * Reservation holds and $0 rows are left out. A rent row that still carries an
 * unpaid late fee is also listed under Late Fee.
 */
export function openQuickCharges(
  rows: readonly QuickChargeRow[],
  driverId: string | null | undefined,
  type: QuickPaymentType | null,
): QuickChargeRow[] {
  if (!driverId) return [];
  return rows
    .filter((r) => r.driver_id === driverId && isOpenStatus(r.status) && quickChargeOwed(r) > 0.004)
    .filter((r) => paymentCategory(r) !== "reservation")
    .filter((r) => {
      if (!type) return true;
      const t = quickPaymentTypeOf(r);
      if (t === type) return true;
      return type === "late_fee" && t === "rent" && num(r.late_fees) > 0;
    })
    .sort((a, b) => String(a.due_date ?? "").localeCompare(String(b.due_date ?? "")) || a.id.localeCompare(b.id));
}

export type QuickPaymentDraft = {
  driverId: string | null;
  paymentId: string | null;
  type: QuickPaymentType | null;
  method: QuickPaymentMethod | null;
  amount: number | null;
  paidOn: string;
  reference?: string | null;
};

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Checks a draft before the Confirm step. Returns the first problem in plain words, or null. */
export function quickPaymentProblem(draft: QuickPaymentDraft, charge: QuickChargeRow | null, today: string): string | null {
  if (!draft.driverId) return "Choose a renter.";
  if (!draft.type) return "Choose a type.";
  if (!draft.paymentId || !charge) return "Choose the charge this pays.";
  if (!draft.method) return "Choose how it was paid.";
  const amount = Number(draft.amount);
  if (!Number.isFinite(amount) || amount <= 0) return "Enter an amount greater than zero.";
  if (r2(amount) - quickChargeOwed(charge) > 0.009) return "Amount cannot be more than the open balance.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.paidOn)) return "Choose the date it was paid.";
  if (draft.paidOn > today) return "The date cannot be in the future.";
  if (draft.paidOn < addDays(today, -QUICK_PAYMENT_MAX_BACKDATE_DAYS)) return "The date is more than 90 days ago.";
  return null;
}

/** Validates a paid-on date on the server (Eastern calendar date). */
export function paidOnProblem(paidOn: string | null | undefined, today: string): string | null {
  if (paidOn == null || paidOn === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return "The paid date must be YYYY-MM-DD.";
  if (paidOn > today) return "The paid date cannot be in the future.";
  if (paidOn < addDays(today, -QUICK_PAYMENT_MAX_BACKDATE_DAYS)) return "The paid date is more than 90 days ago.";
  return null;
}

export function fmtQuickMoney(n: number): string {
  return `$${r2(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Title for the audit reason and the row note: "Quick Payment: Zelle". */
export function quickPaymentReason(method: QuickPaymentMethod, reference?: string | null): string {
  const ref = String(reference ?? "").trim();
  return `Quick Payment: ${QUICK_PAYMENT_METHOD_LABEL[method]}${ref ? ` (${ref})` : ""}`;
}
