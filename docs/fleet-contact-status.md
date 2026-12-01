# FLEET: Contact Status, Latest Note And Next Follow-Up

FLEET keeps each driver lead's **Contact Status**, **Latest Note** and **Next
Follow-Up** current, the way Rosa does by hand in Drivers. Same columns, same
rules, with a few extra guardrails so FLEET never overrides a person.

`POST https://drivereal.com/api/public/fleet/contact-status`
`Authorization: Bearer <FLEET_API_KEY>`, JSON body, `Cache-Control: no-store`.

It writes the five `contact_*` columns on `applications` (`contact_status`,
`contact_status_note`, `contact_follow_up_on`, `contact_status_at`,
`contact_status_by`) and nothing else. It never touches `applications.status`
(the paperwork lifecycle: new, reviewing, approved, declined...), sends no
text or email, and creates no task. Contact Status is only a dialing log:
nothing downstream decides anything from it except that a Declined or
Unqualified lead is closed to outreach.

## Request

```json
{
  "lead_id": "<application uuid>",
  "status": "voicemail",
  "note": "Called at 4:54 PM, no answer. He left a voicemail asking for a callback.",
  "follow_up_on": "2026-12-02",
  "event_at": "2026-12-01T21:56:00Z",
  "if_unchanged_since": "2026-12-01T20:10:00Z",
  "idempotency_key": "contact-<lead_id>-voicemail-<quo event id>"
}
```

| field | rule |
|---|---|
| `lead_id` | required, the application id (same as `status` and `applicants`) |
| `status` | required: `attempted`, `voicemail`, `contacted`, `follow_up`, `documents`, `unresponsive` |
| `note` | required, 1 to 1,000 characters (see Note style) |
| `follow_up_on` | `YYYY-MM-DD`, after today (Eastern). Required for `follow_up`. Optional otherwise |
| `event_at` | when the call, text or voicemail happened (ISO). Default now. A future time counts as now |
| `if_unchanged_since` | the `contact_status_at` FLEET last read from `status` (`action: "lead"`), or `null` if it was never set. Leave the field out to skip this check |
| `idempotency_key` | optional, 1 to 120 characters, per lead |

## What FLEET may set

| Status | When FLEET sets it |
|---|---|
| `attempted` | FLEET or the site called or texted, no answer, no voicemail |
| `voicemail` | a message was left, or they left one |
| `contacted` | a real two-way text or a connected call. No `follow_up_on` sent: the next business day is set, the same as the staff Contacted shortcut (a later date already on the lead is kept) |
| `follow_up` | a callback was promised. Date required |
| `documents` | waiting on paperwork from them after contact |
| `unresponsive` | several attempts over several days with nothing back. Only after New, Attempted or Voicemail |

**Staff only** (`403`, `reason: "staff_only"`, nothing written): `interested`,
`declined`, `unqualified` and `new`. Interested is left to staff for now.
Declined and Unqualified are decisions about the person, and they move the
lead to the Closed tab.

## Guardrails

| Reply | `reason` | When |
|---|---|---|
| `403` | `staff_only` | the status is New, Interested, Declined or Unqualified |
| `409` | `contact_closed` | the lead is Declined or Unqualified: "Contact closed". Staff reopen it by changing the status. If they write back, hand the lead to staff (`handoff` or a Rosa alert) |
| `409` | `newer_staff_change` (`newer_change` if FLEET's own) | `contact_status_at` is later than `event_at` |
| `409` | `changed_since` | `if_unchanged_since` does not match, or the row changed while saving |
| `409` | `no_downgrade` | the move goes backwards (below), or Unresponsive from any status but New, Attempted or Voicemail |
| `423` | `handoff` | an open handoff or Needs Staff pause holds the bots |
| `423` | `staff_texting` | a staff member is texting this lead (or the pause could not be read) |
| `409` | `deleted` | the application was deleted |
| `503` | `migration_pending` | the contact status columns are missing |
| `400` | | bad lead id, status, note, date, or a Follow-Up with no date |
| `401` / `503` | | wrong key / key not configured |

Rank for no downgrades: **New < Attempted < Voicemail < Contacted <
Follow-Up = Documents**. The same status again is fine (it refreshes the note
and date). A staff-set Interested counts between Contacted and Follow-Up, so
FLEET can move on to Follow-Up or Documents but never back to Contacted.
Unresponsive counts as Voicemail level: from it FLEET may go to Contacted or
higher (they answered), never back to Attempted or Voicemail.

A repeat of the same call is safe: the same `idempotency_key` for the same lead
replays the first result (`200`, `duplicate: true`), and so does an identical
status, note and date that FLEET already saved.

## Reply

`201`:

```json
{
  "ok": true, "lead_id": "…", "contact_status": "voicemail",
  "contact_status_note": "…", "contact_follow_up_on": "2026-12-02",
  "contact_status_at": "2026-12-01T21:56:04.000Z", "changed_by": "FLEET",
  "previous_status": "new", "audit_saved": true, "admin_url": "…"
}
```

Keep `contact_status_at` and send it as `if_unchanged_since` on the next call
for that lead. Errors are `{ "ok": false, "reason": "…", "error": "…" }`.

## Read it first

`POST /api/public/fleet/status` with `{ "action": "lead", "lead_id": "…" }` now also returns:

| field | what |
|---|---|
| `contact_status` | `new`, `attempted`, ... as stored |
| `contact_status_note` | the Latest Note |
| `contact_follow_up_on` | Next Follow-Up, or null |
| `contact_status_at` | when it was last set (send back as `if_unchanged_since`) |
| `contact_status_by` | `FLEET`, `staff`, or null when never set |
| `contact_status_by_name` | `FLEET (automated)`, the staff email when the audit log has it, or null |
| `contact_closed` | true for Declined or Unqualified: send nothing, do not call this endpoint |
| `contact_fleet_may_set` | the six statuses above |

## When to call it

After FLEET handles a Quo event for a lead it can match (the `lead_id` on the
webhook, see [fleet-webhooks.md](fleet-webhooks.md)): `quo_call` (missed, or an
outbound call nobody answered), `quo_voicemail`, `quo_message_received`, or a
text or call FLEET sent. Read the lead with `status` first. If
`bots_paused`, `contact_closed`, or a staff change is newer than the event, do
not call it (the endpoint refuses anyway). Pass the Quo `occurred_at` as
`event_at` and the Quo event id inside `idempotency_key`.

Suggested mapping: no answer on a call or text, `attempted`. Voicemail left or
received, `voicemail`. A real conversation, `contacted`. A promised callback,
`follow_up` with the date. Waiting on files, `documents`. Four or more
attempts over at least three days with no reply, `unresponsive`. Anything that
sounds like interest, a decline or a poor fit is for staff: add a plain note
with `profile-note` and tell Dolmar or Rosa.

## Note style

The Latest Note is one or two plain sentences like Rosa's: what happened, when,
and what is next. Simple words, no em dashes (they are replaced with a comma),
no line breaks, no phone numbers, no insurance details.

- "Called at 4:54 PM, no answer. He left a voicemail asking for a callback."
- "Texted back and forth. She will upload her license tonight."
- "Asked us to call Thursday after 2 PM."

Long review notes (license, DMV, income) still go in Internal Notes with
`profile-note`. This note is the short line staff read on the lead card.

## Who it shows as

- The row: `contact_status_by` is the fixed FLEET id, so Drivers, the Lead
  Priorities cards and the Contact Status popover show "FLEET" as the author
  of the status and the Latest Note.
- The audit log: action `contact_status.set`, actor `FLEET (automated)`, role
  `service`, with `from` and `to` (status, note, follow-up), `decided_by`,
  `event_at` and the `idempotency_key`. The Contact Status history lists it as
  FLEET (`byFleet: true`).

A staff change later simply replaces it: the row then shows the staff member and
FLEET's guardrails apply again.
