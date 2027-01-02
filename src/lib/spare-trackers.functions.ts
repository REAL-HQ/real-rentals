import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SPARE_TRACKERS_MAX, SPARE_TRACKERS_SETTING, parseSpareTrackersSetting } from "@/lib/tracker-health";

/**
 * Team sets the Spare GPS Trackers count shown on the Vehicles list. Stored in
 * app_settings (spare_gps_trackers = { count }). Display only: it never changes a
 * Fixed Costs line, an expense or any money figure. Audited.
 */
export const saveSpareTrackers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ count: z.number().int().min(0).max(SPARE_TRACKERS_MAX) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; count: number }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cur = await supabaseAdmin.from("app_settings").select("value").eq("key", SPARE_TRACKERS_SETTING).maybeSingle();
    if (cur.error) throw new Error(cur.error.message);
    const up = await supabaseAdmin
      .from("app_settings")
      .upsert({ key: SPARE_TRACKERS_SETTING, value: { count: data.count }, updated_at: new Date().toISOString() } as never, { onConflict: "key" });
    if (up.error) throw new Error(up.error.message);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "vehicle.spare_trackers_set",
      summary: `Set Spare GPS Trackers to ${data.count}`,
      entityType: "app_setting",
      entityId: SPARE_TRACKERS_SETTING,
      metadata: { count: data.count, previous: parseSpareTrackersSetting(cur.data?.value) },
    });
    return { ok: true, count: data.count };
  });
