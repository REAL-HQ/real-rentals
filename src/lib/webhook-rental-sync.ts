// Webhook rental sync (VIB-306). Pure helpers, no database access.
//
// On daily (and some weekly) invoices Stripe sends payment_intent.succeeded about
// a second before invoice.paid. The intent marks the payments row paid, so
// invoice.paid then finds the row already paid and used to return before the
// rental update (rentals.next_payment_due, payment_status). These helpers decide
// what the rental's next_payment_due should be after a paid invoice, forward only.
import { addDaysISO } from "@/lib/rent-standing";
import { invoiceBillDay, invoiceCadence, nextDailyDue } from "@/lib/daily-subscription";
import { etToday } from "@/lib/money-rules";

const ymd = (v: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? ""));
  return m ? m[1]! : null;
};

/**
 * next_payment_due after a paid rent invoice, the same dates the normal
 * invoice.paid path writes: daily = the ET day after the day it billed;
 * weekly = the invoice period end + 7 days (ET), else the billed day + 7.
 */
export function nextDueAfterPaidInvoice(invoice: any): string | null {
  if (!invoice) return null;
  if (invoiceCadence(invoice) === "daily") return nextDailyDue(invoice);
  const end = Number(invoice.period_end);
  if (Number.isFinite(end) && end > 0) return etToday(new Date((end + 7 * 24 * 60 * 60) * 1000));
  const day = invoiceBillDay(invoice);
  return day ? addDaysISO(day, 7) : null;
}

/** The candidate only when it moves the stored date forward (or none is stored). Never backward. */
export function forwardOnlyNextDue(current: unknown, candidate: string | null): string | null {
  if (!candidate) return null;
  const cur = ymd(current);
  if (!cur) return candidate;
  return candidate > cur ? candidate : null;
}

export const LATE_FEE_ADDON_REASON = "late_fee_addon";

/** A separate late-fee-only invoice (invoice-sync addonLateFeeInvoice, or one staff made the same way). */
export function isLateFeeAddonInvoice(invoice: any): boolean {
  if (!invoice) return false;
  const reason = String(invoice?.metadata?.reason ?? "").toLowerCase();
  if (reason === LATE_FEE_ADDON_REASON) return true;
  const lines: any[] = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  return lines.length > 0 && lines.every((l) => String(l?.metadata?.reason ?? "").toLowerCase() === LATE_FEE_ADDON_REASON);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The payments row a late-fee add-on invoice pays fees on (line metadata payment_row, else invoice metadata). */
export function lateFeeAddonTargetRow(invoice: any): string | null {
  const lines: any[] = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  for (const l of lines) {
    const id = String(l?.metadata?.payment_row ?? "");
    if (UUID.test(id)) return id;
  }
  const id = String(invoice?.metadata?.payment_row ?? "");
  return UUID.test(id) ? id : null;
}

export function lateFeeAddonRentalId(invoice: any): string | null {
  const id = String(invoice?.metadata?.rental_id ?? invoice?.metadata?.rentalId ?? "");
  return UUID.test(id) ? id : null;
}

/** The rent week (YYYY-MM-DD) a late-fee add-on invoice bills fees for (metadata due_date). */
export function lateFeeAddonDueDate(invoice: any): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(invoice?.metadata?.due_date ?? ""));
  if (m) return m[1]!;
  const lines: any[] = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  for (const l of lines) {
    const x = /^(\d{4}-\d{2}-\d{2})/.exec(String(l?.metadata?.due_date ?? ""));
    if (x) return x[1]!;
  }
  return null;
}

/**
 * Which row, among one rental's rows for the add-on's rent week, holds the fee the add-on
 * invoice collects: an open late_fee row split off when the rent was paid first (the fee on
 * its own row), else the open rent row whose late_fees hold it. Never a paid, void, waived or
 * refunded row, and never a row another invoice already settled. Null when none qualifies.
 */
export function pickLateFeeAddonTarget(rows: readonly any[], invoiceId: string): any | null {
  const closed = new Set(["paid", "refunded", "void", "waived", "collections"]);
  const open = (rows ?? []).filter((r) => r && !closed.has(String(r.status ?? "").toLowerCase()));
  const feeRows = open.filter((r) => String(r.type ?? "") === "late_fee" && (!r.stripe_invoice_id || String(r.stripe_invoice_id) === invoiceId) && Number(r.amount ?? 0) > 0);
  if (feeRows.length) return feeRows[0];
  const rentRows = open
    .filter((r) => String(r.type ?? "rent") === "rent" && Number(r.late_fees ?? 0) > 0.004)
    .sort((a, b) => Number(b.late_fees ?? 0) - Number(a.late_fees ?? 0));
  return rentRows[0] ?? null;
}

/** Late fees on a row that a paid invoice did not bill (dollars, never below 0). */
export function uncollectedLateFees(rowLateFees: unknown, coveredFees: unknown): number {
  const a = Number(rowLateFees ?? 0);
  const b = Number(coveredFees ?? 0);
  const v = Math.round((Math.max(0, Number.isFinite(a) ? a : 0) - Math.max(0, Number.isFinite(b) ? b : 0)) * 100) / 100;
  return v > 0.004 ? v : 0;
}

/** Dollars a paid late-fee add-on invoice collected. */
export function lateFeeAddonPaidDollars(invoice: any): number {
  const cents = Number(invoice?.amount_paid ?? 0) || Number(invoice?.total ?? 0) || Number(invoice?.amount_due ?? 0);
  return Number.isFinite(cents) ? Math.round(cents) / 100 : 0;
}
