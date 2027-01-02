/* eslint-disable @typescript-eslint/no-explicit-any -- the service-role client is used untyped here */
/**
 * Staff side of Team Tasks and Pinned Notes. Any staff member (Coordinator and
 * above) can read, add, complete and reopen tasks and pin or unpin notes.
 * Team only: renters never see either. Every write is in audit_log.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { PINNED_NOTE_MAX, TEAM_TASK_DETAILS_MAX, TEAM_TASK_TITLE_MAX, type PinnedNote, type TeamTask } from "@/lib/team-tasks";

export type TaskLinks = {
  vehicles: Record<string, { id: string; year: number | null; make: string | null; model: string | null; license_plate: string | null; vin: string | null; unit_number: string | null }>;
  renters: Record<string, { id: string; full_name: string | null }>;
  rentals: Record<string, { id: string; vehicle_id: string | null; application_id: string | null }>;
};

async function staff(userId: string) {
  const { requireStaff } = await import("@/lib/roles.server");
  const actor = await requireStaff(userId);
  return { actor, label: actor.email ?? "Team" };
}

async function linksFor(admin: any, tasks: TeamTask[]): Promise<TaskLinks> {
  const rentalIds = [...new Set(tasks.map((t) => t.rental_id).filter(Boolean))] as string[];
  const rentals: TaskLinks["rentals"] = {};
  if (rentalIds.length) {
    const { data } = await admin.from("rentals").select("id,vehicle_id,application_id").in("id", rentalIds);
    for (const r of (data ?? []) as any[]) rentals[r.id] = r;
  }
  const vehicleIds = [...new Set([...tasks.map((t) => t.vehicle_id), ...Object.values(rentals).map((r) => r.vehicle_id)].filter(Boolean))] as string[];
  const renterIds = [...new Set([...tasks.map((t) => t.application_id), ...Object.values(rentals).map((r) => r.application_id)].filter(Boolean))] as string[];
  const [v, a] = await Promise.all([
    vehicleIds.length ? admin.from("vehicles").select("id,year,make,model,license_plate,vin,unit_number").in("id", vehicleIds) : { data: [] },
    renterIds.length ? admin.from("applications").select("id,full_name").in("id", renterIds) : { data: [] },
  ]);
  const vehicles: TaskLinks["vehicles"] = {};
  for (const r of (v.data ?? []) as any[]) vehicles[r.id] = r;
  const renters: TaskLinks["renters"] = {};
  for (const r of (a.data ?? []) as any[]) renters[r.id] = r;
  return { vehicles, renters, rentals };
}

export const listTeamTasksAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ status: z.enum(["open", "done", "cancelled", "all"]).default("all") }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ enabled: boolean; tasks: TeamTask[]; links: TaskLinks } | { error: string }> => {
    await staff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listTeamTasks } = await import("@/lib/team-tasks.server");
    const res = await listTeamTasks(supabaseAdmin as any, { status: data.status, limit: 1000 });
    if (!res.ok) return { error: res.error };
    return { enabled: res.enabled, tasks: res.tasks, links: await linksFor(supabaseAdmin as any, res.tasks) };
  });

const Subject = z
  .object({ vehicleId: z.string().uuid().optional(), applicationId: z.string().uuid().optional() })
  .refine((d) => !!d.vehicleId !== !!d.applicationId, { message: "Give a vehicle or a renter." });

export const getProfileTasksNotes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Subject.parse(d))
  .handler(async ({ data, context }): Promise<{ enabled: boolean; tasks: TeamTask[]; notes: PinnedNote[] } | { error: string }> => {
    await staff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listTeamTasks, listPinnedNotes } = await import("@/lib/team-tasks.server");
    const admin = supabaseAdmin as any;
    const [t, n] = await Promise.all([
      listTeamTasks(admin, { status: "all", vehicleId: data.vehicleId ?? null, applicationId: data.applicationId ?? null, limit: 200 }),
      listPinnedNotes(admin, { vehicleId: data.vehicleId ?? null, applicationId: data.applicationId ?? null }),
    ]);
    if (!t.ok) return { error: t.error };
    if (!n.ok) return { error: n.error };
    return { enabled: t.enabled && n.enabled, tasks: t.tasks, notes: n.notes };
  });

export const createTeamTaskAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        title: z.string().max(TEAM_TASK_TITLE_MAX * 2),
        details: z.string().max(TEAM_TASK_DETAILS_MAX * 2).nullable().optional(),
        due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        assignee: z.string().max(160).nullable().optional(),
        vehicle_id: z.string().uuid().nullable().optional(),
        rental_id: z.string().uuid().nullable().optional(),
        application_id: z.string().uuid().nullable().optional(),
      })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ task: TeamTask } | { error: string }> => {
    const { actor, label } = await staff(context.userId);
    const { parseNewTask } = await import("@/lib/team-tasks");
    const input = parseNewTask(data as Record<string, unknown>);
    if (!input.ok) return { error: input.error };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { createTeamTask, taskAuditEntry } = await import("@/lib/team-tasks.server");
    const res = await createTeamTask(supabaseAdmin as any, input.task, { userId: actor.userId, label, source: "staff" });
    if (!res.ok) return { error: res.error };
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, taskAuditEntry("team_task.created", res.task));
    return { task: res.task };
  });

export const setTeamTaskStatusAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), status: z.enum(["open", "done", "cancelled"]) }).strict().parse(d))
  .handler(async ({ data, context }): Promise<{ task: TeamTask } | { error: string }> => {
    const { actor, label } = await staff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { setTeamTaskStatus, taskAuditEntry } = await import("@/lib/team-tasks.server");
    const res = await setTeamTaskStatus(supabaseAdmin as any, data.id, data.status, { userId: actor.userId, label, source: "staff" });
    if (!res.ok) return { error: res.error };
    if (res.changed) {
      const action = data.status === "done" ? "team_task.done" : data.status === "open" ? "team_task.reopened" : "team_task.cancelled";
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, taskAuditEntry(action, res.task));
    }
    return { task: res.task };
  });

export const pinNoteAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ vehicleId: z.string().uuid().optional(), applicationId: z.string().uuid().optional(), body: z.string().max(PINNED_NOTE_MAX * 2) })
      .refine((x) => !!x.vehicleId !== !!x.applicationId, { message: "Give a vehicle or a renter." })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ note: PinnedNote } | { error: string }> => {
    const { actor, label } = await staff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { addPinnedNote } = await import("@/lib/team-tasks.server");
    const res = await addPinnedNote(supabaseAdmin as any, { vehicleId: data.vehicleId ?? null, applicationId: data.applicationId ?? null }, data.body, { userId: actor.userId, label, source: "staff" });
    if (!res.ok) return { error: res.error };
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "pinned_note.added",
      summary: `Note pinned: ${res.note.body}`.slice(0, 300),
      entityType: res.note.vehicle_id ? "vehicle" : "application",
      entityId: res.note.vehicle_id ?? res.note.application_id,
      metadata: { note_id: res.note.id, body: res.note.body },
    });
    return { note: res.note };
  });

export const unpinNoteAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).strict().parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    const { actor, label } = await staff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { unpinNote } = await import("@/lib/team-tasks.server");
    const res = await unpinNote(supabaseAdmin as any, data.id, { userId: actor.userId, label, source: "staff" });
    if (!res.ok) return { error: res.error };
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "pinned_note.unpinned",
      summary: `Note unpinned: ${res.note.body}`.slice(0, 300),
      entityType: res.note.vehicle_id ? "vehicle" : "application",
      entityId: res.note.vehicle_id ?? res.note.application_id,
      metadata: { note_id: res.note.id },
    });
    return { ok: true };
  });
