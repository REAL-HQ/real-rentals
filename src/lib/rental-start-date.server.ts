/**
 * Write a start date onto the application and any open hold, without sending
 * an agreement. Used by FLEET send-agreement / set-start-date and by staff.
 *
 * Date-only YYYY-MM-DD. Never `new Date("YYYY-MM-DD")`.
 */
import { defaultRentalEndIso, rentalEndPastCap, RENTAL_END_PAST_CAP_ERROR } from "@/lib/agreement-dates";
import { dateOnly } from "@/lib/date-format";
import {
  cleanText,
  fleetAdmin,
  fleetAudit,
  fleetJson,
  fleetRequestBody,
  UUID_RE,
  type FleetDeps,
} from "@/lib/fleet-api.server";
import { FLEET_ACTOR_LABEL } from "@/lib/fleet-review";
import { readReservationDetails } from "@/lib/reservations";
import { parseStartDate, START_DATE_OPEN_STATUSES, startDateMismatchBody } from "@/lib/rental-start-date";

type Admin = any;

export type StartDateApplyResult =
  | { ok: true; startDate: string; previous: string | null; rentalId: string | null; applicationId: string; changed: boolean }
  | { ok: false; status: 400 | 404 | 409 | 503; error: string; expected?: string; existing?: string; mismatch?: { field: string; expected: string; existing: string } };

const OPEN = [...START_DATE_OPEN_STATUSES];

function ymd(v: unknown): string | null {
  return dateOnly(typeof v === "string" ? v : v == null ? null : String(v)) ?? (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
}

/**
 * Apply `startDate` to the applicant's contract start and to an open
 * reservation/hold when one exists. A booked pickup on a different day, or an
 * active rental, cannot be reconciled here: 409 with expected vs existing.
 */
export async function applyRentalStartDate(
  admin: Admin,
  input: { applicationId: string; startDate: string; rentalId?: string | null; allowActive?: boolean },
): Promise<StartDateApplyResult> {
  const startDate = parseStartDate(input.startDate);
  if (!startDate) return { ok: false, status: 400, error: "start_date must be YYYY-MM-DD." };

  const appRes = await admin.from("applications").select("id,status,deleted_at,contract_start_date,contract_end_date,vehicle_id").eq("id", input.applicationId).maybeSingle();
  if (appRes.error) return { ok: false, status: 503, error: "Could not read the applicant." };
  const app = appRes.data;
  if (!app || app.deleted_at) return { ok: false, status: 404, error: "Applicant not found." };

  let rental: any = null;
  if (input.rentalId) {
    const r = await admin.from("rentals").select("id,application_id,status,start_date,end_date,reservation_note,vehicle_id").eq("id", input.rentalId).maybeSingle();
    if (r.error) return { ok: false, status: 503, error: "Could not read the rental." };
    if (!r.data) return { ok: false, status: 404, error: "Rental not found." };
    if (r.data.application_id && r.data.application_id !== input.applicationId) {
      return { ok: false, status: 409, error: "That rental belongs to another applicant. Nothing was changed." };
    }
    rental = r.data;
  } else {
    const list = await admin.from("rentals").select("id,application_id,status,start_date,end_date,reservation_note,vehicle_id").eq("application_id", input.applicationId).in("status", ["active", ...OPEN]).limit(10);
    if (list.error) return { ok: false, status: 503, error: "Could not read rentals." };
    const rows = (list.data ?? []) as any[];
    rental = rows.find((x) => x.status === "active") ?? rows.find((x) => OPEN.includes(x.status)) ?? null;
  }

  const existingRental = rental ? ymd(rental.start_date) : null;
  const existingApp = ymd(app.contract_start_date);
  const existing = existingRental ?? existingApp;

  if (rental && String(rental.status) === "active" && !input.allowActive) {
    if (existingRental && existingRental !== startDate) {
      return { ...startDateMismatchBody(startDate, existingRental), status: 409, error: `An active rental already starts ${existingRental}. Nothing was changed.` };
    }
  } else if (rental && !OPEN.includes(rental.status) && String(rental.status) !== "active") {
    return { ok: false, status: 409, error: `This rental is ${rental.status}. Start Date can be changed only before the rental is active.` };
  }

  if (rental && OPEN.includes(rental.status) && existingRental && existingRental !== startDate) {
    const pickup = readReservationDetails(rental.reservation_note).pickupTime;
    if (pickup) {
      return { ...startDateMismatchBody(startDate, existingRental), status: 409 };
    }
  }

  // A start before the car's available_from is refused.
  {
    const carId = (rental?.vehicle_id as string | null | undefined) ?? (app.vehicle_id as string | null | undefined) ?? null;
    const { availableFromStartRefusal } = await import("@/lib/available-from.server");
    const refusal = await availableFromStartRefusal(admin, carId, startDate);
    if (refusal) return { ok: false, status: 409, error: `Start Date is before ${refusal}.` };
  }

  if (rentalEndPastCap(startDate, app.contract_end_date)) {
    return { ok: false, status: 409, error: RENTAL_END_PAST_CAP_ERROR };
  }

  const appPatch: Record<string, unknown> = {};
  if (existingApp !== startDate) appPatch.contract_start_date = startDate;
  const end = app.contract_end_date ? ymd(app.contract_end_date) : null;
  if (!end || end <= startDate) {
    const nextEnd = defaultRentalEndIso(startDate);
    if (nextEnd) appPatch.contract_end_date = nextEnd;
  }
  if (Object.keys(appPatch).length) {
    const up = await admin.from("applications").update(appPatch).eq("id", input.applicationId);
    if (up.error) return { ok: false, status: 503, error: "Could not save the start date." };
  }

  if (rental && OPEN.includes(rental.status) && existingRental !== startDate) {
    const up = await admin.from("rentals").update({ start_date: startDate }).eq("id", rental.id).in("status", OPEN);
    if (up.error) return { ok: false, status: 503, error: "Could not save the rental start date." };
  }

  const previous = existing;
  return {
    ok: true,
    startDate,
    previous,
    rentalId: rental?.id ?? null,
    applicationId: input.applicationId,
    changed: previous !== startDate,
  };
}

/**
 * Keep applications.contract_start_date (and pickup_date when a pickup day is
 * given) aligned with the rental start. Used after agreement send/sign and
 * pickup booking. Never parses YYYY-MM-DD with new Date().
 */
export async function syncContractStartDate(
  admin: Admin,
  applicationId: string,
  startDate: string,
  opts: { pickupDate?: string | null } = {},
): Promise<void> {
  const start = parseStartDate(startDate);
  if (!start || !applicationId) return;
  const patch: Record<string, string> = { contract_start_date: start };
  const pickup = opts.pickupDate ? parseStartDate(opts.pickupDate) : null;
  if (pickup) patch.pickup_date = pickup;
  try {
    await admin.from("applications").update(patch).eq("id", applicationId);
  } catch {
    /* sync must not fail the send, sign, or booking */
  }
}

/** Rental start when a hold or rental exists, else the application contract start. */
export async function canonicalStartDate(admin: Admin, applicationId: string): Promise<string | null> {
  const rentals = await admin.from("rentals").select("start_date,status").eq("application_id", applicationId).in("status", ["active", "reserved", "pending_reservation", "on_hold"]).limit(10);
  const rows = (rentals?.data ?? []) as { start_date?: string | null; status?: string | null }[];
  const live = rows.find((r) => r.status === "active") ?? rows.find((r) => r.status === "reserved") ?? rows[0];
  const fromRental = live?.start_date ? parseStartDate(String(live.start_date)) : null;
  if (fromRental) return fromRental;
  const app = await admin.from("applications").select("contract_start_date").eq("id", applicationId).maybeSingle();
  return app?.data?.contract_start_date ? parseStartDate(String(app.data.contract_start_date)) : null;
}

export async function handleFleetSetStartDate(request: Request, deps: FleetDeps = {}): Promise<Response> {
  const parsed = await fleetRequestBody(request, deps);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const admin = await fleetAdmin(deps);
  const audit = fleetAudit(deps);

  let leadId = String(body.lead_id ?? "").trim();
  const rentalId = body.rental_id == null || body.rental_id === "" ? null : String(body.rental_id).trim();
  if (rentalId && !UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  if (!leadId && rentalId) {
    const r = await admin.from("rentals").select("id,application_id").eq("id", rentalId).maybeSingle();
    if (r.error) return fleetJson(503, { ok: false, error: "Could not read rentals." });
    if (!r.data?.application_id) return fleetJson(404, { ok: false, error: "Rental not found or has no application." });
    leadId = r.data.application_id;
  }
  if (!UUID_RE.test(leadId)) return fleetJson(400, { ok: false, error: "lead_id must be a UUID." });

  const startDate = parseStartDate(body.start_date);
  if (!startDate) return fleetJson(400, { ok: false, error: "start_date must be YYYY-MM-DD." });

  const applied = await applyRentalStartDate(admin, { applicationId: leadId, startDate, rentalId });
  if (!applied.ok) {
    return fleetJson(applied.status, {
      ok: false,
      error: applied.error,
      ...(applied.expected ? { expected: applied.expected, existing: applied.existing, mismatch: applied.mismatch ?? { field: "start_date", expected: applied.expected, existing: applied.existing } } : {}),
    });
  }

  if (applied.changed) {
    await audit({
      action: "rental.start_date_updated",
      summary: `Start Date set to ${applied.startDate} by ${FLEET_ACTOR_LABEL}${applied.previous ? ` (was ${applied.previous})` : ""}`.slice(0, 300),
      entityType: applied.rentalId ? "rental" : "application",
      entityId: applied.rentalId ?? leadId,
      metadata: { decided_by: FLEET_ACTOR_LABEL, application_id: leadId, rental_id: applied.rentalId, previous: applied.previous, start_date: applied.startDate },
    });
  }

  return fleetJson(200, {
    ok: true,
    lead_id: leadId,
    rental_id: applied.rentalId,
    start_date: applied.startDate,
    previous_start_date: applied.previous,
    changed: applied.changed,
    sent: false,
  });
}

export { cleanText };
