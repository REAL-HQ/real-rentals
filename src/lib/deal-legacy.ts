// Deals that live outside the deal record today (DESIGN.md section 0): tags in payments notes, scheduled
// one-off charges, credits written as payments rows, and payment text pauses kept for a deal.
//
// Read only, for the Deal badge and the mismatch check: the ledger and calendar already apply the tags
// themselves (payment-deal.ts, late-fee-deal-amount.ts), so nothing here changes a figure. Phase 9 moves
// these into rental_deals (scripts/migrate-deals) and this file goes away with the tags.
// Pure and client-safe.
import { parsePaymentDeal } from "@/lib/payment-deal";
import { parseDeal as parseLateFeeDeal } from "@/lib/late-fee-deal-amount";

export type LegacyDealSource = "payment_deal_tag" | "late_fee_deal_tag" | "skip_week_tag" | "credit_row" | "scheduled_charge" | "text_pause";

export type LegacyDeal = {
  rentalId: string;
  source: LegacyDealSource;
  /** Title Case, two words max. */
  label: string;
  date: string | null;
  amountCents: number | null;
  paymentId: string | null;
  /** True while it still changes money (open row, scheduled charge not run, pause not over). */
  open: boolean;
};

export const LEGACY_SOURCE_LABEL: Record<LegacyDealSource, string> = {
  payment_deal_tag: "Payment Deal",
  late_fee_deal_tag: "Fee Deal",
  skip_week_tag: "Skipped Week",
  credit_row: "Credit Row",
  scheduled_charge: "Scheduled Charge",
  text_pause: "Text Pause",
};

const day = (v: unknown): string | null => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;
const cents = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
const CLOSED = new Set(["paid", "void", "voided", "waived", "refunded", "cancelled", "canceled", "expired", "collections"]);
const SKIP_RE = /\[skip-week (\d{4}-\d{2}-\d{2})\]/;
const CREDIT_NOTE_RE = /^\s*credit[_ ]/i;

/** Legacy deals on raw payments rows (snake_case, as Supabase returns them). */
export function legacyDealsFromPayments(rows: readonly Record<string, unknown>[]): LegacyDeal[] {
  const out: LegacyDeal[] = [];
  for (const r of rows) {
    const rentalId = r.rental_id == null ? null : String(r.rental_id);
    if (!rentalId) continue;
    const id = r.id == null ? null : String(r.id);
    const status = String(r.status ?? "").trim().toLowerCase();
    const open = !CLOSED.has(status);
    const notes = String(r.notes ?? "");
    const pd = parsePaymentDeal(notes);
    if (pd) out.push({ rentalId, source: "payment_deal_tag", label: LEGACY_SOURCE_LABEL.payment_deal_tag, date: pd.due, amountCents: pd.total == null ? null : Math.round(pd.total * 100), paymentId: id, open });
    const lf = parseLateFeeDeal(notes);
    if (lf) out.push({ rentalId, source: "late_fee_deal_tag", label: LEGACY_SOURCE_LABEL.late_fee_deal_tag, date: lf.date, amountCents: Math.round(lf.total * 100), paymentId: id, open });
    const sk = SKIP_RE.exec(notes);
    if (sk) out.push({ rentalId, source: "skip_week_tag", label: LEGACY_SOURCE_LABEL.skip_week_tag, date: sk[1]!, amountCents: null, paymentId: id, open });
    const method = String(r.payment_method ?? "").trim().toLowerCase();
    if (method === "credit" || CREDIT_NOTE_RE.test(notes)) {
      out.push({ rentalId, source: "credit_row", label: LEGACY_SOURCE_LABEL.credit_row, date: day(r.due_date) ?? day(r.paid_date), amountCents: cents(r.amount), paymentId: id, open: status === "paid" });
    }
  }
  return out;
}

/** scheduled_charges rows (proposed SQL applied Dec 14 2026). */
export function legacyDealsFromScheduled(rows: readonly Record<string, unknown>[]): LegacyDeal[] {
  return rows
    .filter((r) => r.rental_id != null)
    .map((r) => ({
      rentalId: String(r.rental_id),
      source: "scheduled_charge" as const,
      label: LEGACY_SOURCE_LABEL.scheduled_charge,
      date: day(r.charge_on),
      amountCents: cents(r.amount),
      paymentId: r.payment_id == null ? null : String(r.payment_id),
      open: String(r.status ?? "") === "scheduled",
    }));
}

/** payment_text_pauses rows whose reason names a deal. Only notices are held; money is unchanged. */
export function legacyDealsFromTextPauses(rows: readonly Record<string, unknown>[], today: string): LegacyDeal[] {
  return rows
    .filter((r) => r.rental_id != null && !r.cancelled_at && /deal|prorat|credit/i.test(String(r.reason ?? "")))
    .map((r) => {
      const until = day(r.pause_until);
      return { rentalId: String(r.rental_id), source: "text_pause" as const, label: LEGACY_SOURCE_LABEL.text_pause, date: until, amountCents: null, paymentId: null, open: !!until && until >= today };
    });
}
