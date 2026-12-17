/**
 * Team-only Internal Notes on one Pickup / Return photo (condition_media) or
 * one driver profile document (documents).
 *
 * Stored in their own table, public.internal_notes, and NOT as a column on
 * condition_media or documents. Renters can read their own rows on both of
 * those tables (RLS is per row, not per column), so a column would reach the
 * renter's browser. The notes table has no renter grant and no policy: only
 * the service role reads it, after a staff check or the FLEET key.
 *
 * Nothing renter-facing may import this file or read the table. See
 * scripts/internal-notes.test.ts, which fails if one does.
 */

export const INTERNAL_NOTE_MAX = 2000;

export type NoteSubject = "photo" | "document";

/** Where a subject's rows live. */
export const NOTE_SUBJECT_TABLE: Record<NoteSubject, "condition_media" | "documents"> = {
  photo: "condition_media",
  document: "documents",
};

export const NOTES_NOT_ON_YET = "Internal Notes are not turned on yet. Nothing was saved.";

/**
 * One note from a caller. A string is kept (line breaks too, trimmed); null,
 * an empty string or only spaces means clear it; anything else, or a note
 * over INTERNAL_NOTE_MAX characters, is "invalid".
 */
export function parseInternalNote(v: unknown): string | null | "invalid" {
  if (v === null) return null;
  if (typeof v !== "string") return "invalid";
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (!s) return null;
  return s.length > INTERNAL_NOTE_MAX ? "invalid" : s;
}

/** What a caller sees for a stored note. */
export function noteOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}
