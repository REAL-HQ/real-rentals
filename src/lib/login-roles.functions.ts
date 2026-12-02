import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { LOGIN_ROLE_IDS, LOGIN_ROLE_MISSING, loginDestination, loginRoleAllowed, type LoginRoleId } from "@/lib/login-roles";

export const verifyLoginRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ role: z.enum(LOGIN_ROLE_IDS) }).parse(d))
  .handler(async ({ data, context }) => {
    const role = data.role as LoginRoleId;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", context.userId);
    if (error) throw new Error("Couldn't check this login. Please try again.");
    const roles = ((rows ?? []) as { role?: string }[]).map((r) => String(r.role ?? ""));

    let partnerStatus: string | null = null;
    let hasDriverAccount = roles.includes("driver");
    if (role === "partner") {
      const { loadPartnerByUser } = await import("@/lib/partner-portal.server");
      const partner = await loadPartnerByUser(supabaseAdmin as any, context.userId);
      partnerStatus = partner?.status ?? null;
    }
    if (role === "driver" && !hasDriverAccount) {
      const { data: app } = await supabaseAdmin.from("applications").select("id").eq("user_id", context.userId).limit(1).maybeSingle();
      hasDriverAccount = Boolean(app?.id);
    }

    const ok = loginRoleAllowed(role, { roles, partnerStatus, hasDriverAccount });
    return {
      ok,
      destination: loginDestination(role),
      error: ok ? null : LOGIN_ROLE_MISSING[role],
    };
  });
