// Staff View As for the Partner Portal: search partners and record a session.
// Same guard and audit as the driver version (src/lib/view-as.server.ts).
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { PreviewDriverRow } from "@/lib/driver-preview.functions";
import { plateSearchKey } from "@/lib/driver-view-as";

/** Same row shape as the driver search: name, email, a plate and status. Never a phone. */
export type PreviewPartnerRow = PreviewDriverRow;

const PAGE = 20;

/** Owner/Manager only: search partners by name, business, email, vehicle plate or ID. */
export const searchPreviewPartners = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ q: z.string().trim().max(120).default(""), page: z.number().int().min(0).max(500).default(0) }).parse(d))
  .handler(async ({ data, context }): Promise<{ rows: PreviewPartnerRow[]; hasMore: boolean }> => {
    const { requireViewAsStaff } = await import("@/lib/view-as.server");
    await requireViewAsStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("partners")
      .select("id,name,business_name,email,status,created_at")
      .order("created_at", { ascending: false })
      .range(data.page * PAGE, data.page * PAGE + PAGE);
    const term = data.q.replace(/[%,()]/g, " ").trim();
    if (term) {
      const ors = [`name.ilike.%${term}%`, `business_name.ilike.%${term}%`, `email.ilike.%${term}%`];
      if (/^[0-9a-f-]{36}$/i.test(term)) ors.push(`id.eq.${term}`);
      const plate = plateSearchKey(term);
      if (plate.length >= 2) {
        const { data: cars } = await supabaseAdmin.from("vehicles").select("partner_id").ilike("license_plate", `%${plate}%`).not("partner_id", "is", null).limit(50);
        const ids = [...new Set(((cars ?? []) as any[]).map((c) => String(c.partner_id)))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
        if (ids.length) ors.push(`id.in.(${ids.join(",")})`);
      }
      q = q.or(ors.join(","));
    }
    const { data: rows, error } = await q;
    if (error) throw new Error("Search failed");
    const page: PreviewPartnerRow[] = ((rows ?? []) as any[]).slice(0, PAGE).map((r) => ({
      id: r.id,
      name: r.business_name ? `${r.name ?? ""}${r.name ? " · " : ""}${r.business_name}` : (r.name ?? null),
      email: r.email ?? null,
      plate: null,
      status: r.status ?? null,
    }));
    if (page.length) {
      const { data: cars } = await supabaseAdmin.from("vehicles").select("partner_id,license_plate").in("partner_id", page.map((r) => r.id)).limit(200);
      const plates = new Map<string, string[]>();
      for (const c of (cars ?? []) as any[]) if (c.license_plate) plates.set(c.partner_id, [...(plates.get(c.partner_id) ?? []), c.license_plate]);
      for (const r of page) {
        const list = plates.get(r.id) ?? [];
        r.plate = list.length ? (list.length > 1 ? `${list[0]} +${list.length - 1}` : list[0]) : null;
      }
    }
    return { rows: page, hasMore: (rows ?? []).length > PAGE };
  });

/** Records start/end of a partner View As session and returns the partner's display name. */
export const recordPartnerPreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: z.string().uuid(), event: z.enum(["start", "end"]), sessionKey: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data, context }): Promise<{ name: string }> => {
    const { requireViewAsStaff, logViewAs } = await import("@/lib/view-as.server");
    const actor = await requireViewAsStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: p } = await supabaseAdmin.from("partners").select("id,name,business_name,email").eq("id", data.partnerId).maybeSingle();
    if (!p) throw new Error("Partner not found");
    const name = (p as any).business_name || (p as any).name || (p as any).email || "Partner";
    const action = data.event === "start" ? "partner_preview.started" : "partner_preview.ended";
    if (data.sessionKey) {
      const { data: existing } = await supabaseAdmin.from("audit_log").select("id")
        .eq("action", action).eq("entity_id", data.partnerId)
        .contains("metadata", { session_key: data.sessionKey }).limit(1);
      if (existing && existing.length) return { name };
    }
    await logViewAs(actor, "partner", data.partnerId, data.event === "start" ? "started" : "ended", { session_key: data.sessionKey ?? null });
    return { name };
  });
