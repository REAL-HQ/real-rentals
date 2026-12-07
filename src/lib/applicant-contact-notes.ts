/**
 * Applicant contact notes: the running log staff keep on an applicant
 * (conversations, follow-ups, verification results).
 *
 * applications.notes is the older single text box. It stays where it is.
 * New entries go in applicant_contact_notes, one row each. Nothing here
 * copies or rewrites the old text.
 *
 * Client-safe. The server checks the same cap again before it writes.
 */

/** Server safety cap. The old workflow limit was 2,000 characters. */
export const APPLICANT_CONTACT_NOTE_MAX = 50_000;

export const APPLICANT_CONTACT_NOTES_TABLE = "applicant_contact_notes";

export type ApplicantContactNote = {
  id: string;
  body: string;
  authorLabel: string;
  createdAt: string;
  /** Set on lines merged in from another store for display; absent on a stored contact note. */
  source?: "contact_status" | "fleet" | "contact_note";
  /** "Needs Staff", "Note", "Contact Status"... shown beside the author on merged lines. */
  label?: string | null;
};

export type ApplicantContactNoteList = {
  /** False until supabase/migrations/20261202193000_applicant_contact_notes.sql is applied. */
  installed: boolean;
  entries: ApplicantContactNote[];
};

/** Why a new history entry cannot be saved, or null when it can. */
export function applicantContactNoteError(body: unknown): string | null {
  if (typeof body !== "string") return "A Note Is Required.";
  const text = body.trim();
  if (!text) return "A Note Is Required.";
  if (text.length > APPLICANT_CONTACT_NOTE_MAX) {
    return `Keep The Note Under ${APPLICANT_CONTACT_NOTE_MAX.toLocaleString("en-US")} Characters.`;
  }
  return null;
}

/**
 * The legacy applications.notes box is saved as typed (not trimmed).
 * Empty is allowed: clearing that box is still a save. Only the safety cap applies.
 */
export function legacyApplicantNotesError(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length > APPLICANT_CONTACT_NOTE_MAX) {
    return `Keep The Note Under ${APPLICANT_CONTACT_NOTE_MAX.toLocaleString("en-US")} Characters.`;
  }
  return null;
}

/** Postgres undefined_table, or PostgREST when the table is not in the schema cache. */
export function applicantContactNotesMissing(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code ?? "");
  if (code === "42P01" || code === "PGRST205") return true;
  const message = String(err.message ?? "");
  return message.includes(APPLICANT_CONTACT_NOTES_TABLE) && /does not exist|schema cache|could not find/i.test(message);
}
