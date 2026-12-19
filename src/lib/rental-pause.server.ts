/**
 * Pause / Arrangement server helper. One call updates:
 *   1. Stripe subscription pause_collection until the resume date
 *   2. rentals pause columns and next_payment_due
 *   3. reminder / late-fee suppression (via the rental pause columns)
 *
 * Resume clears all three. Auto-resume runs when today reaches the resume date.
 * Injected admin + stripe so tests never touch live data.
 */
import { etToday } from "@/lib/money-rules";
import {
  PAUSE_COLUMNS,
  isoDay,
  pauseBlockers,
  pauseFromRental,
  stripePauseParams,
  type RentalPauseState,
} from "@/lib/rental-pause";

type Admin = any;
type StripeLike = {
  subscriptions: {
    update: (id: string, params: Record<string, unknown>) => Promise<unknown>;
    retrieve?: (id: string) => Promise<unknown>;
  };
};

export type PauseResult =
  | { ok: true; paused: boolean; resumeOn: string | null; nextPaymentDue: string | null; stripe: "paused" | "resumed" | "none" }
  | { ok: false; error: string };

function missingColumn(err: { message?: string; code?: string } | null | undefined): boolean {
  const m = String(err?.message ?? "");
  return err?.code === "42703" || /pause_resume_on|column .* does not exist/i.test(m);
}

async function loadRental(admin: Admin, rentalId: string) {
  const res = await admin.from("rentals").select(PAUSE_COLUMNS).eq("id", rentalId).maybeSingle();
  if (res?.error) {
    if (missingColumn(res.error)) return { error: "Pause / Arrangement is not turned on yet. Apply the Phase 2 migration, then try again." };
    return { error: res.error.message };
  }
  if (!res?.data) return { error: "Rental not found." };
  return { rental: res.data as Record<string, unknown> };
}

async function pauseStripe(stripe: StripeLike | null | undefined, subId: string | null, resumeOn: string): Promise<"paused" | "none" | { error: string }> {
  if (!subId || !subId.startsWith("sub_")) return "none";
  if (!stripe) return { error: "Stripe is not available, so the subscription was not paused. Nothing was changed." };
  try {
    await stripe.subscriptions.update(subId, stripePauseParams(resumeOn));
    return "paused";
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not pause the Stripe subscription." };
  }
}

async function resumeStripe(stripe: StripeLike | null | undefined, subId: string | null): Promise<"resumed" | "none" | { error: string }> {
  if (!subId || !subId.startsWith("sub_")) return "none";
  if (!stripe) return { error: "Stripe is not available, so the subscription was not resumed. Nothing was changed." };
  try {
    await stripe.subscriptions.update(subId, { pause_collection: null });
    return "resumed";
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not resume the Stripe subscription." };
  }
}

export async function pauseRentalArrangement(
  admin: Admin,
  stripe: StripeLike | null | undefined,
  input: { rentalId: string; resumeOn: string; reason?: string | null; notes?: string | null; today?: string },
): Promise<PauseResult> {
  const today = input.today ?? etToday();
  const loaded = await loadRental(admin, input.rentalId);
  if ("error" in loaded && loaded.error) return { ok: false, error: loaded.error };
  const rental = loaded.rental!;
  const blockers = pauseBlockers({ resumeOn: input.resumeOn, today, status: rental.status });
  if (blockers.length) return { ok: false, error: blockers.join(" ") };

  const resumeOn = isoDay(input.resumeOn)!;
  const subId = rental.stripe_subscription_id == null ? null : String(rental.stripe_subscription_id);
  const stripeOut = await pauseStripe(stripe, subId, resumeOn);
  if (typeof stripeOut === "object") return { ok: false, error: stripeOut.error };

  const dueBefore = isoDay(rental.next_payment_due_before_pause) ?? isoDay(rental.next_payment_due);
  const patch = {
    pause_resume_on: resumeOn,
    pause_started_on: isoDay(rental.pause_started_on) ?? today,
    pause_reason: (input.reason ?? "").trim().slice(0, 200) || null,
    pause_notes: (input.notes ?? "").trim().slice(0, 1000) || null,
    next_payment_due_before_pause: dueBefore,
    next_payment_due: resumeOn,
  };
  const up = await admin.from("rentals").update(patch).eq("id", input.rentalId);
  if (up?.error) {
    if (stripeOut === "paused") await resumeStripe(stripe, subId);
    return { ok: false, error: missingColumn(up.error) ? "Pause / Arrangement is not turned on yet. Apply the Phase 2 migration, then try again." : up.error.message };
  }
  return { ok: true, paused: true, resumeOn, nextPaymentDue: resumeOn, stripe: stripeOut };
}

export async function resumeRentalArrangement(
  admin: Admin,
  stripe: StripeLike | null | undefined,
  input: { rentalId: string; today?: string },
): Promise<PauseResult> {
  const today = input.today ?? etToday();
  const loaded = await loadRental(admin, input.rentalId);
  if ("error" in loaded && loaded.error) return { ok: false, error: loaded.error };
  const rental = loaded.rental!;
  const current = pauseFromRental(rental, today);
  const resumeOn = isoDay(rental.pause_resume_on);
  if (!resumeOn && !current) return { ok: true, paused: false, resumeOn: null, nextPaymentDue: isoDay(rental.next_payment_due), stripe: "none" };

  const subId = rental.stripe_subscription_id == null ? null : String(rental.stripe_subscription_id);
  const stripeOut = await resumeStripe(stripe, subId);
  if (typeof stripeOut === "object") return { ok: false, error: stripeOut.error };

  const restored = isoDay(rental.next_payment_due_before_pause) ?? isoDay(rental.next_payment_due);
  const up = await admin.from("rentals").update({
    pause_resume_on: null,
    pause_started_on: null,
    pause_reason: null,
    pause_notes: null,
    next_payment_due_before_pause: null,
    next_payment_due: restored,
  }).eq("id", input.rentalId);
  if (up?.error) return { ok: false, error: up.error.message };
  return { ok: true, paused: false, resumeOn: null, nextPaymentDue: restored, stripe: stripeOut };
}

/** Clear pauses whose resume date is today or earlier. Safe to run from the late-fee cron. */
export async function resumeDueArrangements(
  admin: Admin,
  stripe: StripeLike | null | undefined,
  today = etToday(),
): Promise<{ resumed: number; errors: number }> {
  const out = { resumed: 0, errors: 0 };
  const res = await admin.from("rentals").select("id,pause_resume_on,status").eq("status", "active").not("pause_resume_on", "is", null).lte("pause_resume_on", today);
  if (res?.error) return out;
  for (const row of (res.data ?? []) as { id: string }[]) {
    const r = await resumeRentalArrangement(admin, stripe, { rentalId: row.id, today });
    if (r.ok) out.resumed++;
    else out.errors++;
  }
  return out;
}

export async function loadPausedRentalIds(admin: Admin, rentalIds: string[], today: string): Promise<Set<string>> {
  const out = new Set<string>();
  if (!rentalIds.length) return out;
  const res = await admin.from("rentals").select("id,pause_resume_on").in("id", rentalIds);
  if (res?.error) return out;
  for (const row of (res.data ?? []) as Record<string, unknown>[]) {
    if (pauseFromRental(row, today)) out.add(String(row.id));
  }
  return out;
}

export async function rentalPauseState(admin: Admin, rentalId: string, today = etToday()): Promise<RentalPauseState | null> {
  const loaded = await loadRental(admin, rentalId);
  if (!("rental" in loaded) || !loaded.rental) return null;
  return pauseFromRental(loaded.rental, today);
}
