// FLEET and VIBE deals API (DESIGN.md section 5): POST /api/public/fleet/deals with an action, or GET with
// ?rental_id= to list. Bearer FLEET_API_KEY (actor fleet) or VIBE_API_KEY (actor vibe). Same record and
// rules as the admin form (deal-save.server.ts); nothing here calls Stripe.
//   preview       body { action, form }                     Before / After, Owes, Next Due, Stripe plan. Writes nothing.
//   create        body { action, form, idempotency_key }    form.approvedBy and form.approvalRef (Dolmar's own words) required.
//   cancel        body { action, deal_id, reason }
//   list          body { action, rental_id }
//   payment_link  body { action, deal_id, line_id }         the live registered link for that line, or "waiting for approval".
import { fleetApiAuthorized } from "@/lib/payment-text-pause.server";
import type { DealForm } from "@/lib/deal-form";
import type { DealActor } from "@/lib/deal-save.server";

type Env = Record<string, string | undefined>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which agent is calling, by its key. */
export async function dealsApiActor(request: Request, env: Env = process.env as Env): Promise<DealActor | "unauthorized" | "not_configured"> {
  const fleet = await fleetApiAuthorized(request, env);
  if (fleet === "ok") return { label: "fleet", userId: null, kind: "fleet" };
  const vibe = await fleetApiAuthorized(request, { FLEET_API_KEY: env.VIBE_API_KEY });
  if (vibe === "ok") return { label: "vibe", userId: null, kind: "vibe" };
  return fleet === "not_configured" && vibe === "not_configured" ? "not_configured" : "unauthorized";
}

export type DealsApiDeps = { admin?: any; env?: Env };

export async function handleFleetDeals(request: Request, deps: DealsApiDeps = {}): Promise<Response> {
  const actor = await dealsApiActor(request, deps.env);
  if (actor === "not_configured") return json(503, { error: "Deals API key is not configured." });
  if (actor === "unauthorized") return json(401, { error: "Unauthorized." });
  const admin = deps.admin ?? ((await import("@/integrations/supabase/client.server")).supabaseAdmin as any);
  let body: any = {};
  if (request.method === "GET") {
    body = { action: "list", rental_id: new URL(request.url).searchParams.get("rental_id") };
  } else {
    try { body = await request.json(); } catch { return json(400, { error: "Body must be JSON." }); }
  }
  const save = await import("@/lib/deal-save.server");
  try {
    switch (String(body.action ?? "")) {
      case "preview": {
        const form = body.form as DealForm;
        const { validateDealForm } = await import("@/lib/deal-form");
        const problems = validateDealForm(form);
        if (problems.length) return json(422, { problems });
        const p = await save.previewDealForm(admin, form);
        const plan = await save.stripePlanFor(admin, p.m, p.deal);
        return json(200, { preview: p.preview, stripe_plan: plan });
      }
      case "create": {
        const form = body.form as DealForm;
        if (!form?.approvedBy?.trim() || !form?.approvalRef || String(form.approvalRef).trim().length < 3) {
          return json(422, { error: "A deal needs approvedBy and approvalRef with Dolmar's own words approving it." });
        }
        const key = String(body.idempotency_key ?? "");
        if (!/^[\w:-]{8,120}$/.test(key)) return json(422, { error: "idempotency_key is required (8 to 120 letters, digits, dashes or colons)." });
        const r = await save.createDealRecord(admin, { form, idempotencyKey: actor.kind + ":" + key, actor });
        return json(r.created ? 201 : 200, { deal_id: r.dealId, created: r.created });
      }
      case "cancel": {
        if (!UUID.test(String(body.deal_id ?? ""))) return json(422, { error: "deal_id is required." });
        await save.cancelDealRecord(admin, { dealId: String(body.deal_id), reason: String(body.reason ?? "").trim().slice(0, 1000), actor });
        return json(200, { ok: true });
      }
      case "list": {
        const rentalId = String(body.rental_id ?? "");
        if (!UUID.test(rentalId)) return json(422, { error: "rental_id is required." });
        const { rentalDeals } = await import("@/lib/deal-records.server");
        const { resolveRentalSchedule } = await import("@/lib/deal-resolver");
        const m = await save.rentalMoney(admin, rentalId);
        const s = resolveRentalSchedule({ today: m.today, rental: m.rental, payments: m.payments, dailyPlan: m.plan, deals: m.deals, from: m.today, through: save.addDays(m.today, 35) });
        const deals = await rentalDeals(admin, [rentalId]);
        return json(200, { rental_id: rentalId, owes_now: s.ledger.owedNow, next_due: s.ledger.nextDue ?? null, deals });
      }
      case "payment_link": {
        const dealId = String(body.deal_id ?? "");
        const lineId = String(body.line_id ?? "");
        if (!UUID.test(dealId) || !UUID.test(lineId)) return json(422, { error: "deal_id and line_id are required." });
        const live = await admin.from("rental_payment_links").select("url,amount_cents,state").eq("deal_id", dealId).eq("deal_line_id", lineId).in("state", ["active", "sent"]).maybeSingle();
        if (live.error) return json(500, { error: live.error.message });
        if (live.data?.url) return json(200, { url: live.data.url, amount_cents: live.data.amount_cents });
        const d = await admin.from("rental_deals").select("stripe_sync,stripe_plan").eq("id", dealId).maybeSingle();
        const planned = ((d.data?.stripe_plan?.actions ?? []) as any[]).filter((a) => a.lineId === lineId && a.kind === "payment_link");
        return json(202, { status: "waiting_for_approval", stripe_sync: d.data?.stripe_sync ?? null, planned });
      }
      default:
        return json(400, { error: "action must be preview, create, cancel, list or payment_link." });
    }
  } catch (e) {
    return json(422, { error: e instanceof Error ? e.message : "Could not complete the request." });
  }
}
