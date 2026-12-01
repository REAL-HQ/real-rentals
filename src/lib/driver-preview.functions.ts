import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { plateSearchKey } from "@/lib/driver-view-as";

export type PreviewDriverRow = { id: string; name: string | null; email: string | null; plate: string | null; status: string | null };

const PAGE = 20;

export { plateSearchKey };

/**
 * Owner/Manager only: search driver accounts by name, email, plate, phone or
 * account ID for View As (server-side paging). Rows carry the driver's latest
 * plate so staff can tell drivers apart; phone numbers are never returned.
 */
export const searchPreviewDrivers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ q: z.string().trim().max(120).default(""), page: z.number().int().min(0).max(500).default(0) }).parse(d))
  .handler(async ({ data, context }): Promise<{ rows: PreviewDriverRow[]; hasMore: boolean }> => {
    const { requireViewAsStaff } = await import("@/lib/view-as.server");
    await requireViewAsStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("applications")
      .select("user_id,full_name,email,status,created_at")
      .not("user_id", "is", null)
      .order("created_at", { ascending: false })
      .range(data.page * PAGE, data.page * PAGE + PAGE);
    const term = data.q.replace(/[%,()]/g, " ").trim();
    if (term) {
      const digits = term.replace(/\D/g, "");
      const ors = [`full_name.ilike.%${term}%`, `email.ilike.%${term}%`];
      if (digits.length >= 3) ors.push(`phone.ilike.%${digits.slice(-10)}%`);
      if (/^[0-9a-f-]{36}$/i.test(term)) ors.push(`user_id.eq.${term}`, `id.eq.${term}`);
      const plate = plateSearchKey(term);
      if (plate.length >= 2) {
        const { data: cars } = await supabaseAdmin.from("vehicles").select("id").ilike("license_plate", `%${plate}%`).limit(25);
        const carIds = ((cars ?? []) as any[]).map((c) => c.id as string);
        if (carIds.length) {
          const { data: rents } = await supabaseAdmin.from("rentals").select("driver_id").in("vehicle_id", carIds).not("driver_id", "is", null).limit(200);
          const ids = [...new Set(((rents ?? []) as any[]).map((r) => String(r.driver_id)))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
          if (ids.length) ors.push(`user_id.in.(${ids.join(",")})`);
        }
      }
      q = q.or(ors.join(","));
    }
    const { data: rows, error } = await q;
    if (error) throw new Error("Search failed");
    const seen = new Set<string>();
    const out: PreviewDriverRow[] = [];
    for (const r of (rows ?? []) as any[]) {
      if (seen.has(r.user_id)) continue;
      seen.add(r.user_id);
      out.push({ id: r.user_id, name: r.full_name ?? null, email: r.email ?? null, plate: null, status: r.status ?? null });
    }
    const page = out.slice(0, PAGE);
    if (page.length) {
      // Latest rental's plate per driver, for telling drivers apart in the picker.
      const { data: rents } = await supabaseAdmin
        .from("rentals")
        .select("driver_id,vehicle_id,created_at")
        .in("driver_id", page.map((r) => r.id))
        .order("created_at", { ascending: false })
        .limit(200);
      const carByDriver = new Map<string, string>();
      for (const r of (rents ?? []) as any[]) if (r.vehicle_id && !carByDriver.has(r.driver_id)) carByDriver.set(r.driver_id, r.vehicle_id);
      if (carByDriver.size) {
        const { data: cars } = await supabaseAdmin.from("vehicles").select("id,license_plate").in("id", [...new Set(carByDriver.values())]);
        const plateById = new Map(((cars ?? []) as any[]).map((c) => [c.id as string, (c.license_plate as string | null) ?? null]));
        for (const row of page) row.plate = plateById.get(carByDriver.get(row.id) ?? "") ?? null;
      }
    }
    return { rows: page, hasMore: (rows ?? []).length > PAGE };
  });

/** Records start/end of a preview session and returns the driver's display name. */
export const recordDriverPreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ driverId: z.string().uuid(), event: z.enum(["start", "end"]), sessionKey: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data, context }): Promise<{ name: string }> => {
    const { requireViewAsStaff } = await import("@/lib/view-as.server");
    const actor = await requireViewAsStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { isDriverAccount } = await import("@/lib/driver-preview.server");
    if (!(await isDriverAccount(supabaseAdmin, data.driverId))) throw new Error("Driver not found");
    const { data: app } = await supabaseAdmin.from("applications").select("full_name,email").eq("user_id", data.driverId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const name = app?.full_name || app?.email || "Driver";
    const action = data.event === "start" ? "driver_preview.started" : "driver_preview.ended";
    if (data.sessionKey) {
      // Idempotent: one start/end event per preview session key.
      const { data: existing } = await supabaseAdmin.from("audit_log").select("id")
        .eq("action", action).eq("entity_id", data.driverId)
        .contains("metadata", { session_key: data.sessionKey }).limit(1);
      if (existing && existing.length) return { name };
    }
    const { logViewAs } = await import("@/lib/view-as.server");
    await logViewAs(actor, "driver", data.driverId, data.event === "start" ? "started" : "ended", { session_key: data.sessionKey ?? null });
    return { name };
  });
