// Payment deals that move an open balance to an agreed date (Schrita, Dolmar Dec 15 2026:
// her Dec 9 $500, $350 rent + $150 late fees, is due Wed Dec 16 with the next $350 week,
// $850 in all under the deal).
//
// The deal is one tag in the open rent row's notes. The row keeps its own due_date, so the
// rent week, late fee history and Stripe invoice link stay as they were:
//
//   [payment-deal due=2026-12-16 rent=700.00 fees=150.00 total=850.00] free text
//
// While the deal date has not passed (today is on or before it), the row's open balance is
// due on the deal date, not overdue. From the day after, it is overdue again, dated on the
// deal date. Pure and client-safe: no database, no Stripe.

export type PaymentDeal = { due: string; rent: number | null; fees: number | null; total: number | null };

const TAG_RE = /\[payment-deal due=(\d{4}-\d{2}-\d{2})((?:\s+[a-z]+=[\d.]+)*)\s*\]/g;

const day = (v: unknown) => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;

/** The latest payment deal tag in a row's notes, or null. */
export function parsePaymentDeal(notes: unknown): PaymentDeal | null {
  const text = String(notes ?? "");
  let last: PaymentDeal | null = null;
  for (const m of text.matchAll(TAG_RE)) {
    const kv = new Map<string, number>();
    for (const p of String(m[2] ?? "").trim().split(/\s+/).filter(Boolean)) {
      const [k, v] = p.split("=");
      if (k && v != null && Number.isFinite(Number(v))) kv.set(k, Number(v));
    }
    last = { due: m[1]!, rent: kv.get("rent") ?? null, fees: kv.get("fees") ?? null, total: kv.get("total") ?? null };
  }
  return last;
}

// A skipped rent week: the week's rent was voided or replaced by an agreed deal, so the weekly
// schedule must not project it again. One tag in the notes of the row that replaces it
// (Adam Waez, Dec 15 2026: no payment Mon Dec 14 or Tue Dec 15, then $100 on Wed Dec 16):
//
//   [skip-week 2026-12-14] free text
//
// The tag stays while its row is paid, so the skipped week never comes back as a phantom
// "paid" week. It is ignored once its row is void, cancelled or expired.
const SKIP_RE = /\[skip-week (\d{4}-\d{2}-\d{2})\]/g;
const SKIP_CLOSED = new Set(["void", "voided", "cancelled", "canceled", "expired"]);

/** Every skipped week date tagged in a row's notes. */
export function parseSkippedWeeks(notes: unknown): string[] {
  return [...String(notes ?? "").matchAll(SKIP_RE)].map((m) => m[1]!);
}

/** Skipped week dates from rows that are still in force. */
export function skippedRentWeeks(rows: readonly { notes?: unknown; status?: unknown }[]): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.status != null && SKIP_CLOSED.has(String(r.status).trim().toLowerCase())) continue;
    for (const d of parseSkippedWeeks(r.notes)) out.add(d);
  }
  return [...out];
}

type RowLike = { notes?: unknown; dueDate?: string | null; due_date?: string | null; status?: unknown };

/** A deal only applies while its row is still open. Once the row is paid, void or waived the tag is history. */
const DEAL_CLOSED = new Set(["paid", "void", "voided", "waived", "refunded", "cancelled", "canceled", "expired", "collections"]);

/** The deal date on a row, only when it moves the row later than its own due date. */
export function paymentDealDue(row: RowLike): string | null {
  const d = parsePaymentDeal(row.notes);
  if (!d) return null;
  if (row.status != null && DEAL_CLOSED.has(String(row.status).trim().toLowerCase())) return null;
  const own = day(row.dueDate ?? row.due_date);
  return own && d.due <= own ? null : d.due;
}

/**
 * The due date every balance view should use for a row: the deal date while a payment deal
 * moved it, otherwise the row's own due date.
 */
export function effectiveDueDate<T extends RowLike>(row: T): string | null {
  return paymentDealDue(row) ?? day(row.dueDate ?? row.due_date);
}

/** Rows with their due date moved to the payment deal date, for overdue checks that read due_date. */
export function withPaymentDealDates<T extends RowLike>(rows: readonly T[]): T[] {
  return rows.map((r) => {
    const d = paymentDealDue(r);
    if (!d) return r;
    const out: any = { ...r };
    if ("due_date" in (r as any) || !("dueDate" in (r as any))) out.due_date = d;
    if ("dueDate" in (r as any)) out.dueDate = d;
    return out as T;
  });
}
