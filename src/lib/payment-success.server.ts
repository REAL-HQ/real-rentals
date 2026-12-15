/**
 * Pickup payment confirmation page, server half. See payment-success.ts.
 *
 * lookupPaymentSuccess(admin, sessionId)
 *   Stripe is the source for the payment (the webhook can lag a few seconds
 *   behind the redirect). The session must be complete and paid, and it must
 *   not be a Reservation Fee Checkout (that one has its own page). The car is
 *   found from metadata.rental_id, else metadata.plate, else the
 *   "(year make model)" part of the line item description. Read-only.
 */
import { isCheckoutSessionId, fmtPaidDate } from "@/lib/payment-received";
import { vehicleFromLineDescription, type PaymentSuccessView } from "@/lib/payment-success";

type Admin = any;
type StripeLike = any;

export type PaymentSuccessDeps = { stripe?: StripeLike | null };

async function stripeFor(deps: PaymentSuccessDeps): Promise<StripeLike | null> {
  if (deps.stripe !== undefined) return deps.stripe;
  const { stripeClient } = await import("@/lib/reservation-fee-core.server");
  return stripeClient({});
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function carName(
  v: { year?: unknown; make?: unknown; model?: unknown } | null | undefined,
): string | null {
  if (!v) return null;
  const name = [v.year, v.make, v.model]
    .map((x) => (x == null ? "" : String(x).trim()))
    .filter(Boolean)
    .join(" ");
  return name || null;
}

async function vehicleFor(
  admin: Admin,
  session: any,
  descriptions: string[],
): Promise<string | null> {
  const meta = {
    ...(session?.subscription && typeof session.subscription === "object"
      ? session.subscription.metadata
      : {}),
    ...(session?.metadata ?? {}),
  };
  try {
    const rentalId = str(meta.rental_id) ?? str(meta.rentalId);
    if (rentalId && /^[0-9a-f-]{36}$/i.test(rentalId)) {
      const { data } = await admin
        .from("rentals")
        .select("vehicle_id")
        .eq("id", rentalId)
        .maybeSingle();
      if (data?.vehicle_id) {
        const v = await admin
          .from("vehicles")
          .select("year,make,model")
          .eq("id", data.vehicle_id)
          .maybeSingle();
        const name = carName(v?.data);
        if (name) return name;
      }
    }
    const plate = str(meta.plate);
    if (plate) {
      const v = await admin
        .from("vehicles")
        .select("year,make,model")
        .ilike("license_plate", plate)
        .limit(2);
      const rows = (v?.data ?? []) as any[];
      if (rows.length === 1) {
        const name = carName(rows[0]);
        if (name) return name;
      }
    }
    // Subscription sessions: the car is on the rental or application by Stripe customer.
    const customer =
      typeof session?.customer === "string" ? session.customer : str(session?.customer?.id);
    if (customer && session?.mode === "subscription") {
      const { data } = await admin
        .from("rentals")
        .select("vehicle_id,status,created_at")
        .eq("stripe_customer_id", customer)
        .in("status", ["reserved", "active", "pending"])
        .order("created_at", { ascending: false })
        .limit(2);
      const rows = (data ?? []) as any[];
      if (rows.length === 1 && rows[0].vehicle_id) {
        const v = await admin
          .from("vehicles")
          .select("year,make,model")
          .eq("id", rows[0].vehicle_id)
          .maybeSingle();
        const name = carName(v?.data);
        if (name) return name;
      }
    }
  } catch {
    // Fall through to the line item description.
  }
  for (const d of descriptions) {
    const name = vehicleFromLineDescription(d);
    if (name) return name;
  }
  return null;
}

export async function lookupPaymentSuccess(
  admin: Admin,
  sessionId: string,
  deps: PaymentSuccessDeps = {},
): Promise<PaymentSuccessView> {
  if (!isCheckoutSessionId(sessionId)) return { ok: false, reason: "not_found" };
  const stripe = await stripeFor(deps);
  if (!stripe) return { ok: false, reason: "unavailable" };
  let session: any;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["line_items", "subscription"],
    });
  } catch (e: any) {
    return {
      ok: false,
      reason: e?.statusCode === 404 || e?.code === "resource_missing" ? "not_found" : "unavailable",
    };
  }
  if (!session) return { ok: false, reason: "not_found" };
  const reason = session?.metadata?.reason;
  if (String(reason ?? "").toLowerCase() === "reservation_fee")
    return { ok: false, reason: "not_found" };
  if (
    session.status !== "complete" ||
    (session.payment_status !== "paid" && session.payment_status !== "no_payment_required")
  )
    return { ok: false, reason: "not_paid" };
  const amountCents = Number(session.amount_total);
  if (!Number.isFinite(amountCents) || amountCents <= 0) return { ok: false, reason: "not_paid" };

  let items: any[] = Array.isArray(session?.line_items?.data) ? session.line_items.data : [];
  if (!items.length) {
    try {
      const li = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 10 });
      items = li?.data ?? [];
    } catch {
      items = [];
    }
  }
  const vehicle = await vehicleFor(
    admin,
    session,
    items.map((i) => String(i?.description ?? "")),
  );
  const paidSec = Number(session?.created);
  return {
    ok: true,
    amount: Math.round(amountCents) / 100,
    paidAt: Number.isFinite(paidSec) && paidSec > 0 ? new Date(paidSec * 1000).toISOString() : null,
    vehicle,
  };
}

export { fmtPaidDate };
