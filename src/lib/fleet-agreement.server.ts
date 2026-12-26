/**
 * FLEET sends the rental agreement after the phone call, once the applicant
 * has confirmed the terms.
 *
 *   POST /api/public/fleet/send-agreement   (Bearer FLEET_API_KEY)
 *
 * Order, and every step must pass before the next:
 *   1. The applicant is Approved, no agreement is out or signed, and the
 *      agreement the site would send has no blockers (vehicle, weekly rate,
 *      start date, deposit, approved template, ...).
 *   2. The terms FLEET says the applicant confirmed (weekly rate, deposit,
 *      start date, vehicle) match exactly what the agreement will print.
 *      A mismatch sends nothing: fix the record in the back office or send
 *      it to staff.
 *   3. The confirmation is stored (public.agreement_terms_confirmations).
 *   4. The agreement goes out through issueAgreement, the same function
 *      staff Approve-and-send uses. The company signer comes from Settings
 *      (Company eSign Signer) and is not touched here.
 * Audited as "FLEET (automated)". Idempotent on idempotency_key.
 *
 * Channel "staff" (Nov 17 2026): Rosa or another manager called the
 * applicant and clicked Move Forward on the Terms Confirmed row. FLEET passes
 *   terms_confirmation: { channel: "staff", staff_event_id: <event_id from
 *   the applicant_ready_for_agreement webhook> }
 * The event must exist, belong to this lead and be at most 7 days old; its
 * stored terms are the confirmed terms (any terms FLEET also passes must
 * equal them), and they must match the agreement exactly like any other
 * channel. The contact belongs to the staff member, so FLEET does not stamp
 * contacted_at. Without idempotency_key the event id is the key.
 *
 * Approved applicants (Dolmar, Nov 27 2026: "I don't want this block. I need
 * to move fast."; 1:28 PM ET: "Count FLEET's approvals too"): when FLEET sends
 * NO terms_confirmation and the applicant is Approved with an approval on
 * record (the latest application.approved audit entry is a staff/owner
 * approval with a signed-in actor, or FLEET's automated approval), the terms
 * confirmation is waived. Every other check still runs (auth, Approved status,
 * DNC List, no agreement out, agreement blockers, the same issueAgreement).
 * Each waiver writes agreement.terms_confirmation_waived_approved to the audit
 * log with who approved (staff/owner or FLEET) and when. No
 * agreement_terms_confirmations row is stored (there was no confirmation). An
 * applicant with no approval entry still needs terms_confirmation.
 */
import { withAutoSendDefaults, type AgreementPrep } from "@/lib/agreement-prep";
import {
  cleanText,
  fleetAdmin,
  fleetAudit,
  fleetJson,
  fleetRequestBody,
  idempotencyKey,
  tableMissing,
  UUID_RE,
  type FleetDeps,
} from "@/lib/fleet-api.server";
import { FLEET_ACTOR_LABEL } from "@/lib/fleet-review";
import { parseStartDate } from "@/lib/rental-start-date";

type Admin = any;
type SendCheck = Awaited<ReturnType<typeof import("@/lib/agreements.functions").agreementSendCheck>>;
export type AgreementDeps = FleetDeps & {
  check?: (admin: Admin, applicationId: string) => Promise<SendCheck>;
  hasOpenOrSigned?: (admin: Admin, applicationId: string) => Promise<boolean>;
  verifySms?: typeof verifySmsConfirmation;
  issue?: (admin: Admin, applicationId: string, opts: { createdBy: null; prep?: AgreementPrep }) => Promise<{ id: string; url: string; delivery: { email: string; sms: string; delivered: boolean } }>;
  applyStartDate?: (admin: Admin, input: { applicationId: string; startDate: string; rentalId?: string | null }) => Promise<import("@/lib/rental-start-date.server").StartDateApplyResult>;
  reservationFee?: { enabled: boolean; amount: number };
  staffApproval?: (admin: Admin, applicationId: string) => Promise<StaffApproval | null>;
  dncSuppressed?: (admin: Admin, who: { applicationId: string; phone: string | null; email: string | null }) => Promise<boolean>;
};

export type StaffApproval = { approved_by_kind: "staff" | "fleet"; approved_at: string; approver_user_id: string | null; approver_email: string | null; approver_role: string | null; audit_id: string | null; /** approved_by_staff: the written reason FLEET sent with this call. */ staff_reason?: string | null };

/** Shortest written approved_by_staff reason send-agreement takes. */
export const STAFF_REASON_MIN_CHARS = 8;

/**
 * Who made the applicant's current approval. Approval is recorded as the
 * application.approved audit entry (approveApplicationCore): staff/owner
 * approvals carry the signed-in actor (actor_user_id) and no decided_by;
 * FLEET's automated approval has no actor and decided_by "FLEET (automated)".
 * Only the latest entry counts. Both count for the waiver (Dolmar, Nov 27
 * 2026 1:28 PM ET: "Count FLEET's approvals too"). Anything else (no entry,
 * or an entry with neither a signed-in actor nor FLEET's label) returns null.
 */
export async function loadStaffApproval(admin: Admin, applicationId: string): Promise<StaffApproval | null> {
  const r = await admin.from("audit_log").select("id,actor_user_id,actor_email,actor_role,metadata,created_at")
    .eq("action", "application.approved").eq("entity_id", applicationId)
    .order("created_at", { ascending: false }).limit(1);
  if (r.error) return null;
  const row = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!row) return null;
  const decidedBy = row.metadata && typeof row.metadata === "object" ? (row.metadata as any).decided_by : null;
  const base = { approved_at: String(row.created_at ?? ""), audit_id: row.id ?? null };
  if (row.actor_user_id && !decidedBy) return { ...base, approved_by_kind: "staff", approver_user_id: String(row.actor_user_id), approver_email: row.actor_email ?? null, approver_role: row.actor_role ?? null };
  if (!row.actor_user_id && decidedBy === FLEET_ACTOR_LABEL) return { ...base, approved_by_kind: "fleet", approver_user_id: null, approver_email: null, approver_role: null };
  return null;
}

async function defaultDncSuppressed(admin: Admin, who: { applicationId: string; phone: string | null; email: string | null }): Promise<boolean> {
  const { isDncSuppressed } = await import("@/lib/dnc.server");
  return isDncSuppressed(admin, who);
}

/**
 * With the Reservation Fee switch on (t299s1618), FLEET's agreement records a
 * Required Reservation Fee so a template that prints it says "$50, applied to
 * your first payment", and signing charges it (reservation-fee.server.ts).
 * Off: no prep, exactly as before.
 */
export function fleetAgreementPrep(fee: { enabled: boolean; amount: number }, deposit: number | null): AgreementPrep {
  // v1.14 is the agreement sent (Dolmar t319u). FLEET's quote has no Damage
  // Waiver and rent is weekly by card, so those are the defaults it prints.
  return withAutoSendDefaults({
    drivers: { mode: "none", list: [] },
    reservation: fee.enabled ? { mode: "required", amount: fee.amount } : { mode: "not_required", amount: null },
    deposit: deposit && deposit > 0 ? { mode: "required", amount: deposit, reason: "" } : { mode: "none", amount: null, reason: "" },
  });
}

const MAX_CONFIRMATION_AGE_DAYS = 7;

function money(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export type TermsConfirmation = {
  confirmed_at: string;
  channel: "call" | "sms" | "staff";
  call_id: string | null;
  message_id: string | null;
  summary: string;
  weekly_rate: number;
  /**
   * The Reservation Fee the applicant agreed to (signing charges it). Always
   * set for channel staff (from the Move Forward row); optional for call/sms.
   * Checked, not stored on agreement_terms_confirmations.
   */
  reservation_fee?: number;
  deposit: number;
  start_date: string;
  vehicle_id: string;
  /** Channel staff only: the staff_terms_confirmations row. */
  staff_event_id?: string;
  staff_name?: string;
};

export function parseTermsConfirmation(raw: any, now: Date): { ok: true; value: TermsConfirmation } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "terms_confirmation is required." };
  const at = String(raw.confirmed_at ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(at)) return { ok: false, error: "terms_confirmation.confirmed_at must be an ISO timestamp with a time zone." };
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return { ok: false, error: "terms_confirmation.confirmed_at is not a valid time." };
  if (t > now.getTime() + 5 * 60_000) return { ok: false, error: "terms_confirmation.confirmed_at is in the future." };
  if (now.getTime() - t > MAX_CONFIRMATION_AGE_DAYS * 86400_000) return { ok: false, error: `The confirmation is older than ${MAX_CONFIRMATION_AGE_DAYS} days. Confirm the terms again.` };
  const channel = String(raw.channel ?? "").toLowerCase();
  if (channel !== "call" && channel !== "sms") return { ok: false, error: "terms_confirmation.channel must be call, sms or staff." };
  const callId = cleanText(raw.call_id, 120) || null;
  const messageId = cleanText(raw.message_id, 120) || null;
  if (channel === "call" && !callId) return { ok: false, error: "terms_confirmation.call_id is required for a call." };
  if (channel === "sms" && !messageId) return { ok: false, error: "terms_confirmation.message_id is required for a text." };
  const summary = cleanText(raw.summary, 2000);
  if (summary.length < 10) return { ok: false, error: "terms_confirmation.summary is required (what the applicant agreed to)." };
  const weekly = money(raw.weekly_rate);
  if (weekly === null || weekly <= 0) return { ok: false, error: "terms_confirmation.weekly_rate must be a positive amount." };
  const deposit = money(raw.deposit);
  if (deposit === null) return { ok: false, error: "terms_confirmation.deposit must be an amount (0 if none)." };
  const hasFee = raw.reservation_fee != null && raw.reservation_fee !== "";
  const reservationFee = hasFee ? money(raw.reservation_fee) : null;
  if (hasFee && reservationFee === null) return { ok: false, error: "terms_confirmation.reservation_fee must be an amount (0 if none)." };
  const start = String(raw.start_date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return { ok: false, error: "terms_confirmation.start_date must be YYYY-MM-DD." };
  const vehicleId = String(raw.vehicle_id ?? "").trim();
  if (!UUID_RE.test(vehicleId)) return { ok: false, error: "terms_confirmation.vehicle_id must be the vehicle's id (UUID)." };
  return { ok: true, value: { confirmed_at: new Date(t).toISOString(), channel, call_id: callId, message_id: messageId, summary, weekly_rate: weekly, ...(reservationFee !== null ? { reservation_fee: reservationFee } : {}), deposit, start_date: start, vehicle_id: vehicleId } };
}

/**
 * Channel staff: the Move Forward event is the confirmation. Read it, check it
 * belongs to this lead and is recent, and take its terms. Terms FLEET also
 * passes must equal the stored ones.
 */
export async function resolveStaffConfirmation(admin: Admin, raw: any, leadId: string, now: Date): Promise<{ ok: true; value: TermsConfirmation } | { ok: false; status: number; error: string; mismatches?: { field: string; confirmed: unknown; staff: unknown }[] }> {
  const eventId = String(raw?.staff_event_id ?? "").trim();
  if (!UUID_RE.test(eventId)) return { ok: false, status: 400, error: "terms_confirmation.staff_event_id is required for channel staff (the event_id from applicant_ready_for_agreement)." };
  const r = await admin.from("staff_terms_confirmations").select("id,application_id,weekly_rate,reservation_fee,deposit,start_date,vehicle_id,clicked_by_name,clicked_at").eq("id", eventId).maybeSingle();
  if (r.error) {
    if (tableMissing(r.error, "staff_terms_confirmations")) return { ok: false, status: 503, error: "Team confirmations are not set up yet. Nothing was sent." };
    return { ok: false, status: 503, error: "Could not read the staff confirmation. Nothing was sent." };
  }
  const ev = r.data;
  if (!ev) return { ok: false, status: 404, error: "No staff confirmation with that staff_event_id. Nothing was sent." };
  if (ev.application_id !== leadId) return { ok: false, status: 409, error: "That staff confirmation is for another applicant. Nothing was sent." };
  const at = Date.parse(String(ev.clicked_at ?? ""));
  if (!Number.isFinite(at)) return { ok: false, status: 409, error: "The staff confirmation has no time. Nothing was sent." };
  if (now.getTime() - at > MAX_CONFIRMATION_AGE_DAYS * 86400_000) return { ok: false, status: 409, error: `The staff confirmation is older than ${MAX_CONFIRMATION_AGE_DAYS} days. Ask staff to confirm the terms again.` };
  const stored = { weekly_rate: money(ev.weekly_rate) ?? 0, reservation_fee: money(ev.reservation_fee) ?? 0, deposit: money(ev.deposit) ?? 0, start_date: String(ev.start_date ?? "").slice(0, 10), vehicle_id: String(ev.vehicle_id ?? "").toLowerCase() };
  const mismatches: { field: string; confirmed: unknown; staff: unknown }[] = [];
  if (raw.weekly_rate != null && raw.weekly_rate !== "" && money(raw.weekly_rate) !== stored.weekly_rate) mismatches.push({ field: "weekly_rate", confirmed: raw.weekly_rate, staff: stored.weekly_rate });
  if (raw.reservation_fee != null && raw.reservation_fee !== "" && money(raw.reservation_fee) !== stored.reservation_fee) mismatches.push({ field: "reservation_fee", confirmed: raw.reservation_fee, staff: stored.reservation_fee });
  if (raw.deposit != null && raw.deposit !== "" && money(raw.deposit) !== stored.deposit) mismatches.push({ field: "deposit", confirmed: raw.deposit, staff: stored.deposit });
  if (raw.start_date != null && raw.start_date !== "" && String(raw.start_date).trim() !== stored.start_date) mismatches.push({ field: "start_date", confirmed: raw.start_date, staff: stored.start_date });
  if (raw.vehicle_id != null && raw.vehicle_id !== "" && String(raw.vehicle_id).trim().toLowerCase() !== stored.vehicle_id) mismatches.push({ field: "vehicle_id", confirmed: raw.vehicle_id, staff: stored.vehicle_id });
  if (mismatches.length) return { ok: false, status: 409, error: "The terms sent differ from what staff confirmed. Nothing was sent. Leave them out or send the staff terms.", mismatches };
  const name = cleanText(ev.clicked_by_name, 120) || "Staff";
  const summary = cleanText(raw.summary, 2000);
  return {
    ok: true,
    value: {
      confirmed_at: new Date(at).toISOString(),
      channel: "staff",
      call_id: null,
      message_id: null,
      summary: summary.length >= 10 ? summary : `${name} confirmed the terms with the applicant by phone and clicked Move Forward.`,
      ...stored,
      staff_event_id: ev.id,
      staff_name: name,
    },
  };
}

/** A short affirmative reply ("YES", "Yes I confirm", "ok"), with no hedge or refusal in it. */
const AFFIRMATIVE = /^\s*(y|ya|yes|yess+|yeah|yep|yup|ok|okay|confirm|confirmed|i confirm|i agree|agree|agreed|sounds good|deal|correct)\b/i;
const NEGATIVE = /\b(no|not|nope|don'?t|dont|can'?t|cant|stop|cancel|wait|later|change|question|how|what|why)\b|\?/i;
export function isYesReply(body: unknown): boolean {
  const t = String(body ?? "").trim();
  return t.length > 0 && t.length <= 160 && AFFIRMATIVE.test(t) && !NEGATIVE.test(t);
}
const last10 = (p: unknown) => String(p ?? "").replace(/\D/g, "").slice(-10);

/**
 * A text confirmation must be a real inbound text on one of our Quo lines,
 * from this applicant's phone, that reads as a plain YES, received no more
 * than 10 minutes after FLEET says it was confirmed and within the last 7
 * days. Looked up by the Quo message id FLEET passes as message_id.
 */
export async function verifySmsConfirmation(admin: Admin, appPhone: unknown, conf: TermsConfirmation, now: Date): Promise<{ ok: true; occurred_at: string | null } | { ok: false; status: number; error: string }> {
  const res = await admin.from("quo_events").select("id,event_type,quo_resource_id,direction,from_e164,body,occurred_at,created_at")
    .eq("quo_resource_id", conf.message_id).eq("event_type", "message.received").limit(1);
  if (res.error) {
    if (tableMissing(res.error, "quo_events")) return { ok: false, status: 503, error: "Text history is not set up (quo_events). Nothing was sent." };
    return { ok: false, status: 503, error: "Could not read the text history. Nothing was sent." };
  }
  const m = Array.isArray(res.data) ? res.data[0] : null;
  if (!m) return { ok: false, status: 409, error: "No inbound text with that message_id was received on our lines. Nothing was sent." };
  if (m.direction && m.direction !== "incoming") return { ok: false, status: 409, error: "That message_id is not a text from the applicant. Nothing was sent." };
  const mine = last10(appPhone);
  if (mine.length !== 10 || last10(m.from_e164) !== mine) return { ok: false, status: 409, error: "That text did not come from this applicant's phone number. Nothing was sent." };
  if (!isYesReply(m.body)) return { ok: false, status: 409, error: "That text is not a plain YES. Nothing was sent: ask again, or hand it to staff." };
  const at = Date.parse(String(m.occurred_at ?? m.created_at ?? ""));
  if (Number.isFinite(at)) {
    if (now.getTime() - at > MAX_CONFIRMATION_AGE_DAYS * 86400_000) return { ok: false, status: 409, error: `That YES is older than ${MAX_CONFIRMATION_AGE_DAYS} days. Confirm the terms again.` };
    if (Math.abs(Date.parse(conf.confirmed_at) - at) > 10 * 60_000) return { ok: false, status: 400, error: "terms_confirmation.confirmed_at must be the time the YES text arrived." };
  }
  return { ok: true, occurred_at: Number.isFinite(at) ? new Date(at).toISOString() : null };
}

/** Differences between what was confirmed and what the agreement will print. */
export function termsMismatches(confirmed: TermsConfirmation, check: SendCheck, feeCharged?: number | null): { field: string; confirmed: unknown; agreement: unknown }[] {
  const out: { field: string; confirmed: unknown; agreement: unknown }[] = [];
  if (check.weeklyRate === null || Math.abs(check.weeklyRate - confirmed.weekly_rate) > 0.004) out.push({ field: "weekly_rate", confirmed: confirmed.weekly_rate, agreement: check.weeklyRate });
  // The Reservation Fee the agreement prints and signing charges.
  if (confirmed.reservation_fee !== undefined) {
    const fee = feeCharged !== undefined ? feeCharged : (check.reservationFee ?? null);
    if (fee === null || Math.abs(fee - confirmed.reservation_fee) > 0.004) out.push({ field: "reservation_fee", confirmed: confirmed.reservation_fee, agreement: fee });
  }
  // No deposit on file prints none (fleetAgreementPrep), so it matches 0.
  if (Math.abs((check.deposit ?? 0) - confirmed.deposit) > 0.004) out.push({ field: "deposit", confirmed: confirmed.deposit, agreement: check.deposit });
  if (check.startDate !== confirmed.start_date) out.push({ field: "start_date", confirmed: confirmed.start_date, agreement: check.startDate });
  if (check.vehicleId !== confirmed.vehicle_id) out.push({ field: "vehicle_id", confirmed: confirmed.vehicle_id, agreement: check.vehicleId });
  return out;
}

/**
 * POST /api/public/fleet/send-agreement
 *   { "lead_id": "…", "idempotency_key": "…",
 *     "terms_confirmation": { "confirmed_at": "2026-11-16T15:04:00-05:00", "channel": "call",
 *       "call_id": "AC…", "summary": "…", "weekly_rate": 325, "reservation_fee"?: 50, "deposit": 0,
 *       "start_date": "2026-11-18", "vehicle_id": "…" } }
 */
export async function handleFleetSendAgreement(request: Request, deps: AgreementDeps = {}): Promise<Response> {
  const parsed = await fleetRequestBody(request, deps);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const admin = await fleetAdmin(deps);
  const audit = fleetAudit(deps);
  const now = (deps.now ?? (() => new Date()))();

  let leadId = String(body.lead_id ?? "").trim();
  if (!leadId && body.rental_id) {
    if (!UUID_RE.test(String(body.rental_id))) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
    const r = await admin.from("rentals").select("id,application_id").eq("id", String(body.rental_id)).maybeSingle();
    if (r.error) return fleetJson(503, { ok: false, error: "Could not read rentals." });
    if (!r.data?.application_id) return fleetJson(404, { ok: false, error: "Rental not found or has no application." });
    leadId = r.data.application_id;
  }
  if (!UUID_RE.test(leadId)) return fleetJson(400, { ok: false, error: "lead_id must be a UUID." });
  let idem = idempotencyKey(body.idempotency_key);
  if (idem === "invalid") return fleetJson(400, { ok: false, error: "idempotency_key must be 1-120 characters." });
  const rawConf = body.terms_confirmation;
  const isStaff = !!rawConf && typeof rawConf === "object" && String(rawConf.channel ?? "").toLowerCase() === "staff";
  // No confirmation at all: allowed only for an Approved applicant with an approval on record (checked below).
  const waiverCandidate = rawConf == null;
  // approved_by_staff (Dec 9 2026): a written reason instead of a renter YES.
  // Used only when terms_confirmation is absent. The applicant must still be
  // Approved; every other check below still runs.
  let staffReason: string | null = null;
  if (body.approved_by_staff != null && body.approved_by_staff !== "") {
    staffReason = cleanText(body.approved_by_staff, 500);
    if (staffReason.length < STAFF_REASON_MIN_CHARS) return fleetJson(400, { ok: false, error: `approved_by_staff must be a written reason of at least ${STAFF_REASON_MIN_CHARS} characters (who approved and why no renter text is needed).` });
  }
  let conf: { ok: true; value: TermsConfirmation } | null = null;
  if (waiverCandidate) {
    // decided after the applicant is read
  } else if (isStaff) {
    const staff = await resolveStaffConfirmation(admin, rawConf, leadId, now);
    if (!staff.ok) return fleetJson(staff.status, { ok: false, error: staff.error, ...(staff.mismatches ? { mismatches: staff.mismatches } : {}) });
    conf = staff;
    // One send per staff event unless FLEET names its own key.
    idem ??= `staff:${staff.value.staff_event_id}`;
  } else {
    const parsedConf = parseTermsConfirmation(rawConf, now);
    if (!parsedConf.ok) return fleetJson(400, { ok: false, error: parsedConf.error });
    conf = parsedConf;
  }

  let retryConfirmationId: string | null = null;
  if (idem && !waiverCandidate) {
    const prior = await admin.from("agreement_terms_confirmations").select("id,application_id,agreement_id").eq("idempotency_key", idem).maybeSingle();
    if (prior.error && !tableMissing(prior.error, "agreement_terms_confirmations")) return fleetJson(503, { ok: false, error: "Could not read confirmations." });
    if (prior.data) {
      if (prior.data.application_id !== leadId) return fleetJson(409, { ok: false, error: "idempotency_key was already used for another applicant." });
      if (prior.data.agreement_id) return fleetJson(200, { ok: true, duplicate: true, lead_id: leadId, confirmation_id: prior.data.id, agreement_id: prior.data.agreement_id });
      // Stored before, but the send failed: retry the send on the same record.
      retryConfirmationId = prior.data.id;
    }
  }

  const app = await admin.from("applications").select("id,status,full_name,email,phone,deleted_at").eq("id", leadId).maybeSingle();
  if (app.error) return fleetJson(503, { ok: false, error: "Could not read the applicant." });
  if (!app.data || app.data.deleted_at) return fleetJson(404, { ok: false, error: "Applicant not found." });
  let staffApproval: StaffApproval | null = null;
  if (waiverCandidate) {
    if (String(app.data.status) === "approved") {
      staffApproval = await (deps.staffApproval ?? loadStaffApproval)(admin, leadId);
      if (staffReason) {
        staffApproval = staffApproval
          ? { ...staffApproval, staff_reason: staffReason }
          : { approved_by_kind: "staff", approved_at: now.toISOString(), approver_user_id: null, approver_email: null, approver_role: "Staff (approved_by_staff)", audit_id: null, staff_reason: staffReason };
      }
    }
    if (!staffApproval) return fleetJson(400, { ok: false, error: "terms_confirmation is required.", hint: "Send terms_confirmation, or approved_by_staff (a written reason of 8+ characters) for an Approved applicant. Also waived without either for an Approved applicant with an approval on record (staff, owner or FLEET)." });
  }
  if (String(app.data.status) !== "approved") {
    const active = String(app.data.status) === "active";
    return fleetJson(409, {
      ok: false,
      error: `Only an Approved applicant can be sent an agreement (this one is ${app.data.status}).${active ? " For an active rental use POST /api/public/fleet/amend-agreement." : ""}`,
      ...(active ? { use: "/api/public/fleet/amend-agreement" } : {}),
    });
  }

  // Internal DNC List: FLEET is automated, so it never sends an agreement to someone on it.
  if (await (deps.dncSuppressed ?? defaultDncSuppressed)(admin, { applicationId: leadId, phone: app.data.phone ?? null, email: app.data.email ?? null })) {
    return fleetJson(409, { ok: false, error: "This applicant is on the DNC List. Nothing was sent; staff can send it from the back office if they choose." });
  }

  const hasOpenOrSigned = deps.hasOpenOrSigned ?? (await import("@/lib/agreements.functions")).hasOpenOrSignedAgreement;
  if (await hasOpenOrSigned(admin, leadId)) return fleetJson(409, { ok: false, error: "An agreement is already out or signed for this applicant. Nothing was sent." });

  // Top-level start_date (approved_by_staff and other waived sends): honor the
  // provided day as a date-only ET value. Never parse YYYY-MM-DD with new Date().
  const requestedStart = body.start_date == null || body.start_date === "" ? null : parseStartDate(body.start_date);
  if (body.start_date != null && body.start_date !== "" && !requestedStart) {
    return fleetJson(400, { ok: false, error: "start_date must be YYYY-MM-DD." });
  }
  if (requestedStart) {
    if (conf && conf.value.start_date !== requestedStart) {
      return fleetJson(409, {
        ok: false,
        error: `Start date mismatch: expected ${requestedStart}, existing ${conf.value.start_date}. Nothing was sent.`,
        mismatch: { field: "start_date", expected: requestedStart, existing: conf.value.start_date },
        expected: requestedStart,
        existing: conf.value.start_date,
      });
    }
    const apply = deps.applyStartDate ?? (await import("@/lib/rental-start-date.server")).applyRentalStartDate;
    const applied = await apply(admin, { applicationId: leadId, startDate: requestedStart, rentalId: body.rental_id ? String(body.rental_id) : null });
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
        summary: `Start Date set to ${applied.startDate} by ${FLEET_ACTOR_LABEL} before sending the agreement`.slice(0, 300),
        entityType: applied.rentalId ? "rental" : "application",
        entityId: applied.rentalId ?? leadId,
        metadata: { decided_by: FLEET_ACTOR_LABEL, application_id: leadId, previous: applied.previous, start_date: applied.startDate },
      });
    }
  }

  let check: SendCheck;
  try {
    check = await (deps.check ?? (await import("@/lib/agreements.functions")).agreementSendCheck)(admin, leadId);
  } catch (e) {
    return fleetJson(409, { ok: false, error: `The agreement cannot be prepared: ${String((e as Error)?.message ?? e).slice(0, 300)}` });
  }
  // Multi-assign until paid: the same car may be out to several applicants,
  // but never once another renter has paid to reserve it or is renting it.
  // Same 409 status FLEET gets from resend-link and assign-vehicle.
  const taken = check.blockers.find((b) => b.field === "vehicle_id" && (b.label === "Vehicle Already Reserved" || b.label === "Vehicle Already Rented"));
  if (taken) return fleetJson(409, { ok: false, status: "car_taken", error: `${taken.why} Nothing was sent.`, blockers: check.blockers });
  if (!check.vehicleId) return fleetJson(409, { ok: false, error: "No vehicle is assigned to this applicant. Nothing was sent.", blockers: check.blockers });
  if (!check.weeklyRate) return fleetJson(409, { ok: false, error: "No weekly rate is set. Nothing was sent.", blockers: check.blockers });
  if (check.blockers.length) return fleetJson(409, { ok: false, error: "The agreement has missing details. Nothing was sent.", blockers: check.blockers });
  // The fee this send prints (fleetAgreementPrep) and signing charges.
  const fee = deps.reservationFee ?? (await (await import("@/lib/reservation-fee.server")).loadReservationFeeSettings(admin));
  const feeCharged = fee.enabled ? fee.amount : 0;
  if (staffApproval) return sendWaived({ admin, audit, deps, now, leadId, check, fee, feeCharged, staffApproval, idem });
  if (!conf) return fleetJson(400, { ok: false, error: "terms_confirmation is required." });
  const mismatches = termsMismatches(conf.value, check, feeCharged);
  if (mismatches.length) {
    return fleetJson(409, {
      ok: false,
      error: "The confirmed terms do not match what the agreement would say. Nothing was sent. Fix the record or send it to staff.",
      mismatches,
      agreement_terms: { weekly_rate: check.weeklyRate, reservation_fee: feeCharged, deposit: check.deposit, start_date: check.startDate, vehicle_id: check.vehicleId, vehicle: check.vehicleLabel },
    });
  }

  // A YES text must be a real inbound text from this applicant (t298s1611).
  if (conf.value.channel === "sms") {
    const sms = await (deps.verifySms ?? verifySmsConfirmation)(admin, app.data.phone, conf.value, now);
    if (!sms.ok) return fleetJson(sms.status, { ok: false, error: sms.error });
  }

  // Store the confirmation first; no record, no send.
  const { staff_event_id: staffEventId, staff_name: staffName, reservation_fee: _fee, ...confRow } = conf.value;
  const ins = retryConfirmationId ? { data: { id: retryConfirmationId }, error: null } : await admin.from("agreement_terms_confirmations").insert({
    application_id: leadId,
    ...confRow,
    // Only the staff channel writes the new column, so call/sms keep working before the migration.
    ...(conf.value.channel === "staff" ? { staff_event_id: staffEventId } : {}),
    vehicle_label: check.vehicleLabel,
    recorded_by: FLEET_ACTOR_LABEL,
    idempotency_key: idem,
  }).select("id").single();
  if (ins.error || !ins.data) {
    if (tableMissing(ins.error, "agreement_terms_confirmations")) return fleetJson(503, { ok: false, error: "Terms confirmations are not set up yet. Nothing was sent." });
    if (String(ins.error?.code) === "23505") return fleetJson(409, { ok: false, error: "Duplicate idempotency_key; retry with the same key after a moment." });
    return fleetJson(503, { ok: false, error: "Could not store the confirmation. Nothing was sent." });
  }
  const confirmationId = ins.data.id as string;

  let sent: Awaited<ReturnType<NonNullable<AgreementDeps["issue"]>>>;
  try {
    const issue = deps.issue ?? (await import("@/lib/agreements.functions")).issueAgreement;
    const prep = fleetAgreementPrep(fee, check.deposit);
    sent = await issue(admin, leadId, { createdBy: null, prep });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    await audit({ action: "agreement.fleet_send_failed", summary: `Agreement not sent by ${FLEET_ACTOR_LABEL}: ${msg}`, entityType: "application", entityId: leadId, metadata: { confirmation_id: confirmationId } });
    return fleetJson(409, { ok: false, error: `The agreement was not sent: ${msg}`, confirmation_id: confirmationId });
  }
  await admin.from("agreement_terms_confirmations").update({ agreement_id: sent.id, agreement_sent_at: now.toISOString() }).eq("id", confirmationId);
  await audit({
    action: "agreement.fleet_sent",
    summary: conf.value.channel === "staff" ? `Rental agreement sent by ${FLEET_ACTOR_LABEL} after ${staffName} confirmed the terms with the applicant (Move Forward)` : `Rental agreement sent by ${FLEET_ACTOR_LABEL} after the applicant confirmed terms by ${conf.value.channel}`,
    entityType: "application",
    entityId: leadId,
    metadata: {
      decided_by: FLEET_ACTOR_LABEL,
      agreement_id: sent.id,
      confirmation_id: confirmationId,
      channel: conf.value.channel,
      call_id: conf.value.call_id,
      message_id: conf.value.message_id,
      ...(conf.value.channel === "staff" ? { staff_event_id: staffEventId, confirmed_by_staff: staffName } : {}),
      terms: { weekly_rate: conf.value.weekly_rate, deposit: conf.value.deposit, start_date: conf.value.start_date, vehicle_id: conf.value.vehicle_id },
    },
  });
  // Lifecycle trail. A confirmed YES text or call is a real two-way exchange,
  // so it also fills a blank contacted_at. Agreement completes only on signing;
  // this records that FLEET sent it.
  {
    const { recordFleetLifecycleStep, stampContactedByFleet } = await import("@/lib/fleet-lifecycle.server");
    if (conf.value.channel === "staff") {
      // Staff made the call: the contact is theirs (recorded when they clicked
      // Move Forward), so FLEET does not stamp contacted_at.
      await recordFleetLifecycleStep(audit, { applicationId: leadId, step: "agreement", evidence: `Agreement sent for signature after ${staffName} confirmed the terms with the applicant (Move Forward).`, source: "send-agreement", at: now, extra: { agreement_id: sent.id, staff_event_id: staffEventId } });
    } else {
      const how = conf.value.channel === "sms" ? "a YES text" : `a ${conf.value.channel}`;
      await stampContactedByFleet(admin, audit, { applicationId: leadId, evidence: `Applicant confirmed terms by ${how}.`, source: "send-agreement", at: now });
      await recordFleetLifecycleStep(audit, { applicationId: leadId, step: "agreement", evidence: `Agreement sent for signature after the applicant confirmed terms by ${how}.`, source: "send-agreement", at: now, extra: { agreement_id: sent.id } });
    }
  }
  // The signing URL carries the renter's token: it is never returned to FLEET.
  return fleetJson(201, {
    ok: true,
    lead_id: leadId,
    agreement_id: sent.id,
    confirmation_id: confirmationId,
    delivery: sent.delivery,
    terms: { weekly_rate: check.weeklyRate, deposit: check.deposit, start_date: check.startDate, vehicle: check.vehicleLabel },
  });
}

/** The approved send: no terms confirmation, audited as a waiver. */
async function sendWaived(x: {
  admin: Admin; audit: ReturnType<typeof fleetAudit>; deps: AgreementDeps; now: Date; leadId: string; check: SendCheck;
  fee: { enabled: boolean; amount: number }; feeCharged: number; staffApproval: StaffApproval; idem: string | null;
}): Promise<Response> {
  const { admin, audit, deps, now, leadId, check, fee, staffApproval: sa } = x;
  const approver = sa.approved_by_kind === "fleet" ? FLEET_ACTOR_LABEL : sa.approver_email || sa.approver_role || "Staff";
  const terms = { weekly_rate: check.weeklyRate, reservation_fee: x.feeCharged, deposit: check.deposit, start_date: check.startDate, vehicle_id: check.vehicleId };
  await audit({
    action: "agreement.terms_confirmation_waived_approved",
    summary: `Terms confirmation waived for ${FLEET_ACTOR_LABEL}: applicant approved by ${approver}${sa.staff_reason ? ` (approved_by_staff: ${sa.staff_reason})` : ""}`.slice(0, 300),
    entityType: "application",
    entityId: leadId,
    metadata: {
      decided_by: FLEET_ACTOR_LABEL,
      application_id: leadId,
      approved_by_kind: sa.approved_by_kind,
      approved_by_label: approver,
      approved_by_user_id: sa.approver_user_id,
      approved_by_email: sa.approver_email,
      approved_by_role: sa.approver_role,
      approved_at: sa.approved_at,
      approval_audit_id: sa.audit_id,
      ...(sa.staff_reason ? { approved_by_staff: sa.staff_reason } : {}),
      idempotency_key: x.idem,
      terms,
    },
  });
  let sent: Awaited<ReturnType<NonNullable<AgreementDeps["issue"]>>>;
  try {
    const issue = deps.issue ?? (await import("@/lib/agreements.functions")).issueAgreement;
    sent = await issue(admin, leadId, { createdBy: null, prep: fleetAgreementPrep(fee, check.deposit) });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    await audit({ action: "agreement.fleet_send_failed", summary: `Agreement not sent by ${FLEET_ACTOR_LABEL}: ${msg}`, entityType: "application", entityId: leadId, metadata: { terms_confirmation_waived: true } });
    return fleetJson(409, { ok: false, error: `The agreement was not sent: ${msg}` });
  }
  await audit({
    action: "agreement.fleet_sent",
    summary: `Rental agreement sent by ${FLEET_ACTOR_LABEL}; applicant approved by ${approver} (terms confirmation waived)`.slice(0, 300),
    entityType: "application",
    entityId: leadId,
    metadata: { decided_by: FLEET_ACTOR_LABEL, agreement_id: sent.id, confirmation_id: null, channel: "waived_approved", terms_confirmation_waived: true, approved_by_kind: sa.approved_by_kind, approved_by_email: sa.approver_email, approved_at: sa.approved_at, ...(sa.staff_reason ? { approved_by_staff: sa.staff_reason } : {}), terms },
  });
  {
    const { recordFleetLifecycleStep } = await import("@/lib/fleet-lifecycle.server");
    await recordFleetLifecycleStep(audit, { applicationId: leadId, step: "agreement", evidence: `Agreement sent for signature; applicant approved by ${approver}, terms confirmation waived.`, source: "send-agreement", at: now, extra: { agreement_id: sent.id, terms_confirmation_waived: true } });
  }
  return fleetJson(201, {
    ok: true,
    lead_id: leadId,
    agreement_id: sent.id,
    confirmation_id: null,
    terms_confirmation_waived: true,
    approved_by: approver,
    approved_at: sa.approved_at,
    ...(sa.staff_reason ? { approved_by_staff: sa.staff_reason } : {}),
    delivery: sent.delivery,
    terms: { weekly_rate: check.weeklyRate, deposit: check.deposit, start_date: check.startDate, vehicle: check.vehicleLabel },
  });
}
