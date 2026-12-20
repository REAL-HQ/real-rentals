/**
 * Driver Revenue: how much money a driver has paid us to date.
 *
 * Source: public.payments, one row per charge. Revenue is the sum of
 * payments.net_collected for the driver's rows, across every rental. The
 * column is generated in the database:
 *
 *   net_collected = status IN ('paid','refunded')
 *                     ? max(amount + late fees on the row - refunded_amount, 0)
 *                     : 0
 * Late fees sitting on a rent row are part of the charge. A late_fee row's
 * amount already is the fee, so late_fees is not added again.
 *
 * So a paid row counts its full amount, a partly refunded row counts what is
 * left, a fully refunded row counts 0, and failed, void, waived, unpaid,
 * late, overdue, pending and upcoming rows count 0. Toll and ticket rows
 * count only our fee, the same Revenue rule as the Overview Revenue card.
 * Covering Payment Link lumps and non-cash credits stay out, the same cash
 * filters as Collected.
 *
 * Paid out of band: staff "Mark as Paid" (and a Stripe invoice marked paid
 * outside Stripe) leaves the payments row status = 'paid', so those rows count.
 * A row is never counted twice, and nothing is read from Stripe.
 *
 * Deposits are held money, not revenue, so deposit rows are left out, the
 * same rule as the Overview Revenue card and chart (money-rules.ts). Rent,
 * Reservation Fee, late fee, damage and other rows count once paid,
 * net of refunds. Toll and ticket rows count only our fee.
 * Before Nov 30 2026 deposits counted here and nowhere else.
 *
 * A payment belongs to payments.driver_id (an application id). A row with no
 * driver_id falls back to its rental's application_id. A driver with several
 * submissions (primary_application_id) sums every submission id.
 *
 * Client-safe except the shared cash filters (covering lumps, non-cash credits).
 */
import { collectedRevenueDollars, type PassThroughIndex } from "@/lib/pass-through";
import { isNonCashCredit, withoutCoveringLumps } from "@/lib/money-rules";

export type RevenueRow = {
  id?: string | null;
  driver_id?: string | null;
  rental_id?: string | null;
  net_collected?: unknown;
  type?: string | null;
  reason?: string | null;
  status?: string | null;
  amount?: unknown;
  notes?: unknown;
  stripe_payment_intent_id?: string | null;
};

function dollars(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Sum revenue per application id. `rentalApp` maps rental id to application id for rows with no driver_id. */
export function sumDriverRevenue(
  rows: readonly RevenueRow[],
  rentalApp: ReadonlyMap<string, string> = new Map(),
  passThrough?: PassThroughIndex | null,
): Record<string, number> {
  const out: Record<string, number> = {};
  const cash = withoutCoveringLumps(rows);
  for (const row of cash) {
    if (String(row.type ?? "").trim().toLowerCase() === "deposit") continue;
    if (isNonCashCredit(row)) continue;
    const collected = dollars(row.net_collected);
    if (collected <= 0) continue;
    const amount = collectedRevenueDollars({ id: row.id, type: row.type, notes: row.notes == null ? null : String(row.notes), amount: row.amount as number | string | null }, collected, passThrough);
    if (amount <= 0) continue;
    const id = row.driver_id || (row.rental_id ? rentalApp.get(row.rental_id) : undefined);
    if (!id) continue;
    out[id] = cents((out[id] ?? 0) + amount);
  }
  return out;
}

/** Sum revenue per rental id, by the same rule (deposits, covering lumps, non-cash credits and toll principal left out). Rows with no rental are skipped. */
export function sumRentalRevenue(rows: readonly Record<string, unknown>[], passThrough?: PassThroughIndex | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of withoutCoveringLumps(rows)) {
    if (String(row["type"] ?? "").trim().toLowerCase() === "deposit") continue;
    if (isNonCashCredit(row as { type?: unknown; reason?: unknown })) continue;
    const collected = dollars(row["net_collected"]);
    const id = row["rental_id"] ? String(row["rental_id"]) : "";
    if (collected <= 0 || !id) continue;
    const amount = collectedRevenueDollars({ id: row["id"] == null ? null : String(row["id"]), type: row["type"] == null ? null : String(row["type"]), notes: row["notes"] == null ? null : String(row["notes"]), amount: row["amount"] as number | string | null }, collected, passThrough);
    if (amount <= 0) continue;
    out.set(id, cents((out.get(id) ?? 0) + amount));
  }
  return out;
}

/** `$1,234`. Whole dollars, no cents. Null (not loaded or not allowed) shows a dash. */
export function formatRevenue(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `$${Math.round(value).toLocaleString("en-US")}`;
}
