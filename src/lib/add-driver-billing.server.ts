/**
 * Add Driver weekly billing. Server only. Rules and copy: add-driver-billing.ts;
 * the whole flow: docs/add-driver-requests.md.
 *
 * Approving a request (approveAddDriverRequest) does, with no staff step:
 *   1. copies the driver into rental_additional_drivers (blacklist and age
 *      guards run there; a refusal stops the approval),
 *   2. adds one $100/Week line to the rental's weekly Stripe subscription with
 *      proration off, tagged rental_id, lead_id, reason=add_driver, for_date,
 *      renter and plate,
 *   3. waits (Scheduled) when the next renewal falls inside the prepaid first
 *      week, and lets the first invoice paid after the approval add the line.
 *
 * Money safety: Stripe is only asked to add or delete a subscription item, never
 * to charge a card. The line is found again by its add_driver_request_id tag, so
 * a repeat press, a retry or a replayed webhook never adds a second line. A
 * rental that already includes the driver's fee in its weekly rate is refused.
 * No text or email is sent to anyone. Signed agreements are not touched.
 */
import {
  ADD_DRIVER_LINE_NAME,
  decideBillingStart,
  isAddDriverBillingStatus,
  prepaidThrough,
  prorationCents,
  prorationGapDays,
  ADD_DRIVER_PRORATION_REASON,
  type AddDriverBillingStatus,
  type BillingOutcome,
} from "@/lib/add-driver-billing";

type Admin = any;
type StaffActor = { userId: string; email?: string | null } | null;

type StripeLike = {
  subscriptions: {
    retrieve: (id: string) => Promise<any>;
    update: (id: string, body: any, opts?: any) => Promise<any>;
  };
  subscriptionItems: { del: (id: string, body?: any) => Promise<any> };
  invoiceItems: {
    list: (params: any) => Promise<any>;
    create: (body: any, opts?: any) => Promise<any>;
    del: (id: string) => Promise<any>;
  };
  products: {
    retrieve: (id: string) => Promise<any>;
    create: (body: any) => Promise<any>;
    update: (id: string, body: any) => Promise<any>;
  };
};

export type AddDriverBillingDeps = {
  stripe?: StripeLike | null;
  env?: "live" | "sandbox";
  now?: () => number;
  audit?: (
    actor: StaffActor,
    e: { action: string; summary: string; entityId: string; metadata?: Record<string, unknown> },
  ) => Promise<void>;
};

export class AddDriverBillingError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "AddDriverBillingError";
  }
}

const REQ_COLS =
  "id,application_id,rental_id,status,full_name,email,phone,dob,license_number,license_state,license_expiration,relationship,fee_cents,paid_at,decided_at,roster_driver_id,billing_status,billing_start_at,billed_at,billing_note";
const ROSTER_COLS =
  "id,rental_id,application_id,name,screening_status,approved_at,removed_at,stripe_subscription_item_id";

const SETUP_NOTE = "Billing setup is not finished on this database. Nothing was billed.";

export function billingSetupMissing(err: unknown): boolean {
  const m = String((err as any)?.message ?? err ?? "");
  return (
    /billing_status|roster_driver_id|billing_start_at|billed_at|billing_note|rental_additional_drivers/.test(m) &&
    /does not exist|schema cache|could not find/i.test(m)
  );
}

async function audit(
  deps: AddDriverBillingDeps,
  actor: StaffActor,
  e: { action: string; summary: string; entityId: string; metadata?: Record<string, unknown> },
) {
  try {
    if (deps.audit) return await deps.audit(actor, e);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor as any, {
      action: e.action,
      summary: e.summary,
      entityType: "additional_driver_request",
      entityId: e.entityId,
      metadata: e.metadata,
    });
  } catch {
    // An audit write never blocks billing.
  }
}

async function stripeFor(deps: AddDriverBillingDeps): Promise<StripeLike | null> {
  if (deps.stripe !== undefined) return deps.stripe;
  const env =
    deps.env ?? (await import("@/lib/initial-payment.server")).checkoutStripeEnv();
  if (!env) return null;
  const { createStripeClient } = await import("@/lib/stripe.server");
  return createStripeClient(env) as unknown as StripeLike;
}

function easternDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

async function loadRequest(admin: Admin, id: string) {
  const { data, error } = await admin.from("additional_driver_requests").select(REQ_COLS).eq("id", id).maybeSingle();
  if (error) {
    if (billingSetupMissing(error)) throw new AddDriverBillingError(SETUP_NOTE, "setup");
    throw new AddDriverBillingError("Could not load this request.", "load");
  }
  if (!data) throw new AddDriverBillingError("Request not found.", "not_found");
  return data as Record<string, any>;
}

async function saveBilling(
  admin: Admin,
  id: string,
  patch: {
    billing_status: AddDriverBillingStatus;
    billing_start_at?: string | null;
    billed_at?: string | null;
    billing_note?: string | null;
    roster_driver_id?: string | null;
  },
) {
  const { error } = await admin.from("additional_driver_requests").update(patch).eq("id", id);
  if (error) throw new AddDriverBillingError("Could not save the billing result.", "save");
}

function outcome(
  status: AddDriverBillingStatus,
  req: Record<string, any>,
  extra: { firstChargeMs?: number | null; note?: string | null; prorationCents?: number; prorationDays?: number } = {},
): BillingOutcome {
  return {
    status,
    cents: Number(req.fee_cents ?? 10000),
    firstChargeMs: extra.firstChargeMs ?? null,
    note: extra.note ?? null,
    ...(extra.prorationCents ? { prorationCents: extra.prorationCents, prorationDays: extra.prorationDays } : {}),
  };
}

// ---- Roster -------------------------------------------------------------------

/**
 * The rental_additional_drivers row for this request. Creates it as pending
 * (the blacklist and under-23 guards run on insert) or reuses a live row for the
 * same person on the same application. Returns null when billing setup is missing.
 */
export async function ensureRosterDriver(
  admin: Admin,
  req: Record<string, any>,
): Promise<string | null> {
  if (req.roster_driver_id) {
    const { data } = await admin
      .from("rental_additional_drivers")
      .select(ROSTER_COLS)
      .eq("id", req.roster_driver_id)
      .maybeSingle();
    if (data && !data.removed_at) return String(data.id);
  }
  const email = String(req.email ?? "").trim().toLowerCase();
  const license = String(req.license_number ?? "").trim();
  const existing = await admin
    .from("rental_additional_drivers")
    .select("id,email,license_number,removed_at")
    .eq("application_id", req.application_id)
    .is("removed_at", null);
  if (existing.error) {
    if (billingSetupMissing(existing.error)) return null;
    throw new AddDriverBillingError("Could not check the driver list.", "roster");
  }
  const dupe = ((existing.data ?? []) as any[]).find(
    (r) =>
      (email && String(r.email ?? "").trim().toLowerCase() === email) ||
      (license && String(r.license_number ?? "").trim() === license),
  );
  let rosterId: string;
  if (dupe) {
    rosterId = String(dupe.id);
  } else {
    const ins = await admin
      .from("rental_additional_drivers")
      .insert({
        application_id: req.application_id,
        rental_id: req.rental_id ?? null,
        name: String(req.full_name ?? "").trim(),
        email,
        phone: String(req.phone ?? "").trim(),
        dob: req.dob,
        license_number: license,
        license_state: String(req.license_state ?? "").trim().toUpperCase(),
        license_expiration: req.license_expiration,
        license_photo_path: null,
        relationship: String(req.relationship ?? "").trim(),
        sms_consent: false,
        screening_status: "pending",
      })
      .select("id")
      .single();
    if (ins.error || !ins.data) {
      const { additionalDriverDbMessage } = await import("@/lib/additional-drivers.server");
      const known = additionalDriverDbMessage(ins.error?.message);
      if (known?.includes("not enabled")) return null;
      throw new AddDriverBillingError(known ?? "Could not add this driver to the rental.", "roster");
    }
    rosterId = String(ins.data.id);
  }
  const { error } = await admin
    .from("additional_driver_requests")
    .update({ roster_driver_id: rosterId })
    .eq("id", req.id);
  if (error) {
    if (billingSetupMissing(error)) return null;
    throw new AddDriverBillingError("Could not link the driver to this request.", "roster");
  }
  return rosterId;
}

/** Step before the request moves to Approved: the driver must clear the roster guards. */
export async function prepareRosterForApproval(admin: Admin, id: string): Promise<void> {
  let req: Record<string, any>;
  try {
    req = await loadRequest(admin, id);
  } catch (e) {
    if (e instanceof AddDriverBillingError && e.code === "setup") return;
    throw e;
  }
  await ensureRosterDriver(admin, req);
}

async function approveRoster(admin: Admin, rosterId: string, rentalId: string, atIso: string) {
  await admin
    .from("rental_additional_drivers")
    .update({ screening_status: "approved", approved_at: atIso })
    .eq("id", rosterId)
    .is("removed_at", null)
    .neq("screening_status", "approved");
  await admin
    .from("rental_additional_drivers")
    .update({ rental_id: rentalId })
    .eq("id", rosterId)
    .is("rental_id", null);
}

// ---- Billing ------------------------------------------------------------------

function subscriptionRenewalMs(sub: any): number | null {
  const items: any[] = sub?.items?.data ?? [];
  const ends = items.map((i) => Number(i?.current_period_end)).filter((n) => Number.isFinite(n) && n > 0);
  const end = ends.length ? Math.min(...ends) : Number(sub?.current_period_end);
  return Number.isFinite(end) && end > 0 ? end * 1000 : null;
}

function activeItems(sub: any): any[] {
  return ((sub?.items?.data ?? []) as any[]).filter((i) => i && !i.deleted);
}


// ---- Proration of the gap days ----------------------------------------------------

type Proration = { cents: number; days: number; created: boolean };

function prorationNote(p: Proration | null): string | null {
  if (!p || !p.cents) return null;
  return `Prorated $${(p.cents / 100).toFixed(2)} for ${p.days} ${p.days === 1 ? "day" : "days"}.`;
}

function customerOfSubscription(sub: any): string | null {
  const c = sub?.customer;
  return typeof c === "string" ? c : c?.id ? String(c.id) : null;
}

async function findProrationItem(stripe: StripeLike, customerId: string, requestId: string): Promise<any | null> {
  const list = await stripe.invoiceItems.list({ customer: customerId, limit: 100 });
  return (
    ((list?.data ?? []) as any[]).find(
      (i) => !i?.deleted && i?.metadata?.reason === ADD_DRIVER_PRORATION_REASON && String(i?.metadata?.add_driver_request_id ?? "") === requestId,
    ) ?? null
  );
}

/**
 * Bill the days between the end of the prepaid week and the first weekly charge, by the day
 * ($100 / 7 per day, cents rounded once on the total). One invoice item on the rental's
 * subscription, so it lands on that renewal invoice as one combined charge. Safe to repeat:
 * the item is found again by request id, and Stripe's idempotency key covers a double click.
 * Zero gap days means nothing is created. Never throws; a problem returns null and the
 * weekly line is still on.
 */
async function ensureProration(
  admin: Admin,
  stripe: StripeLike,
  input: { requestId: string; rosterId: string; rentalId: string; sub: any; subId: string; weeklyCents: number; prepaidThroughMs: number | null; firstChargeMs: number | null },
): Promise<Proration | null> {
  try {
    const customerId = customerOfSubscription(input.sub);
    if (!customerId || input.prepaidThroughMs == null || input.firstChargeMs == null) return null;
    const existing = await findProrationItem(stripe, customerId, input.requestId);
    if (existing) {
      const cents = Number(existing.amount ?? 0);
      const days = Number(existing.metadata?.proration_days ?? 0);
      return { cents, days, created: false };
    }
    const days = prorationGapDays(input.prepaidThroughMs, input.firstChargeMs);
    const cents = prorationCents(days, input.weeklyCents);
    if (!days || !cents) return null;
    const { chargeMetadataForRental } = await import("@/lib/stripe-charge-metadata.server");
    const meta = {
      ...(await chargeMetadataForRental(admin, input.rentalId, ADD_DRIVER_PRORATION_REASON, easternDate(input.firstChargeMs))),
      add_driver_request_id: input.requestId,
      additional_driver_id: input.rosterId,
      proration_days: String(days),
    };
    await stripe.invoiceItems.create(
      {
        customer: customerId,
        subscription: input.subId,
        amount: cents,
        currency: "usd",
        description: `Add Driver Proration, ${days} ${days === 1 ? "Day" : "Days"}`,
        metadata: meta,
      },
      { idempotencyKey: `add-driver-prorate:${input.requestId}` },
    );
    return { cents, days, created: true };
  } catch (e) {
    console.error("[add-driver] proration failed", e);
    return null;
  }
}

/** Stop Billing: a gap charge that is still waiting for its invoice is removed with the driver. */
async function removePendingProration(admin: Admin, stripe: StripeLike, rentalId: string | null, requestId: string): Promise<void> {
  try {
    if (!rentalId) return;
    const { data: rental } = await admin.from("rentals").select("stripe_subscription_id").eq("id", rentalId).maybeSingle();
    const subId = (rental?.stripe_subscription_id as string | null) ?? null;
    if (!subId) return;
    const customerId = customerOfSubscription(await stripe.subscriptions.retrieve(subId));
    if (!customerId) return;
    const list = await stripe.invoiceItems.list({ customer: customerId, limit: 100 });
    for (const i of (list?.data ?? []) as any[]) {
      if (i?.metadata?.reason === ADD_DRIVER_PRORATION_REASON && String(i?.metadata?.add_driver_request_id ?? "") === requestId && !i.invoice) {
        await stripe.invoiceItems.del(String(i.id));
      }
    }
  } catch (e) {
    console.error("[add-driver] pending proration cleanup failed", e);
  }
}

export const ADD_DRIVER_PRODUCT_ID = "add_driver_weekly";
async function addDriverProductId(stripe: StripeLike): Promise<string> {
  const { ensureWeeklyProduct } = await import("@/lib/stripe-weekly-product.server");
  return ensureWeeklyProduct(stripe, ADD_DRIVER_PRODUCT_ID, ADD_DRIVER_LINE_NAME, "add_driver_weekly");
}

/**
 * Add the weekly line for an approved request. Safe to repeat. Never throws for a
 * billing problem: it records Needs Retry with a plain reason and returns it.
 * opts.now forces an add even inside the prepaid week (used by the invoice hook,
 * which has already waited for the renewal).
 */
export async function billApprovedAddDriver(
  admin: Admin,
  actor: StaffActor,
  id: string,
  deps: AddDriverBillingDeps = {},
  opts: { addNow?: boolean } = {},
): Promise<BillingOutcome> {
  let req: Record<string, any>;
  try {
    req = await loadRequest(admin, id);
  } catch (e) {
    if (e instanceof AddDriverBillingError && e.code === "setup")
      return { status: "failed", cents: 10000, firstChargeMs: null, note: SETUP_NOTE };
    throw e;
  }
  if (req.status !== "approved")
    throw new AddDriverBillingError("Approve this driver before billing.", "not_approved");
  const fail = async (note: string): Promise<BillingOutcome> => {
    try {
      await saveBilling(admin, id, { billing_status: "failed", billing_note: note });
    } catch {
      // The result is still returned to the caller.
    }
    await audit(deps, actor, {
      action: "add_driver.billing_failed",
      summary: `Add Driver weekly billing needs a retry: ${note}`,
      entityId: id,
      metadata: { reason: note },
    });
    return outcome("failed", req, { note });
  };

  const rentalId = req.rental_id ? String(req.rental_id) : null;
  if (!rentalId) return fail("No Rental. Nothing Billed.");

  let rosterId: string | null;
  try {
    rosterId = await ensureRosterDriver(admin, req);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not add this driver to the rental.");
  }
  if (!rosterId) return fail(SETUP_NOTE);
  const decidedAt = String(req.decided_at ?? new Date(deps.now?.() ?? Date.now()).toISOString());
  await approveRoster(admin, rosterId, rentalId, decidedAt);

  const { data: rental } = await admin
    .from("rentals")
    .select("id,stripe_subscription_id,weekly_rate,vehicle_id,application_id,status")
    .eq("id", rentalId)
    .maybeSingle();
  const subId = (rental?.stripe_subscription_id as string | null) ?? null;
  if (!subId) return fail("No Weekly Subscription. Nothing Billed.");

  // The rental's weekly rate may already include this driver's fee.
  try {
    const { driverFeeIncludedFor } = await import("@/lib/additional-drivers.server");
    const included = await driverFeeIncludedFor(admin, {
      applicationId: (req.application_id as string | null) ?? (rental?.application_id as string | null) ?? null,
      rentalId,
      rentalWeekly: rental?.weekly_rate,
      vehicleId: (rental?.vehicle_id as string | null) ?? null,
      driverId: rosterId,
    });
    if (included) return fail("Included In Weekly Rate. Nothing Billed.");
  } catch {
    // Unreadable agreement data: the Stripe checks below still protect against a second line.
  }

  let stripe: StripeLike | null = null;
  try {
    stripe = await stripeFor(deps);
  } catch {
    stripe = null;
  }
  if (!stripe) return fail("Card Payments Are Not Available. Nothing Billed.");

  let sub: any;
  try {
    sub = await stripe.subscriptions.retrieve(subId);
  } catch {
    return fail("Stripe Could Not Be Reached. Nothing Billed.");
  }
  if (!sub || !["active", "trialing", "past_due"].includes(String(sub.status)))
    return fail("The Weekly Subscription Is Not Active. Nothing Billed.");

  // Already on the subscription (a repeat press or retry): adopt it, never add a second.
  const tagged = activeItems(sub).find((i) => String(i?.metadata?.add_driver_request_id ?? "") === id);
  if (tagged?.id) {
    await admin.from("rental_additional_drivers").update({ stripe_subscription_item_id: tagged.id }).eq("id", rosterId);
    const taggedFirst = subscriptionRenewalMs(sub);
    const taggedPro = await ensureProration(admin, stripe, {
      requestId: id, rosterId, rentalId, sub, subId,
      weeklyCents: Number(req.fee_cents ?? 10000), prepaidThroughMs: prepaidThrough(req.paid_at), firstChargeMs: taggedFirst,
    });
    await saveBilling(admin, id, {
      billing_status: "billed",
      billed_at: req.billed_at ?? new Date(deps.now?.() ?? Date.now()).toISOString(),
      billing_note: prorationNote(taggedPro) ?? req.billing_note ?? null,
    });
    return outcome("billed", req, { firstChargeMs: taggedFirst, prorationCents: taggedPro?.cents, prorationDays: taggedPro?.days });
  }

  const nowMs = deps.now?.() ?? Date.now();
  const paidThrough = prepaidThrough(req.paid_at) ?? nowMs;
  const decision = opts.addNow
    ? ({ when: "now", firstChargeMs: subscriptionRenewalMs(sub) ?? nowMs } as const)
    : decideBillingStart({ prepaidThroughMs: paidThrough, nextRenewalMs: subscriptionRenewalMs(sub) });

  if (decision.when === "scheduled") {
    await saveBilling(admin, id, {
      billing_status: "scheduled",
      billing_start_at: new Date(paidThrough).toISOString(),
      billing_note: null,
    });
    await audit(deps, actor, {
      action: "add_driver.billing_scheduled",
      summary: "Add Driver weekly billing will start after the prepaid first week.",
      entityId: id,
      metadata: { rental_id: rentalId, prepaid_through: new Date(paidThrough).toISOString() },
    });
    return outcome("scheduled", req, { firstChargeMs: decision.firstChargeMs });
  }

  const cents = Number(req.fee_cents ?? 10000);
  let meta: Record<string, string>;
  try {
    const { chargeMetadataForRental } = await import("@/lib/stripe-charge-metadata.server");
    meta = await chargeMetadataForRental(admin, rentalId, "add_driver", easternDate(decision.firstChargeMs));
  } catch {
    return fail("Charge Details Are Missing. Nothing Billed.");
  }
  meta = { ...meta, add_driver_request_id: id, additional_driver_id: rosterId };

  const before = new Set(activeItems(sub).map((i) => String(i.id)));
  let updated: any;
  try {
    const productId = await addDriverProductId(stripe);
    updated = await stripe.subscriptions.update(
      subId,
      {
        items: [
          {
            price_data: {
              currency: "usd",
              unit_amount: cents,
              recurring: { interval: "week" },
              product: productId,
            },
            quantity: 1,
            metadata: meta,
          },
        ],
        proration_behavior: "none",
      },
      { idempotencyKey: `add-driver-bill:${id}:${Math.floor(nowMs / 60000)}` },
    );
  } catch {
    return fail("Stripe Could Not Add The Line. Nothing Billed.");
  }
  const item =
    activeItems(updated).find((i) => String(i?.metadata?.add_driver_request_id ?? "") === id) ??
    activeItems(updated).find((i) => !before.has(String(i.id)));
  if (!item?.id) return fail("Stripe Did Not Confirm The Line. Check The Subscription.");
  await admin.from("rental_additional_drivers").update({ stripe_subscription_item_id: item.id }).eq("id", rosterId);
  const pro = await ensureProration(admin, stripe, {
    requestId: id, rosterId, rentalId, sub, subId,
    weeklyCents: cents, prepaidThroughMs: prepaidThrough(req.paid_at), firstChargeMs: decision.firstChargeMs,
  });
  await saveBilling(admin, id, {
    billing_status: "billed",
    billed_at: new Date(nowMs).toISOString(),
    billing_note: prorationNote(pro),
  });
  await audit(deps, actor, {
    action: "add_driver.billed",
    summary: `Added $${(cents / 100).toFixed(2)} per week to the rental's weekly subscription for an added driver.`,
    entityId: id,
    metadata: {
      rental_id: rentalId,
      subscription_item_id: String(item.id),
      line_proration: "none",
      gap_days: pro?.days ?? 0,
      gap_cents: pro?.cents ?? 0,
    },
  });
  return outcome("billed", req, { firstChargeMs: decision.firstChargeMs, prorationCents: pro?.cents, prorationDays: pro?.days });
}

/**
 * Stop the weekly $100 and take the driver off the rental. Safe to repeat.
 * Deletes the Stripe line with proration off; a line Stripe no longer has counts as removed.
 */
export async function stopAddDriverBilling(
  admin: Admin,
  actor: StaffActor,
  id: string,
  deps: AddDriverBillingDeps = {},
): Promise<BillingOutcome> {
  const req = await loadRequest(admin, id);
  const rosterId = req.roster_driver_id ? String(req.roster_driver_id) : null;
  let itemId: string | null = null;
  if (rosterId) {
    const { data } = await admin
      .from("rental_additional_drivers")
      .select(ROSTER_COLS)
      .eq("id", rosterId)
      .maybeSingle();
    itemId = (data?.stripe_subscription_item_id as string | null) ?? null;
  }
  if (itemId) {
    const stripe = await stripeFor(deps);
    if (!stripe) throw new AddDriverBillingError("Card payments aren't available right now. Nothing changed.", "no_stripe");
    try {
      await stripe.subscriptionItems.del(itemId, { proration_behavior: "none" });
    } catch (e: any) {
      const missing = e?.code === "resource_missing" || /No such subscription_?item/i.test(String(e?.message ?? ""));
      if (!missing)
        throw new AddDriverBillingError("Stripe could not remove the weekly line. Nothing changed.", "stripe");
    }
  }
  if (itemId || req.billing_status === "billed") {
    const stripe = await stripeFor(deps).catch(() => null);
    if (stripe) await removePendingProration(admin, stripe, req.rental_id ? String(req.rental_id) : null, id);
  }
  const at = new Date(deps.now?.() ?? Date.now()).toISOString();
  if (rosterId) {
    await admin
      .from("rental_additional_drivers")
      .update({ stripe_subscription_item_id: null, removed_at: at, screening_status: "removed" })
      .eq("id", rosterId)
      .is("removed_at", null);
  }
  await saveBilling(admin, id, { billing_status: "stopped", billing_note: null });
  await audit(deps, actor, {
    action: "add_driver.billing_stopped",
    summary: "Stopped the weekly $100 for an added driver and removed them from the rental.",
    entityId: id,
    metadata: { had_stripe_line: !!itemId },
  });
  return outcome("stopped", req);
}

function invoiceSubscriptionId(invoice: any): string | null {
  const raw =
    typeof invoice?.subscription === "string"
      ? invoice.subscription
      : (invoice?.subscription?.id ?? invoice?.parent?.subscription_details?.subscription);
  return raw ? String(raw) : null;
}

/**
 * Payments webhook hook, after a rent invoice is recorded as paid. Adds the weekly
 * line for any Scheduled request on that subscription whose approval came before the
 * invoice was created, so the first $100 bills on the next renewal. Never throws.
 */
export async function settleScheduledAddDriverBilling(
  admin: Admin,
  invoice: any,
  deps: AddDriverBillingDeps = {},
): Promise<{ settled: string[] }> {
  const settled: string[] = [];
  try {
    const subId = invoiceSubscriptionId(invoice);
    const createdMs = Number(invoice?.created) * 1000;
    if (!subId || !Number.isFinite(createdMs)) return { settled };
    const { data: rentals } = await admin.from("rentals").select("id").eq("stripe_subscription_id", subId).limit(5);
    const rentalIds = ((rentals ?? []) as any[]).map((r) => String(r.id));
    if (!rentalIds.length) return { settled };
    const { data: due, error } = await admin
      .from("additional_driver_requests")
      .select("id,decided_at,billing_status,rental_id")
      .in("rental_id", rentalIds)
      .eq("billing_status", "scheduled");
    if (error) return { settled };
    for (const r of (due ?? []) as any[]) {
      const decided = Date.parse(String(r.decided_at ?? ""));
      if (!Number.isFinite(decided) || createdMs < decided) continue;
      const out = await billApprovedAddDriver(admin, null, String(r.id), deps, { addNow: true });
      if (out.status === "billed") settled.push(String(r.id));
    }
  } catch (e) {
    console.error("[add-driver] scheduled billing failed", e);
  }
  return { settled };
}

export type AddDriverBillingView = {
  status: AddDriverBillingStatus;
  note: string | null;
  startAt: string | null;
  billedAt: string | null;
  rosterDriverId: string | null;
};

/** Billing state for staff lists. Reconciles a driver removed from the roster elsewhere. */
export async function billingViews(admin: Admin, requestIds: string[]): Promise<Map<string, AddDriverBillingView>> {
  const out = new Map<string, AddDriverBillingView>();
  if (!requestIds.length) return out;
  const { data, error } = await admin
    .from("additional_driver_requests")
    .select("id,billing_status,billing_note,billing_start_at,billed_at,roster_driver_id")
    .in("id", requestIds);
  if (error) return out;
  const rows = (data ?? []) as any[];
  const rosterIds = rows.map((r) => r.roster_driver_id).filter(Boolean);
  const removed = new Set<string>();
  if (rosterIds.length) {
    const roster = await admin.from("rental_additional_drivers").select("id,removed_at").in("id", rosterIds);
    for (const r of (roster.data ?? []) as any[]) if (r.removed_at) removed.add(String(r.id));
  }
  for (const r of rows) {
    let status: AddDriverBillingStatus = isAddDriverBillingStatus(r.billing_status) ? r.billing_status : "none";
    if (status === "billed" && r.roster_driver_id && removed.has(String(r.roster_driver_id))) status = "stopped";
    out.set(String(r.id), {
      status,
      note: r.billing_note ?? null,
      startAt: r.billing_start_at ?? null,
      billedAt: r.billed_at ?? null,
      rosterDriverId: r.roster_driver_id ?? null,
    });
  }
  return out;
}
