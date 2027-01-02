// Team Tasks and Pinned Notes (CRC Fleet Manager review, Jan 2 2027).
// Pure rules shared by the admin Tasks tab, the profile Tasks & Notes card, the
// staff server functions and the FLEET endpoint. No database, no network.
//
// Tables: public.team_tasks and public.pinned_notes (migration
// 20270102060000_team_tasks_pinned_notes.sql, not applied). Team only.

export const TEAM_TASK_STATUSES = ["open", "done", "cancelled"] as const;
export type TeamTaskStatus = (typeof TEAM_TASK_STATUSES)[number];
export const TEAM_TASK_STATUS_LABEL: Record<TeamTaskStatus, string> = { open: "Open", done: "Done", cancelled: "Cancelled" };

export const TEAM_TASK_TITLE_MAX = 200;
export const TEAM_TASK_DETAILS_MAX = 2000;
export const PINNED_NOTE_MAX = 1000;
export const TEAM_TASKS_TABLE = "team_tasks";
export const PINNED_NOTES_TABLE = "pinned_notes";
/** Automations switch for FLEET writes (create, complete, reopen). Default Off. */
export const FLEET_TEAM_TASKS_KEY = "fleet_team_tasks";
export const TASKS_NOT_ON = "Tasks are not turned on yet. Nothing was saved.";

export const TEAM_TASK_COLUMNS =
  "id,title,details,due_on,assignee_label,assignee_user_id,vehicle_id,rental_id,application_id,status,source,created_by,created_by_label,completed_at,completed_by_label,created_at,updated_at";
export const PINNED_NOTE_COLUMNS = "id,vehicle_id,application_id,body,pinned,created_by_label,created_at";

export type TeamTask = {
  id: string;
  title: string;
  details: string | null;
  due_on: string | null;
  assignee_label: string | null;
  assignee_user_id: string | null;
  vehicle_id: string | null;
  rental_id: string | null;
  application_id: string | null;
  status: TeamTaskStatus;
  source: "staff" | "fleet";
  created_by: string | null;
  created_by_label: string;
  completed_at: string | null;
  completed_by_label: string | null;
  created_at: string;
  updated_at: string;
};

export type PinnedNote = {
  id: string;
  vehicle_id: string | null;
  application_id: string | null;
  body: string;
  pinned: boolean;
  created_by_label: string;
  created_at: string;
};

export type TaskDue = "overdue" | "today" | "upcoming" | "none" | "closed";
export const TASK_DUE_LABEL: Record<TaskDue, string> = { overdue: "Overdue", today: "Due Today", upcoming: "Upcoming", none: "No Date", closed: "Closed" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Where a task stands against today (Eastern date). A task due today is not overdue until the day ends. */
export function taskDue(task: Pick<TeamTask, "status" | "due_on">, today: string): TaskDue {
  if (task.status !== "open") return "closed";
  if (!task.due_on) return "none";
  if (task.due_on < today) return "overdue";
  if (task.due_on === today) return "today";
  return "upcoming";
}

/** Open tasks first (overdue, today, upcoming by date, then no date), then closed newest first. */
export function sortTasks<T extends Pick<TeamTask, "status" | "due_on" | "created_at" | "completed_at">>(tasks: readonly T[], today: string): T[] {
  const rank: Record<TaskDue, number> = { overdue: 0, today: 1, upcoming: 2, none: 3, closed: 4 };
  return [...tasks].sort((a, b) => {
    const da = taskDue(a, today);
    const db = taskDue(b, today);
    if (rank[da] !== rank[db]) return rank[da] - rank[db];
    if (da === "closed") return String(b.completed_at ?? b.created_at).localeCompare(String(a.completed_at ?? a.created_at));
    return String(a.due_on ?? "").localeCompare(String(b.due_on ?? "")) || String(a.created_at).localeCompare(String(b.created_at));
  });
}

export type TaskCounts = { open: number; overdue: number; today: number; done: number };
export function taskCounts(tasks: readonly Pick<TeamTask, "status" | "due_on">[], today: string): TaskCounts {
  const c: TaskCounts = { open: 0, overdue: 0, today: 0, done: 0 };
  for (const t of tasks) {
    const d = taskDue(t, today);
    if (t.status === "open") c.open += 1;
    if (d === "overdue") c.overdue += 1;
    if (d === "today") c.today += 1;
    if (t.status === "done") c.done += 1;
  }
  return c;
}

export type NewTaskInput = {
  title: string;
  details: string | null;
  due_on: string | null;
  assignee_label: string | null;
  vehicle_id: string | null;
  rental_id: string | null;
  application_id: string | null;
};

const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max + 1);

/**
 * Validates a new task from staff or FLEET. Text is kept exactly as typed (trimmed only).
 * Returns the row fields to insert, or the first problem.
 */
export function parseNewTask(body: Record<string, unknown>): { ok: true; task: NewTaskInput } | { ok: false; error: string } {
  const title = clean(body.title, TEAM_TASK_TITLE_MAX);
  if (!title) return { ok: false, error: "title is required." };
  if (title.length > TEAM_TASK_TITLE_MAX) return { ok: false, error: `title can be up to ${TEAM_TASK_TITLE_MAX} characters.` };
  const details = clean(body.details, TEAM_TASK_DETAILS_MAX);
  if (details.length > TEAM_TASK_DETAILS_MAX) return { ok: false, error: `details can be up to ${TEAM_TASK_DETAILS_MAX} characters.` };
  const due = body.due_on == null || body.due_on === "" ? null : String(body.due_on).trim();
  if (due !== null && !DATE.test(due)) return { ok: false, error: "due_on must be YYYY-MM-DD." };
  const assignee = clean(body.assignee, 80);
  const ids: Record<"vehicle_id" | "rental_id" | "application_id", string | null> = { vehicle_id: null, rental_id: null, application_id: null };
  for (const k of ["vehicle_id", "rental_id", "application_id"] as const) {
    const v = body[k];
    if (v == null || v === "") continue;
    if (!UUID.test(String(v))) return { ok: false, error: `${k} must be a UUID.` };
    ids[k] = String(v);
  }
  return { ok: true, task: { title, details: details || null, due_on: due, assignee_label: assignee || null, ...ids } };
}

export function parsePinnedNote(body: unknown): string | "invalid" | null {
  const s = String(body ?? "").trim();
  if (!s) return null;
  return s.length > PINNED_NOTE_MAX ? "invalid" : s;
}

export function taskFromRow(r: Record<string, any>): TeamTask {
  const status = (TEAM_TASK_STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as TeamTaskStatus) : "open";
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    details: r.details ?? null,
    due_on: r.due_on ? String(r.due_on).slice(0, 10) : null,
    assignee_label: r.assignee_label ?? null,
    assignee_user_id: r.assignee_user_id ?? null,
    vehicle_id: r.vehicle_id ?? null,
    rental_id: r.rental_id ?? null,
    application_id: r.application_id ?? null,
    status,
    source: r.source === "fleet" ? "fleet" : "staff",
    created_by: r.created_by ?? null,
    created_by_label: String(r.created_by_label ?? "Team"),
    completed_at: r.completed_at ?? null,
    completed_by_label: r.completed_by_label ?? null,
    created_at: String(r.created_at ?? ""),
    updated_at: String(r.updated_at ?? ""),
  };
}

export function noteFromRow(r: Record<string, any>): PinnedNote {
  return {
    id: String(r.id),
    vehicle_id: r.vehicle_id ?? null,
    application_id: r.application_id ?? null,
    body: String(r.body ?? ""),
    pinned: r.pinned !== false,
    created_by_label: String(r.created_by_label ?? "Team"),
    created_at: String(r.created_at ?? ""),
  };
}
