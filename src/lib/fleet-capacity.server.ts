/**
 * Server side of fleet capacity and the approved-applicant waitlist.
 *
 * Side effects (holds, notices, team alerts, FLEET webhooks) fail closed and
 * never block the write that triggered them. Customer emails and texts are
 * gated by the Automations switch `waitlist_joined_notice` (default OFF).
 * Staff alerts and the vehicle_available webhook are gated by
 * team_alerts.vehicle_available (default OFF).
 *
 * Schema: supabase/migrations/20261126214500_capacity_waitlist.sql (not applied
 * by this PR). Missing columns or tables are tolerated: we retry without
 * them or skip the queued send.
 */
import {
  WAITLIST_JOINED_AUTOMATION_KEY,
  WAITLIST_JOINED_EMAIL_WORKFLOW,
  WAITLIST_JOINED_SMS_KIND,
  WAITLIST_CAR_AVAILABLE_AUTOMATION_KEY,
  WAITLIST_CAR_AVAILABLE_JOBS_TABLE,
  WAITLIST_CAR_AVAILABLE_SMS_KIND,
  carOpeningKey,
  assignQueuePositions,
  countFleetCapacity,
  nextTextingWindowStart,
  vehicleAvailableAlertCopy,
  vehicleAvailablePayload,
  waitlistJoinedEmailHtml,
  waitlistJoinedSms,
  type QueueCandidate,
  type WaitlistWebhookEntry,
} from "@/lib/fleet-capacity";
import { withinTextingHours } from "@/lib/failed-payment-link";

type Admin = any;

export type ApprovedWaitlistEntry = {
  applicationId: string;
  fullName: string;
  status: string | null;
  addedAt: string;
  approvedAt: string | null;
  source: string | null;
  position: number;
  smsConsent: boolean;
};

const MISSING = /does not exist|schema cache|42703|PGRST204/i;

export function schemaMissing(error: { message?: string; code?: string } | null | undefined): boolean {
  return MISSING.test(String(error?.message ?? "") + String(error?.code ?? ""));
}

/**
 * Unarchived Available cars that are not on an active rental.
 * A failed or truncated read returns null — never 0 — so a city page
 * does not flip to the waitlist because a count could not be finished.
 */
export async function readFleetCapacity(admin: Admin): Promise<number | null> {
  try {
    const { completeRead, readInBatches } = await import("@/lib/waitlist-reads.server");
    const vehicles = await completeRead((from, to) =>
      admin.from("vehicles").select("id,status,archived_at", { count: "exact" }).order("id").range(from, to),
    );
    const ids = vehicles
      .filter((v: any) => !v.archived_at && String(v.status ?? "").toLowerCase() === "available")
      .map((v: any) => v.id as string);
    let busy: string[] = [];
    if (ids.length) {
      const rentals = await readInBatches(ids, (slice, from, to) =>
        admin.from("rentals").select("id,vehicle_id", { count: "exact" }).in("vehicle_id", slice).eq("status", "active").order("id").range(from, to),
      );
      busy = rentals.map((r: any) => r.vehicle_id).filter(Boolean);
    }
    return countFleetCapacity(vehicles, busy);
  } catch (e) {
    console.error("[capacity-waitlist] count failed", (e as Error)?.message ?? e);
    return null;
  }
}

export async function listApprovedWaitlist(admin: Admin): Promise<ApprovedWaitlistEntry[]> {
  const { data: holds, error } = await admin
    .from("application_waitlist_holds")
    .select("id,application_id,added_at,source")
    .is("removed_at", null);
  let rows = holds as any[] | null;
  if (error && MISSING.test(String(error.message ?? "") + String(error.code ?? ""))) {
    const fallback = await admin
      .from("application_waitlist_holds")
      .select("id,application_id,added_at")
      .is("removed_at", null);
    if (fallback.error || !Array.isArray(fallback.data)) return [];
    rows = fallback.data;
  } else if (error || !Array.isArray(rows)) {
    return [];
  }
  if (!rows || !rows.length) return [];
  const ids = rows.map((r) => r.application_id);
  const { data: apps, error: aErr } = await admin
    .from("applications")
    .select("id,full_name,status,created_at,approved_at,sms_consent,deleted_at")
    .in("id", ids)
    .is("deleted_at", null);
  let appRows = apps as any[] | null;
  if (aErr && MISSING.test(String(aErr.message ?? "") + String(aErr.code ?? ""))) {
    const fallback = await admin
      .from("applications")
      .select("id,full_name,status,created_at,sms_consent,deleted_at")
      .in("id", ids)
      .is("deleted_at", null);
    if (fallback.error || !Array.isArray(fallback.data)) return [];
    appRows = fallback.data;
  } else if (aErr || !Array.isArray(appRows)) {
    return [];
  }
  if (!appRows) return [];
  const byId = new Map(appRows.map((a) => [a.id, a]));
  const candidates: (QueueCandidate & { fullName: string; status: string | null; source: string | null; smsConsent: boolean; addedAt: string; approvedAt: string | null })[] = [];
  for (const h of rows) {
    const a = byId.get(h.application_id);
    if (!a) continue;
    candidates.push({
      id: a.id,
      approvedAt: a.approved_at ?? null,
      addedAt: h.added_at,
      createdAt: a.created_at ?? null,
      fullName: a.full_name ?? "Applicant",
      status: a.status ?? null,
      source: h.source ?? null,
      smsConsent: a.sms_consent === true,
    });
  }
  const positions = new Map(assignQueuePositions(candidates).map((p) => [p.id, p.position]));
  return candidates
    .map((c) => ({
      applicationId: c.id,
      fullName: c.fullName,
      status: c.status,
      addedAt: c.addedAt,
      approvedAt: c.approvedAt,
      source: c.source,
      position: positions.get(c.id) ?? 0,
      smsConsent: c.smsConsent,
    }))
    .sort((a, b) => a.position - b.position);
}

export type CapacityEffectResult = {
  capacityBefore: number | null;
  capacityAfter: number | null;
  enrolled: number;
  released: number;
  opened: boolean;
};

/**
 * After a vehicle or rental write: if capacity is 0, enroll approved
 * applicants; if it just left 0, alert Rosa and FLEET (when that switch is on).
 * After a rental becomes active, drop that applicant from the queue.
 */
export async function applyCapacitySideEffects(
  admin: Admin,
  opts: {
    vehicleId?: string | null;
    applicationId?: string | null;
    capacityBefore?: number | null;
    now?: Date;
    /** Close this applicant's hold (rental activated, declined, closed). */
    releaseApplicationId?: string | null;
    /** Staff user who closed the hold. Required for a manual hold. */
    removedBy?: string | null;
  } = {},
): Promise<CapacityEffectResult> {
  const now = opts.now ?? new Date();
  const out: CapacityEffectResult = {
    capacityBefore: opts.capacityBefore ?? null,
    capacityAfter: null,
    enrolled: 0,
    released: 0,
    opened: false,
  };
  if (opts.releaseApplicationId) {
    out.released = await releaseHold(admin, opts.releaseApplicationId, opts.removedBy ?? null);
  }
  const after = await readFleetCapacity(admin);
  out.capacityAfter = after;
  if (after === 0) {
    out.enrolled = await enrollApprovedApplicants(admin, { now });
  }
  const before = opts.capacityBefore;
  if (before === 0 && after != null && after > 0) {
    out.opened = true;
    await notifyCarAvailable(admin, { vehicleId: opts.vehicleId ?? null, now });
    try {
      await queueCarAvailableTexts(admin, { openingKey: carOpeningKey(opts.vehicleId ?? null, now), vehicleId: opts.vehicleId ?? null, now });
    } catch (e) {
      console.error("[capacity-waitlist] car available texts failed", (e as Error)?.message ?? e);
    }
  }
  return out;
}

export function scheduleCapacitySideEffects(
  admin: Admin,
  opts: Parameters<typeof applyCapacitySideEffects>[1] = {},
): void {
  void applyCapacitySideEffects(admin, opts).catch((e) =>
    console.error("[capacity-waitlist] side effects failed", (e as Error)?.message ?? e),
  );
}

/**
 * Rental statuses that already have a car for the applicant. An applicant with
 * one of these is never auto-waitlisted (Kameron, Dec 9 2026: his pending
 * reservation took the last car and he was enrolled anyway).
 */
export const NO_WAITLIST_RENTAL_STATUSES = ["active", "pending_reservation", "reserved", "on_hold"] as const;

/** Eligible: approved, not deleted, no active or pending rental, not already held. */
export async function enrollApprovedApplicants(
  admin: Admin,
  opts: { now?: Date; onlyApplicationId?: string } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const apps = await readApprovedApplications(admin, opts.onlyApplicationId);
  if (!apps.length) return 0;

  const ids = apps.map((a: any) => a.id as string);
  let heldRows: any[] = [];
  let rentalRows: any[] = [];
  try {
    const { readInBatches } = await import("@/lib/waitlist-reads.server");
    [heldRows, rentalRows] = await Promise.all([
      readInBatches(ids, (slice, from, to) =>
        admin.from("application_waitlist_holds").select("id,application_id", { count: "exact" }).in("application_id", slice).is("removed_at", null).order("id").range(from, to),
      ),
      readInBatches(ids, (slice, from, to) =>
        admin.from("rentals").select("id,application_id", { count: "exact" }).in("application_id", slice).in("status", [...NO_WAITLIST_RENTAL_STATUSES]).order("id").range(from, to),
      ),
    ]);
  } catch (e) {
    console.error("[capacity-waitlist] enroll read failed", (e as Error)?.message ?? e);
    return 0;
  }
  const held = new Set(heldRows.map((h) => h.application_id as string));
  const renting = new Set(rentalRows.map((r) => r.application_id).filter(Boolean) as string[]);

  const added: string[] = [];
  for (const app of apps) {
    if (held.has(app.id) || renting.has(app.id)) continue;
    const inserted = await insertHold(admin, app.id, now);
    if (!inserted) continue;
    added.push(app.id);
    held.add(app.id);
  }
  if (added.length) {
    const queue = await listApprovedWaitlist(admin);
    const just = new Set(added);
    for (const entry of queue) {
      if (just.has(entry.applicationId)) await queueJoinedNotices(admin, entry, now);
    }
  }
  return added.length;
}

async function readApprovedApplications(admin: Admin, onlyApplicationId?: string): Promise<any[]> {
  const full = "id,full_name,status,created_at,approved_at,sms_consent,email,phone,deleted_at";
  const fallback = "id,full_name,status,created_at,sms_consent,email,phone,deleted_at";
  const probe = await admin.from("applications").select("id,approved_at").limit(1);
  const columns = probe.error && schemaMissing(probe.error) ? fallback : full;
  if (probe.error && !schemaMissing(probe.error)) return [];
  try {
    const { completeRead } = await import("@/lib/waitlist-reads.server");
    return await completeRead((from, to) => {
      let q = admin
        .from("applications")
        .select(columns, { count: "exact" })
        .eq("status", "approved")
        .is("deleted_at", null)
        .order("id")
        .range(from, to);
      if (onlyApplicationId) q = q.eq("id", onlyApplicationId);
      return q;
    });
  } catch (e) {
    console.error("[capacity-waitlist] approved read failed", (e as Error)?.message ?? e);
    return [];
  }
}

async function insertHold(admin: Admin, applicationId: string, now: Date): Promise<boolean> {
  // added_by stays null: this row is the capacity rule, not a person.
  // The migration allows that only when source is auto_capacity.
  // Before that migration, added_by is NOT NULL and this insert fails closed.
  const withSource = await admin.from("application_waitlist_holds").insert({
    application_id: applicationId,
    added_at: now.toISOString(),
    source: "auto_capacity",
  });
  if (!withSource.error) return true;
  if (String(withSource.error.code) === "23505") return false;
  if (!schemaMissing(withSource.error)) {
    console.error("[capacity-waitlist] hold insert failed", withSource.error.message);
    return false;
  }
  const plain = await admin.from("application_waitlist_holds").insert({
    application_id: applicationId,
    added_at: now.toISOString(),
  });
  if (plain.error) {
    if (String(plain.error.code) === "23505") return false;
    console.error("[capacity-waitlist] hold insert failed", plain.error.message);
    return false;
  }
  return true;
}

/**
 * After Activate Rental: close the renter's hold inside the request (awaited),
 * then run the rest of the capacity side effects through keepAlive so they are
 * not cut off when the response is sent. A bare void promise was cut off on
 * Dec 15 2026 and left Kameron's hold open (Drivers showed Waitlist #8).
 * Never throws.
 */
export async function releaseActivatedRenterHold(
  admin: Admin,
  opts: {
    applicationId: string;
    vehicleId?: string | null;
    removedBy: string | null;
    keepAlive?: (work: Promise<unknown>) => Promise<unknown>;
  },
): Promise<number> {
  let released = 0;
  try {
    released = await releaseHold(admin, opts.applicationId, opts.removedBy);
  } catch (e) {
    console.error("[capacity-waitlist] activation hold release failed", (e as Error)?.message ?? e);
  }
  try {
    const after = await readFleetCapacity(admin);
    const capacityBefore = after == null ? null : after + 1;
    const work = applyCapacitySideEffects(admin, { vehicleId: opts.vehicleId ?? null, capacityBefore });
    if (opts.keepAlive) await opts.keepAlive(work);
    else await work;
  } catch (e) {
    console.error("[capacity-waitlist] activation side effects failed", (e as Error)?.message ?? e);
  }
  return released;
}

/**
 * Close an open hold. A staff user is recorded in removed_by.
 * With no user (a FLEET decline), only an auto_capacity hold can close,
 * and only after the migration allows that. A manual hold stays until
 * a person removes it. Never throws.
 */
export async function releaseApplicationHold(admin: Admin, applicationId: string, removedBy: string | null): Promise<number> {
  return releaseHold(admin, applicationId, removedBy);
}

async function releaseHold(admin: Admin, applicationId: string, removedBy: string | null): Promise<number> {
  const removedAt = new Date().toISOString();
  if (removedBy) {
    const { data, error } = await admin
      .from("application_waitlist_holds")
      .update({ removed_at: removedAt, removed_by: removedBy })
      .eq("application_id", applicationId)
      .is("removed_at", null)
      .select("id");
    if (error) {
      console.error("[capacity-waitlist] hold release failed", error.message);
      return 0;
    }
    return Array.isArray(data) ? data.length : 0;
  }
  const auto = await admin
    .from("application_waitlist_holds")
    .update({ removed_at: removedAt })
    .eq("application_id", applicationId)
    .in("source", ["auto_capacity", "car_taken"])
    .is("removed_at", null)
    .select("id");
  if (auto.error) {
    if (!schemaMissing(auto.error)) console.error("[capacity-waitlist] hold release failed", auto.error.message);
    return 0;
  }
  return Array.isArray(auto.data) ? auto.data.length : 0;
}

/** Read capacity, run the write, then apply side effects. The write's errors still propagate. */
export async function aroundCapacityChange(
  admin: Admin,
  vehicleId: string | null | undefined,
  write: () => Promise<unknown>,
): Promise<void> {
  let capacityBefore: number | null = null;
  try {
    capacityBefore = await readFleetCapacity(admin);
  } catch {
    capacityBefore = null;
  }
  await write();
  scheduleCapacitySideEffects(admin, { vehicleId: vehicleId ?? null, capacityBefore });
}

async function queueJoinedNotices(admin: Admin, entry: ApprovedWaitlistEntry, now: Date): Promise<void> {
  const { gateFor, loadAutomationControls } = await import("@/lib/automation-controls.server");
  const gate = gateFor(await loadAutomationControls(admin), WAITLIST_JOINED_AUTOMATION_KEY);
  if (gate !== "send") return;
  const whenSms = nextTextingWindowStart(now);
  await enqueueNotice(admin, {
    applicationId: entry.applicationId,
    channel: "email",
    position: entry.position,
    scheduledFor: now,
  });
  if (entry.smsConsent) {
    await enqueueNotice(admin, {
      applicationId: entry.applicationId,
      channel: "sms",
      position: entry.position,
      scheduledFor: whenSms,
    });
  }
  // Try to send anything already due (email now; SMS if inside hours).
  await processWaitlistNotices(admin, { now, applicationId: entry.applicationId });
}

async function enqueueNotice(
  admin: Admin,
  row: { applicationId: string; channel: "email" | "sms"; position: number; scheduledFor: Date },
): Promise<void> {
  const { error } = await admin.from("waitlist_notice_jobs").insert({
    application_id: row.applicationId,
    kind: "joined",
    channel: row.channel,
    position: row.position,
    scheduled_for: row.scheduledFor.toISOString(),
  });
  if (error && String(error.code) === "23505") return;
  if (error && MISSING.test(String(error.message ?? "") + String(error.code ?? ""))) {
    // Migration not applied: send immediately only when the send is due now.
    return;
  }
  if (error) console.error("[capacity-waitlist] notice enqueue failed", error.message);
}

export async function processWaitlistNotices(
  admin: Admin,
  opts: { now?: Date; applicationId?: string; sendEmail?: typeof sendJoinedEmail; sendSms?: typeof sendJoinedSms } = {},
): Promise<{ sent: number; failed: number; skipped: number }> {
  const now = opts.now ?? new Date();
  const out = { sent: 0, failed: 0, skipped: 0 };
  const { gateFor, loadAutomationControls } = await import("@/lib/automation-controls.server");
  const gate = gateFor(await loadAutomationControls(admin), WAITLIST_JOINED_AUTOMATION_KEY);
  if (gate !== "send") return { ...out, skipped: 1 };

  let q = admin
    .from("waitlist_notice_jobs")
    .select("id,application_id,channel,position,scheduled_for")
    .eq("kind", "joined")
    .is("sent_at", null)
    .lte("scheduled_for", now.toISOString());
  if (opts.applicationId) q = q.eq("application_id", opts.applicationId);
  const { data: jobs, error } = await q.limit(50);
  if (error) {
    if (!MISSING.test(String(error.message ?? "") + String(error.code ?? ""))) {
      console.error("[capacity-waitlist] notice read failed", error.message);
    }
    return out;
  }
  if (!Array.isArray(jobs) || !jobs.length) return out;

  const sendEmail = opts.sendEmail ?? sendJoinedEmail;
  const sendSms = opts.sendSms ?? sendJoinedSms;
  for (const job of jobs) {
    if (job.channel === "sms" && !withinTextingHours(now)) {
      await admin
        .from("waitlist_notice_jobs")
        .update({ scheduled_for: nextTextingWindowStart(now).toISOString() })
        .eq("id", job.id)
        .is("sent_at", null);
      out.skipped += 1;
      continue;
    }
    const ok = job.channel === "email"
      ? await sendEmail(admin, job.application_id, job.position)
      : await sendSms(admin, job.application_id, job.position);
    if (ok) {
      await admin.from("waitlist_notice_jobs").update({ sent_at: now.toISOString(), error: null }).eq("id", job.id);
      out.sent += 1;
    } else {
      await admin.from("waitlist_notice_jobs").update({ error: "send_failed" }).eq("id", job.id);
      out.failed += 1;
    }
  }
  return out;
}

async function sendJoinedEmail(admin: Admin, applicationId: string, position: number): Promise<boolean> {
  const { data: app } = await admin.from("applications").select("id,full_name,email").eq("id", applicationId).maybeSingle();
  if (!app?.email) return false;
  const { sendEmail } = await import("@/lib/email.server");
  const { getBusinessPhone } = await import("@/lib/company.server");
  const companyPhone = (await getBusinessPhone(admin)).display;
  const msg = waitlistJoinedEmailHtml({ fullName: app.full_name, position, companyPhone });
  try {
    const res = await sendEmail({
      to: app.email,
      subject: msg.subject,
      html: msg.html,
      track: { workflow: WAITLIST_JOINED_EMAIL_WORKFLOW },
      idempotencyKey: `waitlist-joined:${applicationId}`,
    });
    return !!res?.ok;
  } catch (e) {
    console.error("[capacity-waitlist] joined email failed", (e as Error)?.message ?? e);
    return false;
  }
}

async function sendJoinedSms(admin: Admin, applicationId: string, position: number): Promise<boolean> {
  const { data: app } = await admin
    .from("applications")
    .select("id,phone,sms_consent")
    .eq("id", applicationId)
    .maybeSingle();
  if (!app?.phone || app.sms_consent !== true) return false;
  const { sendSms } = await import("@/lib/sms.server");
  try {
    const res = await sendSms({
      to: app.phone,
      body: waitlistJoinedSms(position),
      kind: WAITLIST_JOINED_SMS_KIND,
      applicationId,
      requireConsent: true,
    });
    return !!res?.ok;
  } catch (e) {
    console.error("[capacity-waitlist] joined sms failed", (e as Error)?.message ?? e);
    return false;
  }
}

export async function notifyCarAvailable(
  admin: Admin,
  opts: { vehicleId: string | null; now?: Date } = { vehicleId: null },
): Promise<{ alert: string; webhook: string | null }> {
  const queue = await listApprovedWaitlist(admin);
  const waitlist: WaitlistWebhookEntry[] = queue.map((e) => ({
    lead_id: e.applicationId,
    position: e.position,
    name: e.fullName,
  }));
  let label = "A car";
  if (opts.vehicleId) {
    const { data: v } = await admin
      .from("vehicles")
      .select("unit_number,year,make,model")
      .eq("id", opts.vehicleId)
      .maybeSingle();
    if (v) {
      const bits = [v.unit_number, [v.year, v.make, v.model].filter(Boolean).join(" ")].filter(Boolean);
      label = bits.join(", ") || label;
    }
  }
  const copy = vehicleAvailableAlertCopy({ vehicleLabel: label, count: waitlist.length, waitlist });
  const site = String(process.env.SITE_URL || "https://drivereal.com").replace(/\/$/, "");
  const link = `${site}/admin?tab=drivers&filter=waitlist`;
  const dedupe = `${opts.vehicleId ?? "fleet"}:${(opts.now ?? new Date()).toISOString().slice(0, 16)}`;

  const { loadTeamAlertSettings, sendTeamAlert } = await import("@/lib/team-alerts.server");
  const settings = await loadTeamAlertSettings(admin);
  const alertOut = await sendTeamAlert(admin, {
    kind: "vehicle_available",
    dedupeKey: dedupe,
    title: copy.title,
    status: copy.status,
    lines: copy.lines,
    link,
    vehicleId: opts.vehicleId,
  });

  let webhookId: string | null = null;
  if (settings.vehicle_available && opts.vehicleId) {
    const { enqueueFleetEvent, dispatchFleetWebhooks } = await import("@/lib/fleet-webhook.server");
    webhookId = await enqueueFleetEvent(admin, {
      event_type: "vehicle_available",
      dedupe_key: `vehicle_available:${dedupe}`,
      payload: vehicleAvailablePayload(opts.vehicleId, waitlist),
    });
    if (webhookId) {
      try { await dispatchFleetWebhooks(admin, { ids: [webhookId] }, { timeoutMs: 5000 }); } catch (e) {
        console.error("[capacity-waitlist] webhook dispatch failed", (e as Error)?.message ?? e);
      }
    }
  }
  return { alert: alertOut.status, webhook: webhookId };
}

// ---- Car Available text to the waitlist -------------------------------------
// When assignable capacity goes from 0 to more than 0, everyone with an open
// waitlist hold gets one text at once (no position, first come, first served).
// Switch waitlist_car_available (default Off). One job per hold per opening
// (unique application_id + opening_key), 8 AM to 9 PM ET, consent, STOP and
// DNC are checked by sendSms(requireConsent). Table from migration
// 20261229210000_waitlist_car_taken.sql; missing table = nothing queued.

export type SendCarAvailableSms = (admin: Admin, input: { applicationId: string; body: string; vehicleId: string | null }) => Promise<boolean>;

const CAR_AVAILABLE_NO_HOLD_RENTALS = ["active", "pending_reservation", "reserved", "on_hold"];

async function carAvailableGate(admin: Admin, gate?: "send" | "off" | "held"): Promise<"send" | "off" | "held"> {
  if (gate) return gate;
  const { gateFor, loadAutomationControls } = await import("@/lib/automation-controls.server");
  return gateFor(await loadAutomationControls(admin), WAITLIST_CAR_AVAILABLE_AUTOMATION_KEY);
}

export async function queueCarAvailableTexts(
  admin: Admin,
  opts: { openingKey: string; vehicleId?: string | null; now?: Date; gate?: "send" | "off" | "held"; sendSms?: SendCarAvailableSms; sendNow?: boolean },
): Promise<{ queued: number; skipped: { applicationId: string; reason: string }[]; gate: string }> {
  const now = opts.now ?? new Date();
  const out = { queued: 0, skipped: [] as { applicationId: string; reason: string }[], gate: "send" };
  const gate = await carAvailableGate(admin, opts.gate);
  out.gate = gate;
  if (gate !== "send") return out;
  const holds = await admin.from("application_waitlist_holds").select("id,application_id").is("removed_at", null);
  const holdRows = (holds?.data ?? []) as any[];
  if (holds?.error || !holdRows.length) return out;
  const ids = [...new Set(holdRows.map((h) => String(h.application_id)))];
  const [appsRes, rentRes] = await Promise.all([
    admin.from("applications").select("id,phone,sms_consent,deleted_at").in("id", ids),
    admin.from("rentals").select("id,application_id").in("application_id", ids).in("status", CAR_AVAILABLE_NO_HOLD_RENTALS),
  ]);
  const apps = new Map<string, any>(((appsRes?.data ?? []) as any[]).map((a) => [String(a.id), a]));
  const renting = new Set(((rentRes?.data ?? []) as any[]).map((r) => String(r.application_id)));
  const scheduled = withinTextingHours(now) ? now : nextTextingWindowStart(now);
  const queuedIds: string[] = [];
  for (const id of ids) {
    const app = apps.get(id);
    if (!app || app.deleted_at) { out.skipped.push({ applicationId: id, reason: "no_applicant" }); continue; }
    if (renting.has(id)) { out.skipped.push({ applicationId: id, reason: "renting" }); continue; }
    if (!app.phone || app.sms_consent !== true) { out.skipped.push({ applicationId: id, reason: "no_sms_consent" }); continue; }
    const ins = await admin.from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE).insert({
      application_id: id,
      opening_key: opts.openingKey,
      vehicle_id: opts.vehicleId ?? null,
      scheduled_for: scheduled.toISOString(),
    });
    if (ins?.error) {
      const code = String(ins.error.code ?? "");
      const why = code === "23505" ? "already_queued" : MISSING.test(String(ins.error.message ?? "") + code) || code === "42P01" || code === "PGRST205" ? "migration_missing" : "queue_failed";
      if (why === "queue_failed") console.error("[capacity-waitlist] car available enqueue failed", ins.error.message);
      out.skipped.push({ applicationId: id, reason: why });
      continue;
    }
    out.queued += 1;
    queuedIds.push(id);
  }
  if (queuedIds.length && opts.sendNow !== false) {
    await processCarAvailableTexts(admin, { now, gate: opts.gate, sendSms: opts.sendSms, applicationIds: queuedIds });
  }
  return out;
}

async function defaultSendCarAvailableSms(admin: Admin, input: { applicationId: string; body: string; vehicleId: string | null }): Promise<boolean> {
  const { data: app } = await admin.from("applications").select("id,phone,sms_consent").eq("id", input.applicationId).maybeSingle();
  if (!app?.phone || app.sms_consent !== true) return false;
  const { sendSms } = await import("@/lib/sms.server");
  try {
    const res = await sendSms({
      to: app.phone,
      body: input.body,
      kind: WAITLIST_CAR_AVAILABLE_SMS_KIND,
      applicationId: input.applicationId,
      vehicleId: input.vehicleId,
      requireConsent: true,
    });
    return !!res?.ok;
  } catch (e) {
    console.error("[capacity-waitlist] car available sms failed", (e as Error)?.message ?? e);
    return false;
  }
}

/** Send due Car Available texts. Outside 8 AM to 9 PM ET a job moves to the next 8 AM. Off sends nothing. */
export async function processCarAvailableTexts(
  admin: Admin,
  opts: { now?: Date; gate?: "send" | "off" | "held"; sendSms?: SendCarAvailableSms; applicationIds?: string[] } = {},
): Promise<{ sent: number; failed: number; deferred: number; skipped: number }> {
  const now = opts.now ?? new Date();
  const out = { sent: 0, failed: 0, deferred: 0, skipped: 0 };
  const gate = await carAvailableGate(admin, opts.gate);
  if (gate !== "send") return { ...out, skipped: 1 };
  let q = admin
    .from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE)
    .select("id,application_id,vehicle_id,opening_key,scheduled_for")
    .is("sent_at", null)
    .is("cancelled_at", null)
    .lte("scheduled_for", now.toISOString());
  if (opts.applicationIds?.length) q = q.in("application_id", opts.applicationIds);
  const { data: jobs, error } = await q.limit(100);
  if (error) {
    if (!MISSING.test(String(error.message ?? "") + String(error.code ?? "")) && !/42P01|PGRST205/.test(String(error.code ?? ""))) {
      console.error("[capacity-waitlist] car available read failed", error.message);
    }
    return out;
  }
  if (!Array.isArray(jobs) || !jobs.length) return out;
  const { loadWaitlistTextTemplates } = await import("@/lib/waitlist-texts.server");
  const { fillWaitlistText } = await import("@/lib/waitlist-texts");
  const templates = await loadWaitlistTextTemplates(admin);
  const send = opts.sendSms ?? defaultSendCarAvailableSms;
  for (const job of jobs) {
    if (!withinTextingHours(now)) {
      await admin.from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE).update({ scheduled_for: nextTextingWindowStart(now).toISOString() }).eq("id", job.id).is("sent_at", null);
      out.deferred += 1;
      continue;
    }
    // Still on the waitlist? A closed hold cancels the text.
    const hold = await admin.from("application_waitlist_holds").select("id").eq("application_id", job.application_id).is("removed_at", null).limit(1);
    if (!((hold?.data ?? []) as any[]).length) {
      await admin.from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE).update({ cancelled_at: now.toISOString(), error: "hold_closed" }).eq("id", job.id).is("sent_at", null);
      out.skipped += 1;
      continue;
    }
    // Claim first so two runs never send twice.
    const claim = await admin.from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE).update({ sent_at: now.toISOString(), error: null }).eq("id", job.id).is("sent_at", null).select("id");
    if (claim?.error || !((claim?.data ?? []) as any[]).length) { out.skipped += 1; continue; }
    const app = await admin.from("applications").select("full_name").eq("id", job.application_id).maybeSingle();
    const body = fillWaitlistText(templates.carAvailable, app?.data?.full_name ?? null);
    const ok = await send(admin, { applicationId: String(job.application_id), body, vehicleId: job.vehicle_id ?? null });
    if (ok) {
      await admin.from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE).update({ body }).eq("id", job.id);
      out.sent += 1;
    } else {
      await admin.from(WAITLIST_CAR_AVAILABLE_JOBS_TABLE).update({ body, error: "send_failed" }).eq("id", job.id);
      out.failed += 1;
    }
  }
  return out;
}

/** Stamp applications.approved_at when the column exists. Never blocks approval. */
export async function stampApprovedAt(admin: Admin, applicationId: string, at: Date = new Date()): Promise<void> {
  const { error } = await admin.from("applications").update({ approved_at: at.toISOString() }).eq("id", applicationId).is("approved_at", null);
  if (error && !MISSING.test(String(error.message ?? "") + String(error.code ?? ""))) {
    console.error("[capacity-waitlist] approved_at stamp failed", error.message);
  }
}
