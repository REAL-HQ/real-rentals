/**
 * POST /api/public/fleet/charge-card   (Bearer FLEET_API_KEY, JSON)
 *
 * FLEET charges a renter's saved card once, through the same collection core as the
 * admin "Charge Card" action (rental-payments.functions.ts chargeCardOnRental):
 * the payments row (the charge) exists first, then collectRows makes ONE off-session,
 * confirmed PaymentIntent and moves the row to paid / failed / pending.
 *
 * Safeguards:
 * - Automations switch "Card Charges (FLEET)" (fleet_card_charges), default Off: 409 switched_off.
 * - idempotency_key is required. A repeat returns the stored result and never charges again;
 *   a repeat while the first call is still running (or never finished) is refused (409 in_progress).
 * - Never retries a decline. A declined row stays owed (failed); only a new call with a NEW
 *   idempotency key tries again.
 * - Max FLEET_CHARGE_MAX_DOLLARS per call (the total billed, pass-through included).
 * - A new charge matching a row already paid on the rental in the last 7 days (same type and
 *   amount) is refused unless allow_repeat is true. An existing row must be open and its owed
 *   amount must equal `amount`.
 * - Rows on a Stripe invoice are refused (Stripe retries those itself).
 * - Tolls and tickets go through logRentalFee: Payments bills the full amount (pass-through
 *   plus our fee), toll_charges keeps the split so revenue counts only our fee.
 * - Receipts: the payments webhook sends the site's Payment Received email, which sendEmail
 *   suppresses for anyone on the DNC List. A decline sends the renter nothing (the webhook
 *   skips renter failure notices for metadata.source = fleet_charge).
 * - Every call that reaches a write is audited with actor FLEET.
 */
import { cleanText, fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, idempotencyKey, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";
import { addDays, etToday } from "@/lib/money-rules";

export const FLEET_CARD_CHARGES_KEY = "fleet_card_charges";
/** Largest total FLEET may charge in one call, in dollars. */
export const FLEET_CHARGE_MAX_DOLLARS = 1000;
export const FLEET_CHARGE_TYPES = ["rent", "late_fee", "toll", "ticket", "damage", "cleaning", "fuel", "fee", "other"] as const;
export type FleetChargeType = (typeof FLEET_CHARGE_TYPES)[number];

const FLEET_ACTOR = { email: "fleet@drivereal.com", role: "fleet" };
const CLAIM_ACTION = "fleet.charge_card.claim";
const RESULT_ACTION = "fleet.charge_card.result";
const KEY_ENTITY = "fleet_charge_key";
const ROW_TYPE: Record<string, string> = { rent: "rent", late_fee: "late_fee", damage: "damage", cleaning: "fee", fuel: "fee", fee: "fee", other: "other" };
const CLOSED = ["paid", "refunded", "void", "waived"];

export type FleetChargeDeps = FleetDeps & {
  stripe?: any;
  gate?: (admin: any, key: string) => Promise<"send" | "off" | "held">;
  dncCheck?: (admin: any, who: { applicationId?: string | null; phone?: string | null; email?: string | null }) => Promise<boolean>;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

async function defaultGate(admin: any, key: string) {
  const { loadAutomationControls, gateFor } = await import("@/lib/automation-controls.server");
  return gateFor(await loadAutomationControls(admin), key);
}

async function priorResult(admin: any, key: string): Promise<{ result?: any; claimed: boolean }> {
  const res = await admin.from("audit_log").select("id, action, metadata, created_at").eq("entity_type", KEY_ENTITY).eq("entity_id", key).limit(20);
  if (res?.error) throw new Error("Could not read earlier FLEET charges.");
  const rows = (res?.data ?? []) as any[];
  const done = rows.find((r) => r.action === RESULT_ACTION);
  if (done) return { result: done.metadata?.result ?? null, claimed: true };
  return { claimed: rows.some((r) => r.action === CLAIM_ACTION) };
}

/** Claim the key. Of two concurrent claims only the earliest row proceeds. */
async function claimKey(admin: any, key: string, request: Record<string, unknown>): Promise<boolean> {
  const ins = await admin.from("audit_log").insert({
    actor_email: FLEET_ACTOR.email, actor_role: FLEET_ACTOR.role, action: CLAIM_ACTION,
    entity_type: KEY_ENTITY, entity_id: key, summary: `FLEET card charge started (${key})`,
    metadata: { by: "FLEET", idempotency_key: key, request },
  }).select("id, created_at").single();
  if (ins?.error || !ins?.data?.id) return false;
  const all = await admin.from("audit_log").select("id, created_at").eq("entity_type", KEY_ENTITY).eq("entity_id", key).eq("action", CLAIM_ACTION).limit(20);
  const claims = ((all?.data ?? []) as any[]).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
  return claims[0]?.id === ins.data.id;
}

async function storeResult(admin: any, key: string, result: Record<string, unknown>) {
  await admin.from("audit_log").insert({
    actor_email: FLEET_ACTOR.email, actor_role: FLEET_ACTOR.role, action: RESULT_ACTION,
    entity_type: KEY_ENTITY, entity_id: key, summary: `FLEET card charge result (${key}): ${String(result.status)}`,
    metadata: { by: "FLEET", idempotency_key: key, result },
  });
}

/** The rental to charge: payment row, rental id (any status), or the one active rental of a lead / Stripe customer. */
async function resolveRental(admin: any, body: Record<string, any>): Promise<{ rentalId: string } | { status: number; error: string }> {
  if (body.rental_id) {
    if (!UUID_RE.test(String(body.rental_id))) return { status: 400, error: "rental_id must be a UUID." };
    return { rentalId: String(body.rental_id) };
  }
  let appIds: string[] = [];
  if (body.lead_id || body.application_id) {
    const id = String(body.lead_id ?? body.application_id);
    if (!UUID_RE.test(id)) return { status: 400, error: "lead_id must be a UUID." };
    appIds = [id];
  } else if (body.stripe_customer_id) {
    const cus = String(body.stripe_customer_id).trim();
    if (!/^cus_[A-Za-z0-9]+$/.test(cus)) return { status: 400, error: "stripe_customer_id must look like cus_..." };
    const byRental = await admin.from("rentals").select("id, status").eq("stripe_customer_id", cus).eq("status", "active");
    if (byRental?.error) return { status: 503, error: "Could not read rentals." };
    const direct = (byRental?.data ?? []) as any[];
    if (direct.length === 1) return { rentalId: direct[0].id };
    if (direct.length > 1) return { status: 409, error: "More than one active rental uses that customer. Send rental_id." };
    const apps = await admin.from("applications").select("id").eq("stripe_customer_id", cus);
    appIds = ((apps?.data ?? []) as any[]).map((a) => a.id);
  } else {
    return { status: 400, error: "Give payment_id, rental_id, lead_id or stripe_customer_id." };
  }
  if (!appIds.length) return { status: 404, error: "No renter matches." };
  const rs = await admin.from("rentals").select("id, status").in("application_id", appIds).eq("status", "active");
  if (rs?.error) return { status: 503, error: "Could not read rentals." };
  const list = (rs?.data ?? []) as any[];
  if (!list.length) return { status: 404, error: "No active rental for that renter. Send rental_id to charge an ended rental." };
  if (list.length > 1) return { status: 409, error: "More than one active rental matches. Send rental_id." };
  return { rentalId: list[0].id };
}

/** Saved card: the rental's, else the application's, else the Stripe customer's default card. */
async function savedCard(admin: any, stripe: any, rental: any): Promise<{ customerId: string; paymentMethodId: string } | null> {
  let customerId: string | null = rental.stripe_customer_id ?? null;
  let paymentMethodId: string | null = rental.stripe_payment_method_id ?? null;
  if ((!customerId || !paymentMethodId) && rental.application_id) {
    const { data: app } = await admin.from("applications").select("stripe_customer_id, stripe_payment_method_id").eq("id", rental.application_id).maybeSingle();
    customerId = customerId ?? app?.stripe_customer_id ?? null;
    if (!paymentMethodId && app?.stripe_payment_method_id && (!rental.stripe_customer_id || rental.stripe_customer_id === app.stripe_customer_id))
      paymentMethodId = app.stripe_payment_method_id;
  }
  if (customerId && !paymentMethodId) {
    try {
      const cus = await stripe.customers.retrieve(customerId);
      const d = cus?.invoice_settings?.default_payment_method;
      paymentMethodId = typeof d === "string" ? d : d?.id ?? null;
    } catch {
      paymentMethodId = null;
    }
  }
  return customerId && paymentMethodId ? { customerId, paymentMethodId } : null;
}

export async function handleFleetChargeCard(request: Request, deps: FleetChargeDeps = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;

  // ---- Validate (no reads, no writes) ----
  const key = idempotencyKey(body.idempotency_key);
  if (!key || key === "invalid") return fleetJson(400, { ok: false, error: "idempotency_key is required: 1 to 120 printable characters, unique per charge." });
  const type = String(body.type ?? body.reason ?? "").trim().toLowerCase() as FleetChargeType;
  if (!FLEET_CHARGE_TYPES.includes(type)) return fleetJson(400, { ok: false, error: `type must be one of ${FLEET_CHARGE_TYPES.join(", ")}.` });
  const amount = r2(Number(body.amount));
  if (!Number.isFinite(amount) || amount < 0.5) return fleetJson(400, { ok: false, error: "amount must be a number of dollars, at least 0.50." });
  const description = cleanText(body.description ?? body.note, 300);
  if (!description) return fleetJson(400, { ok: false, error: "description is required (what the charge is for)." });
  const paymentIdIn = body.payment_id == null || body.payment_id === "" ? null : String(body.payment_id).trim();
  if (paymentIdIn && !UUID_RE.test(paymentIdIn)) return fleetJson(400, { ok: false, error: "payment_id must be a UUID." });
  const isToll = type === "toll" || type === "ticket";
  let ourFee: number | null = null;
  if (isToll && !paymentIdIn) {
    if (body.our_fee === "default") ourFee = null;
    else if (body.our_fee == null || body.our_fee === "" || !Number.isFinite(Number(body.our_fee)) || Number(body.our_fee) < 0)
      return fleetJson(400, { ok: false, error: 'our_fee is required for a new toll or ticket: our fee in dollars (0 allowed), or "default" for the agreement\'s fee. amount is the pass-through only.' });
    else ourFee = r2(Number(body.our_fee));
    if (amount + (ourFee ?? 0) > FLEET_CHARGE_MAX_DOLLARS)
      return fleetJson(400, { ok: false, error: `The total is over the $${FLEET_CHARGE_MAX_DOLLARS} per-call limit. Ask staff to charge it.` });
  }
  if (amount > FLEET_CHARGE_MAX_DOLLARS) return fleetJson(400, { ok: false, error: `amount is over the $${FLEET_CHARGE_MAX_DOLLARS} per-call limit. Ask staff to charge it.` });
  const envName = String(body.environment ?? "live") === "sandbox" ? "sandbox" : "live";
  const allowRepeat = body.allow_repeat === true;

  const admin = await fleetAdmin(deps);
  const audit = fleetAudit(deps);

  // ---- Switch ----
  const gate = await (deps.gate ?? defaultGate)(admin, FLEET_CARD_CHARGES_KEY);
  if (gate !== "send")
    return fleetJson(409, { ok: false, status: "switched_off", error: gate === "held" ? "Could not read the Automations switches; nothing was charged." : "Card Charges (FLEET) is Off in Automations; nothing was charged." });

  // ---- Idempotency: a repeat never charges again ----
  let prior;
  try { prior = await priorResult(admin, key); } catch { return fleetJson(503, { ok: false, error: "Could not check the idempotency key; nothing was charged." }); }
  if (prior.result) return fleetJson(200, { ...prior.result, duplicate: true });
  if (prior.claimed) return fleetJson(409, { ok: false, status: "in_progress", error: "A charge with this idempotency_key already started and has no recorded result. Do not retry: check Payments or Stripe first." });

  // ---- Resolve the row / rental (reads only) ----
  let existing: any = null;
  let rentalId: string;
  if (paymentIdIn) {
    const { data: row, error } = await admin.from("payments")
      .select("id, rental_id, driver_id, type, status, amount, balance_due, attempt_count, stripe_invoice_id")
      .eq("id", paymentIdIn).maybeSingle();
    if (error) return fleetJson(503, { ok: false, error: "Could not read the payment." });
    if (!row) return fleetJson(404, { ok: false, error: "Payment not found." });
    if (!row.rental_id) return fleetJson(409, { ok: false, error: "That payment has no rental; ask staff." });
    if (row.status === "paid") return fleetJson(409, { ok: false, status: "already_paid", error: "That charge is already paid. Nothing was charged.", payment_id: row.id });
    if (CLOSED.includes(row.status)) return fleetJson(409, { ok: false, status: row.status, error: `That charge is ${row.status}. Nothing was charged.`, payment_id: row.id });
    if (row.status === "pending") return fleetJson(409, { ok: false, status: "processing", error: "That charge is still Processing in Stripe. Do not charge again.", payment_id: row.id });
    if (row.stripe_invoice_id) return fleetJson(409, { ok: false, status: "stripe_invoice", error: "That charge belongs to a Stripe invoice, which Stripe retries itself. Nothing was charged.", payment_id: row.id });
    const { owedOn } = await import("@/lib/payment-collection.server");
    const owed = r2(owedOn(row));
    if (Math.abs(owed - amount) > 0.005)
      return fleetJson(409, { ok: false, status: "amount_mismatch", error: `That charge owes $${owed.toFixed(2)}, not $${amount.toFixed(2)}. Nothing was charged.`, owed, payment_id: row.id });
    existing = row;
    rentalId = row.rental_id;
  } else {
    const r = await resolveRental(admin, body);
    if ("error" in r) return fleetJson(r.status, { ok: false, error: r.error });
    rentalId = r.rentalId;
  }
  const { data: rental, error: rentalErr } = await admin.from("rentals")
    .select("id, application_id, vehicle_id, status, stripe_customer_id, stripe_payment_method_id")
    .eq("id", rentalId).maybeSingle();
  if (rentalErr) return fleetJson(503, { ok: false, error: "Could not read the rental." });
  if (!rental) return fleetJson(404, { ok: false, error: "Rental not found." });

  const { CLAIMABLE_STATUSES } = await import("@/lib/payment-collection.server");
  const { data: inFlight } = await admin.from("payments").select("id").eq("rental_id", rentalId).eq("status", "pending").limit(1);
  if ((inFlight ?? []).length)
    return fleetJson(409, { ok: false, status: "processing", error: "A charge on this rental is still Processing in Stripe. Nothing was charged; do not charge again until it settles." });

  if (!existing) {
    const rowType = isToll ? "toll" : ROW_TYPE[type];
    // Already paid recently (same type and amount)?
    if (!allowRepeat) {
      const since = addDays(etToday(), -7);
      const billedGuess = isToll ? null : amount;
      const { data: paid } = await admin.from("payments").select("id, amount, paid_date, type")
        .eq("rental_id", rentalId).eq("type", rowType).eq("status", "paid").gte("paid_date", since).limit(50);
      const hit = ((paid ?? []) as any[]).find((p) => billedGuess == null ? Math.abs(Number(p.amount) - amount) < 0.005 || Math.abs(Number(p.amount) - (amount + (ourFee ?? 0))) < 0.005 : Math.abs(Number(p.amount) - billedGuess) < 0.005);
      if (hit)
        return fleetJson(409, { ok: false, status: "possible_duplicate", error: `A ${type} charge of $${Number(hit.amount).toFixed(2)} on this rental was already paid on ${hit.paid_date}. Nothing was charged. Send allow_repeat: true only if this is a different charge.`, paid_payment_id: hit.id });
    }
    if (type === "rent") {
      const weekAgo = addDays(etToday(), -6);
      const { data: openRent } = await admin.from("payments").select("id, amount, due_date")
        .eq("rental_id", rentalId).eq("type", "rent").in("status", [...CLAIMABLE_STATUSES]).gte("due_date", weekAgo).limit(1);
      if ((openRent ?? []).length)
        return fleetJson(409, { ok: false, status: "rent_already_billed", error: `This week's rent is already billed and owed ($${Number(openRent![0].amount).toFixed(2)}, due ${openRent![0].due_date}). Charge that row with payment_id ${openRent![0].id}.`, payment_id: openRent![0].id });
    }
  }

  const dnc = await (deps.dncCheck ?? (async (a: any, who: any) => (await import("@/lib/dnc.server")).isDncSuppressed(a, who)))(admin, {
    applicationId: rental.application_id ?? null,
  }).catch(() => false);

  // ---- Claim the key: the first write ----
  const request_ = { type, amount, description, payment_id: paymentIdIn, rental_id: rentalId, our_fee: ourFee, environment: envName };
  if (!(await claimKey(admin, key, request_)))
    return fleetJson(409, { ok: false, status: "in_progress", error: "Another call with this idempotency_key is running. Do not retry." });

  const finish = async (status: number, result: Record<string, any>) => {
    const full: Record<string, any> = { ...result, idempotency_key: key, rental_id: rentalId, type, retried: false };
    await storeResult(admin, key, full).catch((e) => console.error("[fleet charge-card] result not stored", e));
    await audit({
      action: "payment.card_charge_fleet",
      summary: full.ok ? `FLEET charged $${Number(full.amount ?? amount).toFixed(2)} (${type}) on the card on file` : `FLEET card charge ${full.status}: ${full.error ?? ""}`.trim(),
      entityType: "payment",
      entityId: full.payment_id ?? null,
      actorLabel: FLEET_ACTOR,
      metadata: { by: "FLEET", actor: "FLEET", idempotency_key: key, ...request_, status: full.status, payment_intent_id: full.payment_intent_id ?? null, charge_id: full.charge_id ?? null, decline_code: full.decline_code ?? null },
    }).catch(() => {});
    return fleetJson(status, full);
  };

  // ---- The charge row exists before collection ----
  let row: any = existing;
  let created = false;
  let billed = amount;
  if (!row) {
    if (isToll) {
      const { logRentalFee } = await import("@/lib/rental-fee-log.server");
      const logged = await logRentalFee(admin, {
        rentalId, kind: type as "toll" | "ticket", amount, ourFee,
        reference: cleanText(body.reference, 120) || `fleet-charge:${key}`.slice(0, 120),
        notes: `${description} (charged by FLEET)`, occurredAt: body.occurred_at ? String(body.occurred_at) : null, idempotencyKey: key,
      });
      if (!logged.ok) return finish(400, { ok: false, status: "not_recorded", error: logged.error });
      billed = r2(logged.billed);
      if (billed > FLEET_CHARGE_MAX_DOLLARS) return finish(400, { ok: false, status: "over_limit", error: `The total $${billed.toFixed(2)} is over the $${FLEET_CHARGE_MAX_DOLLARS} limit. The charge is logged as owed; ask staff to collect it.`, payment_id: logged.payment_id });
      const { data: fresh } = await admin.from("payments").select("id, status, amount, balance_due, attempt_count, stripe_invoice_id").eq("id", logged.payment_id).maybeSingle();
      if (!fresh) return finish(500, { ok: false, status: "not_recorded", error: "The toll was logged but its payment row could not be read. Nothing was charged." });
      if (fresh.status === "paid") return finish(409, { ok: false, status: "already_paid", error: "That toll reference is already paid. Nothing was charged.", payment_id: fresh.id });
      if (fresh.status === "waived") return finish(200, { ok: true, status: "waived", amount: 0, payment_id: fresh.id, error: null, message: "A fee waiver covers this charge. Nothing was charged." });
      row = fresh;
      created = !logged.duplicate;
    } else {
      const { data: inserted, error: insErr } = await admin.from("payments").insert({
        rental_id: rentalId,
        driver_id: rental.application_id ?? null,
        vehicle_id: rental.vehicle_id ?? null,
        amount,
        balance_due: amount,
        type: ROW_TYPE[type],
        reason: type,
        status: "current",
        due_date: etToday(),
        notes: `${description} (charged by FLEET)`,
      }).select("id, status, amount, balance_due, attempt_count").single();
      if (insErr || !inserted) return finish(500, { ok: false, status: "not_recorded", error: "Could not record the charge. Nothing was charged." });
      row = inserted;
      created = true;
    }
  }
  const paymentId = row.id as string;

  // ---- Card on file ----
  const stripe = deps.stripe ?? (await import("@/lib/stripe.server")).createStripeClient(envName);
  const card = await savedCard(admin, stripe, rental);
  if (!card) {
    const { markUncollectable } = await import("@/lib/payment-collection.server");
    await markUncollectable(admin, [paymentId], "No card on file");
    return finish(409, { ok: false, status: "no_card", error: "No saved card on file. The charge is recorded as owed; nothing was charged.", payment_id: paymentId, amount: billed });
  }

  // ---- Collect: one attempt, never retried ----
  const { collectRows } = await import("@/lib/payment-collection.server");
  const { chargeMetadataForRental } = await import("@/lib/stripe-charge-metadata.server");
  const { easternDay } = await import("@/lib/stripe-charge-metadata");
  const metaReason = existing ? String(existing.type ?? type) : isToll ? "toll" : type;
  let chargeMetadata: Record<string, string>;
  try {
    chargeMetadata = await chargeMetadataForRental(admin, rentalId, metaReason, easternDay());
  } catch (e) {
    return finish(409, { ok: false, status: "metadata_incomplete", error: e instanceof Error ? e.message : "Stripe payment metadata is incomplete.", payment_id: paymentId, amount: billed });
  }
  const label = type.replace("_", " ").replace(/^./, (c) => c.toUpperCase());
  const res = await collectRows(admin, stripe, [row], {
    rentalId,
    customerId: card.customerId,
    paymentMethodId: card.paymentMethodId,
    description: `${label}: ${description}`.slice(0, 300),
    metadata: { ...chargeMetadata, rentalId, reason: metaReason, source: "fleet_charge", fleet_key: key.slice(0, 100), note: description.slice(0, 450) },
  });

  if ("error" in res) {
    if (res.outcome === "busy") {
      if (created) {
        await admin.from("payments").update({ status: "void", notes: `${description} (charged by FLEET)\nVoided automatically: not charged, another payment on this rental was in progress.` }).eq("id", paymentId).eq("status", "current");
      }
      return finish(409, { ok: false, status: "busy", error: res.error, payment_id: paymentId, amount: billed });
    }
    if (res.outcome === "unconfirmed")
      return finish(502, { ok: false, status: "unconfirmed", error: `${res.error} Stripe has not confirmed this charge, so it may have gone through. It stays Processing until Stripe confirms it. Do not charge again.`, payment_id: paymentId, payment_intent_id: res.paymentIntentId ?? null, amount: billed });
    return finish(402, { ok: false, status: "declined", error: `${res.error} Nothing was collected. The charge stays owed (failed) and was not retried. The renter was not texted or emailed.`, decline_code: res.declineCode ?? null, payment_id: paymentId, payment_intent_id: res.paymentIntentId ?? null, amount: billed });
  }

  if (res.status === "paid") {
    // Sync the receipt fields the pages read. Only while the row is still this attempt's paid row.
    await admin.from("payments").update({ stripe_charge_id: res.chargeId ?? null, stripe_paid_at: new Date().toISOString() })
      .eq("id", paymentId).eq("status", "paid").eq("stripe_payment_intent_id", res.paymentIntentId);
  }
  return finish(res.status === "paid" ? 200 : 202, {
    ok: true,
    status: res.status === "paid" ? "paid" : "processing",
    payment_id: paymentId,
    payment_intent_id: res.paymentIntentId,
    charge_id: res.chargeId ?? null,
    amount: billed,
    decline_code: null,
    receipt: res.status !== "paid" ? "none_yet" : dnc ? "suppressed_dnc" : "site_receipt_email",
    error: null,
  });
}
