# FLEET: Team Tasks

`/api/public/fleet/team-tasks`, Bearer `FLEET_API_KEY`, JSON, no-store. Team only: nothing is shown to renters and nothing is texted or emailed.

Needs migration `supabase/migrations/20270102060000_team_tasks_pinned_notes.sql` (not applied). Before it is applied, reads return `enabled: false` with no tasks and writes return 409 "Tasks are not turned on yet. Nothing was saved."

Writes (POST, PATCH) also need Automations → **Team Tasks (FLEET)** (`fleet_team_tasks`), Off by default: 409 `switched_off` while Off. GET works while the switch is Off.

## List
`GET ?status=open|done|cancelled|all&vehicle_id=&application_id=&rental_id=` (status defaults to open)
→ `{ ok, enabled, tasks: [...] }`

## Create
`POST { title, due_on?: "YYYY-MM-DD", assignee?, details?, vehicle_id?, rental_id?, application_id?, idempotency_key? }`
→ 201 `{ ok, task }`; a repeated idempotency_key → 200 `{ ok, duplicate: true, task }`.
Title up to 200 characters, kept exactly as typed.

## Complete, reopen or cancel
`PATCH { id, status: "done" | "open" | "cancelled" }` → `{ ok, changed, task }`

Every write is in audit_log (`team_task.created`, `team_task.done`, `team_task.reopened`, `team_task.cancelled`) as "FLEET (automated)".
