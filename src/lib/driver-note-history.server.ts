/**
 * Reads for the merged driver note history. Read-only: nothing here writes.
 *
 * Callers run requireStaff first; the admin client bypasses RLS, so that
 * check is the gate. Each extra source fails soft (an empty list) so a missing
 * table or a read error never hides the notes the other sources do hold.
 */
import { contactHistoryAuthor, type ContactNameRecord } from "@/lib/contact-status";
import { loadContactAuthorNames } from "@/lib/contact-author-names";
import { listApplicantContactNotes } from "@/lib/applicant-contact-notes.server";
import type { ApplicantContactNote } from "@/lib/applicant-contact-notes";
import {
  FLEET_NOTE_ACTIONS,
  contactNoteDraft,
  contactStatusDraft,
  fleetNoteDraft,
  mergeDriverNotes,
  type AuditNoteRow,
  type DriverNoteDraft,
} from "@/lib/driver-note-history";

type Admin = { from: (table: string) => any };
type Resolved = DriverNoteDraft & { author: string };

const AUDIT_COLUMNS = "id,created_at,actor_user_id,actor_email,action,metadata";

/** FLEET's reasons and notes for one applicant, straight from the audit log. */
export async function loadFleetNoteDrafts(admin: Admin, applicationId: string): Promise<DriverNoteDraft[]> {
  try {
    const res = await admin
      .from("audit_log")
      .select(AUDIT_COLUMNS)
      .eq("entity_type", "application")
      .eq("entity_id", applicationId)
      .in("action", [...FLEET_NOTE_ACTIONS])
      .order("created_at", { ascending: false })
      .limit(300);
    if (res?.error || !Array.isArray(res?.data)) return [];
    return (res.data as AuditNoteRow[]).map((r, i) => fleetNoteDraft(r, i)).filter((d): d is DriverNoteDraft => d != null);
  } catch {
    return [];
  }
}

/** Contact Status changes for one applicant, straight from the audit log. */
export async function loadContactStatusDrafts(admin: Admin, applicationId: string): Promise<DriverNoteDraft[]> {
  try {
    const res = await admin
      .from("audit_log")
      .select(AUDIT_COLUMNS)
      .eq("entity_type", "application")
      .eq("entity_id", applicationId)
      .eq("action", "contact_status.set")
      .order("created_at", { ascending: false })
      .limit(200);
    if (res?.error || !Array.isArray(res?.data)) return [];
    return (res.data as AuditNoteRow[]).map((r, i) => contactStatusDraft(r, i));
  } catch {
    return [];
  }
}

/** Staff contact notes for one applicant; empty when the table is not installed. */
export async function loadContactNoteDrafts(admin: Admin, applicationId: string): Promise<DriverNoteDraft[]> {
  try {
    const res = await listApplicantContactNotes(admin, applicationId);
    return res.installed ? res.entries.map(contactNoteDraft) : [];
  } catch {
    return [];
  }
}

/** Merge, then put a name on every line. Staff names are read once for all of them. */
export async function resolveDriverNotes(
  admin: Admin,
  nameReader: unknown,
  lists: readonly (readonly DriverNoteDraft[])[],
): Promise<Resolved[]> {
  const merged = mergeDriverNotes(...lists);
  let names: ContactNameRecord[] = [];
  try {
    names = await loadContactAuthorNames(
      admin as never,
      (nameReader ?? admin) as never,
      merged.map((row) => row.actorUserId),
    );
  } catch {
    names = [];
  }
  return merged.map((row) => ({
    ...row,
    author: row.author ?? contactHistoryAuthor(row.actor, row.byFleet, names, row.actorUserId),
  }));
}

/**
 * The profile's Contact History: the staff contact notes, plus FLEET's notes
 * and any Contact Status note, in the same order the list popover shows.
 * A Contact Status change saved without a note is not a note and is left out.
 */
export async function mergedProfileNotes(
  admin: Admin,
  nameReader: unknown,
  applicationId: string,
  contactNotes: readonly ApplicantContactNote[],
): Promise<ApplicantContactNote[]> {
  const [fleet, status] = await Promise.all([
    loadFleetNoteDrafts(admin, applicationId),
    loadContactStatusDrafts(admin, applicationId),
  ]);
  const rows = await resolveDriverNotes(admin, nameReader, [status, fleet, contactNotes.map(contactNoteDraft)]);
  return rows
    .filter((row) => row.note)
    .map((row) => ({
      id: row.source === "contact_note" ? row.id.slice("note:".length) : row.id,
      body: row.note as string,
      authorLabel: row.author,
      createdAt: row.at,
      source: row.source,
      label: row.source === "contact_note" ? null : (row.label ?? "Contact Status"),
    }));
}
