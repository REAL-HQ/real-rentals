/**
 * FLEET: create a custom Payment Link for a renter's open balance
 * (POST /api/public/fleet/custom-payment-link, Bearer FLEET_API_KEY).
 * Same core as the admin Payment Link action. Sends nothing.
 */
import { cleanText, fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";

export async function handleFleetCustomPaymentLink(request: Request, deps: FleetDeps & { stripe?: any } = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const rowIds = Array.isArray(body.payment_row_ids)
    ? body.payment_row_ids.map((id: unknown) => String(id).trim())
    : String(body.payment_row_ids ?? "").split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  if (!rowIds.length || rowIds.some((id: string) => !UUID_RE.test(id))) {
    return fleetJson(400, { ok: false, error: "payment_row_ids must be one or more payment row UUIDs." });
  }
  const amount = body.amount == null || body.amount === "" ? null : Number(body.amount);
  if (amount != null && !(amount >= 0.5)) return fleetJson(400, { ok: false, error: "amount must be at least 0.50." });
  const invoiceIds = Array.isArray(body.stripe_invoice_ids)
    ? body.stripe_invoice_ids.map((id: unknown) => String(id).trim())
    : String(body.stripe_invoice_id ?? body.stripe_invoice_ids ?? "").split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);

  const admin = await fleetAdmin(deps);
  const envName = String(body.environment ?? "live") === "sandbox" ? "sandbox" : "live";
  const stripe = deps.stripe ?? (await import("@/lib/stripe.server")).createStripeClient(envName);
  const { createCustomPaymentLink } = await import("@/lib/custom-payment-link.server");
  let result;
  try {
    result = await createCustomPaymentLink(admin, stripe, {
      rentalId,
      paymentRowIds: rowIds,
      amount,
      stripeInvoiceIds: invoiceIds,
    });
  } catch (e) {
    console.error("[fleet custom-payment-link]", e);
    return fleetJson(500, { ok: false, error: "Could not create the link; nothing was sent." });
  }
  const audit = fleetAudit(deps);
  await audit({
    action: "payment.custom_link_fleet",
    summary: result.ok
      ? `FLEET created a Payment Link for $${result.amount.toFixed(2)} (nothing was sent)`
      : `FLEET Payment Link request failed: ${result.error}`,
    entityType: "rental",
    entityId: rentalId,
    metadata: { by: "FLEET", rental_id: rentalId, payment_row_ids: rowIds, amount, reason: cleanText(body.reason, 200) || null, ok: result.ok },
  }).catch(() => {});
  if (!result.ok) return fleetJson(409, { ok: false, error: result.error, sent: false });
  return fleetJson(200, {
    ok: true,
    url: result.url,
    link_id: result.linkId,
    amount: result.amount,
    rental_id: rentalId,
    payment_row_ids: result.paymentRowIds,
    stripe_invoice_ids: result.stripeInvoiceIds,
    sent: false,
  });
}
