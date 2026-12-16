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
import type { LedgerPayment } from "@/lib/rental-ledger";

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
export function passThroughByPayment(links: readonly TollChargeLink[] | null | undefined, payments: readonly LedgerPayment[]): Map<string, { link: TollChargeLink; split: PassThroughSplit }> {
  const notesOf = new Map<string, string | null>(payments.filter((p) => p.id).map((p) => [String(p.id), (p.notes as string | null | undefined) ?? null]));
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
