/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase service-role rows, as elsewhere in src/lib */
/**
 * Internal Notes: team-only notes on Pickup / Return photos and driver profile
 * documents. Server only; nothing renter-facing may import this file.
 *
 *   Staff   setInternalNote (src/lib/internal-notes.functions.ts)
 *   FLEET   GET | POST | PATCH /api/public/fleet/internal-notes
 *
 * Bearer FLEET_API_KEY for FLEET. Not behind an automation switch: a note is
 * team-only, sends nothing to anyone, and changes no rental, payment, photo
 * or document. Every change is audited ("FLEET (automated)" for FLEET).
 *
 * Notes live in public.internal_notes (see the migration for why it is a table
 * and not a column). Until the table exists every read returns no notes and a
 * save answers 503 "Internal Notes are not turned on yet. Nothing was saved."
 */
import {
  cleanText,
  fleetAdmin,
  fleetAudit,
  fleetAuthOnly,
  fleetJson,
  fleetRequestBody,
  tableMissing,
  UUID_RE,
  type FleetDeps,
} from "@/lib/fleet-api.server";
import { FLEET_ACTOR_LABEL } from "@/lib/fleet-review";
import {
  INTERNAL_NOTE_MAX,
  NOTES_NOT_ON_YET,
  noteOrNull,
  parseInternalNote,
  type NoteSubject,
} from "@/lib/internal-notes";

const TABLE = "internal_notes";
const SUBJECT_COLUMN: Record<NoteSubject, "media_id" | "document_id"> = { photo: "media_id", document: "document_id" };

/** Documents a FLEET key may never touch (Owner tier only). */
export const RESTRICTED_DOCUMENT_CATEGORIES: readonly string[] = ["verification_recording"];

const STAGE_BY_PHASE: Record<string, string> = { checkout: "pickup", checkin: "return", damage: "issue" };
const stageOf = (phase: unknown) => STAGE_BY_PHASE[String(phase ?? "")] ?? "other";

export type Admin = any;

/** Notes by subject id. A table that is not there yet reads as "no notes". */
export async function loadInternalNotes(admin: Admin, subject: NoteSubject, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return out;
  const col = SUBJECT_COLUMN[subject];
  try {
    for (let i = 0; i < list.length; i += 200) {
      const res = await admin.from(TABLE).select(`${col},body`).in(col, list.slice(i, i + 200));
      if (res.error) {
        if (!tableMissing(res.error, TABLE)) console.error("[internal-notes] read failed", res.error?.message);
        return out;
      }
      for (const r of (res.data ?? []) as any[]) {
        const note = noteOrNull(r.body);
        if (note && r[col]) out.set(String(r[col]), note);
      }
    }
  } catch (e) {
    console.error("[internal-notes] read failed", e instanceof Error ? e.message : e);
  }
  return out;
}

export type SaveNoteArgs = {
  subject: NoteSubject;
  id: string;
  /** Already through parseInternalNote: text, or null to clear. */
  note: string | null;
  actor: { userId: string | null; label: string };
  /** Owner tier only: documents the Owner alone may see. */
  allowRestricted: boolean;
};

export type SaveNoteResult =
  | { ok: true; id: string; subject: NoteSubject; internal_notes: string | null; previous: string | null; changed: boolean; context: Record<string, unknown> }
  | { ok: false; status: number; error: string; reason?: string };

/**
 * Add, change or clear one note. The photo or document must exist (404 if
 * not). A document that is Owner Only reads as not found unless allowRestricted,
 * and a restricted category is refused (403) unless allowRestricted.
 */
export async function saveInternalNote(admin: Admin, args: SaveNoteArgs): Promise<SaveNoteResult> {
  const { subject, id, note } = args;
  if (!UUID_RE.test(id)) return { ok: false, status: 400, error: "id must be a UUID." };
  let context: Record<string, unknown> = {};
  if (subject === "photo") {
    const r = await admin.from("condition_media").select("id,rental_id,application_id,phase").eq("id", id).maybeSingle();
    if (r.error) return { ok: false, status: 503, error: "Could not read the photo. Nothing was saved." };
    if (!r.data) return { ok: false, status: 404, error: "Photo not found.", reason: "not_found" };
    context = { rental_id: r.data.rental_id ?? null, application_id: r.data.application_id ?? null, stage: stageOf(r.data.phase) };
  } else {
    let r = await admin.from("documents").select("id,driver_id,category,owner_only").eq("id", id).maybeSingle();
    // A database without documents.owner_only (older copy): read the rest.
    if (r.error && /owner_only/.test(String(r.error.message ?? ""))) r = await admin.from("documents").select("id,driver_id,category").eq("id", id).maybeSingle();
    if (r.error) return { ok: false, status: 503, error: "Could not read the document. Nothing was saved." };
    if (!r.data) return { ok: false, status: 404, error: "Document not found.", reason: "not_found" };
    if (r.data.owner_only === true && !args.allowRestricted) return { ok: false, status: 404, error: "Document not found.", reason: "not_found" };
    if (RESTRICTED_DOCUMENT_CATEGORIES.includes(String(r.data.category)) && !args.allowRestricted)
      return { ok: false, status: 403, error: "Only an Owner can add a note to this document.", reason: "restricted_document" };
    context = { driver_id: r.data.driver_id ?? null, category: r.data.category ?? null };
  }

  const col = SUBJECT_COLUMN[subject];
  const found = await admin.from(TABLE).select("id,body").eq(col, id).maybeSingle();
  if (found.error) {
    if (tableMissing(found.error, TABLE)) return { ok: false, status: 503, error: NOTES_NOT_ON_YET, reason: "notes_not_enabled" };
    return { ok: false, status: 503, error: "Could not read the note. Nothing was saved." };
  }
  const previous = noteOrNull(found.data?.body);
  const done = (internal_notes: string | null, changed: boolean): SaveNoteResult => ({ ok: true, id, subject, internal_notes, previous, changed, context });

  if (note === null) {
    if (!found.data) return done(null, false);
    const del = await admin.from(TABLE).delete().eq(col, id);
    if (del.error) return { ok: false, status: 503, error: "Could not clear the note. Nothing was changed." };
    return done(null, true);
  }
  if (previous === note) return done(note, false);
  const stamp = new Date().toISOString();
  const label = cleanText(args.actor.label, 120) || "Team";
  const fields = { body: note, updated_by: args.actor.userId, updated_by_label: label, updated_at: stamp };
  if (found.data) {
    const up = await admin.from(TABLE).update(fields).eq(col, id);
    if (up.error) return { ok: false, status: 503, error: "Could not save the note. Nothing was changed." };
    return done(note, true);
  }
  const ins = await admin.from(TABLE).insert({ [col]: id, ...fields });
  if (ins.error) {
    // Two people added a first note at once: the other one won; update theirs.
    if (String(ins.error.code) === "23505") {
      const up = await admin.from(TABLE).update(fields).eq(col, id);
      if (!up.error) return done(note, true);
    }
    return { ok: false, status: 503, error: "Could not save the note. Nothing was saved." };
  }
  return done(note, true);
}

/** Audit line for a change. Team-only; carries the text so a cleared note is recoverable. */
export function noteAuditEntry(res: Extract<SaveNoteResult, { ok: true }>, actorName: string) {
  const verb = res.internal_notes === null ? "cleared" : res.previous ? "updated" : "added";
  const what = res.subject === "photo" ? "a photo" : "a document";
  return {
    action: res.subject === "photo" ? "photo.internal_note" : "document.internal_note",
    summary: `${actorName} ${verb} an internal note on ${what}.`.slice(0, 300),
    entityType: res.subject === "photo" ? "condition_media" : "document",
    entityId: res.id,
    metadata: { ...res.context, change: verb, note: res.internal_notes, previous_note: res.previous },
  };
}

// ----------------------------------------------------------------- FLEET

const FLEET_LIST_LIMIT = 500;

async function listFor(admin: Admin, q: URLSearchParams | Record<string, any>): Promise<{ status: number; body: Record<string, unknown> }> {
  const get = (k: string) => String((q instanceof URLSearchParams ? q.get(k) : q[k]) ?? "").trim();
  const photoId = get("photo_id"), documentId = get("document_id"), rentalId = get("rental_id"), leadId = get("lead_id");
  const given = [photoId, documentId, rentalId, leadId].filter(Boolean);
  if (given.length !== 1) return { status: 400, body: { ok: false, error: "Give exactly one of photo_id, document_id, rental_id or lead_id." } };
  const idv = given[0];
  if (!UUID_RE.test(idv)) return { status: 400, body: { ok: false, error: "The id must be a UUID." } };

  const photoRows = async (filter: (qb: any) => any) => {
    const res = await filter(admin.from("condition_media").select("id,rental_id,application_id,phase,caption,file_name,media_type,captured_by_role,created_at")).order("created_at", { ascending: true }).limit(FLEET_LIST_LIMIT);
    if (res.error) throw new Error("photos_unreadable");
    return (res.data ?? []) as any[];
  };
  const docRows = async (filter: (qb: any) => any) => {
    let res = await filter(admin.from("documents").select("id,driver_id,category,label,file_name,is_current,created_at,owner_only")).order("created_at", { ascending: true }).limit(FLEET_LIST_LIMIT);
    if (res.error && /owner_only/.test(String(res.error.message ?? ""))) res = await filter(admin.from("documents").select("id,driver_id,category,label,file_name,is_current,created_at")).order("created_at", { ascending: true }).limit(FLEET_LIST_LIMIT);
    if (res.error) throw new Error("documents_unreadable");
    // Owner Only and Owner-tier documents are never listed to FLEET.
    return ((res.data ?? []) as any[]).filter((d) => d.owner_only !== true && !RESTRICTED_DOCUMENT_CATEGORIES.includes(String(d.category)));
  };

  try {
    let photos: any[] = [], docs: any[] = [];
    if (photoId) photos = await photoRows((b) => b.eq("id", photoId));
    else if (documentId) docs = await docRows((b) => b.eq("id", documentId));
    else if (rentalId) photos = await photoRows((b) => b.eq("rental_id", rentalId));
    else {
      photos = await photoRows((b) => b.eq("application_id", leadId));
      docs = await docRows((b) => b.eq("driver_id", leadId));
    }
    if ((photoId && !photos.length) || (documentId && !docs.length)) return { status: 404, body: { ok: false, error: photoId ? "Photo not found." : "Document not found." } };
    const [pn, dn] = await Promise.all([loadInternalNotes(admin, "photo", photos.map((p) => p.id)), loadInternalNotes(admin, "document", docs.map((d) => d.id))]);
    return {
      status: 200,
      body: {
        ok: true,
        photos: photos.map((p) => ({
          id: p.id, rental_id: p.rental_id ?? null, lead_id: p.application_id ?? null, stage: stageOf(p.phase), caption: p.caption ?? null,
          file_name: p.file_name ?? null, media_type: p.media_type ?? "photo", added_by: p.captured_by_role === "driver" ? "renter" : "team", created_at: p.created_at,
          internal_notes: pn.get(p.id) ?? null,
        })),
        documents: docs.map((d) => ({
          id: d.id, lead_id: d.driver_id ?? null, category: d.category, label: d.label ?? null, file_name: d.file_name ?? null,
          is_current: d.is_current !== false, created_at: d.created_at, internal_notes: dn.get(d.id) ?? null,
        })),
      },
    };
  } catch {
    return { status: 503, body: { ok: false, error: "Could not read the records." } };
  }
}

/**
 * FLEET reads and writes Internal Notes.
 *
 *   GET   ?photo_id= | ?document_id= | ?rental_id= | ?lead_id=      list (internal_notes on each)
 *   POST  { action: "list", photo_id | document_id | rental_id | lead_id }   the same, for POST-only callers
 *   POST or PATCH { photo_id | document_id, note }                   set; note "" or null clears
 *
 * The note is the whole note (replace, not append), so repeating a call is
 * harmless: changed is false the second time.
 */
export async function handleFleetInternalNote(request: Request, deps: FleetDeps = {}): Promise<Response> {
  if (request.method === "GET") {
    const denied = await fleetAuthOnly(request, deps);
    if (denied) return denied;
    const out = await listFor(await fleetAdmin(deps), new URL(request.url).searchParams);
    return fleetJson(out.status, out.body);
  }
  const parsed = await fleetRequestBody(request, deps, ["POST", "PATCH"]);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const admin = await fleetAdmin(deps);
  if (body.action === "list") {
    const out = await listFor(admin, body);
    return fleetJson(out.status, out.body);
  }
  if (body.action != null && body.action !== "set") return fleetJson(400, { ok: false, error: 'action must be "list" or "set".' });

  const photoId = String(body.photo_id ?? "").trim(), documentId = String(body.document_id ?? "").trim();
  if (!!photoId === !!documentId) return fleetJson(400, { ok: false, error: "Give exactly one of photo_id or document_id." });
  if (!("note" in body)) return fleetJson(400, { ok: false, error: 'note is required (text, or "" to clear it).' });
  const note = parseInternalNote(body.note);
  if (note === "invalid") return fleetJson(400, { ok: false, error: `note must be text up to ${INTERNAL_NOTE_MAX} characters, or "" to clear it.` });
  const subject: NoteSubject = photoId ? "photo" : "document";
  const id = photoId || documentId;
  if (!UUID_RE.test(id)) return fleetJson(400, { ok: false, error: `${photoId ? "photo_id" : "document_id"} must be a UUID.` });

  const res = await saveInternalNote(admin, { subject, id, note, actor: { userId: null, label: FLEET_ACTOR_LABEL }, allowRestricted: false });
  if (!res.ok) return fleetJson(res.status, { ok: false, error: res.error, ...(res.reason ? { reason: res.reason } : {}) });
  if (res.changed) {
    const entry = noteAuditEntry(res, FLEET_ACTOR_LABEL);
    await fleetAudit(deps)({ ...entry, metadata: { ...entry.metadata, actor: FLEET_ACTOR_LABEL } });
  }
  return fleetJson(200, {
    ok: true,
    target: subject,
    id: res.id,
    internal_notes: res.internal_notes,
    changed: res.changed,
    cleared: res.internal_notes === null && res.changed,
  });
}
