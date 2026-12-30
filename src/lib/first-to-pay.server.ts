/**
 * First To Pay I/O (rules and copy in first-to-pay.ts, docs/first-to-pay.md).
 *
 * The winner is decided by the database, not here: the Reservation Fee hold
 * (pending-reservation.server.ts) inserts the one holding rental for the car,
 * and rentals_one_holding_per_vehicle_idx (migration
 * 20261129220000_first_to_pay_reservations.sql) refuses a second one in any
 * holding status, so two payments at the same moment cannot both win. The
 * loser's hold returns null and the payments webhook flags the paid fee for
 * staff (flagReservationFeePaidWithoutHold). Nothing here refunds anything.
 *
 * After a winner is set, settleCarTaken:
 *   1. marks every other agreement still in the race for that car Car Taken
 *      (agreements.metadata.car_taken, status unchanged, never voided);
 *   2. clears the car from those applicants (applications.vehicle_id), so
 *      staff or FLEET can assign another car and send an updated agreement;
 *   3. turns off their open Reservation Fee Checkout (a completed one is left
 *      for the webhook) and marks that unpaid fee row expired;
 *   3b. puts them on the waitlist (application_waitlist_holds, source
 *      car_taken) unless they already have an open hold or a holding
 *      rental. Application stays Approved. No Waitlist Joined Notice;
 *   4. queues one Car Taken text per holder (car_taken_notice_jobs) when the
 *      Automations switch car_taken_notice is on, consent is on file and the
 *      fee is not already paid. Texts go out 8 AM to 9 PM ET only.
 * Every step is idempotent: a re-run marks, clears and queues nothing twice.
 */
import {
  CAR_TAKEN_AUTOMATION_KEY,
  CAR_TAKEN_JOBS_TABLE,
  CAR_TAKEN_SMS_KIND,
  HOLDING_RENTAL_STATUSES,
  OPEN_AGREEMENT_STATUSES,
  carTakenSms,
  inSameCarRace,
  isCarTaken,
  type CarTakenMark,
} from "@/lib/first-to-pay";
import { withinTextingHours } from "@/lib/failed-payment-link";
import { nextTextingWindowStart } from "@/lib/fleet-capacity";

type Admin = any;

type StripeLike = {
  checkout: { sessions: { retrieve: (id: string) => Promise<{ status?: string | null }>; expire: (id: string) => Promise<unknown> } };
};

const UNPAID_FEE_STATUSES = ["current", "unpaid", "failed"];
const MISSING = /does not exist|schema cache|42P01|PGRST205|42703/i;

export type SettleDeps = {
  now?: Date;
  /** undefined = load the real client; null = no Stripe (tests, not configured). */
  stripe?: StripeLike | null;
  /** Override the automation gate (tests). */
  gate?: "send" | "off" | "held";
  /** Send right away when inside hours (default true). */
  sendNow?: boolean;
  sendSms?: SendCarTakenSms;
};

export type SettleResult = {
  vehicleId: string;
  winnerApplicationId: string | null;
  marked: string[];
  queued: number;
  /** Applicants put on the waitlist by this settle. */
  waitlisted: string[];
  skipped: { agreementId: string; reason: string }[];
};

async function audit(admin: Admin, entry: { action: string; summary: string; entityType?: string; entityId?: string | null; metadata?: Record<string, unknown> }) {
  try {
    await admin.from("audit_log").insert({
      action: entry.action,
      summary: entry.summary.slice(0, 300),
      entity_type: entry.entityType ?? "esign_document",
      entity_id: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
    });
  } catch {
    /* audit never fails the settle */
  }
}

async function stripeOrNull(deps: SettleDeps): Promise<StripeLike | null> {
  if (deps.stripe !== undefined) return deps.stripe;
  try {
    const { stripeClient } = await import("@/lib/reservation-fee-core.server");
    return ((await stripeClient({})) as StripeLike | null) ?? null;
  } catch {
    return null;
  }
}

/** The rental holding this car right now, if any. */
export async function holdingRentalForVehicle(admin: Admin, vehicleId: string): Promise<{ id: string; application_id: string | null; status: string } | null> {
  const res = await admin
    .from("rentals")
    .select("id,application_id,status,vehicle_id")
    .eq("vehicle_id", vehicleId)
    .in("status", [...HOLDING_RENTAL_STATUSES])
    .limit(2);
  const row = ((res?.data ?? []) as any[])[0];
  return row ? { id: String(row.id), application_id: row.application_id ? String(row.application_id) : null, status: String(row.status) } : null;
}

/**
 * Null when this agreement may still collect its Reservation Fee. A reason
 * when the car is already held for someone else or the agreement is Car Taken.
 */
export async function carTakenRefusal(admin: Admin, ag: { application_id?: string | null; vehicle_id?: string | null; metadata?: unknown }): Promise<string | null> {
  if (isCarTaken(ag as any)) return "car_taken";
  if (!ag.vehicle_id || !ag.application_id) return null;
  try {
    const held = await holdingRentalForVehicle(admin, String(ag.vehicle_id));
    if (held && held.application_id && held.application_id !== String(ag.application_id)) return "car_taken";
  } catch {
    /* a read failure never blocks a payment link here; the hold still decides */
  }
  return null;
}

/** True when another applicant has this car on an agreement still in the race. */
export async function otherAgreementsOut(admin: Admin, input: { vehicleId: string; applicationId: string; now?: Date }): Promise<boolean> {
  const res = await admin
    .from("agreements")
    .select("id,application_id,vehicle_id,rental_id,status,sent_at,created_at,metadata")
    .eq("vehicle_id", input.vehicleId)
    .in("status", [...OPEN_AGREEMENT_STATUSES])
    .limit(50);
  const now = input.now ?? new Date();
  return ((res?.data ?? []) as any[]).some((a) => a.application_id !== input.applicationId && inSameCarRace(a, now));
}

/** Available cars with a listed rate and no hold, other than the one just taken. */
export async function countOtherAvailableCars(admin: Admin, takenVehicleId: string | null): Promise<number> {
  try {
    const { assignableVehicles } = await import("@/lib/fleet-assign.server");
    const cars = await assignableVehicles(admin);
    return cars.filter((c: { vehicle_id: string }) => c.vehicle_id !== takenVehicleId).length;
  } catch {
    return 0;
  }
}

async function expireCheckout(stripe: StripeLike | null, sessionId: string | null): Promise<"expired" | "complete" | "none"> {
  if (!stripe || !sessionId) return "none";
  try {
    const sess = await stripe.checkout.sessions.retrieve(sessionId);
    if (sess?.status === "complete") return "complete";
    if (sess?.status === "open") {
      await stripe.checkout.sessions.expire(sessionId);
      return "expired";
    }
  } catch {
    /* best effort: the hold still refuses a late payer */
  }
  return "none";
}

async function feeRowFor(admin: Admin, applicationId: string, agreementId: string) {
  const res = await admin
    .from("payments")
    .select("id,status,amount,notes")
    .eq("driver_id", applicationId)
    .eq("notes", `reservation_fee:${agreementId}`)
    .limit(5);
  return ((res?.data ?? []) as any[]).find((p) => p.status !== "void") ?? null;
}

const WAITLIST_HOLD_RENTAL_STATUSES = ["active", "pending_reservation", "reserved", "on_hold"];

/**
 * Put a Car Taken applicant on the waitlist. Skips anyone with an open hold
 * or a holding rental. Source car_taken needs migration
 * 20261229210000_waitlist_car_taken.sql; until it is applied the CHECK
 * refuses car_taken, so we log and fall back to auto_capacity (manual needs
 * a staff added_by, which this path does not have). Never throws.
 */
export async function enrollCarTakenWaitlist(admin: Admin, applicationId: string, now: Date): Promise<"added" | "already_held" | "renting" | "failed"> {
  try {
    const held = await admin.from("application_waitlist_holds").select("id").eq("application_id", applicationId).is("removed_at", null).limit(1);
    if (((held?.data ?? []) as any[]).length) return "already_held";
    const rent = await admin.from("rentals").select("id").eq("application_id", applicationId).in("status", WAITLIST_HOLD_RENTAL_STATUSES).limit(1);
    if (((rent?.data ?? []) as any[]).length) return "renting";
    const row = { application_id: applicationId, added_at: now.toISOString() };
    const first = await admin.from("application_waitlist_holds").insert({ ...row, source: "car_taken" });
    if (!first?.error) return "added";
    if (String(first.error.code ?? "") === "23505") return "already_held";
    const msg = String(first.error.message ?? "") + String(first.error.code ?? "");
    if (/check constraint|23514|source_check|manual_actor_check/i.test(msg)) {
      console.warn("[first-to-pay] car_taken waitlist source not migrated yet; using auto_capacity", applicationId);
      const fb = await admin.from("application_waitlist_holds").insert({ ...row, source: "auto_capacity" });
      if (!fb?.error) return "added";
      if (String(fb.error.code ?? "") === "23505") return "already_held";
      console.error("[first-to-pay] waitlist fallback insert failed", fb.error.message);
      return "failed";
    }
    console.error("[first-to-pay] waitlist insert failed", first.error.message);
    return "failed";
  } catch (e) {
    console.error("[first-to-pay] waitlist enroll failed", (e as Error)?.message ?? e);
    return "failed";
  }
}

async function gateNow(admin: Admin, deps: SettleDeps): Promise<"send" | "off" | "held"> {
  if (deps.gate) return deps.gate;
  const { gateFor, loadAutomationControls } = await import("@/lib/automation-controls.server");
  return gateFor(await loadAutomationControls(admin), CAR_TAKEN_AUTOMATION_KEY);
}

/**
 * The car now belongs to winnerApplicationId (its holding rental exists).
 * Mark the others Car Taken and queue their texts. Safe to call repeatedly.
 */
export async function settleCarTaken(
  admin: Admin,
  input: { vehicleId: string; winnerApplicationId: string | null; winnerRentalId: string | null },
  deps: SettleDeps = {},
): Promise<SettleResult> {
  const now = deps.now ?? new Date();
  const out: SettleResult = { vehicleId: input.vehicleId, winnerApplicationId: input.winnerApplicationId, marked: [], queued: 0, waitlisted: [], skipped: [] };
  if (!input.vehicleId) return out;

  // Only a real winner settles: the holding rental must be the winner's.
  const held = await holdingRentalForVehicle(admin, input.vehicleId);
  if (!held || (input.winnerApplicationId && held.application_id !== input.winnerApplicationId)) return out;
  const winnerApp = input.winnerApplicationId ?? held.application_id;
  const winnerRental = input.winnerRentalId ?? held.id;

  const agRes = await admin
    .from("agreements")
    .select("id,application_id,vehicle_id,rental_id,status,sent_at,created_at,metadata")
    .eq("vehicle_id", input.vehicleId)
    .in("status", [...OPEN_AGREEMENT_STATUSES])
    .limit(50);
  const agreements = ((agRes?.data ?? []) as any[]).filter((a) => a.application_id !== winnerApp && inSameCarRace(a, now));
  if (!agreements.length) return out;

  const appIds = [...new Set(agreements.map((a) => String(a.application_id)))];
  const appRes = await admin
    .from("applications")
    .select("id,full_name,phone,sms_consent,status,vehicle_id,deleted_at")
    .in("id", appIds);
  const apps = new Map<string, any>(((appRes?.data ?? []) as any[]).map((a) => [String(a.id), a]));

  const gate = await gateNow(admin, deps);
  const stripe = await stripeOrNull(deps);
  const mark: CarTakenMark = { at: now.toISOString(), vehicle_id: input.vehicleId, winner_rental_id: winnerRental, winner_application_id: winnerApp };

  for (const ag of agreements) {
    const app = apps.get(String(ag.application_id));
    if (!app || app.deleted_at) { out.skipped.push({ agreementId: ag.id, reason: "no_applicant" }); continue; }
    // An applicant who is already renting or holding another car is not in this race.
    if (!["approved"].includes(String(app.status ?? "").toLowerCase())) { out.skipped.push({ agreementId: ag.id, reason: "not_approved" }); continue; }

    // 1. Mark (conditional on not already marked, so a re-run is a no-op).
    const metadata = { ...((ag.metadata && typeof ag.metadata === "object") ? ag.metadata : {}), car_taken: mark };
    const upd = await admin.from("agreements").update({ metadata }).eq("id", ag.id).in("status", [...OPEN_AGREEMENT_STATUSES]).select("id,metadata");
    if (upd?.error) { out.skipped.push({ agreementId: ag.id, reason: "mark_failed" }); continue; }
    out.marked.push(String(ag.id));

    // 2. Free the applicant to get another car.
    await admin.from("applications").update({ vehicle_id: null }).eq("id", app.id).eq("vehicle_id", input.vehicleId);

    // 2b. Waitlist them (first come, first served; no position is ever sent).
    const wl = await enrollCarTakenWaitlist(admin, String(app.id), now);
    if (wl === "added") out.waitlisted.push(String(app.id));

    // 3. Turn off their open Reservation Fee link.
    const fee = await feeRowFor(admin, String(app.id), String(ag.id));
    const feePaid = fee && ["paid", "pending"].includes(String(fee.status));
    const session = (ag.metadata as any)?.reservation_fee_checkout?.session_id ?? null;
    const link = feePaid ? "none" : await expireCheckout(stripe, session ? String(session) : null);
    if (fee && !feePaid && link !== "complete") {
      const note = `${String(fee.notes ?? "")} Car Taken: payment link turned off.`.trim().slice(0, 400);
      await admin.from("payments").update({ status: "expired", notes: note }).eq("id", fee.id).in("status", UNPAID_FEE_STATUSES);
    }

    await audit(admin, {
      action: "agreement.car_taken",
      summary: `Car Taken: another applicant paid the Reservation Fee first. Agreement left as ${ag.status}, not voided.`,
      entityId: String(ag.id),
      metadata: { application_id: app.id, vehicle_id: input.vehicleId, winner_rental_id: winnerRental, winner_application_id: winnerApp, payment_link: link, fee_status: fee?.status ?? null },
    });

    // 4. Queue the text.
    if (feePaid || link === "complete") { out.skipped.push({ agreementId: ag.id, reason: "fee_paid" }); continue; }
    if (gate !== "send") { out.skipped.push({ agreementId: ag.id, reason: gate === "off" ? "switch_off" : "held" }); continue; }
    if (!app.phone || app.sms_consent !== true) { out.skipped.push({ agreementId: ag.id, reason: "no_sms_consent" }); continue; }
    const scheduled = withinTextingHours(now) ? now : nextTextingWindowStart(now);
    const ins = await admin.from(CAR_TAKEN_JOBS_TABLE).insert({
      agreement_id: ag.id,
      application_id: app.id,
      vehicle_id: input.vehicleId,
      winner_rental_id: winnerRental,
      scheduled_for: scheduled.toISOString(),
    });
    if (ins?.error) {
      const code = String(ins.error.code ?? "");
      const why = code === "23505" ? "already_queued" : MISSING.test(String(ins.error.message ?? "") + code) ? "migration_missing" : "queue_failed";
      out.skipped.push({ agreementId: ag.id, reason: why });
      continue;
    }
    out.queued += 1;
  }

  if (out.queued && deps.sendNow !== false) {
    try {
      await processCarTakenNotices(admin, { now, applicationIds: appIds, sendSms: deps.sendSms, gate: deps.gate });
    } catch (e) {
      console.error("[first-to-pay] immediate send failed", (e as Error)?.message ?? e);
    }
  }
  return out;
}

export type SendCarTakenSms = (admin: Admin, input: { applicationId: string; vehicleId: string; body: string }) => Promise<boolean>;

async function defaultSendSms(admin: Admin, input: { applicationId: string; vehicleId: string; body: string }): Promise<boolean> {
  const { data: app } = await admin.from("applications").select("id,phone,sms_consent").eq("id", input.applicationId).maybeSingle();
  if (!app?.phone || app.sms_consent !== true) return false;
  const { sendSms } = await import("@/lib/sms.server");
  try {
    const res = await sendSms({
      to: app.phone,
      body: input.body,
      kind: CAR_TAKEN_SMS_KIND,
      applicationId: input.applicationId,
      vehicleId: input.vehicleId,
      requireConsent: true,
    });
    return !!res?.ok;
  } catch (e) {
    console.error("[first-to-pay] car taken sms failed", (e as Error)?.message ?? e);
    return false;
  }
}

/**
 * Send queued Car Taken texts that are due. Outside 8 AM to 9 PM ET a due job
 * is moved to the next 8 AM instead. The switch is checked again here, so Off
 * sends nothing. The wording is the saved Car Taken template with the
 * applicant's first name filled at send time.
 */
export async function processCarTakenNotices(
  admin: Admin,
  opts: { now?: Date; applicationIds?: string[]; sendSms?: SendCarTakenSms; gate?: "send" | "off" | "held"; countOtherCars?: (vehicleId: string) => Promise<number> } = {},
): Promise<{ sent: number; failed: number; deferred: number; skipped: number }> {
  const now = opts.now ?? new Date();
  const out = { sent: 0, failed: 0, deferred: 0, skipped: 0 };
  const gate = opts.gate ?? (await gateNow(admin, {}));
  if (gate !== "send") return { ...out, skipped: 1 };

  let q = admin
    .from(CAR_TAKEN_JOBS_TABLE)
    .select("id,agreement_id,application_id,vehicle_id,scheduled_for")
    .is("sent_at", null)
    .is("cancelled_at", null)
    .lte("scheduled_for", now.toISOString());
  if (opts.applicationIds?.length) q = q.in("application_id", opts.applicationIds);
  const { data: jobs, error } = await q.limit(50);
  if (error) {
    if (!MISSING.test(String(error.message ?? "") + String(error.code ?? ""))) console.error("[first-to-pay] job read failed", error.message);
    return out;
  }
  if (!Array.isArray(jobs) || !jobs.length) return out;

  const send = opts.sendSms ?? defaultSendSms;
  const { loadWaitlistTextTemplates } = await import("@/lib/waitlist-texts.server");
  const templates = await loadWaitlistTextTemplates(admin);
  for (const job of jobs) {
    if (!withinTextingHours(now)) {
      await admin.from(CAR_TAKEN_JOBS_TABLE).update({ scheduled_for: nextTextingWindowStart(now).toISOString() }).eq("id", job.id).is("sent_at", null);
      out.deferred += 1;
      continue;
    }
    // Claim the job first so two runs never send twice.
    const claim = await admin
      .from(CAR_TAKEN_JOBS_TABLE)
      .update({ sent_at: now.toISOString(), error: null })
      .eq("id", job.id)
      .is("sent_at", null)
      .select("id");
    if (claim?.error || !((claim?.data ?? []) as any[]).length) { out.skipped += 1; continue; }
    const app = await admin.from("applications").select("full_name").eq("id", job.application_id).maybeSingle();
    const body = carTakenSms(app?.data?.full_name ?? null, templates.carTaken);
    const ok = await send(admin, { applicationId: String(job.application_id), vehicleId: String(job.vehicle_id), body });
    if (ok) {
      await admin.from(CAR_TAKEN_JOBS_TABLE).update({ body }).eq("id", job.id);
      out.sent += 1;
    } else {
      // Not resent automatically: the outcome of a failed provider call is unknown.
      await admin.from(CAR_TAKEN_JOBS_TABLE).update({ error: "send_failed", body }).eq("id", job.id);
      out.failed += 1;
    }
  }
  return out;
}

/** Hook used right after a Reservation Fee hold: settle the race for that car. */
export async function settleAfterHold(admin: Admin, rentalId: string, deps: SettleDeps = {}): Promise<SettleResult | null> {
  const r = await admin.from("rentals").select("id,application_id,vehicle_id,status").eq("id", rentalId).maybeSingle();
  const row = r?.data;
  if (!row?.vehicle_id || !(HOLDING_RENTAL_STATUSES as readonly string[]).includes(String(row.status))) return null;
  return settleCarTaken(admin, { vehicleId: String(row.vehicle_id), winnerApplicationId: row.application_id ? String(row.application_id) : null, winnerRentalId: String(row.id) }, deps);
}
