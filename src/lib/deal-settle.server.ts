// A Stripe payment for a deal line (metadata.dealId and metadata.dealLineId, set on the links phase 7
// creates) is applied to that line: one rental_deal_allocations row (unique per line and payment, so
// replays add nothing), a rental_payment_covers row when the link names the rent week it pays
// (metadata.forDate), and a line_paid event. Called by the payments webhook after the payment row exists.
// Missing deal tables (migration 0033 not applied) read as nothing to settle.
import { isMissingTable } from "@/lib/deal-records.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export type DealSettleInput = { metadata?: Record<string, unknown> | null; amountCents: number; paymentId: string | null; rentalId?: string | null };

/** The deal line a paid Stripe object names, or null. Pure. */
export function dealLineRef(metadata: Record<string, unknown> | null | undefined): { dealId: string; lineId: string; forDate: string | null } | null {
  const dealId = String(metadata?.dealId ?? "");
  const lineId = String(metadata?.dealLineId ?? "");
  if (!UUID.test(dealId) || !UUID.test(lineId)) return null;
  const forDate = String(metadata?.forDate ?? metadata?.for_date ?? "");
  return { dealId, lineId, forDate: YMD.test(forDate) ? forDate : null };
}

export async function settleDealLinePayment(admin: any, input: DealSettleInput): Promise<{ handled: boolean; reason?: string }> {
  const ref = dealLineRef(input.metadata);
  if (!ref) return { handled: false, reason: "no deal line" };
  if (!input.paymentId || !(input.amountCents > 0)) return { handled: false, reason: "no payment row" };
  const line = await admin.from("rental_deal_lines").select("id,deal_id,rental_id").eq("id", ref.lineId).maybeSingle();
  if (line.error) {
    if (isMissingTable(line.error, "rental_deal_lines")) return { handled: false, reason: "no deal tables" };
    throw new Error(line.error.message);
  }
  if (!line.data || String(line.data.deal_id) !== ref.dealId) return { handled: false, reason: "unknown deal line" };
  const alloc = await admin.from("rental_deal_allocations")
    .upsert({ line_id: ref.lineId, payment_id: input.paymentId, amount_cents: Math.round(input.amountCents), created_by: "stripe" }, { onConflict: "line_id,payment_id", ignoreDuplicates: true })
    .select("id");
  if (alloc.error) throw new Error(alloc.error.message);
  const added = (alloc.data ?? []).length > 0;
  if (ref.forDate) {
    const cover = await admin.from("rental_payment_covers")
      .upsert({ payment_id: input.paymentId, rental_id: line.data.rental_id, covers_due_date: ref.forDate, deal_id: ref.dealId, reason: "Paid on a deal link", created_by: "stripe" }, { onConflict: "payment_id,covers_due_date", ignoreDuplicates: true });
    if (cover.error && !isMissingTable(cover.error, "rental_payment_covers")) throw new Error(cover.error.message);
  }
  if (added) {
    await admin.from("rental_deal_events").insert({ deal_id: ref.dealId, action: "line_paid", actor_label: "stripe", after: { line_id: ref.lineId, payment_id: input.paymentId, amount_cents: Math.round(input.amountCents) } });
  }
  return { handled: true };
}
