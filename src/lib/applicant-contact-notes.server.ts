/**
 * Applicant contact history I/O.
 *
 * The table is supabase/migrations/20261202193000_applicant_contact_notes.sql
 * (NOT applied here). Until it exists, list returns installed: false and the
 * screen keeps the legacy notes box. This file never writes applications.notes.
 */
import { contactHistoryAuthor } from "@/lib/contact-status";
import type { Actor } from "@/lib/roles.server";
import type { AuditEntry } from "@/lib/audit";
import {
  APPLICANT_CONTACT_NOTES_TABLE,
  applicantContactNoteError,
  applicantContactNotesMissing,
  type ApplicantContactNote,
  type ApplicantContactNoteList,
} from "@/lib/applicant-contact-notes";

type Admin = {
  from: (table: string) => any;
};

const COLUMNS = "id,body,author_label,created_at";

function toEntry(row: Record<string, unknown>): ApplicantContactNote {
  return {
    id: String(row.id),
    body: String(row.body ?? ""),
    authorLabel: String(row.author_label ?? "Staff"),
    createdAt: String(row.created_at ?? ""),
  };
}

export async function listApplicantContactNotes(admin: Admin, applicationId: string): Promise<ApplicantContactNoteList> {
  const res = await admin
    .from(APPLICANT_CONTACT_NOTES_TABLE)
    .select(COLUMNS)
    .eq("application_id", applicationId)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (res.error) {
    if (applicantContactNotesMissing(res.error)) return { installed: false, entries: [] };
    throw new Error(res.error.message || "Could Not Load Contact History.");
  }
  const entries = ((res.data ?? []) as Record<string, unknown>[])
    .map(toEntry)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return { installed: true, entries };
}

export async function addApplicantContactNote(
  admin: Admin,
  actor: Pick<Actor, "userId" | "email">,
  applicationId: string,
  body: string,
  audit: (actor: Actor | null, entry: AuditEntry) => Promise<void>,
): Promise<ApplicantContactNote> {
  const why = applicantContactNoteError(body);
  if (why) throw new Error(why);
  const text = body.trim();
  const app = await admin
    .from("applications")
    .select("id,full_name")
    .eq("id", applicationId)
    .is("deleted_at", null)
    .maybeSingle();
  if (app.error) throw new Error(app.error.message || "Could Not Save The Note.");
  if (!app.data) throw new Error("That Applicant No Longer Exists.");

  const authorLabel = contactHistoryAuthor(actor.email);
  const ins = await admin
    .from(APPLICANT_CONTACT_NOTES_TABLE)
    .insert({
      application_id: applicationId,
      body: text,
      author_id: actor.userId,
      author_label: authorLabel,
    })
    .select(COLUMNS)
    .single();
  if (ins.error) {
    throw new Error(
      applicantContactNotesMissing(ins.error)
        ? "Contact History Is Not Enabled On This Database Yet."
        : ins.error.message || "Could Not Save The Note.",
    );
  }
  const entry = toEntry(ins.data as Record<string, unknown>);
  const who = String(app.data.full_name ?? "an applicant");
  await audit(actor as Actor, {
    action: "application.contact_note_added",
    summary: `Added a contact note for ${who}`.slice(0, 300),
    entityType: "application",
    entityId: applicationId,
    metadata: { note_id: entry.id, characters: text.length },
  });
  return entry;
}
