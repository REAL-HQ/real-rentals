/* eslint-disable @typescript-eslint/no-explicit-any -- the service-role client is used untyped here, as in internal-notes.server.ts */
/**
 * Team Tasks and Pinned Notes: database side, shared by the staff server
 * functions (team-tasks.functions.ts) and FLEET's endpoint
 * (/api/public/fleet/team-tasks). Service role only; callers check staff or the
 * FLEET key first. Every write is recorded in audit_log by the caller.
 * Nothing here texts or emails anyone.
 */
import { fleetAdmin, fleetAudit, fleetAuthOnly, fleetJson, fleetRequestBody, idempotencyKey, tableMissing, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";
import {
  FLEET_TEAM_TASKS_KEY,
  PINNED_NOTES_TABLE,
  PINNED_NOTE_COLUMNS,
  TASKS_NOT_ON,
  TEAM_TASKS_TABLE,
  TEAM_TASK_COLUMNS,
  noteFromRow,
  parseNewTask,
  parsePinnedNote,
  PINNED_NOTE_MAX,
  taskFromRow,
  type NewTaskInput,
  type PinnedNote,
  type TeamTask,
} from "@/lib/team-tasks";

type Admin = any;
export type TaskActor = { userId: string | null; label: string; source: "staff" | "fleet" };
export type TaskFilter = { status?: "open" | "done" | "cancelled" | "all"; vehicleId?: string | null; applicationId?: string | null; rentalId?: string | null; limit?: number };

export async function listTeamTasks(admin: Admin, f: TaskFilter = {}): Promise<{ ok: true; enabled: boolean; tasks: TeamTask[] } | { ok: false; error: string }> {
  let q = admin.from(TEAM_TASKS_TABLE).select(TEAM_TASK_COLUMNS);
  if (f.status && f.status !== "all") q = q.eq("status", f.status);
  if (f.vehicleId) q = q.eq("vehicle_id", f.vehicleId);
  if (f.applicationId) q = q.eq("application_id", f.applicationId);
  if (f.rentalId) q = q.eq("rental_id", f.rentalId);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(Math.min(Math.max(f.limit ?? 500, 1), 1000));
  if (error) {
    if (tableMissing(error, TEAM_TASKS_TABLE)) return { ok: true, enabled: false, tasks: [] };
    return { ok: false, error: "Could not load tasks." };
  }
  return { ok: true, enabled: true, tasks: ((data ?? []) as any[]).map(taskFromRow) };
}

export async function createTeamTask(
  admin: Admin,
  input: NewTaskInput,
  actor: TaskActor,
  idem: string | null = null,
): Promise<{ ok: true; task: TeamTask; duplicate?: boolean } | { ok: false; status: number; error: string }> {
  if (idem) {
    const prior = await admin.from(TEAM_TASKS_TABLE).select(TEAM_TASK_COLUMNS).eq("idempotency_key", idem).limit(1);
    if (prior.error && tableMissing(prior.error, TEAM_TASKS_TABLE)) return { ok: false, status: 409, error: TASKS_NOT_ON };
    const hit = (prior.data ?? [])[0];
    if (hit) return { ok: true, task: taskFromRow(hit), duplicate: true };
  }
  const { data, error } = await admin
    .from(TEAM_TASKS_TABLE)
    .insert({ ...input, status: "open", source: actor.source, created_by: actor.userId, created_by_label: actor.label, idempotency_key: idem })
    .select(TEAM_TASK_COLUMNS)
    .single();
  if (error) {
    if (tableMissing(error, TEAM_TASKS_TABLE)) return { ok: false, status: 409, error: TASKS_NOT_ON };
    if (String(error.code) === "23503") return { ok: false, status: 404, error: "The linked vehicle, rental or renter was not found." };
    return { ok: false, status: 503, error: "Could not save the task." };
  }
  return { ok: true, task: taskFromRow(data) };
}

/** Done, reopen (open) or cancel. A done task records who and when; reopening clears both. */
export async function setTeamTaskStatus(
  admin: Admin,
  id: string,
  status: "open" | "done" | "cancelled",
  actor: TaskActor,
  now: Date = new Date(),
): Promise<{ ok: true; task: TeamTask; changed: boolean } | { ok: false; status: number; error: string }> {
  const cur = await admin.from(TEAM_TASKS_TABLE).select(TEAM_TASK_COLUMNS).eq("id", id).maybeSingle();
  if (cur.error) {
    if (tableMissing(cur.error, TEAM_TASKS_TABLE)) return { ok: false, status: 409, error: TASKS_NOT_ON };
    return { ok: false, status: 503, error: "Could not load the task." };
  }
  if (!cur.data) return { ok: false, status: 404, error: "Task not found." };
  const before = taskFromRow(cur.data);
  if (before.status === status) return { ok: true, task: before, changed: false };
  const patch =
    status === "done"
      ? { status, completed_at: now.toISOString(), completed_by_label: actor.label, updated_at: now.toISOString() }
      : { status, completed_at: null, completed_by_label: null, updated_at: now.toISOString() };
  const { data, error } = await admin.from(TEAM_TASKS_TABLE).update(patch).eq("id", id).eq("status", before.status).select(TEAM_TASK_COLUMNS);
  if (error) return { ok: false, status: 503, error: "Could not save the task." };
  const row = (data ?? [])[0];
  if (!row) return { ok: false, status: 409, error: "This task changed since it loaded. Reload and try again." };
  return { ok: true, task: taskFromRow(row), changed: true };
}

export type NoteSubject = { vehicleId?: string | null; applicationId?: string | null };

export async function listPinnedNotes(admin: Admin, s: NoteSubject): Promise<{ ok: true; enabled: boolean; notes: PinnedNote[] } | { ok: false; error: string }> {
  let q = admin.from(PINNED_NOTES_TABLE).select(PINNED_NOTE_COLUMNS).eq("pinned", true);
  if (s.vehicleId) q = q.eq("vehicle_id", s.vehicleId);
  else if (s.applicationId) q = q.eq("application_id", s.applicationId);
  else return { ok: false, error: "Give a vehicle or a renter." };
  const { data, error } = await q.order("created_at", { ascending: false }).limit(50);
  if (error) {
    if (tableMissing(error, PINNED_NOTES_TABLE)) return { ok: true, enabled: false, notes: [] };
    return { ok: false, error: "Could not load notes." };
  }
  return { ok: true, enabled: true, notes: ((data ?? []) as any[]).map(noteFromRow) };
}

export async function addPinnedNote(admin: Admin, s: NoteSubject, body: unknown, actor: TaskActor): Promise<{ ok: true; note: PinnedNote } | { ok: false; status: number; error: string }> {
  const text = parsePinnedNote(body);
  if (text === "invalid") return { ok: false, status: 400, error: `A note can be up to ${PINNED_NOTE_MAX} characters.` };
  if (!text) return { ok: false, status: 400, error: "Write a note first." };
  if (!!s.vehicleId === !!s.applicationId) return { ok: false, status: 400, error: "Give a vehicle or a renter." };
  const { data, error } = await admin
    .from(PINNED_NOTES_TABLE)
    .insert({ vehicle_id: s.vehicleId ?? null, application_id: s.applicationId ?? null, body: text, pinned: true, created_by: actor.userId, created_by_label: actor.label })
    .select(PINNED_NOTE_COLUMNS)
    .single();
  if (error) {
    if (tableMissing(error, PINNED_NOTES_TABLE)) return { ok: false, status: 409, error: TASKS_NOT_ON };
    return { ok: false, status: 503, error: "Could not save the note." };
  }
  return { ok: true, note: noteFromRow(data) };
}

/** Unpin keeps the row as history (pinned = false, who and when). */
export async function unpinNote(admin: Admin, id: string, actor: TaskActor, now: Date = new Date()): Promise<{ ok: true; note: PinnedNote } | { ok: false; status: number; error: string }> {
  const { data, error } = await admin
    .from(PINNED_NOTES_TABLE)
    .update({ pinned: false, unpinned_at: now.toISOString(), unpinned_by_label: actor.label, updated_at: now.toISOString() })
    .eq("id", id)
    .eq("pinned", true)
    .select(PINNED_NOTE_COLUMNS);
  if (error) {
    if (tableMissing(error, PINNED_NOTES_TABLE)) return { ok: false, status: 409, error: TASKS_NOT_ON };
    return { ok: false, status: 503, error: "Could not save the note." };
  }
  const row = (data ?? [])[0];
  if (!row) return { ok: false, status: 404, error: "Note not found or already unpinned." };
  return { ok: true, note: noteFromRow(row) };
}

export function taskAuditEntry(action: "team_task.created" | "team_task.done" | "team_task.reopened" | "team_task.cancelled", task: TeamTask, extra: Record<string, unknown> = {}) {
  const verb = { "team_task.created": "Task added", "team_task.done": "Task done", "team_task.reopened": "Task reopened", "team_task.cancelled": "Task cancelled" }[action];
  return {
    action,
    summary: `${verb}: ${task.title}`.slice(0, 300),
    entityType: "team_task",
    entityId: task.id,
    metadata: { title: task.title, due_on: task.due_on, assignee: task.assignee_label, vehicle_id: task.vehicle_id, rental_id: task.rental_id, application_id: task.application_id, source: task.source, ...extra },
  };
}

// ---------------------------------------------------------------- FLEET

export type TeamTaskDeps = FleetDeps & { gate?: (admin: Admin, key: string) => Promise<"send" | "off" | "held"> };

async function defaultGate(admin: Admin, key: string) {
  const { loadAutomationControls, gateFor } = await import("@/lib/automation-controls.server");
  return gateFor(await loadAutomationControls(admin), key);
}

const FLEET_LABEL = "FLEET (automated)";

/**
 * GET  /api/public/fleet/team-tasks?status=open&vehicle_id=&application_id=&rental_id=   list (works while the switch is Off)
 * POST { title, due_on?, assignee?, details?, vehicle_id?, rental_id?, application_id?, idempotency_key? }   create
 * PATCH { id, status: "done" | "open" | "cancelled" }   complete, reopen or cancel
 * Writes need Automations → Team Tasks (FLEET) (fleet_team_tasks), default Off.
 */
export async function handleFleetTeamTasks(request: Request, deps: TeamTaskDeps = {}): Promise<Response> {
  if (request.method === "GET") {
    const denied = await fleetAuthOnly(request, deps);
    if (denied) return denied;
    const url = new URL(request.url);
    const status = url.searchParams.get("status") ?? "open";
    if (!["open", "done", "cancelled", "all"].includes(status)) return fleetJson(400, { ok: false, error: "status must be open, done, cancelled or all." });
    const ids: Record<string, string | null> = {};
    for (const k of ["vehicle_id", "application_id", "rental_id"]) {
      const v = url.searchParams.get(k);
      if (v && !UUID_RE.test(v)) return fleetJson(400, { ok: false, error: `${k} must be a UUID.` });
      ids[k] = v || null;
    }
    const admin = await fleetAdmin(deps);
    const res = await listTeamTasks(admin, { status: status as any, vehicleId: ids.vehicle_id, applicationId: ids.application_id, rentalId: ids.rental_id });
    if (!res.ok) return fleetJson(503, { ok: false, error: res.error });
    return fleetJson(200, { ok: true, enabled: res.enabled, tasks: res.tasks });
  }

  const parsed = await fleetRequestBody(request, deps, ["POST", "PATCH"]);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const admin = await fleetAdmin(deps);
  const audit = fleetAudit(deps);
  const gate = await (deps.gate ?? defaultGate)(admin, FLEET_TEAM_TASKS_KEY).catch(() => "held" as const);
  if (gate === "off")
    return fleetJson(409, { ok: false, error: "The Team Tasks (FLEET) switch is Off (Back Office → Automations). Nothing was saved.", reason: "switched_off" });
  if (gate !== "send")
    return fleetJson(503, { ok: false, error: "Automation switches could not be read; try again later. Nothing was saved.", reason: "controls_unreadable" });
  const actor: TaskActor = { userId: null, label: FLEET_LABEL, source: "fleet" };
  const now = (deps.now ?? (() => new Date()))();
  const actorLabel = { email: FLEET_LABEL, role: "fleet" };

  if (request.method === "POST") {
    const input = parseNewTask(body);
    if (!input.ok) return fleetJson(400, { ok: false, error: input.error });
    const idem = idempotencyKey(body.idempotency_key);
    if (idem === "invalid") return fleetJson(400, { ok: false, error: "idempotency_key must be 1-120 characters." });
    const res = await createTeamTask(admin, input.task, actor, idem);
    if (!res.ok) return fleetJson(res.status, { ok: false, error: res.error });
    if (res.duplicate) return fleetJson(200, { ok: true, duplicate: true, task: res.task });
    await audit({ ...taskAuditEntry("team_task.created", res.task, idem ? { idempotency_key: idem } : {}), actorLabel });
    return fleetJson(201, { ok: true, task: res.task });
  }

  const id = String(body.id ?? "");
  if (!UUID_RE.test(id)) return fleetJson(400, { ok: false, error: "id must be a UUID." });
  const status = String(body.status ?? "done");
  if (!["done", "open", "cancelled"].includes(status)) return fleetJson(400, { ok: false, error: "status must be done, open or cancelled." });
  const res = await setTeamTaskStatus(admin, id, status as any, actor, now);
  if (!res.ok) return fleetJson(res.status, { ok: false, error: res.error });
  if (res.changed) {
    const action = status === "done" ? "team_task.done" : status === "open" ? "team_task.reopened" : "team_task.cancelled";
    await audit({ ...taskAuditEntry(action, res.task), actorLabel });
  }
  return fleetJson(200, { ok: true, changed: res.changed, task: res.task });
}
