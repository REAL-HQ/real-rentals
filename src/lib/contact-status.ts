/**
 * Contact Status: where the conversation with a person stands.
 *
 * SEPARATE FROM APPLICATION STATUS, DELIBERATELY. applications.status is the
 * lifecycle of the paperwork — new, reviewing, approved, active, suspended,
 * declined, closed — and approval, activation and agreements all read it.
 * Contact Status is the dialling log: did we reach them, are they interested,
 * when are we calling back. Nothing in this file touches the other one, and
 * nothing downstream reads Contact Status to make a decision. A person can be
 * Unqualified to talk to today and still be an approved driver on paper, and
 * marking them Unresponsive declines nobody.
 *
 * Client-safe: vocabulary and rules only. Every write is checked again on the
 * server (contact-status.functions.ts).
 */
import { DANGER_BADGE } from "./badge-tone";
import { titleCaseName } from "./legal-name";

/** Stored value -> the label staff read. Title Case, one word where possible. */
export const CONTACT_STATUSES = [
  { key: "new", label: "New" },
  { key: "attempted", label: "Attempted" },
  { key: "voicemail", label: "Voicemail" },
  { key: "contacted", label: "Contacted" },
  { key: "interested", label: "Interested" },
  { key: "follow_up", label: "Follow-Up" },
  { key: "documents", label: "Documents" },
  { key: "unqualified", label: "Unqualified" },
  { key: "declined", label: "Declined" },
  { key: "unresponsive", label: "Unresponsive" },
] as const;

export type ContactStatusKey = (typeof CONTACT_STATUSES)[number]["key"];

/**
 * FLEET (the automation) sets Contact Status through /api/public/fleet/contact-status.
 * contact_status_by is a plain uuid with no foreign key, so FLEET is stored as
 * this fixed id (never a real user). The lists and the popover read it back
 * as "FLEET" instead of a blank author.
 */
export const FLEET_CONTACT_ACTOR_ID = "00000000-0000-4000-8000-00000000f1ee";
export const FLEET_CONTACT_LABEL = "FLEET";

/** True when FLEET (not a staff member) made the last Contact Status change. */
export function contactChangedByFleet(by: unknown): boolean {
  return typeof by === "string" && by.toLowerCase() === FLEET_CONTACT_ACTOR_ID;
}

/** "FLEET" when FLEET set it, else null (staff names are not stored on the row). */
export function contactAuthorLabel(by: unknown): string | null {
  return contactChangedByFleet(by) ? FLEET_CONTACT_LABEL : null;
}

export const CONTACT_STATUS_KEYS = CONTACT_STATUSES.map((s) => s.key) as ContactStatusKey[];

/**
 * Everyone starts here, including every applicant already on file: the column
 * defaults to 'new', so nobody has to be back-filled and no row reads blank.
 */
export const DEFAULT_CONTACT_STATUS: ContactStatusKey = "new";

const LABELS: Record<string, string> = Object.fromEntries(
  CONTACT_STATUSES.map((s) => [s.key, s.label]),
);

/** The label for a stored value. An unknown value is shown as itself, never blank. */
export function contactStatusLabel(raw: unknown): string {
  const k = String(raw ?? "").trim();
  if (!k) return LABELS[DEFAULT_CONTACT_STATUS];
  return LABELS[k] ?? k;
}

/** A stored value if we recognise it, else null. Used to refuse a forged status. */
export function normalizeContactStatus(raw: unknown): ContactStatusKey | null {
  const k = String(raw ?? "")
    .trim()
    .toLowerCase();
  return (CONTACT_STATUS_KEYS as string[]).includes(k) ? (k as ContactStatusKey) : null;
}

/**
 * Badge colours. Three bands, so a glance down the column reads as progress
 * rather than decoration: grey = not reached yet, blue/green = moving,
 * amber = waiting on us, muted red = parked.
 */
export const CONTACT_STATUS_TONE: Record<ContactStatusKey, string> = {
  new: "bg-[#F4F4F6] text-[#5B5B66]",
  attempted: "bg-[rgba(0,122,255,0.12)] text-[#0062CC]",
  voicemail: "bg-[rgba(0,122,255,0.12)] text-[#0062CC]",
  contacted: "bg-[rgba(0,122,255,0.12)] text-[#0062CC]",
  interested: "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  follow_up: "bg-[rgba(255,204,51,0.20)] text-[#946800]",
  documents: "bg-[rgba(142,142,147,0.14)] text-[#636366]",
  unqualified: DANGER_BADGE,
  declined: DANGER_BADGE,
  unresponsive: "bg-[rgba(142,142,147,0.14)] text-[#636366]",
};

export type FieldRule = "off" | "optional" | "required";

export type ContactStatusForm = {
  /** Free-text note, kept with the status change. */
  note: FieldRule;
  /** The day we said we would come back to them. */
  followUp: FieldRule;
  /** What the note is for, shown as the field's label. */
  noteLabel: string;
  /** One line under the title, so the popover explains itself. */
  hint: string;
};

/**
 * WHICH FIELDS THIS STATUS ACTUALLY NEEDS.
 *
 * The popover shows these and nothing else — a status that has no use for a
 * date does not ask for one. Two statuses require something, for the same
 * reason in both cases: the entry is worthless to the next person without it.
 *
 *   Follow-Up requires the date. "Follow up some time" is not a follow-up,
 *   and the whole point of the status is that Rosa can sort by it tomorrow.
 *
 *   Unqualified requires the reason. It is the one status that reads as a
 *   decision about the person, and six weeks later nobody remembers why.
 *   (It still changes no application status and declines nothing.)
 */
export function contactStatusForm(status: ContactStatusKey): ContactStatusForm {
  switch (status) {
    case "new":
      return {
        note: "optional",
        followUp: "off",
        noteLabel: "Note",
        hint: "Nobody has worked this lead yet.",
      };
    case "attempted":
      return {
        note: "optional",
        followUp: "optional",
        noteLabel: "What happened",
        hint: "Called or texted, no answer.",
      };
    case "voicemail":
      return {
        note: "optional",
        followUp: "optional",
        noteLabel: "What you left",
        hint: "Message left, waiting on a call back.",
      };
    case "contacted":
      return {
        note: "optional",
        followUp: "optional",
        noteLabel: "What was said",
        hint: "You spoke to them.",
      };
    case "interested":
      return {
        note: "optional",
        followUp: "optional",
        noteLabel: "What they want",
        hint: "They want a car — note the vehicle or timing.",
      };
    case "follow_up":
      return {
        note: "optional",
        followUp: "required",
        noteLabel: "Note",
        hint: "Pick the day to call them back.",
      };
    case "documents":
      return {
        note: "optional",
        followUp: "optional",
        noteLabel: "What is outstanding",
        hint: "Waiting on paperwork from them.",
      };
    case "unqualified":
      return {
        note: "required",
        followUp: "off",
        noteLabel: "Reason",
        hint: "Not a fit right now. This changes no application status.",
      };
    case "declined":
      return {
        note: "optional",
        followUp: "off",
        noteLabel: "Note",
        hint: "They declined. This changes no application status.",
      };
    case "unresponsive":
      return {
        note: "optional",
        followUp: "optional",
        noteLabel: "Note",
        hint: "Several attempts, nothing back.",
      };
  }
}

export type ContactStatusDraft = {
  status: ContactStatusKey;
  note: string;
  /** YYYY-MM-DD, or "" for none. A date, never a formatted display string. */
  followUpOn: string;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Same Eastern calendar the Lead Priorities board uses. */
export function contactToday(now = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"].map((k) => p.find((v) => v.type === k)!.value).join("-");
}

export function addCalendarDays(iso: string, days: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

/** The next calendar day that is not Saturday or Sunday. */
export function nextBusinessDay(today: string): string {
  let iso = addCalendarDays(today, 1);
  for (let i = 0; i < 6; i++) {
    const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
    if (day !== 0 && day !== 6) return iso;
    iso = addCalendarDays(iso, 1);
  }
  return iso;
}

/**
 * Date to store when staff log a contact and did not pick a future day.
 * A date already after today is kept. Today, a past date, or a blank becomes
 * the next business day. The stored value is left on the row until they save.
 */
export function followUpForNewEntry(stored: string | null | undefined, today: string): string {
  const value = String(stored ?? "").trim();
  if (value > today) return value;
  return nextBusinessDay(today);
}

export type ContactStatusBlocker = { field: "status" | "note" | "followUpOn"; why: string };

/**
 * What stops this from being saved. The SAME function runs in the popover (to
 * disable Save and say why) and on the server (to refuse), so the browser can
 * never talk the server into storing something the rules forbid.
 */
export function contactStatusBlockers(
  draft: {
    status: unknown;
    note?: unknown;
    followUpOn?: unknown;
  },
  opts?: { today?: string; existingFollowUpOn?: string | null },
): ContactStatusBlocker[] {
  const out: ContactStatusBlocker[] = [];
  const status = normalizeContactStatus(draft.status);
  if (!status) {
    return [{ field: "status", why: "That is not a contact status." }];
  }
  const form = contactStatusForm(status);
  const note = String(draft.note ?? "").trim();
  const followUp = String(draft.followUpOn ?? "").trim();

  if (form.note === "required" && !note)
    out.push({
      field: "note",
      why: `${form.noteLabel} is needed for ${contactStatusLabel(status)}.`,
    });
  if (form.note === "off" && note)
    out.push({ field: "note", why: `${contactStatusLabel(status)} takes no note.` });
  if (note.length > 1000) out.push({ field: "note", why: "Keep the note under 1000 characters." });

  if (form.followUp === "required" && !followUp)
    out.push({
      field: "followUpOn",
      why: `A follow-up date is needed for ${contactStatusLabel(status)}.`,
    });
  if (form.followUp === "off" && followUp)
    out.push({
      field: "followUpOn",
      why: `${contactStatusLabel(status)} takes no follow-up date.`,
    });
  if (followUp && !DATE_ONLY.test(followUp))
    out.push({ field: "followUpOn", why: "Enter the follow-up date as a date." });
  else if (followUp) {
    const today = opts?.today ?? contactToday();
    const existing = String(opts?.existingFollowUpOn ?? "").trim();
    // A new entry has to be after today. The date already on the row stays
    // readable and can be saved unchanged; this does not rewrite old rows.
    if (followUp <= today && followUp !== existing)
      out.push({ field: "followUpOn", why: "Next Follow-Up has to be after today." });
  }

  return out;
}

/**
 * The fields to store, with the shape the row expects. Values a status has no
 * use for are cleared rather than left behind: a Follow-Up date that survived
 * into Unqualified would be a call nobody is going to make.
 */
export function contactStatusPatch(draft: ContactStatusDraft): {
  contact_status: ContactStatusKey;
  contact_status_note: string | null;
  contact_follow_up_on: string | null;
} {
  const form = contactStatusForm(draft.status);
  const note = String(draft.note ?? "").trim();
  const followUp = String(draft.followUpOn ?? "").trim();
  return {
    contact_status: draft.status,
    contact_status_note: form.note === "off" || !note ? null : note,
    contact_follow_up_on: form.followUp === "off" || !followUp ? null : followUp,
  };
}

/** The contact fields as they come off an applications row. */
export type ContactStatusState = {
  status: ContactStatusKey;
  note: string | null;
  followUpOn: string | null;
  /** When it was last set, and by whom — null until somebody sets it. */
  changedAt: string | null;
  changedBy: string | null;
};

/**
 * Read the contact fields off a row.
 *
 * `supported` is false when the row has no contact_status key at all, which is
 * what a database without the migration looks like. The caller says so plainly
 * instead of showing every lead as New and silently dropping saves.
 */
export function readContactStatus(row: unknown): { supported: boolean; state: ContactStatusState } {
  const r = (row ?? {}) as Record<string, unknown>;
  const supported = Object.prototype.hasOwnProperty.call(r, "contact_status");
  return {
    supported,
    state: {
      status: normalizeContactStatus(r.contact_status) ?? DEFAULT_CONTACT_STATUS,
      note: typeof r.contact_status_note === "string" ? r.contact_status_note : null,
      followUpOn: typeof r.contact_follow_up_on === "string" ? r.contact_follow_up_on : null,
      changedAt: typeof r.contact_status_at === "string" ? r.contact_status_at : null,
      changedBy: typeof r.contact_status_by === "string" ? r.contact_status_by : null,
    },
  };
}


/**
 * A staff display name the history can match.
 * `userId` is the auth account. `email` is that account's mailbox.
 * `staffKey` is the team schedule key (often the mailbox before the @).
 */
export type ContactNameRecord = {
  userId?: string | null;
  email?: string | null;
  staffKey?: string | null;
  name: string;
};

function cleanName(value: unknown): string {
  return String(value ?? "").trim();
}

function compactName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function actorEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(value) ? value : null;
}

/** Account full name, else first and last. Empty when the account has neither. */
export function staffNameFromMetadata(meta: Record<string, unknown> | null | undefined): string | null {
  const row = meta ?? {};
  const full = cleanName(row.full_name ?? row.name ?? row.display_name);
  if (full) return full;
  const joined = [cleanName(row.first_name ?? row.given_name), cleanName(row.last_name ?? row.family_name)]
    .filter(Boolean)
    .join(" ");
  return joined || null;
}

function titleStaffName(name: string): string | null {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (!cleaned || cleaned.includes("@")) return null;
  return titleCaseName(cleaned) || null;
}

/**
 * Staff full name for a history row.
 * The account matched by user id wins. The mailbox is next: the account email,
 * then the team schedule key, then a schedule display name that is the same
 * mailbox with the punctuation removed (dolmarcross → Dolmar Cross).
 */
export function matchContactStaffName(
  names: readonly ContactNameRecord[],
  userId?: string | null,
  email?: string | null,
): string | null {
  const id = cleanName(userId);
  if (id) {
    const hit = names.find((row) => cleanName(row.userId) === id && cleanName(row.name));
    const titled = hit ? titleStaffName(hit.name) : null;
    if (titled) return titled;
  }
  const mail = email ? actorEmail(email) : null;
  if (!mail) return null;
  const local = mail.split("@")[0] ?? "";
  const byEmail = names.find((row) => cleanName(row.email).toLowerCase() === mail && cleanName(row.name));
  const emailName = byEmail ? titleStaffName(byEmail.name) : null;
  if (emailName) return emailName;
  const byKey = names.find((row) => cleanName(row.staffKey).toLowerCase() === local && cleanName(row.name));
  const keyName = byKey ? titleStaffName(byKey.name) : null;
  if (keyName) return keyName;
  const folded = compactName(local);
  if (folded.length >= 3) {
    const byFold = names.find((row) => cleanName(row.name) && compactName(row.name) === folded);
    const foldName = byFold ? titleStaffName(byFold.name) : null;
    if (foldName) return foldName;
  }
  return null;
}

/** Mailbox label used only when no staff name is on file. "Rosa", "Dolmarcross". */
function mailboxLabel(raw: string): string {
  const local = raw.includes("@") ? raw.slice(0, raw.indexOf("@")) : raw;
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 1 && parts.every((part) => /^[A-Za-z]+$/.test(part))) {
    return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" ");
  }
  if (!raw.includes("@")) {
    const titled = titleStaffName(raw);
    if (titled) return titled;
  }
  return raw;
}

/**
 * Who wrote a note: "FLEET", the staff member's full name, the mailbox label, or "Staff".
 * A profile name is Title Case. FLEET is never rewritten.
 */
export function contactHistoryAuthor(
  actor: string | null | undefined,
  byFleet = false,
  names: readonly ContactNameRecord[] = [],
  userId?: string | null,
): string {
  if (byFleet) return FLEET_CONTACT_LABEL;
  const raw = cleanName(actor);
  if (/^fleet(\s*\(automated\))?$/i.test(raw)) return FLEET_CONTACT_LABEL;
  const matched = matchContactStaffName(names, userId, actorEmail(raw));
  if (matched) return matched;
  if (!raw) return "Staff";
  return mailboxLabel(raw);
}

/** "Latest Note · Dec 1, 2026 · 2:47 PM ET · Rosa" when those parts exist. */
export function latestNoteHeading(parts: { at?: string | null; author?: string | null }, stamp: (at: string) => string): string {
  const out = ["Latest Note"];
  const at = parts.at ? stamp(parts.at) : "";
  if (at) out.push(at);
  const author = String(parts.author ?? "").trim();
  if (author) out.push(author);
  return out.join(" · ");
}
