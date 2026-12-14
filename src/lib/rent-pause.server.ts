/**
 * Reads the Stripe pause on each active rental's weekly subscription (read
 * only, one retrieve per subscription). A failed read leaves that rental with
 * no pause, so the projections fall back to counting every scheduled week, the
 * same as before pauses were read.
 */
import { rentPauseFromSubscription, type RentPause } from "@/lib/rent-pause";

export async function loadRentPauses(rentalRows: readonly Record<string, unknown>[], today: string): Promise<Map<string, RentPause>> {
  const out = new Map<string, RentPause>();
  const subs: { rentalId: string; sub: string }[] = [];
  for (const r of rentalRows) {
    if (String(r.status ?? "").trim().toLowerCase() !== "active") continue;
    const sub = r.stripe_subscription_id == null ? "" : String(r.stripe_subscription_id).trim();
    if (sub.startsWith("sub_")) subs.push({ rentalId: String(r.id), sub });
  }
  if (!subs.length) return out;
  let stripe: any;
  try {
    const { createStripeClient } = await import("@/lib/stripe.server");
    const env = process.env.RENT_REMINDER_STRIPE_ENV === "sandbox" ? "sandbox" : "live";
    stripe = createStripeClient(env, { timeout: 8000 });
  } catch {
    return out;
  }
  const results = await Promise.allSettled(subs.map((s) => stripe.subscriptions.retrieve(s.sub)));
  results.forEach((res, i) => {
    if (res.status !== "fulfilled") return;
    const pause = rentPauseFromSubscription(res.value as any, today);
    if (pause) out.set(subs[i]!.rentalId, pause);
  });
  return out;
}
