import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseNewTask, parsePinnedNote, sortTasks, taskCounts, taskDue } from "../src/lib/team-tasks";
import { handleFleetTeamTasks } from "../src/lib/team-tasks.server";
import { AUTOMATIONS } from "../src/lib/automation-catalog";

const V = "22222222-2222-4222-8222-222222222222";
const today = "2027-01-02";
const mk = (id: string, status: string, due_on: string | null, created_at = "2027-01-01T10:00:00Z", completed_at: string | null = null) => ({ id, status, due_on, created_at, completed_at }) as any;

describe("team task rules", () => {
  test("due: today is not overdue until the day ends", () => {
    expect(taskDue(mk("a", "open", "2027-01-02"), today)).toBe("today");
    expect(taskDue(mk("a", "open", "2027-01-01"), today)).toBe("overdue");
    expect(taskDue(mk("a", "open", null), today)).toBe("none");
    expect(taskDue(mk("a", "done", "2026-12-01"), today)).toBe("closed");
  });
  test("sort and counts", () => {
    const list = [mk("n", "open", null), mk("u", "open", "2027-01-09"), mk("d", "done", "2026-12-30", "2026-12-01", "2027-01-01T00:00:00Z"), mk("o", "open", "2026-12-31"), mk("t", "open", "2027-01-02")];
    expect(sortTasks(list, today).map((t) => t.id)).toEqual(["o", "t", "u", "n", "d"]);
    expect(taskCounts(list, today)).toEqual({ open: 4, overdue: 1, today: 1, done: 1 });
  });
  test("parse keeps text as typed and checks ids and dates", () => {
    const ok = parseNewTask({ title: "  Swap Lincoln MKX tires ", due_on: "2027-01-05", vehicle_id: V, assignee: "Keisha" });
    expect(ok).toEqual({ ok: true, task: { title: "Swap Lincoln MKX tires", details: null, due_on: "2027-01-05", assignee_label: "Keisha", vehicle_id: V, rental_id: null, application_id: null } });
    expect(parseNewTask({ title: "" })).toMatchObject({ ok: false });
    expect(parseNewTask({ title: "x", due_on: "1/5/2027" })).toMatchObject({ ok: false, error: "due_on must be YYYY-MM-DD." });
    expect(parseNewTask({ title: "x", vehicle_id: "nope" })).toMatchObject({ ok: false });
    expect(parseNewTask({ title: "x".repeat(201) })).toMatchObject({ ok: false });
    expect(parsePinnedNote("  ")).toBeNull();
    expect(parsePinnedNote("y".repeat(1001))).toBe("invalid");
  });
  test("switch is in the catalog, Team only, default Off", () => {
    const s = (AUTOMATIONS as any[]).find((a) => a.key === "fleet_team_tasks");
    expect(s).toBeTruthy();
    expect(s.defaultOn).toBe(false);
    expect(s.audience).toBe("Team");
    expect(s.channels).toEqual([]);
  });
  test("no em dashes and no messaging imports", () => {
    for (const f of ["src/lib/team-tasks.ts", "src/lib/team-tasks.server.ts", "src/lib/team-tasks.functions.ts", "src/components/admin/TeamTasksPanel.tsx", "src/components/admin/ProfileTasksNotes.tsx"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      expect(src).not.toContain("\u2014");
      expect(src).not.toMatch(/sendSms|sendEmail|resend|quo-sms|notify/i);
    }
  });
});

// Fake service-role client for the FLEET handler.
function fakeDb(opts: { missing?: boolean } = {}) {
  const rows: any[] = [];
  const audits: any[] = [];
  const admin = {
    from(table: string) {
      const err = opts.missing ? { code: "42P01", message: `relation "public.${table}" does not exist` } : null;
      let mode: "select" | "insert" | "update" = "select";
      let payload: any = null;
      const f: [string, any][] = [];
      const q: any = {
        select() { return q; },
        insert(p: any) { mode = "insert"; payload = p; return q; },
        update(p: any) { mode = "update"; payload = p; return q; },
        eq(k: string, v: any) { f.push([k, v]); return q; },
        order() { return q; },
        limit() { return q; },
        async single() {
          if (err) return { data: null, error: err };
          const row = { id: crypto.randomUUID(), created_at: "2027-01-02T06:00:00Z", updated_at: "2027-01-02T06:00:00Z", completed_at: null, completed_by_label: null, ...payload };
          rows.push(row);
          return { data: row, error: null };
        },
        async maybeSingle() {
          if (err) return { data: null, error: err };
          return { data: rows.find((r) => f.every(([k, v]) => r[k] === v)) ?? null, error: null };
        },
        then(res: any) {
          if (err) return Promise.resolve({ data: null, error: err }).then(res);
          const hit = rows.filter((r) => f.every(([k, v]) => r[k] === v));
          if (mode === "update") hit.forEach((r) => Object.assign(r, payload));
          return Promise.resolve({ data: hit, error: null }).then(res);
        },
      };
      return q;
    },
  };
  return { admin, rows, audits, audit: async (e: any) => { audits.push(e); } };
}
const env = { FLEET_API_KEY: "k".repeat(40) };
const req = (method: string, body?: unknown, qs = "") =>
  new Request("https://drivereal.com/api/public/fleet/team-tasks" + qs, { method, headers: { Authorization: `Bearer ${env.FLEET_API_KEY}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

describe("FLEET team-tasks endpoint", () => {
  test("bad key is refused", async () => {
    const db = fakeDb();
    const r = await handleFleetTeamTasks(new Request("https://x/api", { method: "GET", headers: { Authorization: "Bearer nope" } }), { admin: db.admin, env, audit: db.audit });
    expect(r.status).toBe(401);
  });
  test("writes refused while the switch is Off; reads still work", async () => {
    const db = fakeDb();
    const off = await handleFleetTeamTasks(req("POST", { title: "Wash EP57BA" }), { admin: db.admin, env, audit: db.audit, gate: async () => "off" });
    expect(off.status).toBe(409);
    expect((await off.json()).reason).toBe("switched_off");
    expect(db.rows.length).toBe(0);
    const list = await handleFleetTeamTasks(req("GET"), { admin: db.admin, env, audit: db.audit, gate: async () => "off" });
    expect(list.status).toBe(200);
  });
  test("create, duplicate, complete, with audit", async () => {
    const db = fakeDb();
    const deps = { admin: db.admin, env, audit: db.audit, gate: async () => "send" as const };
    const c = await handleFleetTeamTasks(req("POST", { title: "Wash EP57BA", vehicle_id: V, due_on: "2027-01-04", idempotency_key: "k1" }), deps);
    expect(c.status).toBe(201);
    const task = (await c.json()).task;
    expect(task.source).toBe("fleet");
    const dup = await handleFleetTeamTasks(req("POST", { title: "Wash EP57BA", idempotency_key: "k1" }), deps);
    expect((await dup.json()).duplicate).toBe(true);
    expect(db.rows.length).toBe(1);
    const done = await handleFleetTeamTasks(req("PATCH", { id: task.id, status: "done" }), deps);
    const dj = await done.json();
    expect(dj.task.status).toBe("done");
    expect(dj.task.completed_by_label).toBe("FLEET (automated)");
    expect(db.audits.map((a) => a.action)).toEqual(["team_task.created", "team_task.done"]);
  });
  test("before the migration: list is empty, create says not turned on", async () => {
    const db = fakeDb({ missing: true });
    const deps = { admin: db.admin, env, audit: db.audit, gate: async () => "send" as const };
    const l = await (await handleFleetTeamTasks(req("GET"), deps)).json();
    expect(l).toEqual({ ok: true, enabled: false, tasks: [] });
    const c = await handleFleetTeamTasks(req("POST", { title: "x" }), deps);
    expect(c.status).toBe(409);
  });
});
