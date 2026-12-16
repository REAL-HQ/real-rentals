// Loads deals for the money views (server only, read only). Tolerates migration 0033 not being applied:
// a missing table reads as "no deals", never an error, so every view keeps its figures until it is.
import { dealsFromRows, paymentCoversFromRows, type DealRecord, type PaymentCover } from "@/lib/deal-schedule";

const PAGE = 5000;

/** 42P01 (Postgres) / PGRST205 (PostgREST schema cache): the table is not installed yet. */
export function isMissingTable(error: { code?: unknown; message?: unknown } | null | undefined, table: string): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  if (code === "42P01" || code === "PGRST205") return true;
  const msg = String(error.message ?? "");
  return msg.includes(table) && /does not exist|could not find|schema cache/i.test(msg);
}

/**
 * Active deals, with their lines and allocations, for the given rentals (or every rental when omitted).
 * Only status active is read: draft, settled, cancelled and superseded deals never change money.
 */
export async function loadActiveDeals(supabaseAdmin: any, opts: { rentalIds?: readonly string[] } = {}): Promise<DealRecord[]> {
  const ids = opts.rentalIds ? [...new Set(opts.rentalIds.filter(Boolean))] : null;
  if (ids && !ids.length) return [];
  let q = supabaseAdmin.from("rental_deals").select("*").eq("status", "active").limit(PAGE);
  if (ids) q = q.in("rental_id", ids);
  const deals = await q;
  if (deals.error) {
    if (isMissingTable(deals.error, "rental_deals")) return [];
    throw new Error(deals.error.message);
  }
  const dealRows = (deals.data ?? []) as Record<string, unknown>[];
  if (!dealRows.length) return [];
  const dealIds = dealRows.map((d) => String(d.id));
  const lines = await supabaseAdmin.from("rental_deal_lines").select("*").in("deal_id", dealIds).limit(PAGE);
  if (lines.error) {
    if (isMissingTable(lines.error, "rental_deal_lines")) return [];
    throw new Error(lines.error.message);
  }
  const lineRows = (lines.data ?? []) as Record<string, unknown>[];
  const lineIds = lineRows.map((l) => String(l.id));
  let allocRows: Record<string, unknown>[] = [];
  if (lineIds.length) {
    const allocs = await supabaseAdmin.from("rental_deal_allocations").select("line_id,payment_id,amount_cents").in("line_id", lineIds).limit(PAGE);
    if (allocs.error && !isMissingTable(allocs.error, "rental_deal_allocations")) throw new Error(allocs.error.message);
    allocRows = (allocs.data ?? []) as Record<string, unknown>[];
  }
  return dealsFromRows(dealRows, lineRows, allocRows);
}

/** Recorded week covers (rental_payment_covers) for the given rentals. A missing table reads as none. */
export async function loadPaymentCovers(supabaseAdmin: any, opts: { rentalIds?: readonly string[] } = {}): Promise<PaymentCover[]> {
  const ids = opts.rentalIds ? [...new Set(opts.rentalIds.filter(Boolean))] : null;
  if (ids && !ids.length) return [];
  let q = supabaseAdmin.from("rental_payment_covers").select("payment_id,rental_id,covers_due_date").limit(PAGE);
  if (ids) q = q.in("rental_id", ids);
  const res = await q;
  if (res.error) {
    if (isMissingTable(res.error, "rental_payment_covers")) return [];
    throw new Error(res.error.message);
  }
  return paymentCoversFromRows((res.data ?? []) as Record<string, unknown>[]);
}

/** Active deals for these rentals, or none when the record cannot be read (a money read never fails on it). */
export async function rentalDeals(supabaseAdmin: any, rentalIds: readonly string[]): Promise<DealRecord[]> {
  try {
    return await loadActiveDeals(supabaseAdmin, { rentalIds });
  } catch {
    return [];
  }
}
