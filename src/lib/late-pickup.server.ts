/**
 * Late pickup (Dolmar, t299s1618; SOP D25; 30 minutes per t309u). Changed Nov 30 2026 after a
 * renter who picked up 10 minutes after the cutoff was released and texted (Dolmar: "Next time for
 * the $50 release for no show, ask me first before sending that text. Since field reps are in the
 * field, things may happen to change timing."):
 *
 * Run every 5 minutes by /api/public/cron/renter-reminders. Switch "late_pickup_release" in Back
 * Office -> Automations, OFF until an Owner turns it on. For each Reserved rental whose pickup time
 * (Eastern) was 30 minutes to 6 hours ago, the job NEVER releases, keeps a fee or messages the
 * renter on its own. It:
 *
 *   1. skips the rental when it is already picked up (pickup checklist on file) or paid for the
 *      current period with autopay running (subscription on the rental, autopay on, a paid rent
 *      row, or an active Stripe subscription whose metadata names the rental);
 *   2. otherwise flags it once for Late Pickup Review (renter_reminder_sends key
 *      late_release:<rental>, status "review") and sends one team alert asking for approval.
 *
 * The release (rental cancelled, car back to Available, applicant's car cleared, Reservation Fee
 * kept, optional renter text) runs only from approveLatePickupRelease(), called when a Manager or
 * Owner approves it in Bookings or FLEET relays a named Manager/Owner approval through
 * /api/public/fleet/late-pickup-review. keepLatePickupReservation() closes the review with nothing
 * changed.
 *
 * Also, with the Reservation Fee switch on: a reservation still showing the fee as pending is
 * marked held once the fee is paid (e.g. the payment settled through the webhook after signing).
 */
import { readReservationDetails } from "@/lib/reservations";
import { slotIso, PICKUP_TIMEZONE } from "@/lib/pickup-schedule";
import { tableMissing } from "@/lib/fleet-api.server";
import { textingHours, timeLabel } from "@/lib/renter-reminders.server";

type Admin = any;
export const LATE_PICKUP_KEY = "late_pickup_release";
/** Minutes after the pickup time before the car is released (Dolmar t309u: 30, "more fair for the renter"; was 15). */
export const LATE_MINUTES = 30;
const MAX_LATE_HOURS = 6;
const PHONE = "(888) 833-8280";

export type LatePickupDeps = {
  now?: () => Date;
  gate?: "send" | "off" | "held";
  sendSms?: (a: any) => Promise<any>;
  sendEmail?: (a: any) => Promise<any>;
  teamAlert?: (admin: Admin, alert: any) => Promise<any>;
  audit?: (e: any) => Promise<void>;
  feeEnabled?: boolean;
  dryRun?: boolean;
  /** Skips the settings read. Absent reads app_settings (default: case by case). */
  creditPolicy?: { mode: "auto" | "case_by_case" | "off"; days: number };
  /** Staff-text pause check by the renter's phone. True = do not message the renter. */
  staffPaused?: (admin: Admin, phone: string | null, now: Date) => Promise<boolean>;
  /**
   * Active Stripe subscription for a rental (metadata rental_id). Absent: searched in Stripe.
   * Null on any error, which means "not known paid": the rental is flagged for review, which is safe.
   */
  activeSubscriptionForRental?: (rentalId: string) => Promise<string | null>;
};

export function latePickupSms(f: { time: string; feeKept: number | null }): string {
  const fee = f.feeKept ? ` Your $${Number.isInteger(f.feeKept) ? f.feeKept : f.feeKept.toFixed(2)} Reservation Fee is non-refundable for a missed pickup.` : "";
  return `Real Rentals: We missed you! We held your car until ${LATE_MINUTES} minutes after your ${timeLabel(f.time)} ET pickup, and it has now been released.${fee} Still want a car? Reply here or call ${PHONE} to rebook. Reply STOP to opt out.`;
}

export function latePickupEmail(f: { firstName: string; time: string; feeKept: number | null }): { subject: string; html: string } {
  const p = (t: string) => `<p style="color:#444;font-size:15px;line-height:1.55">${t}</p>`;
  const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    subject: "Your REAL RENTALS Pickup Was Released",
    html: `<div style="font-family:Arial,Helvetica,sans-serif;padding:24px;max-width:560px"><h1 style="font-size:20px;color:#111">Your pickup was released</h1>${p(`Hi ${esc(f.firstName)}, we held your car until ${LATE_MINUTES} minutes after your ${esc(timeLabel(f.time))} ET pickup, and it has now been released.`)}${f.feeKept ? p(`Your $${f.feeKept.toFixed(2)} Reservation Fee is non-refundable for a missed pickup.`) : ""}${p(`To rebook, reply to this email or call ${PHONE}.`)}</div>`,
  };
}

/** Minutes late now (negative = before the pickup time). */
export function minutesLate(startDate: string, time: string, now: Date): number {
  return (now.getTime() - new Date(slotIso(startDate, time, PICKUP_TIMEZONE)).getTime()) / 60_000;
}

export type LateOutcome = { rental_id: string; status: string; detail?: string };

/** Claim key shared by the review flag and the approved release. */
export const lateReleaseKey = (rentalId: string) => `late_release:${rentalId}`;
/** Claim statuses: review = waiting on a Manager/Owner; released / kept = decided. */
export type LateReviewStatus = "review" | "released" | "kept";

const RENTAL_COLS = "id,status,application_id,vehicle_id,start_date,reservation_note,reservation_deposit_status,reservation_deposit_required,stripe_subscription_id,autopay_active";

async function stripeActiveSubscription(rentalId: string): Promise<string | null> {
  try {
    const { stripeClient } = await import("@/lib/reservation-fee-core.server");
    const stripe = await stripeClient({});
    if (!stripe?.subscriptions?.search) return null;
    const res = await stripe.subscriptions.search({ query: `metadata['rental_id']:'${rentalId}' AND status:'active'`, limit: 1 });
    return (res?.data?.[0]?.id as string | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * Why a late Reserved rental must be left alone, or null when it may be flagged for review.
 * Picked up (pickup checklist on file) or paid for the current period with autopay running.
 */
export async function latePickupSkipReason(admin: Admin, r: any, deps: Pick<LatePickupDeps, "activeSubscriptionForRental"> = {}): Promise<string | null> {
  const ho = await admin.from("pickup_handovers").select("rental_id").eq("rental_id", r.id).maybeSingle();
  if (ho?.error && !tableMissing(ho.error, "pickup_handovers")) return "could not read the pickup checklist";
  if (ho?.data) return "picked up (pickup checklist started)";
  if (r.stripe_subscription_id) return "paid: autopay subscription on the rental";
  if (r.autopay_active === true) return "paid: autopay on";
  const rent = await admin.from("payments").select("id,reason,status,type").eq("rental_id", r.id).eq("status", "paid").limit(10);
  const paidRent = ((rent?.data ?? []) as any[]).some((p) => p.type === "rent" || (p.reason && p.reason !== "reservation_fee" && /rent/i.test(String(p.reason))));
  if (paidRent) return "paid: week 1 rent recorded";
  const sub = await (deps.activeSubscriptionForRental ?? stripeActiveSubscription)(r.id).catch(() => null);
  if (sub) return `paid: active subscription ${sub}`;
  return null;
}

export async function runLatePickups(admin: Admin, deps: LatePickupDeps = {}): Promise<{ ok: boolean; reason?: string; outcomes: LateOutcome[] }> {
  const now = deps.now ? deps.now() : new Date();
  const outcomes: LateOutcome[] = [];

  let feeOn = deps.feeEnabled;
  if (feeOn === undefined) {
    const { loadReservationFeeSettings } = await import("@/lib/reservation-fee.server");
    feeOn = (await loadReservationFeeSettings(admin)).enabled;
  }

  let gate = deps.gate;
  if (!gate) {
    const { gateFor, loadAutomationControls } = await import("@/lib/automation-controls.server");
    gate = gateFor(await loadAutomationControls(admin), LATE_PICKUP_KEY);
  }

  // A review nobody hears about is useless: the team alert claim table must exist.
  if (gate === "send" && !deps.teamAlert) {
    const t = await admin.from("team_alert_sends").select("key").limit(1);
    if (t?.error && tableMissing(t.error, "team_alert_sends")) gate = "held";
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: PICKUP_TIMEZONE }).format(now);
  const { data: rentals, error } = await admin
    .from("rentals")
    .select(RENTAL_COLS)
    .eq("status", "reserved")
    .eq("start_date", today)
    .limit(100);
  if (error) return { ok: false, reason: "Could not read reservations.", outcomes };

  for (const r of (rentals ?? []) as any[]) {
    // Fee paid after the reservation was made: mark the car held.
    if (feeOn && r.application_id && r.reservation_deposit_required === true && r.reservation_deposit_status === "pending" && !deps.dryRun) {
      const { paidReservationFee, holdReservationForFee } = await import("@/lib/reservation-fee.server");
      const fee = await paidReservationFee(admin, r.application_id);
      if (fee) { await holdReservationForFee(admin, r.application_id, fee); r.reservation_deposit_status = "applied"; outcomes.push({ rental_id: r.id, status: "fee_hold" }); }
    }

    if (gate !== "send") continue; // off, or held (settings unreadable / team alert table missing)
    const d = readReservationDetails(r.reservation_note);
    if (!d.pickupTime) continue;
    const late = minutesLate(r.start_date, d.pickupTime, now);
    if (late < LATE_MINUTES || late > MAX_LATE_HOURS * 60) continue;

    const skip = await latePickupSkipReason(admin, r, deps);
    if (skip) { outcomes.push({ rental_id: r.id, status: "skipped", detail: skip }); continue; }

    if (deps.dryRun) { outcomes.push({ rental_id: r.id, status: "would_review", detail: `${Math.floor(late)} minutes late` }); continue; }
    const key = lateReleaseKey(r.id);
    const c = await admin.from("renter_reminder_sends").insert({ key, kind: "late_pickup_release", application_id: r.application_id ?? null, rental_id: r.id, status: "review", detail: `${Math.floor(late)} minutes late` });
    if (c.error) {
      if (tableMissing(c.error, "renter_reminder_sends")) return { ok: false, reason: "renter_reminder_sends table missing; nothing flagged", outcomes };
      continue; // already flagged or decided
    }

    const audit = deps.audit ?? (async (e: any) => (await import("@/lib/audit.server")).logAudit(null, e));
    await audit({ action: "reservation.late_pickup_review", summary: `Late Pickup Review: ${Math.floor(late)} minutes after the ${timeLabel(d.pickupTime)} ET pickup. Nothing released; waiting on a Manager or Owner.`, entityType: "rental", entityId: r.id, metadata: { automatic: true, minutes_late: Math.floor(late), vehicle_id: r.vehicle_id, application_id: r.application_id } }).catch(() => {});

    const { data: app } = r.application_id ? await admin.from("applications").select("id,full_name").eq("id", r.application_id).maybeSingle() : { data: null };
    const site = String(process.env.SITE_URL || "https://drivereal.com").replace(/\/$/, "");
    const teamAlert = deps.teamAlert ?? (async (a: Admin, alert: any) => {
      const { sendTeamAlert, loadTeamAlertSettings } = await import("@/lib/team-alerts.server");
      // This switch governs the staff notice: a review staff never hear about is not an option.
      return sendTeamAlert(a, alert, { settings: { ...(await loadTeamAlertSettings(a)), late_pickup: true } });
    });
    const alert = await teamAlert(admin, {
      kind: "late_pickup", dedupeKey: r.id,
      title: `LATE PICKUP REVIEW: ${String(app?.full_name ?? "").trim() || "Renter"} - Approve Or Keep`,
      lines: [
        `${LATE_MINUTES}+ minutes late for the ${timeLabel(d.pickupTime)} ET pickup and no pickup checklist started.`,
        "Nothing was released and the renter was not texted.",
        "A Manager or Owner decides in Bookings: Approve Release (car back to Available, Reservation Fee kept, renter text) or Keep Reservation.",
      ],
      link: `${site}/admin?tab=bookings`, rentalId: r.id, vehicleId: r.vehicle_id ?? null,
    }).catch(() => null);
    await admin.from("renter_reminder_sends").update({ channel: "team_alert", detail: `${Math.floor(late)} minutes late; team alert ${alert?.status ?? "failed"}` }).eq("key", key);
    outcomes.push({ rental_id: r.id, status: "review", detail: `${Math.floor(late)} minutes late` });
  }
  return { ok: true, outcomes };
}

export type LateDecisionActor = { userId: string | null; email: string | null; role?: string | null };
export type LateDecisionResult =
  | { status: "released"; rentalId: string; feeKept: number | null; renter: string }
  | { status: "kept"; rentalId: string }
  | { status: "already"; rentalId: string; decided: LateReviewStatus }
  | { status: "blocked"; rentalId: string; code: "not_found" | "not_reserved" | "no_review" | "decided" | "paid_or_picked_up" | "failed"; error: string };

async function readReview(admin: Admin, rentalId: string): Promise<{ status: string; detail: string | null } | null> {
  const q = await admin.from("renter_reminder_sends").select("status,detail").eq("key", lateReleaseKey(rentalId)).maybeSingle();
  return q?.data ?? null;
}

/** The open review for a rental, if any. */
export async function latePickupReview(admin: Admin, rentalId: string): Promise<{ status: LateReviewStatus; detail: string | null } | null> {
  const row = await readReview(admin, rentalId);
  if (!row) return null;
  const st = row.status === "review" || row.status === "kept" || row.status === "released" ? row.status : null;
  return st ? { status: st, detail: row.detail ?? null } : null;
}

/**
 * Approved release. Only after a Manager or Owner says so (Bookings button, or FLEET relaying a
 * named approval). Re-checks everything: the rental must still be Reserved, flagged for review, and
 * not picked up or paid. Then: rental cancelled, car Available if nothing else holds it, applicant's
 * car cleared, Reservation Fee kept, and (unless notifyRenter is false) one renter text.
 */
export async function approveLatePickupRelease(
  admin: Admin,
  input: { rentalId: string; actor: LateDecisionActor; approvedBy: string; notifyRenter?: boolean },
  deps: LatePickupDeps = {},
): Promise<LateDecisionResult> {
  const now = deps.now ? deps.now() : new Date();
  const rentalId = input.rentalId;
  const { data: r, error } = await admin.from("rentals").select(RENTAL_COLS).eq("id", rentalId).maybeSingle();
  if (error) return { status: "blocked", rentalId, code: "failed", error: "Could not read the rental. Nothing was changed." };
  if (!r) return { status: "blocked", rentalId, code: "not_found", error: "Rental not found." };
  const review = await readReview(admin, rentalId);
  if (review?.status === "released") return { status: "already", rentalId, decided: "released" };
  if (!review) return { status: "blocked", rentalId, code: "no_review", error: "This reservation is not waiting on a Late Pickup Review. Nothing was changed." };
  if (review.status !== "review") return { status: "blocked", rentalId, code: "decided", error: `This Late Pickup Review was already closed (${review.status}). Nothing was changed.` };
  if (r.status !== "reserved") return { status: "blocked", rentalId, code: "not_reserved", error: "This reservation is no longer Reserved (picked up or changed). Nothing was changed." };
  const skip = await latePickupSkipReason(admin, r, deps);
  if (skip) return { status: "blocked", rentalId, code: "paid_or_picked_up", error: `Not released: ${skip}. Use Keep Reservation instead.` };

  const key = lateReleaseKey(rentalId);
  // Take the decision once: only one approver wins.
  const take = await admin.from("renter_reminder_sends").update({ status: "released", detail: `approved by ${input.approvedBy}`.slice(0, 300) }).eq("key", key).eq("status", "review").select("key");
  if (!(take?.data ?? []).length) return { status: "already", rentalId, decided: "released" };

  const rel = await admin.from("rentals").update({ status: "cancelled" }).eq("id", rentalId).eq("status", "reserved").select("id");
  if (!(rel?.data ?? []).length) {
    await admin.from("renter_reminder_sends").update({ status: "review", detail: "release failed: no longer reserved" }).eq("key", key);
    return { status: "blocked", rentalId, code: "not_reserved", error: "This reservation is no longer Reserved. Nothing was changed." };
  }
  if (r.vehicle_id) {
    const still = await admin.from("rentals").select("id").eq("vehicle_id", r.vehicle_id).in("status", ["reserved", "on_hold", "pending_reservation", "active"]).limit(1);
    if (!(still?.data ?? []).length) {
      const { aroundCapacityChange } = await import("@/lib/fleet-capacity.server");
      await aroundCapacityChange(admin, r.vehicle_id, () =>
        admin.from("vehicles").update({ status: "available" }).eq("id", r.vehicle_id).eq("status", "reserved"),
      );
    }
    if (r.application_id) await admin.from("applications").update({ vehicle_id: null }).eq("id", r.application_id).eq("vehicle_id", r.vehicle_id).eq("status", "approved");
  }

  // Keep the fee.
  let feeKept: number | null = null;
  if (r.application_id) {
    const { paidReservationFee } = await import("@/lib/reservation-fee.server");
    const fee = await paidReservationFee(admin, r.application_id);
    if (fee) {
      feeKept = fee.amount;
      await admin.from("payments").update({ notes: `${fee.notes} kept:late_pickup:${rentalId}` }).eq("id", fee.id);
      let policy = deps.creditPolicy;
      if (!policy) {
        try {
          const { loadForfeitedFeeCreditSettings } = await import("@/lib/forfeited-fee-credit.server");
          policy = await loadForfeitedFeeCreditSettings(admin);
        } catch {
          policy = { mode: "case_by_case", days: 90 };
        }
      }
      if (policy.mode === "auto") {
        const { convertFeeToCredit } = await import("@/lib/rental-hold.server");
        await convertFeeToCredit(admin, { paymentId: fee.id, reason: "Late Pickup Reservation Fee Kept As Credit" }, { creditDays: policy.days, now: () => now });
      }
    }
  }

  const d = readReservationDetails(r.reservation_note);
  const audit = deps.audit ?? (async (e: any) => (await import("@/lib/audit.server")).logAudit(null, e));
  await audit({
    action: "reservation.released_late_pickup",
    summary: `Reservation released after a late pickup${d.pickupTime ? ` (${timeLabel(d.pickupTime)} ET)` : ""}, approved by ${input.approvedBy}${feeKept ? `; $${feeKept} Reservation Fee kept` : ""}`,
    entityType: "rental", entityId: rentalId,
    metadata: { automatic: false, approved_by: input.approvedBy, actor_email: input.actor.email, actor_role: input.actor.role ?? null, vehicle_id: r.vehicle_id, application_id: r.application_id, fee_kept: feeKept, notify_renter: input.notifyRenter !== false },
  }).catch(() => {});

  // Renter: only on approval, only when asked, 8 AM to 9 PM ET, never while staff are texting them.
  let renter = "not_requested";
  if (input.notifyRenter !== false && d.pickupTime) {
    const { data: app } = r.application_id ? await admin.from("applications").select("id,full_name,phone,email").eq("id", r.application_id).maybeSingle() : { data: null };
    renter = "skipped";
    const staffPaused = app && textingHours(now)
      ? await (deps.staffPaused ?? (async (a: Admin, phone: string | null, at: Date) => {
          const m = await import("@/lib/staff-text-pause.server");
          return m.holds(await m.activeStaffTextPause(a, phone, at));
        }))(admin, app.phone ?? null, now).catch(() => true)
      : false;
    if (staffPaused) renter = "paused_staff_texting";
    else if (app && textingHours(now)) {
      const sendSms = deps.sendSms ?? (async (a: any) => (await import("@/lib/sms.server")).sendSms(a));
      const sendEmail = deps.sendEmail ?? (async (a: any) => (await import("@/lib/email.server")).sendEmail(a));
      const { sendRenterSms, sendRenterEmail } = await import("@/lib/driver-contacts.server");
      const sms = latePickupSms({ time: d.pickupTime, feeKept });
      const fan = await sendRenterSms({ admin, applicationId: app.id, body: sms, kind: "late_pickup_release", rentalId, sendSms, app });
      if (fan.sent > 0) renter = "sms";
      else if (fan.skipped && app.email) {
        const first = String(app.full_name ?? "").trim().split(/\s+/)[0] || "there";
        const mail = latePickupEmail({ firstName: first, time: d.pickupTime, feeKept });
        const e = await sendRenterEmail({
          admin, applicationId: app.id, subject: mail.subject, html: mail.html,
          track: { workflow: "late_pickup_release" }, idempotencyKey: `late-release:${rentalId}`,
          sendEmail, app,
        });
        renter = e.sent > 0 ? "email" : "failed";
      } else renter = "failed";
    }
  }
  await admin.from("renter_reminder_sends").update({ channel: renter, detail: `approved by ${input.approvedBy}${feeKept ? `; fee kept $${feeKept}` : ""}`.slice(0, 300) }).eq("key", key);
  return { status: "released", rentalId, feeKept, renter };
}

/** Close a Late Pickup Review with nothing changed (renter on the way, timing moved, etc.). */
export async function keepLatePickupReservation(
  admin: Admin,
  input: { rentalId: string; actor: LateDecisionActor; decidedBy: string; note?: string | null },
  deps: Pick<LatePickupDeps, "audit"> = {},
): Promise<LateDecisionResult> {
  const rentalId = input.rentalId;
  const review = await readReview(admin, rentalId);
  if (review?.status === "kept") return { status: "already", rentalId, decided: "kept" };
  if (!review) return { status: "blocked", rentalId, code: "no_review", error: "This reservation is not waiting on a Late Pickup Review." };
  if (review.status !== "review") return { status: "blocked", rentalId, code: "decided", error: `This Late Pickup Review was already closed (${review.status}).` };
  const note = String(input.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const take = await admin.from("renter_reminder_sends").update({ status: "kept", detail: `kept by ${input.decidedBy}${note ? `: ${note}` : ""}`.slice(0, 300) }).eq("key", lateReleaseKey(rentalId)).eq("status", "review").select("key");
  if (!(take?.data ?? []).length) return { status: "already", rentalId, decided: "kept" };
  const audit = deps.audit ?? (async (e: any) => (await import("@/lib/audit.server")).logAudit(null, e));
  await audit({ action: "reservation.late_pickup_kept", summary: `Late Pickup Review closed: reservation kept by ${input.decidedBy}${note ? ` (${note})` : ""}`, entityType: "rental", entityId: rentalId, metadata: { decided_by: input.decidedBy, actor_email: input.actor.email, note: note || null } }).catch(() => {});
  return { status: "kept", rentalId };
}

/**
 * FLEET: GET lists open Late Pickup Reviews; POST decides one. A release needs `approved_by`
 * naming the Manager or Owner who approved it (for example "Dolmar, FLEET chat 12:40 PM ET");
 * FLEET never releases on its own say-so. `notify_renter` must be sent explicitly on a release.
 * Bearer FLEET_API_KEY.
 */
export async function handleFleetLatePickupReview(request: Request, deps: LatePickupDeps & { admin?: any; env?: Record<string, string | undefined> } = {}): Promise<Response> {
  const { fleetAuthOnly, fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, cleanText, UUID_RE } = await import("@/lib/fleet-api.server");
  if (request.method === "GET") {
    const denied = await fleetAuthOnly(request, deps);
    if (denied) return denied;
    const admin = await fleetAdmin(deps);
    const q = await admin.from("renter_reminder_sends").select("key,rental_id,application_id,status,detail,created_at").eq("kind", "late_pickup_release").eq("status", "review").limit(50);
    if (q?.error) return fleetJson(500, { ok: false, error: "Could not read Late Pickup Reviews." });
    const rows = (q?.data ?? []) as any[];
    const out = [] as any[];
    for (const row of rows) {
      const rent = row.rental_id ? await admin.from("rentals").select("id,status,start_date,vehicle_id,reservation_note").eq("id", row.rental_id).maybeSingle() : { data: null };
      const app = row.application_id ? await admin.from("applications").select("full_name").eq("id", row.application_id).maybeSingle() : { data: null };
      const d = readReservationDetails(rent?.data?.reservation_note ?? null);
      out.push({ rental_id: row.rental_id, lead_id: row.application_id, renter: app?.data?.full_name ?? null, rental_status: rent?.data?.status ?? null, pickup_date: rent?.data?.start_date ?? null, pickup_time: d.pickupTime ?? null, vehicle_id: rent?.data?.vehicle_id ?? null, flagged_at: row.created_at, detail: row.detail });
    }
    return fleetJson(200, { ok: true, reviews: out });
  }
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const decision = String(body.decision ?? "");
  if (decision !== "release" && decision !== "keep") return fleetJson(400, { ok: false, error: "decision must be release or keep." });
  const approvedBy = cleanText(body.approved_by, 160);
  if (approvedBy.length < 3) return fleetJson(400, { ok: false, error: "approved_by must name the Manager or Owner who approved this decision." });
  const admin = await fleetAdmin(deps);
  const actor = { userId: null, email: "FLEET (automated)", role: "fleet" };
  const audit = deps.audit ?? fleetAudit(deps);
  let res: LateDecisionResult;
  if (decision === "release") {
    if (typeof body.notify_renter !== "boolean") return fleetJson(400, { ok: false, error: "notify_renter (true or false) is required for a release." });
    res = await approveLatePickupRelease(admin, { rentalId, actor, approvedBy: `${approvedBy} (via FLEET)`, notifyRenter: body.notify_renter }, { ...deps, audit });
  } else {
    res = await keepLatePickupReservation(admin, { rentalId, actor, decidedBy: `${approvedBy} (via FLEET)`, note: body.note ?? null }, { audit });
  }
  if (res.status === "blocked") {
    const code = res.code === "not_found" ? 404 : res.code === "failed" ? 500 : 409;
    return fleetJson(code, { ok: false, error: res.error, reason: res.code });
  }
  return fleetJson(200, { ok: true, ...res });
}
