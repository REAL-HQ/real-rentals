/**
 * Auto-reopen: a Closed lead (Contact Status Declined or Unqualified) who
 * applies again goes back to New, so they return to the normal lists and
 * queues and outreach can resume.
 *
 * Only the applicant's own application activity reopens them: a new Step 1
 * submission (savePartialApplication), finishing an application through
 * their own link (updateApplicationStep), or a newer submission folded into
 * their record by the duplicate merge. An inbound text or call alone does not.
 * DNC is a separate list and is never touched here.
 *
 * History is kept. The row's note becomes "Reapplied on <date>", and the
 * audit entry (contact_status.set, actor "System (reapplied)") records the
 * status, note and follow-up date it replaced.
 *
 * Never throws: a failed reopen must not fail the applicant's submission.
 */
import { isClosedContactStatus } from "@/lib/contact-closed";
import { contactStatusLabel, normalizeContactStatus } from "@/lib/contact-status";

type Admin = any;

export const REOPEN_ACTOR_LABEL = "System (reapplied)";

/** "Dec 1, 2026", on the Eastern calendar the rest of the app uses. */
export function reappliedDateLabel(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(now);
}

export function reappliedNote(now: Date = new Date()): string {
  return `Reapplied on ${reappliedDateLabel(now)}`;
}

export type ReopenSource = "step1_resubmit" | "step1_new_application" | "application_submitted" | "duplicate_merge";

/**
 * Reopen one application if (and only if) it is currently Declined or
 * Unqualified. Returns true when a row was reopened.
 */
export async function reopenClosedContact(
  admin: Admin,
  applicationId: string | null | undefined,
  opts: { source: ReopenSource; now?: Date; audit?: (entry: any) => Promise<void> } = { source: "step1_resubmit" },
): Promise<boolean> {
  if (!applicationId) return false;
  const now = opts.now ?? new Date();
  try {
    const { data: before, error } = await admin
      .from("applications")
      .select("id,full_name,contact_status,contact_status_note,contact_follow_up_on")
      .eq("id", applicationId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error || !before || !isClosedContactStatus(before.contact_status)) return false;
    const was = { ...before };

    const note = reappliedNote(now);
    // Guarded on the status we just read, so a staff change in between wins.
    const { data: after, error: upErr } = await admin
      .from("applications")
      .update({
        contact_status: "new",
        contact_status_note: note,
        contact_follow_up_on: null,
        contact_status_at: now.toISOString(),
        contact_status_by: null,
      })
      .eq("id", applicationId)
      .eq("contact_status", was.contact_status)
      .select("id");
    if (upErr || !Array.isArray(after) || after.length === 0) return false;

    const prev = normalizeContactStatus(was.contact_status) ?? "declined";
    const audit = opts.audit ?? (await import("@/lib/audit.server")).logAudit;
    await audit(
      // No staff user: the entry carries the system label instead of an email.
      { userId: null, email: REOPEN_ACTOR_LABEL, role: "system" } as any,
      {
        action: "contact_status.set",
        summary: `Contact Status ${contactStatusLabel(prev)} → New for ${was.full_name ?? "a driver"} (reapplied)`,
        entityType: "application",
        entityId: applicationId,
        metadata: {
          from: { status: prev, note: was.contact_status_note ?? null, follow_up_on: was.contact_follow_up_on ?? null },
          to: { status: "new", note, follow_up_on: null },
          reason: "reapplied",
          source: opts.source,
        },
      },
    );
    return true;
  } catch (e) {
    console.error("[contact-reopen] failed", opts.source, e instanceof Error ? e.message : e);
    return false;
  }
}
