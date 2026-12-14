/**
 * Rent pauses for the Earnings projections (Dolmar, Dec 14 2026: Projected Net
 * shows what is expected, so a paused week must not be projected).
 *
 * A rent pause is the weekly subscription's Stripe pause_collection (the
 * paused autopay, e.g. CZ07DA Dec 13-21). While it is in
 * force with behavior "void" or "mark_uncollectible", Stripe does not collect
 * the invoices that fall due, so those weeks are not expected rent.
 * "keep_as_draft" keeps the invoices as money still owed later, so it is not a
 * pause here.
 *
 * Stripe gives no start date, only resumes_at: a pause counts from today
 * through the day before it resumes (Eastern calendar days). No resumes_at
 * means paused until staff resume it.
 *
 * A payment text pause (payment_text_pauses) is NOT a rent pause: it only holds
 * notices, often for a payment deal where the rent is still expected.
 * Pure: no database, no Stripe calls.
 */
import { addDaysISO } from "@/lib/rent-standing";

export type RentPause = {
  /** Last paused day (YYYY-MM-DD, Eastern), or null when no resume date is set. */
  through: string | null;
  behavior: string;
};

export type RentPauses = ReadonlyMap<string, RentPause>;

/** YYYY-MM-DD in Eastern time for a Unix timestamp in seconds. */
export function easternDateOfUnix(seconds: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(seconds * 1000));
}

const PAUSING = new Set(["void", "mark_uncollectible"]);

/** The rent pause a subscription is under on `today`, or null. */
export function rentPauseFromSubscription(
  sub: { status?: string | null; pause_collection?: { behavior?: string | null; resumes_at?: number | null } | null } | null | undefined,
  today: string,
): RentPause | null {
  const pc = sub?.pause_collection;
  if (!pc || !sub || sub.status === "canceled") return null;
  const behavior = String(pc.behavior ?? "");
  if (!PAUSING.has(behavior)) return null;
  const resumes = Number(pc.resumes_at ?? 0);
  if (!resumes) return { through: null, behavior };
  const through = addDaysISO(easternDateOfUnix(resumes), -1);
  return through < today ? null : { through, behavior };
}

/** Is rent due on `date` (today or later) inside this rental's pause? */
export function isRentPaused(pauses: RentPauses | null | undefined, rentalId: string, date: string, today: string): boolean {
  const p = pauses?.get(rentalId);
  if (!p || date < today) return false;
  return !p.through || date <= p.through;
}
