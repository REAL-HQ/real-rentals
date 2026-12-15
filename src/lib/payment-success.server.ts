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
import { easternDayOf, vehicleFromLineDescription, weekdayOf, type NextPayment, type PaymentSuccessView } from "@/lib/payment-success";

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function findRental(admin: Admin, session: any): Promise<any | null> {
  const cols = "id,weekly_rate,next_payment_due,autopay_next_charge_on,status,created_at";
  const meta = {
    ...(session?.subscription && typeof session.subscription === "object" ? session.subscription.metadata : {}),
    ...(session?.metadata ?? {}),
  };
  const rentalId = str(meta.rental_id) ?? str(meta.rentalId);
  if (rentalId && UUID_RE.test(rentalId)) {
    const { data } = await admin.from("rentals").select(cols).eq("id", rentalId).maybeSingle();
    if (data) return data;
  }
  const subId =
    typeof session?.subscription === "string" ? session.subscription : str(session?.subscription?.id);
  if (subId) {
    const { data } = await admin.from("rentals").select(cols).eq("stripe_subscription_id", subId).limit(2);
    const rows = (data ?? []) as any[];
    if (rows.length === 1) return rows[0];
  }
  const customer = typeof session?.customer === "string" ? session.customer : str(session?.customer?.id);
  if (customer) {
    const { data } = await admin
      .from("rentals")
      .select(cols)
      .eq("stripe_customer_id", customer)
      .in("status", ["reserved", "active", "pending"])
      .order("created_at", { ascending: false })
      .limit(2);
    const rows = (data ?? []) as any[];
    if (rows.length === 1) return rows[0];
  }
  return null;
}

/**
 * Next Payment for the renter. Read-only.
 *  1. The Checkout's Stripe subscription (pickup balance sessions are
 *     subscription mode): next date = the item's current period end, amount =
 *     the recurring price(s). A discount still on the subscription after this
 *     payment makes the amount uncertain, so the amount is not shown then.
 *  2. The rental row: weekly_rate with next_payment_due (or
 *     autopay_next_charge_on), only when that day is after the payment day.
 *  3. Weekday only, from the subscription anchor or the rental start date.
 *  4. Unknown: the page says we will text a reminder.
 */
async function nextPaymentFor(admin: Admin, stripe: StripeLike, session: any): Promise<NextPayment> {
  const paidDay = easternDayOf(session?.created);
  let sub: any = session?.subscription && typeof session.subscription === "object" ? session.subscription : null;
  const subId = typeof session?.subscription === "string" ? session.subscription : str(sub?.id);
  if (!sub && subId) {
    try {
      sub = await stripe.subscriptions.retrieve(subId);
    } catch {
      sub = null;
    }
  }
  let rental: any = null;
  try {
    rental = await findRental(admin, session);
  } catch {
    rental = null;
  }

  const items: any[] = Array.isArray(sub?.items?.data) ? sub.items.data : [];
  const weeklySub =
    items.length > 0 &&
    items.every((i) => i?.price?.recurring?.interval === "week" && Number(i?.price?.recurring?.interval_count ?? 1) === 1);
  const live = sub && ["active", "trialing", "past_due"].includes(String(sub.status)) && !sub.cancel_at_period_end && !sub.pause_collection;

  if (live && weeklySub) {
    const endSec = Math.max(
      ...items.map((i) => Number(i?.current_period_end ?? 0)),
      Number(sub?.current_period_end ?? 0),
    );
    let dueDay = easternDayOf(endSec);
    if (Number(sub?.trial_end) > 0) dueDay = easternDayOf(sub.trial_end);
    const discounts = [
      ...(Array.isArray(sub?.discounts) ? sub.discounts : []),
      ...(sub?.discount ? [sub.discount] : []),
    ];
    const cents = items.reduce((n, i) => n + Number(i?.price?.unit_amount ?? 0) * Number(i?.quantity ?? 1), 0);
    if (dueDay && (!paidDay || dueDay > paidDay)) {
      if (discounts.length === 0 && cents > 0) return { kind: "dated", amount: Math.round(cents) / 100, dueDate: dueDay };
      const wd = weekdayOf(dueDay);
      if (wd) return { kind: "weekly", weekday: wd };
    }
  }

  if (rental) {
    const rate = Number(rental.weekly_rate);
    const due = [rental.next_payment_due, rental.autopay_next_charge_on]
      .map((d) => (typeof d === "string" ? d.slice(0, 10) : null))
      .find((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d) && (!paidDay || d > paidDay));
    if (due && Number.isFinite(rate) && rate > 0 && !sub) return { kind: "dated", amount: Math.round(rate * 100) / 100, dueDate: due };
    if (due) {
      const wd = weekdayOf(due);
      if (wd) return { kind: "weekly", weekday: wd };
    }
  }

  const anchorDay = easternDayOf(sub?.billing_cycle_anchor) ?? (typeof rental?.start_date === "string" ? rental.start_date.slice(0, 10) : null);
  if (!sub || weeklySub) {
    const wd = weekdayOf(anchorDay);
    if (wd) return { kind: "weekly", weekday: wd };
  }
  return { kind: "unknown" };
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
    nextPayment: await nextPaymentFor(admin, stripe, session),
  };
}

export { fmtPaidDate };
