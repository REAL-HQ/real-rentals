/**
 * FLEET keeps the driver lead's Contact Status, Latest Note and Next Follow-Up
 * up to date, the way Rosa does by hand (Dolmar, t927u).
 *
 * POST /api/public/fleet/contact-status, Bearer FLEET_API_KEY:
 *   {
 *     "lead_id": "<application uuid>",
 *     "status": "attempted|voicemail|contacted|follow_up|documents|unresponsive",
 *     "note": "One or two plain sentences.",            (required, 1 to 1000)
 *     "follow_up_on": "2026-12-03",                      (required for follow_up)
 *     "event_at": "2026-12-01T21:54:00Z",                (when it happened; default now)
 *     "if_unchanged_since": "<contact_status_at FLEET last read>" | null,
 *     "idempotency_key": "…"
 *   }
 *
 * Writes the five contact_* columns on `applications` and nothing else. It
 * never touches applications.status (the paperwork lifecycle), sends nothing
 * and creates no task. The rules are the staff rules (contact-status.ts), plus:
 *
 *   - FLEET may set only Attempted, Voicemail, Contacted, Follow-Up,
 *     Documents and Unresponsive. Interested, Declined, Unqualified (and New)
 *     stay with staff: 403.
 *   - A Declined or Unqualified lead is closed: 409 "contact closed".
 *   - Never over a newer change: 409 when contact_status_at is later than the
 *     event, or does not match if_unchanged_since.
 *   - Never a downgrade (rank below).
 *   - A staff-text pause or an open handoff holds it: 423.
 *   - Idempotent on idempotency_key (per lead), and on an identical repeat.
 *
 * Attribution: contact_status_by is the fixed FLEET id (shown as "FLEET" in
 * the lists and the popover) and the audit row (contact_status.set) carries
 * actor_email "FLEET (automated)", actor_role "service".
 */
import {
  CONTACT_STATUS_KEYS,
  FLEET_CONTACT_ACTOR_ID,
  contactStatusBlockers,
  contactStatusLabel,
  contactStatusPatch,
  contactToday,
  followUpForNewEntry,
  normalizeContactStatus,
  readContactStatus,
  type ContactStatusKey,
} from "@/lib/contact-status";
import { CLOSED_CONTACT_STATUSES } from "@/lib/contact-closed";
import { FLEET_ACTOR_LABEL } from "@/lib/fleet-review";
import { fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, idempotencyKey, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";

export const CONTACT_STATUS_AUDIT_ACTION = "contact_status.set";
export const FLEET_CONTACT_SETTABLE: readonly ContactStatusKey[] = ["attempted", "voicemail", "contacted", "follow_up", "documents", "unresponsive"];
/** Statuses staff keep. Declined and Unqualified also close the lead. */
export const FLEET_CONTACT_STAFF_ONLY: readonly ContactStatusKey[] = ["new", "interested", "declined", "unqualified"];
export const CONTACT_CLOSED_STATUSES: readonly string[] = CLOSED_CONTACT_STATUSES;
const COLUMNS = "contact_status,contact_status_note,contact_follow_up_on,contact_status_at,contact_status_by";
const NOTE_MAX = 1000;

/**
 * How far along the conversation is. FLEET never moves a lead to a lower rank.
 * Interested is staff-set; it sits between Contacted and Follow-Up/Documents so
 * FLEET can move on from it to Follow-Up or Documents but never back down to
 * Contacted, Voicemail or Attempted. Unresponsive is not a step up: from it
 * FLEET may only move to Contacted or higher (they answered).
 */
export const CONTACT_RANK: Record<ContactStatusKey, number> = {
  new: 0,
  attempted: 1,
  voicemail: 2,
  unresponsive: 2.5,
  contacted: 3,
  interested: 3.5,
  follow_up: 4,
  documents: 4,
  declined: 99,
  unqualified: 99,
};

/** Unresponsive follows silence, so it only comes after these. */
const UNRESPONSIVE_FROM: readonly ContactStatusKey[] = ["new", "attempted", "voicemail"];

/** Plain text only: one block, no em or en dashes, no line breaks. */
export function cleanContactNote(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\s*[\u2013\u2014]\s*/g, ", ")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type Admin = any;
const MIGRATION_PENDING = "Contact Status is not enabled on this database yet: its columns are missing. Nothing was saved.";
function missingColumns(err: { code?: string | null; message?: string | null } | null): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  return /contact_status|contact_follow_up_on/.test(String(err.message ?? ""));
}

function parseTime(v: unknown): number | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function refuse(status: number, reason: string, error: string, extra: Record<string, unknown> = {}) {
  return fleetJson(status, { ok: false, reason, error, ...extra });
}

export async function handleFleetContactStatus(request: Request, deps: FleetDeps = {}): Promise<Response> {
  const parsed = await fleetRequestBody(request, deps);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const now = (deps.now ?? (() => new Date()))();

  // ---- shape checks (400)
  const leadId = String(body.lead_id ?? "");
  if (!UUID_RE.test(leadId)) return fleetJson(400, { ok: false, error: "lead_id must be a UUID." });
  const status = normalizeContactStatus(body.status);
  if (!status) return fleetJson(400, { ok: false, error: `status must be one of: ${CONTACT_STATUS_KEYS.join(", ")}.` });
  const idem = idempotencyKey(body.idempotency_key);
  if (idem === "invalid") return fleetJson(400, { ok: false, error: "idempotency_key must be 1-120 printable characters." });
  const note = cleanContactNote(body.note);
  if (!note) return fleetJson(400, { ok: false, error: "note is required: one or two plain sentences on what happened." });
  if (note.length > NOTE_MAX) return fleetJson(400, { ok: false, error: `note must be at most ${NOTE_MAX} characters.` });
  const followRaw = body.follow_up_on == null ? "" : String(body.follow_up_on).trim();
  if (followRaw && !/^\d{4}-\d{2}-\d{2}$/.test(followRaw)) return fleetJson(400, { ok: false, error: "follow_up_on must be a date, YYYY-MM-DD." });
  let eventMs = now.getTime();
  if (body.event_at != null && body.event_at !== "") {
    const t = parseTime(body.event_at);
    if (t == null) return fleetJson(400, { ok: false, error: "event_at must be an ISO date and time." });
    // A moment in the future would beat every staff change; clamp to now.
    eventMs = Math.min(t, now.getTime());
  }
  const hasGuard = Object.prototype.hasOwnProperty.call(body, "if_unchanged_since");
  let guardMs: number | null = null;
  if (hasGuard && body.if_unchanged_since !== null) {
    guardMs = parseTime(body.if_unchanged_since);
    if (guardMs == null) return fleetJson(400, { ok: false, error: "if_unchanged_since must be the contact_status_at you last read (ISO), or null when it was never set." });
  }

  // ---- what FLEET may set (403)
  if (FLEET_CONTACT_STAFF_ONLY.includes(status)) {
    return refuse(403, "staff_only", `FLEET cannot set ${contactStatusLabel(status)}. Staff keep New, Interested, Declined and Unqualified. Nothing was changed.`);
  }

  const admin: Admin = await fleetAdmin(deps);
  const audit = fleetAudit(deps);

  // ---- replay (before any guard: our own earlier write moved contact_status_at)
  if (idem) {
    const prior = await admin.from("audit_log").select("id,created_at,metadata").eq("entity_type", "application").eq("entity_id", leadId).eq("action", CONTACT_STATUS_AUDIT_ACTION).limit(1000);
    if (prior.error) return fleetJson(503, { ok: false, error: "Could not read the contact history." });
    const hit = ((prior.data ?? []) as any[]).find((r) => r?.metadata?.idempotency_key === idem);
    if (hit) return fleetJson(200, { ok: true, duplicate: true, lead_id: leadId, contact_status: hit.metadata?.to?.status ?? null, applied_at: hit.created_at ?? null });
  }

  // ---- the lead
  const appRes = await admin.from("applications").select(`id,full_name,status,deleted_at,phone,${COLUMNS}`).eq("id", leadId).maybeSingle();
  if (appRes.error) return missingColumns(appRes.error) ? refuse(503, "migration_pending", MIGRATION_PENDING) : fleetJson(503, { ok: false, error: "Could not read the applicant." });
  const app = appRes.data;
  if (!app) return fleetJson(404, { ok: false, error: "Applicant not found." });
  if (app.deleted_at) return refuse(409, "deleted", "This application was deleted. Nothing was changed.");
  const prev = readContactStatus(app).state;

  // ---- closed (409)
  if (CONTACT_CLOSED_STATUSES.includes(prev.status)) {
    return refuse(409, "contact_closed", `Contact closed: this lead is ${contactStatusLabel(prev.status)}. Staff reopen it by changing the Contact Status. Nothing was changed.`, { contact_status: prev.status });
  }

  // ---- identical repeat by FLEET (no key needed)
  const fleetWasLast = prev.changedBy?.toLowerCase() === FLEET_CONTACT_ACTOR_ID;
  const followAsked = followRaw || (status === "contacted" ? followUpForNewEntry(prev.followUpOn, contactToday(now)) : "");
  if (fleetWasLast && prev.status === status && (prev.note ?? "") === note && (prev.followUpOn ?? "") === followAsked) {
    return fleetJson(200, { ok: true, duplicate: true, lead_id: leadId, contact_status: prev.status, applied_at: prev.changedAt });
  }

  // ---- bots paused (423): a handoff, or a staff member texting this person
  const { botPauseFor } = await import("@/lib/fleet-status.server");
  const { activeStaffTextPause } = await import("@/lib/staff-text-pause.server");
  const [handoff, staffText] = await Promise.all([botPauseFor(admin, leadId), activeStaffTextPause(admin, app.phone ?? null, now)]);
  if (handoff) return refuse(423, "handoff", "A handoff to staff is open for this lead, so bots hold. Nothing was changed.");
  if (staffText === "unavailable" || staffText.paused) {
    return refuse(423, "staff_texting", "A staff member is texting this lead (or the pause could not be read), so bots hold. Nothing was changed.");
  }

  // ---- newer change (409)
  const prevMs = parseTime(prev.changedAt);
  if (hasGuard) {
    const same = guardMs == null ? prevMs == null : prevMs != null && prevMs === guardMs;
    if (!same) {
      return refuse(409, "changed_since", "The Contact Status changed since FLEET read it (if_unchanged_since does not match). Read the lead again. Nothing was changed.", { contact_status_at: prev.changedAt, changed_by: fleetWasLast ? "FLEET" : prev.changedBy ? "staff" : null });
    }
  }
  if (prevMs != null && prevMs > eventMs) {
    return refuse(409, fleetWasLast ? "newer_change" : "newer_staff_change", `${fleetWasLast ? "A newer change" : "A newer staff change"} (${prev.changedAt}) is already on this lead, later than the event. Nothing was changed.`, { contact_status_at: prev.changedAt, changed_by: fleetWasLast ? "FLEET" : prev.changedBy ? "staff" : null });
  }

  // ---- no downgrades (409)
  if (status === "unresponsive") {
    if (!UNRESPONSIVE_FROM.includes(prev.status)) {
      return refuse(409, "no_downgrade", `Unresponsive follows New, Attempted or Voicemail only. This lead is ${contactStatusLabel(prev.status)}. Nothing was changed.`, { contact_status: prev.status });
    }
  } else if (CONTACT_RANK[status] < CONTACT_RANK[prev.status]) {
    return refuse(409, "no_downgrade", `${contactStatusLabel(status)} would move this lead backwards from ${contactStatusLabel(prev.status)}. Nothing was changed.`, { contact_status: prev.status });
  }

  // ---- the staff field rules, on the final values
  const draft = { status, note, followUpOn: followAsked };
  const blockers = contactStatusBlockers(draft, { today: contactToday(now), existingFollowUpOn: prev.followUpOn });
  if (blockers.length) return fleetJson(400, { ok: false, error: blockers.map((b) => b.why).join(" ") });

  // ---- write the five contact columns only; lose a race rather than overwrite it
  const patch = contactStatusPatch(draft);
  const stamp = now.toISOString();
  let upd = admin.from("applications").update({ ...patch, contact_status_at: stamp, contact_status_by: FLEET_CONTACT_ACTOR_ID } as never).eq("id", leadId);
  upd = prev.changedAt == null ? upd.is("contact_status_at", null) : upd.eq("contact_status_at", prev.changedAt);
  const wrote = await upd.select(`id,${COLUMNS}`).maybeSingle();
  if (wrote.error) return missingColumns(wrote.error) ? refuse(503, "migration_pending", MIGRATION_PENDING) : fleetJson(503, { ok: false, error: "Could not save the Contact Status. Nothing was saved." });
  const saved = Array.isArray(wrote.data) ? wrote.data[0] : wrote.data;
  if (!saved) return refuse(409, "changed_since", "The Contact Status changed while FLEET was saving. Read the lead again. Nothing was changed.");
  const next = readContactStatus(saved).state;

  let auditSaved = true;
  try {
    await audit({
      action: CONTACT_STATUS_AUDIT_ACTION,
      summary: `Contact Status ${contactStatusLabel(prev.status)} \u2192 ${contactStatusLabel(next.status)} for ${app.full_name ?? "a driver"} by ${FLEET_ACTOR_LABEL}`.slice(0, 300),
      entityType: "application",
      entityId: leadId,
      actorLabel: { email: FLEET_ACTOR_LABEL, role: "service" },
      metadata: {
        from: { status: prev.status, note: prev.note, follow_up_on: prev.followUpOn },
        to: { status: next.status, note: next.note, follow_up_on: next.followUpOn },
        decided_by: FLEET_ACTOR_LABEL,
        source: "fleet-api",
        event_at: new Date(eventMs).toISOString(),
        ...(idem ? { idempotency_key: idem } : {}),
      },
    });
  } catch {
    auditSaved = false;
  }

  return fleetJson(201, {
    ok: true,
    lead_id: leadId,
    contact_status: next.status,
    contact_status_note: next.note,
    contact_follow_up_on: next.followUpOn,
    contact_status_at: next.changedAt,
    changed_by: "FLEET",
    previous_status: prev.status,
    audit_saved: auditSaved,
    admin_url: `https://drivereal.com/admin?tab=drivers&id=${leadId}`,
  });
}
