/**
 * FLEET adds or removes the $100/Week charge for an Add Driver request, on request.
 *
 *   POST /api/public/fleet/add-driver-billing   (Bearer FLEET_API_KEY, JSON)
 *     { "action": "status", "request_id"|"rental_id": "…" }
 *     { "action": "add",    "request_id"|"rental_id": "…" }
 *     { "action": "remove", "request_id"|"rental_id": "…" }
 *
 * add     Puts one $100/Week line on the rental's weekly subscription (proration off),
 *         tagged rental_id, lead_id, reason=add_driver, for_date, renter, plate. Same
 *         operation as Approve and the staff Bill Weekly button. Starts after the
 *         prepaid first week (Scheduled) when the next renewal is inside it. Repeats
 *         never add a second line.
 * remove  Deletes that line (no proration) and takes the driver off the rental. Same as
 *         the staff Stop Billing button.
 * status  Read only. Always available.
 *
 * add and remove are refused (nothing changed) when the Automations switch "Add Driver
 * Billing (FLEET)" (fleet_add_driver_billing) is not On (409 switched_off), the request
 * is not Approved (409), or a rental_id matches more than one request (409 ambiguous).
 * Charges no card and sends nothing. Every change is audited "FLEET (automated)".
 */
import { fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";
import { billingConfirmation } from "@/lib/add-driver-billing";
import {
  AddDriverBillingError,
  billApprovedAddDriver,
  billingViews,
  stopAddDriverBilling,
  type AddDriverBillingDeps,
} from "@/lib/add-driver-billing.server";

type Admin = any;
export const FLEET_ADD_DRIVER_BILLING_KEY = "fleet_add_driver_billing";

export type FleetAddDriverBillingDeps = FleetDeps & {
  gate?: (admin: Admin, key: string) => Promise<"send" | "off" | "held">;
  billing?: Pick<AddDriverBillingDeps, "stripe" | "env" | "now">;
};

async function defaultGate(admin: Admin, key: string) {
  const { loadAutomationControls, gateFor } = await import("@/lib/automation-controls.server");
  return gateFor(await loadAutomationControls(admin), key);
}

function view(o: { status: string; cents: number; firstChargeMs: number | null; note: string | null }) {
  return {
    status: o.status,
    amount_cents: o.cents,
    first_charge_on: o.firstChargeMs
      ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(o.firstChargeMs))
      : null,
    note: o.note,
  };
}

export async function handleFleetAddDriverBilling(request: Request, deps: FleetAddDriverBillingDeps = {}): Promise<Response> {
  const parsed = await fleetRequestBody(request, deps);
  if ("response" in parsed) return parsed.response;
  const body = parsed.body;
  const action = String(body.action ?? "");
  if (!["status", "add", "remove"].includes(action))
    return fleetJson(400, { ok: false, error: "action must be status, add or remove." });
  const requestId = body.request_id == null ? null : String(body.request_id);
  const rentalId = body.rental_id == null ? null : String(body.rental_id);
  if ((requestId && !UUID_RE.test(requestId)) || (rentalId && !UUID_RE.test(rentalId)) || (!requestId && !rentalId))
    return fleetJson(400, { ok: false, error: "Send request_id or rental_id (a UUID)." });

  const admin: Admin = await fleetAdmin(deps);
  let q = admin.from("additional_driver_requests").select("id,status,rental_id,full_name,fee_cents").limit(20);
  q = requestId ? q.eq("id", requestId) : q.eq("rental_id", rentalId);
  const { data, error } = await q;
  if (error) return fleetJson(503, { ok: false, error: "Could not read Add Driver requests." });
  const rows = ((data ?? []) as any[]).filter((r) => r.status === "approved" || action === "status");
  if (!rows.length)
    return fleetJson(404, { ok: false, error: requestId ? "No approved Add Driver request with that id." : "No approved Add Driver request on that rental." });

  if (action === "status") {
    const views = await billingViews(admin, rows.map((r) => String(r.id)));
    return fleetJson(200, {
      ok: true,
      requests: rows.map((r) => {
        const v = views.get(String(r.id));
        return {
          request_id: String(r.id),
          status: String(r.status),
          rental_id: r.rental_id ?? null,
          amount_cents: Number(r.fee_cents ?? 10000),
          billing_status: v?.status ?? "none",
          billing_note: v?.note ?? null,
          billing_starts_after: v?.startAt ?? null,
        };
      }),
    });
  }

  const gate = await (deps.gate ?? defaultGate)(admin, FLEET_ADD_DRIVER_BILLING_KEY).catch(() => "held" as const);
  if (gate === "off")
    return fleetJson(409, { ok: false, error: "The Add Driver Billing (FLEET) switch is Off (Back Office → Automations).", reason: "switched_off" });
  if (gate !== "send")
    return fleetJson(503, { ok: false, error: "Automation switches could not be read; try again later.", reason: "controls_unreadable" });

  let target = rows[0];
  if (!requestId) {
    const views = await billingViews(admin, rows.map((r) => String(r.id)));
    const wanted = rows.filter((r) => {
      const st = views.get(String(r.id))?.status ?? "none";
      return action === "add" ? st !== "billed" && st !== "scheduled" : st === "billed" || st === "scheduled";
    });
    if (wanted.length > 1)
      return fleetJson(409, { ok: false, error: "More than one request matches. Send request_id.", reason: "ambiguous", request_ids: wanted.map((r) => String(r.id)) });
    if (!wanted.length)
      return fleetJson(409, { ok: false, error: action === "add" ? "Nothing to add: every approved request on this rental is already billed." : "Nothing to remove: no weekly line on this rental.", reason: "nothing_to_do" });
    target = wanted[0];
  }

  const audit = fleetAudit(deps);
  const billDeps: AddDriverBillingDeps = {
    ...(deps.billing ?? {}),
    audit: async (_actor, e) => audit({ ...e, entityType: "additional_driver_request" }),
  };
  try {
    const out =
      action === "add"
        ? await billApprovedAddDriver(admin, null, String(target.id), billDeps)
        : await stopAddDriverBilling(admin, null, String(target.id), billDeps);
    const ok = out.status !== "failed";
    return fleetJson(ok ? 200 : 409, { ok, request_id: String(target.id), billing: view(out), message: billingConfirmation(out) });
  } catch (e) {
    if (e instanceof AddDriverBillingError) return fleetJson(409, { ok: false, error: e.message, reason: e.code });
    return fleetJson(500, { ok: false, error: "Could not change billing. Nothing was charged." });
  }
}
