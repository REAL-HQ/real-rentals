/**
 * Closed contacts: leads whose Contact Status is Declined or Unqualified.
 *
 * Dolmar's rule (Dec 1, 2026): these people stop being contacted and drop out
 * of the working lists, but they are NOT on the DNC List. DNC stays for people
 * who asked us to stop. A Closed lead can be found in the Closed tab on
 * Drivers, and changing the status to anything else reopens them: every list
 * and queue reads the stored status each time, so nothing is cached.
 *
 * Client-safe and pure. One definition, so the Drivers tabs, the queues and
 * the outreach senders cannot disagree about who is closed.
 */

/** Stored contact_status values that close a lead. */
export const CLOSED_CONTACT_STATUSES = ["declined", "unqualified"] as const;
export type ClosedContactStatus = (typeof CLOSED_CONTACT_STATUSES)[number];

/** PostgREST `in` list for these values, e.g. .not("contact_status", "in", CLOSED_CONTACT_FILTER). */
export const CLOSED_CONTACT_FILTER = `(${CLOSED_CONTACT_STATUSES.join(",")})`;

/** The Drivers status tab (and filter key) that lists closed contacts. */
export const CLOSED_CONTACT_FILTER_KEY = "closed-contact";
export const CLOSED_CONTACT_LABEL = "Closed";

/** True for a stored contact_status that closes the lead. Unknown or blank is open. */
export function isClosedContactStatus(raw: unknown): boolean {
  const k = String(raw ?? "").trim().toLowerCase();
  return (CLOSED_CONTACT_STATUSES as readonly string[]).includes(k);
}

/** True when the row's contact_status closes the lead. A row without the field is open. */
export function isContactClosed(row: { contact_status?: unknown } | null | undefined): boolean {
  return isClosedContactStatus(row?.contact_status);
}

/** Rows that are still open (not Declined or Unqualified). */
export function withoutClosedContacts<T extends { contact_status?: unknown }>(rows: readonly T[]): T[] {
  return rows.filter((row) => !isContactClosed(row));
}

/**
 * Automated texts that are lead outreach (a nudge, a follow-up, a campaign
 * step). The sendSms backstop refuses these for a closed lead. Receipts,
 * agreements, rent and pickup notices, team alerts and staff-typed texts are
 * not here: they go to people who are already renting or reserved, or to staff.
 */
export function isLeadOutreachSmsKind(kind: unknown): boolean {
  const k = String(kind ?? "");
  return k === "automation" || k.startsWith("missing_items");
}

/**
 * Automated emails that are lead outreach, by track.workflow. The sendEmail
 * backstop refuses these for a closed lead. The thank-you after the person's
 * own Step 1 submission, decision notices and sign-in emails are not here.
 */
export const LEAD_OUTREACH_EMAIL_WORKFLOWS: ReadonlySet<string> = new Set([
  "application_missing_items",
  "application_missing_items_once",
  "application_missing_items_closed",
  "application_recovery",
  "application_resume",
  "documents_link",
  "document_request",
  "fleet_upload_link_resend",
]);

export function isLeadOutreachEmailWorkflow(workflow: unknown): boolean {
  return LEAD_OUTREACH_EMAIL_WORKFLOWS.has(String(workflow ?? ""));
}

/** Shown in logs and skip reports. */
export const CONTACT_CLOSED_REASON = "contact closed (declined or unqualified)";
