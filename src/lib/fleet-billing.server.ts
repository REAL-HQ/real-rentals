/**
 * FLEET billing / admin writes: mark-paid, credits, fee logging, late-fee
 * forgiveness. Bearer FLEET_API_KEY. Idempotent. Every write is audited.
 * Pause / resume stays on /api/public/fleet/rental-pause (PR 815).
 */
import { cleanText, fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, idempotencyKey, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";
import { etToday } from "@/lib/money-rules";

const FLEET_ACTOR = { userId: null as string | null, email: "fleet@drivereal.com", role: "fleet" };

async function seenKey(admin: any, key: string): Promise<Record<string, unknown> | null> {
  const res = await admin.from("audit_log").select("id,metadata,action").eq("action", "fleet.idempotency").limit(500);
  for (const row of (res?.data ?? []) as any[]) {
    const meta = row?.metadata;
    if (meta && typeof meta === "object" && meta.idempotency_key === key) return meta as Record<string, unknown>;
  }
  return null;
}

async function rememberKey(admin: any, key: string, payload: Record<string, unknown>) {
  await admin.from("audit_log").insert({
    actor_email: FLEET_ACTOR.email,
    actor_role: "fleet",
    action: "fleet.idempotency",
    entity_type: "fleet",
    summary: `FLEET idempotency ${key}`,
    metadata: { idempotency_key: key, ...payload },
  });
}

function readKey(body: Record<string, any>): string | null | Response {
  const key = idempotencyKey(body.idempotency_key);
  if (key === "invalid") return fleetJson(400, { ok: false, error: "idempotency_key must be 1 to 120 printable characters." });
  return key;
}

export async function handleFleetMarkPaid(request: Request, deps: FleetDeps = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const paymentId = String(body.payment_id ?? "").trim();
  if (!UUID_RE.test(paymentId)) return fleetJson(400, { ok: false, error: "payment_id must be a UUID." });
  const keyOrErr = readKey(body);
  if (keyOrErr instanceof Response) return keyOrErr;
  const admin = await fleetAdmin(deps);
  if (keyOrErr) {
    const prior = await seenKey(admin, keyOrErr).catch(() => null);
    if (prior?.result) return fleetJson(200, { ok: true, duplicate: true, ...(prior.result as object) });
  }
  const { markPaymentPaid } = await import("@/lib/payment-mark-paid.server");
  const result = await markPaymentPaid(
    admin,
    {
      paymentId,
      method: cleanText(body.method ?? body.payment_method, 60),
      reason: cleanText(body.reason ?? body.note ?? body.reference, 500) || "Marked paid by FLEET",
      amount: body.amount == null || body.amount === "" ? null : Number(body.amount),
      reference: cleanText(body.reference ?? body.note, 200) || null,
    },
    FLEET_ACTOR,
  );
  await fleetAudit(deps)({
    action: "payment.mark_paid_fleet",
    summary: result.ok ? `FLEET marked payment ${paymentId} paid` : `FLEET mark-paid failed: ${result.error}`,
    entityType: "payment",
    entityId: paymentId,
    metadata: { by: "FLEET", ok: result.ok, method: body.method ?? null, amount: body.amount ?? null },
  });
  if (result.ok && keyOrErr) await rememberKey(admin, keyOrErr, { result }).catch(() => {});
  return fleetJson(result.ok ? 200 : 400, result);
}

export async function handleFleetCredits(request: Request, deps: FleetDeps & { stripe?: any } = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const amount = Number(body.amount);
  if (!(amount > 0)) return fleetJson(400, { ok: false, error: "amount must be greater than zero." });
  const reason = cleanText(body.reason ?? body.note, 200);
  if (!reason) return fleetJson(400, { ok: false, error: "reason is required." });
  const keyOrErr = readKey(body);
  if (keyOrErr instanceof Response) return keyOrErr;
  const admin = await fleetAdmin(deps);
  if (keyOrErr) {
    const prior = await seenKey(admin, `credit:${keyOrErr}`).catch(() => null);
    if (prior?.result) return fleetJson(200, { ok: true, duplicate: true, ...(prior.result as object) });
  }

  const rentalRes = await admin.from("rentals").select("id,application_id,stripe_customer_id,stripe_subscription_id,next_payment_due").eq("id", rentalId).maybeSingle();
  const rental = rentalRes?.data;
  if (!rental) return fleetJson(404, { ok: false, error: "Rental not found." });

  const today = etToday();
  let dealId: string | null = null;
  let stored: "deal" | "renter_credit" = "deal";
  try {
    const { createDealRecord } = await import("@/lib/deal-save.server");
    const created = await createDealRecord(admin, {
      form: {
        rentalId,
        title: "Credit",
        agreedOn: today,
        approvedBy: "FLEET",
        approvalRef: reason,
        reason,
        lines: [{ type: "credit", amount: amount.toFixed(2), reason, due: today }],
      },
      idempotencyKey: `fleet:${keyOrErr ?? `${rentalId}:${amount}:${reason}`}`.slice(0, 120),
      actor: { label: "fleet", userId: null, kind: "fleet" },
    });
    dealId = created.dealId;
    if (!created.created) {
      const result = { deal_id: dealId, amount, rental_id: rentalId, stored };
      return fleetJson(200, { ok: true, duplicate: true, ...result });
    }
  } catch (e) {
    stored = "renter_credit";
    const ins = await admin
      .from("renter_credits")
      .insert({
        application_id: rental.application_id,
        amount,
        reason,
        status: "available",
        source_rental_id: rentalId,
      })
      .select("id")
      .single();
    if (ins?.error || !ins?.data?.id) {
      return fleetJson(503, { ok: false, error: String((e as Error)?.message ?? ins?.error?.message ?? "Could not save the credit.") });
    }
    dealId = ins.data.id;
  }

  let stripeSync: unknown = null;
  try {
    const stripe = deps.stripe ?? null;
    if (stripe) {
      const { syncRentalInvoice } = await import("@/lib/invoice-sync.server");
      stripeSync = await syncRentalInvoice(admin, stripe, rental, { today, dueDate: String(rental.next_payment_due ?? today).slice(0, 10), lateFeesOwed: 0 });
    }
  } catch (e) {
    stripeSync = { skipped: String((e as Error)?.message ?? e) };
  }

  const result = { deal_id: dealId, amount, rental_id: rentalId, stored, stripe: stripeSync };
  await fleetAudit(deps)({
    action: "rental.credit_fleet",
    summary: `FLEET applied a $${amount.toFixed(2)} credit to rental ${rentalId}`,
    entityType: "rental",
    entityId: rentalId,
    metadata: { by: "FLEET", ...result, reason },
  });
  if (keyOrErr) await rememberKey(admin, `credit:${keyOrErr}`, { result }).catch(() => {});
  return fleetJson(200, { ok: true, ...result });
}

export async function handleFleetFeeLog(request: Request, deps: FleetDeps = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const kind = String(body.kind ?? body.charge_type ?? "").trim().toLowerCase() as any;
  const keyOrErr = readKey(body);
  if (keyOrErr instanceof Response) return keyOrErr;
  const admin = await fleetAdmin(deps);
  const { logRentalFee } = await import("@/lib/rental-fee-log.server");
  const result = await logRentalFee(admin, {
    rentalId,
    kind,
    amount: Number(body.amount),
    ourFee: body.our_fee == null || body.our_fee === "" ? null : Number(body.our_fee),
    reference: cleanText(body.reference, 120) || keyOrErr,
    notes: cleanText(body.notes ?? body.note, 500) || null,
    occurredAt: body.occurred_at ? String(body.occurred_at) : null,
    idempotencyKey: keyOrErr,
  });
  await fleetAudit(deps)({
    action: "rental.fee_logged_fleet",
    summary: result.ok ? `FLEET logged a ${kind} fee on rental ${rentalId}` : `FLEET fee log failed: ${result.error}`,
    entityType: "rental",
    entityId: rentalId,
    metadata: { by: "FLEET", kind, amount: body.amount, our_fee: body.our_fee ?? null, ok: result.ok },
  });
  return fleetJson(result.ok ? (result.duplicate ? 200 : 201) : 400, result);
}

export async function handleFleetLateFeeForgive(request: Request, deps: FleetDeps & { stripe?: any } = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const keyOrErr = readKey(body);
  if (keyOrErr instanceof Response) return keyOrErr;
  const admin = await fleetAdmin(deps);
  if (keyOrErr) {
    const prior = await seenKey(admin, `forgive:${keyOrErr}`).catch(() => null);
    if (prior?.result) return fleetJson(200, { ok: true, duplicate: true, ...(prior.result as object) });
  }

  const { FORGIVE_REASONS } = await import("@/lib/late-fee-ledger");
  const reasonRaw = String(body.reason ?? "goodwill").trim().toLowerCase().replace(/\s+/g, "_");
  const reason = (FORGIVE_REASONS as readonly { value: string }[]).some((r) => r.value === reasonRaw) ? reasonRaw : "other";
  const note = cleanText(body.note ?? body.notes, 500) || (reason === "other" ? cleanText(body.reason, 500) : null);
  if (reason === "other" && !note) return fleetJson(400, { ok: false, error: "Add a note when reason is other." });

  let mode: { kind: "all" } | { kind: "amount"; amount: number } | { kind: "selected"; feeIds: string[] };
  if (Array.isArray(body.fee_ids) && body.fee_ids.length) {
    mode = { kind: "selected", feeIds: body.fee_ids.map((id: unknown) => String(id)) };
  } else if (body.amount != null && body.amount !== "") {
    const amount = Number(body.amount);
    if (!(amount > 0)) return fleetJson(400, { ok: false, error: "amount must be greater than zero." });
    mode = { kind: "amount", amount };
  } else if (body.fee_date || body.days) {
    const due = String(body.due_date ?? "").slice(0, 10);
    const feeDate = String(body.fee_date ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !/^\d{4}-\d{2}-\d{2}$/.test(feeDate)) {
      return fleetJson(400, { ok: false, error: "due_date and fee_date must be YYYY-MM-DD to forgive a specific day." });
    }
    mode = { kind: "selected", feeIds: [`${due}|${feeDate}`] };
  } else {
    mode = { kind: "all" };
  }

  const { forgiveLateFees } = await import("@/lib/late-fee-forgiveness.server");
  let forgiven;
  try {
    forgiven = await forgiveLateFees(
      admin,
      { rentalId, mode, reason, note, expectedOpen: body.expected_open == null ? null : Number(body.expected_open) },
      { userId: "fleet", email: FLEET_ACTOR.email },
    );
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    await fleetAudit(deps)({
      action: "late_fee.forgiven_fleet",
      summary: `FLEET late-fee forgiveness failed: ${msg}`.slice(0, 300),
      entityType: "rental",
      entityId: rentalId,
      metadata: { by: "FLEET", ok: false },
    });
    return fleetJson(400, { ok: false, error: msg });
  }

  let stripeSync: unknown = null;
  try {
    const rentalRes = await admin.from("rentals").select("id,application_id,stripe_customer_id,stripe_subscription_id,next_payment_due").eq("id", rentalId).maybeSingle();
    const rental = rentalRes?.data;
    if (deps.stripe && rental) {
      const { syncRentalInvoice } = await import("@/lib/invoice-sync.server");
      const today = etToday();
      stripeSync = await syncRentalInvoice(admin, deps.stripe, rental, {
        today,
        dueDate: String(rental.next_payment_due ?? today).slice(0, 10),
        lateFeesOwed: Math.max(0, forgiven.openAfter),
      });
    }
  } catch (e) {
    stripeSync = { skipped: String((e as Error)?.message ?? e) };
  }

  const result = { ...forgiven, stripe: stripeSync };
  await fleetAudit(deps)({
    action: "late_fee.forgiven_fleet",
    summary: `FLEET forgave $${Number(forgiven.total).toFixed(2)} in late fees on rental ${rentalId}`,
    entityType: "rental",
    entityId: rentalId,
    metadata: { by: "FLEET", mode: mode.kind, total: forgiven.total, storage: forgiven.storage },
  });
  if (keyOrErr) await rememberKey(admin, `forgive:${keyOrErr}`, { result }).catch(() => {});
  return fleetJson(200, { ok: true, ...result });
}
