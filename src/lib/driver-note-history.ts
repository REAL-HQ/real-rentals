/**
 * One note history for a driver, read from three places and merged for display.
 *
 *   - Contact Status changes      audit_log  contact_status.set
 *   - FLEET's reasons and notes   audit_log  application.fleet_*
 *   - Staff contact notes         applicant_contact_notes
 *
 * Nothing is copied between them. This file only shapes and orders what each
 * store already holds, so a new FLEET note shows up without a second write.
 *
 * Client-safe: no I/O here. The reads are in driver-note-history.server.ts.
 */
import { FLEET_ACTOR_LABEL } from "@/lib/fleet-review";
import { FLEET_CONTACT_LABEL, normalizeContactStatus, type ContactStatusKey } from "@/lib/contact-status";

export type DriverNoteSource = "contact_status" | "fleet" | "contact_note";

/** FLEET audit actions that carry text staff should read as a note. */
export const FLEET_NOTE_ACTIONS = [
  "application.fleet_needs_staff",
  "application.fleet_needs_staff_resolved",
  "application.fleet_note",
  "application.fleet_approved",
  "application.fleet_declined",
] as const;

const FLEET_NOTE_LABELS: Record<string, string> = {
  "application.fleet_needs_staff": "Needs Staff",
  "application.fleet_needs_staff_resolved": "Needs Staff Cleared",
  "application.fleet_note": "Note",
  "application.fleet_approved": "Approved",
  "application.fleet_declined": "Declined",
};

/** One history line before the staff name is resolved. */
export type DriverNoteDraft = {
  /** Stable per source, so the same stored row is never listed twice. */
  id: string;
  source: DriverNoteSource;
  at: string;
  byFleet: boolean;
  actorUserId: string | null;
  /** Email, "FLEET", a stored author label, or null. */
  actor: string | null;
  /** Already-resolved name (a contact note stores its author label). */
  author?: string;
  from: ContactStatusKey | null;
  to: ContactStatusKey | null;
  /** What the entry is when it is not a Contact Status change: "Needs Staff", "Note"... */
  label: string | null;
  note: string | null;
  followUpOn: string | null;
};

export type AuditNoteRow = {
  id?: unknown;
  created_at?: unknown;
  actor_user_id?: unknown;
  actor_email?: unknown;
  action?: unknown;
  metadata?: unknown;
};

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A contact_status.set audit row as a history line. */
export function contactStatusDraft(r: AuditNoteRow, index = 0): DriverNoteDraft {
  // metadata is jsonb: whatever was written. Check each value rather than trust a shape.
  const m = (r.metadata ?? {}) as Record<string, unknown>;
  const side = (k: "from" | "to") => (m[k] ?? {}) as Record<string, unknown>;
  const to = side("to");
  const byFleet = m.decided_by === FLEET_ACTOR_LABEL || r.actor_email === FLEET_ACTOR_LABEL;
  const at = String(r.created_at);
  return {
    // Older rows are read without an id; their place in the list keeps them apart.
    id: `status:${text(r.id) || `${at}:${index}`}`,
    source: "contact_status",
    at,
    byFleet,
    actorUserId: typeof r.actor_user_id === "string" ? r.actor_user_id : null,
    actor: byFleet ? FLEET_CONTACT_LABEL : r.actor_email ? String(r.actor_email) : null,
    from: normalizeContactStatus(side("from").status),
    to: normalizeContactStatus(to.status),
    label: null,
    note: typeof to.note === "string" ? to.note : null,
    followUpOn: typeof to.follow_up_on === "string" ? to.follow_up_on : null,
  };
}

/**
 * A FLEET audit row as a history line, or null when it carries nothing to read.
 *
 * A Needs Staff or Declined row holds both a reason and an optional note; they
 * are one decision, so they are one line. Clearing a flag is a staff action,
 * so that line keeps the staff member's name; every other line is FLEET's.
 */
export function fleetNoteDraft(r: AuditNoteRow, index = 0): DriverNoteDraft | null {
  const action = String(r.action ?? "");
  const label = FLEET_NOTE_LABELS[action];
  if (!label) return null;
  const m = (r.metadata ?? {}) as Record<string, unknown>;
  const reason = text(m.reason);
  const note = text(m.note);
  const cleared = action === "application.fleet_needs_staff_resolved";
  let body: string;
  if (action === "application.fleet_note" || cleared) body = note;
  else body = reason && note && reason !== note ? `${reason}\n\n${note}` : reason || note;
  // An approval or decline with no text adds nothing to a notes list.
  if (!body && !cleared) return null;
  const at = String(r.created_at);
  return {
    id: `fleet:${text(r.id) || `${action}:${at}:${index}`}`,
    source: "fleet",
    at,
    byFleet: !cleared,
    actorUserId: cleared && typeof r.actor_user_id === "string" ? r.actor_user_id : null,
    actor: cleared ? (r.actor_email ? String(r.actor_email) : null) : FLEET_CONTACT_LABEL,
    from: null,
    to: null,
    label,
    note: body || null,
    followUpOn: null,
  };
}

/** A row from applicant_contact_notes as a history line. */
export function contactNoteDraft(n: { id: string; body: string; authorLabel: string; createdAt: string }): DriverNoteDraft {
  const author = n.authorLabel.trim() || "Staff";
  const byFleet = /^fleet(\s*\(automated\))?$/i.test(author);
  return {
    id: `note:${n.id}`,
    source: "contact_note",
    at: n.createdAt,
    byFleet,
    actorUserId: null,
    actor: byFleet ? FLEET_CONTACT_LABEL : author,
    author: byFleet ? FLEET_CONTACT_LABEL : author,
    from: null,
    to: null,
    label: "Note",
    note: n.body.trim() || null,
    followUpOn: null,
  };
}

/** Two saves of the same words this close together are one action. */
export const SAME_NOTE_WINDOW_MS = 2 * 60 * 1000;

const SOURCE_RANK: Record<DriverNoteSource, number> = { contact_status: 0, fleet: 1, contact_note: 2 };
const time = (at: string): number => {
  const t = Date.parse(at);
  return Number.isFinite(t) ? t : 0;
};
const sameWords = (v: string | null): string => (v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Newest first, each thing shown once.
 *
 * The same stored row never repeats (by id). When one action wrote the same
 * words to two stores (an audit row and a contact note, by the same side,
 * within two minutes), the line from the earlier-ranked store is kept.
 */
export function mergeDriverNotes<T extends DriverNoteDraft>(...lists: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const all: T[] = [];
  for (const list of lists) {
    for (const row of list) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      all.push(row);
    }
  }
  all.sort((a, b) => time(b.at) - time(a.at) || SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || (a.id < b.id ? -1 : 1));
  const kept: T[] = [];
  for (const row of all) {
    const words = sameWords(row.note);
    const twin =
      words &&
      kept.find(
        (k) =>
          k.source !== row.source &&
          k.byFleet === row.byFleet &&
          sameWords(k.note) === words &&
          Math.abs(time(k.at) - time(row.at)) <= SAME_NOTE_WINDOW_MS,
      );
    if (!twin) {
      kept.push(row);
      continue;
    }
    if (SOURCE_RANK[row.source] < SOURCE_RANK[twin.source]) kept[kept.indexOf(twin)] = row;
  }
  return kept.sort((a, b) => time(b.at) - time(a.at) || SOURCE_RANK[a.source] - SOURCE_RANK[b.source]);
}
