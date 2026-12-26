/**
 * Split a Stripe invoice into rent and late fees from its line items.
 * A late-fee line names itself in the description or carries late_day /
 * late_fee_for_invoice metadata. Everything else on a rent invoice is rent.
 * Amounts are dollars.
 */

type InvoiceLine = {
  amount?: unknown;
  description?: unknown;
  metadata?: { late_day?: unknown; late_fee_for_invoice?: unknown } | null;
};

function centsOf(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function isLateFeeInvoiceLine(line: InvoiceLine | null | undefined): boolean {
  if (!line) return false;
  const meta = line.metadata ?? {};
  if (meta.late_day || meta.late_fee_for_invoice) return true;
  return /^\s*late fee\b/i.test(String(line.description ?? ""));
}

export function splitInvoiceRentAndLateFees(invoice: { amount_paid?: unknown; amount_due?: unknown; lines?: { data?: InvoiceLine[] } | null } | null | undefined): {
  rent: number;
  lateFees: number;
  total: number;
} {
  const lines = invoice?.lines?.data;
  const paid = Number(invoice?.amount_paid ?? 0);
  const due = Number(invoice?.amount_due ?? 0);
  const fallbackCents = Math.round((paid > 0 ? paid : due) || 0);
  if (!Array.isArray(lines) || !lines.length) {
    return { rent: fallbackCents / 100, lateFees: 0, total: fallbackCents / 100 };
  }
  let lateCents = 0;
  for (const line of lines) {
    if (isLateFeeInvoiceLine(line)) lateCents += centsOf(line.amount);
  }
  // Credits and reservation fees change amount_paid without changing the rent line.
  // Split only when a late-fee line is actually on the invoice.
  if (lateCents <= 0) {
    return { rent: fallbackCents / 100, lateFees: 0, total: fallbackCents / 100 };
  }
  const total = fallbackCents > 0 ? fallbackCents : lateCents;
  const rentCents = Math.max(0, total - lateCents);
  return { rent: rentCents / 100, lateFees: lateCents / 100, total: total / 100 };
}
