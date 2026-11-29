/**
 * The light half of the Reservation Fee code: the switch, the paid-fee lookup
 * and the week-1 credit at activation. Kept apart from
 * reservation-fee.server.ts so the activation path does not pull in the
 * reservation-confirmation / FLEET webhook code. See src/lib/reservation-fee.ts.
 */
import {
  readReservationFeeSettings,
  RESERVATION_FEE_REASON,
  RESERVATION_FEE_SETTINGS_KEY,
  type ReservationFeeSettings,
} from "@/lib/reservation-fee";

type Admin = any;
type StripeLike = any;

export type ReservationFeeCoreDeps = {
  settings?: ReservationFeeSettings;
  stripe?: StripeLike | null;
  audit?: (e: { action: string; summary: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }) => Promise<void>;
};

export async function loadReservationFeeSettings(admin: Admin): Promise<ReservationFeeSettings> {
  const r = await admin.from("app_settings").select("value").eq("key", RESERVATION_FEE_SETTINGS_KEY).maybeSingle();
  return readReservationFeeSettings(r?.error ? null : r?.data?.value);
}

export async function stripeClient(deps: ReservationFeeCoreDeps): Promise<StripeLike | null> {
  if (deps.stripe !== undefined) return deps.stripe;
  const { checkoutStripeEnv } = await import("@/lib/initial-payment.server");
  const env = checkoutStripeEnv();
  if (!env) return null;
  const { createStripeClient } = await import("@/lib/stripe.server");
  return createStripeClient(env);
}

const audit = (deps: ReservationFeeCoreDeps) => deps.audit ?? (async (e: any) => (await import("@/lib/audit.server")).logAudit(null, e));

/** Marks a week 1 credit counted in the app only, with no Stripe customer balance behind it. */
export const WEEK1_APP_CREDIT = "week1_credit_app";

/** The paid (or applied) Reservation Fee row for an application, if any. */
export async function paidReservationFee(admin: Admin, applicationId: string, opts: { includeCredited?: boolean } = {}): Promise<{ id: string; amount: number; rental_id: string | null; notes: string } | null> {
  const r = await admin.from("payments").select("id,amount,status,rental_id,notes,reason").eq("driver_id", applicationId).eq("reason", RESERVATION_FEE_REASON).eq("status", "paid").limit(5);
  // A fee kept for a missed pickup (late-pickup.server.ts) never holds another car or credits a week.
  // One already credited to a week holds nothing new either.
  const row = ((r?.data ?? []) as any[]).find((p) => !/\bkept:/.test(String(p.notes ?? "")) && (opts.includeCredited || !/credited_week1/.test(String(p.notes ?? ""))));
  return row ? { id: row.id, amount: Number(row.amount), rental_id: row.rental_id ?? null, notes: String(row.notes ?? "") } : null;
}

/**
 * Week 1 credit at activation: a paid Reservation Fee counts toward week 1
 * exactly once, in the app. The fee row is marked credited_week1:<rental> and
 * week1_credit_app:<rental>, and the rent recorder (one-off-payment.server.ts)
 * counts it toward week 1 for every renter, manual or autopay. No Stripe
 * customer balance is created, so the $50 can never sit as a leftover Stripe
 * credit that comes off a later weekly autopay charge (Dolmar, Nov 28 2026).
 * Switch off, no paid fee, already credited: nothing.
 */
export async function applyReservationFeeCredit(admin: Admin, rentalId: string, deps: ReservationFeeCoreDeps = {}): Promise<{ status: "off" | "none" | "already" | "credited" | "no_customer" | "failed"; amount?: number }> {
  try {
    const settings = deps.settings ?? (await loadReservationFeeSettings(admin));
    if (!settings.enabled) return { status: "off" };
    const { data: rental } = await admin.from("rentals").select("id,application_id,stripe_customer_id,status").eq("id", rentalId).maybeSingle();
    if (!rental?.application_id) return { status: "none" };
    const fee = await paidReservationFee(admin, rental.application_id, { includeCredited: true });
    if (!fee) return { status: "none" };
    if (/credited_week1/.test(fee.notes)) return { status: "already" };
    await admin.from("payments").update({ rental_id: rentalId, notes: `${fee.notes} credited_week1:${rentalId} ${WEEK1_APP_CREDIT}:${rentalId}` }).eq("id", fee.id);
    await (await import("@/lib/rental-hold.server")).markCreditUsedByWeek1(admin, fee.id, rentalId);
    await audit(deps)({ action: "payment.reservation_fee_credited", summary: `Reservation Fee $${fee.amount.toFixed(2)} credited to week 1`, entityType: "rental", entityId: rentalId, metadata: { payment_id: fee.id, automatic: true, applied_in: "app", stripe_balance: false } }).catch(() => {});
    return { status: "credited", amount: fee.amount };
  } catch (e) {
    console.error("[reservation-fee] week-1 credit failed", e);
    return { status: "failed" };
  }
}
