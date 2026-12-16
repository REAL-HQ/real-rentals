/**
 * Pass-through money: tolls and tickets a renter pays us so we can pay the agency (Dolmar t1155u,
 * Dec 15 2026). Only OUR fee is revenue. The toll or ticket itself is never added to revenue or net.
 *
 *   Toll   $30.12 toll + $2.50 fee billed as $32.62  ->  $2.50 counts
 *   Ticket $100 ticket + $25 fee billed as $125     ->  $25 counts
 *   A toll or ticket with no fee attached adds $0.
 *
 * Pure: no database, no Stripe. Amounts are whole cents.
 *
 * toll_charges stores the fee two ways, and both are read here:
 *   - admin_fee > 0: amount is the bill itself and admin_fee is the fee on top (billed = amount + admin_fee).
 *   - admin_fee = 0 with the fee inside amount, written in the notes as "+ $2.50" (billed = amount).
 */

/** The toll_charges columns this file reads. */
export type TollChargeLink = {
  id?: string | null;
  /** The payments row the renter pays this bill on. Rows with none are never billed to a renter. */
  paymentId: string | null;
  vehicleId: string | null;
  chargeType: string | null;
  /** Dollars. */
  amount: number | string | null;
  /** Dollars. */
  adminFee?: number | string | null;
  notes?: string | null;
  status?: string | null;
  agencyDueDate?: string | null;
  /** YYYY-MM-DD, Eastern Time. */
  createdOn?: string | null;
};

export type PassThroughSplit = {
  /** What the renter is billed in all: the toll or ticket plus our fee. */
  billedCents: number;
  /** Our fee: the only revenue in the bill. */
  feeCents: number;
  /** The toll or ticket we pay the agency, shown as a Tolls And Tickets expense (toll_charges.amount, as the expense ledger counts it). */
  expenseCents: number;
};

const toCents = (v: unknown) => {
  const x = Number(v);
  return v == null || v === "" || !Number.isFinite(x) ? 0 : Math.round(x * 100);
};

/** A fee written inside the amount: "$30.12 tolls + $2.50 FDOT fee = $32.62". */
const EMBEDDED_FEE = /\+\s*\$(\d+(?:\.\d{2})?)\s*(?:[A-Za-z]+\s+){0,2}(?:processing\s+)?fee\b/i;

export function embeddedFeeCents(...notes: (string | null | undefined)[]): number {
  for (const text of notes) {
    const m = EMBEDDED_FEE.exec(String(text ?? ""));
    if (m) return toCents(m[1]);
  }
  return 0;
}

const TICKET_TYPES = new Set(["ticket", "tickets", "citation", "citations", "red_light", "speeding", "parking", "impound"]);

/** Split one toll_charges bill into the renter's bill, our fee and the agency's part. paymentNotes is the linked payments row's notes. */
export function splitPassThrough(row: Pick<TollChargeLink, "chargeType" | "amount" | "adminFee" | "notes">, paymentNotes?: string | null): PassThroughSplit {
  const amountCents = Math.max(0, toCents(row.amount));
  const admin = Math.max(0, toCents(row.adminFee));
  if (admin > 0) return { billedCents: amountCents + admin, feeCents: admin, expenseCents: amountCents };
  const type = String(row.chargeType ?? "").trim().toLowerCase();
  // Tickets keep their own admin fee in admin_fee; a ticket with none adds nothing.
  const embedded = TICKET_TYPES.has(type) ? 0 : Math.min(amountCents, embeddedFeeCents(row.notes, paymentNotes));
  return { billedCents: amountCents, feeCents: embedded, expenseCents: amountCents };
}

const VOID = new Set(["void", "voided", "waived", "cancelled", "canceled", "refunded", "dismissed"]);

/**
 * The toll and ticket bills by the payments row they are billed on. A bill that is void or has no
 * payments row is left out: there is nothing a renter pays us for it.
 */
export function passThroughByPayment(links: readonly TollChargeLink[] | null | undefined, payments: readonly { id?: string | null; notes?: unknown }[]): Map<string, { link: TollChargeLink; split: PassThroughSplit }> {
  const notesOf = new Map<string, string | null>(payments.filter((p) => p.id).map((p) => [String(p.id), typeof p.notes === "string" ? p.notes : null]));
  const out = new Map<string, { link: TollChargeLink; split: PassThroughSplit }>();
  for (const link of links ?? []) {
    if (!link.paymentId || VOID.has(String(link.status ?? "").trim().toLowerCase())) continue;
    out.set(String(link.paymentId), { link, split: splitPassThrough(link, notesOf.get(String(link.paymentId))) });
  }
  return out;
}

/**
 * The revenue part of an amount still owed on a toll or ticket bill: our fee, in proportion to how
 * much of the bill is still owed. Whole bill owed gives the whole fee.
 */
export function feePortionCents(split: PassThroughSplit, owedCents: number): number {
  if (owedCents <= 0 || split.billedCents <= 0 || split.feeCents <= 0) return 0;
  if (owedCents >= split.billedCents) return split.feeCents;
  return Math.round((split.feeCents * owedCents) / split.billedCents);
}

/** The day the expense for this bill is dated: agency_due_date, else the day it was added (accounting-expense-ledger.ts tollLedgerDate). */
export function tollExpenseDate(link: Pick<TollChargeLink, "agencyDueDate" | "createdOn">): string | null {
  const due = String(link.agencyDueDate ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(due)) return due.slice(0, 10);
  const made = String(link.createdOn ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}/.test(made) ? made.slice(0, 10) : null;
}

/** The ledger month (YYYY-MM) of that day. */
export function tollExpenseMonth(link: Pick<TollChargeLink, "agencyDueDate" | "createdOn">): string | null {
  return tollExpenseDate(link)?.slice(0, 7) ?? null;
}

// ---------------------------------------------------------------------------
// Revenue and Actual Net (Dolmar t1155u, Dec 15 2026): the toll or ticket a renter pays us is a
// pass-through. Revenue counts only OUR fee. The toll or ticket expense we pay the agency is not
// a cost once the renter has paid it back, so net moves by the fee alone.

/** The index passThroughByPayment returns: toll and ticket bills by the payments row they are billed on. */
export type PassThroughIndex = ReadonlyMap<string, { link: TollChargeLink; split: PassThroughSplit }>;

/** payments.type values that are toll or ticket money even when no toll_charges row points at them. */
const PASS_THROUGH_PAYMENT_TYPES = new Set(["toll", "tolls", "ticket", "tickets", "citation", "citations"]);

export type PassThroughPayment = { id?: string | null; type?: string | null; notes?: string | null };

/** Where a toll or ticket payment's money goes: our fee (revenue) and the rest, which is the bill we pay. Whole cents of the payment's FULL amount. */
export type PaymentPassThrough = { feeCents: number; principalCents: number };

/**
 * Null when the payment is not toll or ticket money. A payment is toll or ticket money when a
 * toll_charges row is billed on it, or its type says toll or ticket. With no toll_charges row, the
 * fee is read from the payment's own note ("+ $2.50 ... fee"); with none there, the fee is $0.
 */
export function paymentPassThrough(payment: PassThroughPayment, amountCents: number, index: PassThroughIndex | null | undefined): PaymentPassThrough | null {
  const amount = Math.max(0, Math.round(amountCents));
  const linked = payment.id ? index?.get(String(payment.id)) : undefined;
  let fee: number;
  if (linked) fee = linked.split.feeCents;
  else if (PASS_THROUGH_PAYMENT_TYPES.has(String(payment.type ?? "").trim().toLowerCase())) fee = embeddedFeeCents(payment.notes);
  else return null;
  const feeCents = Math.min(amount, Math.max(0, fee));
  return { feeCents, principalCents: amount - feeCents };
}

/** The revenue part of what was collected on a toll or ticket payment: the whole fee once paid in full, its share on a part payment. */
export function passThroughRevenueCents(pass: PaymentPassThrough, amountCents: number, collectedCents: number): number {
  const amount = Math.max(0, Math.round(amountCents));
  const got = Math.max(0, Math.round(collectedCents));
  if (got <= 0 || amount <= 0 || pass.feeCents <= 0) return 0;
  if (got >= amount) return pass.feeCents;
  return Math.round((pass.feeCents * got) / amount);
}

/**
 * What counts as Revenue for money collected on a payment: all of it, unless it is toll or ticket
 * money, then only our fee. The one rule every Revenue figure calls.
 */
export function revenueCentsOfCollected(payment: PassThroughPayment, amountCents: number, collectedCents: number, index: PassThroughIndex | null | undefined): number {
  const pass = paymentPassThrough(payment, amountCents, index);
  return pass ? passThroughRevenueCents(pass, amountCents, collectedCents) : collectedCents;
}

/**
 * How much of a toll or ticket expense the renter has paid back: all of it once the bill is paid in
 * full, its share on a part payment. That part is not a cost, so net moves by the fee alone.
 */
export function reimbursedExpenseCents(split: PassThroughSplit, collectedCents: number): number {
  const got = Math.max(0, Math.round(collectedCents));
  if (got <= 0 || split.billedCents <= 0 || split.expenseCents <= 0) return 0;
  if (got >= split.billedCents) return split.expenseCents;
  return Math.round((split.expenseCents * got) / split.billedCents);
}

/**
 * A refund of money collected on toll or ticket payments only gives back revenue for the fee part:
 * the bill itself was never revenue. Returns the revenue part of `refundCents`.
 */
export function refundRevenueCents(refundCents: number, payments: readonly { payment: PassThroughPayment; amountCents: number }[], index: PassThroughIndex | null | undefined): number {
  let amount = 0;
  let principal = 0;
  for (const row of payments) {
    amount += Math.max(0, Math.round(row.amountCents));
    principal += paymentPassThrough(row.payment, row.amountCents, index)?.principalCents ?? 0;
  }
  if (amount <= 0 || principal <= 0) return refundCents;
  return refundCents - Math.min(refundCents, Math.round((refundCents * principal) / amount));
}

/** The toll_charges columns passThroughByPayment reads, for a select(). */
export const TOLL_LINK_COLUMNS = "id,payment_id,vehicle_id,charge_type,amount,admin_fee,notes,status,agency_due_date,created_at";

/** A toll_charges row (snake_case, as the database returns it) as a TollChargeLink. */
export function tollLinkFromRow(row: Record<string, unknown>): TollChargeLink {
  const text = (v: unknown) => (v == null ? null : String(v));
  return {
    id: text(row.id),
    paymentId: text(row.payment_id),
    vehicleId: text(row.vehicle_id),
    chargeType: text(row.charge_type),
    amount: row.amount as number | string | null,
    adminFee: row.admin_fee as number | string | null,
    notes: text(row.notes),
    status: text(row.status),
    agencyDueDate: text(row.agency_due_date),
    createdOn: row.created_at ? String(row.created_at).slice(0, 10) : null,
  };
}
