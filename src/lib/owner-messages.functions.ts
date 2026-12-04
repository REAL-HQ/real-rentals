import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  OWNER_HOURLY_LIMIT,
  OWNER_MESSAGE_MAX,
  cleanMessageBody,
  inAppMessageRow,
  ownerConversationKey,
} from "@/lib/owner-messages";

// In-app Owner messaging. Every path here writes one messages row and sends
// nothing: no email, no text. The Owner side only ever writes for the
// caller's own partner record (no View As id is accepted, so staff previewing
// a portal cannot post as the Owner). The staff side is Manager and up, the
// same tier that sees the Owners page.

const UUID = z.string().uuid();

export type OwnerSendResult = { ok: true; id: string; at: string } | { ok: false; error: string };

/** The signed-in Owner writes to the Real Rentals team. */
export const sendMyOwnerMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ body: z.string().max(OWNER_MESSAGE_MAX + 200) }).parse(d))
  .handler(async ({ data, context }): Promise<OwnerSendResult> => {
    const { partnerScope } = await import("@/lib/partner-portal.functions");
    // No preview id: always the caller's own Owner record, never View As.
    const { admin, partner } = await partnerScope(context.userId, null, "inbox_send");
    const clean = cleanMessageBody(data.body);
    if (!clean.ok) return { ok: false, error: clean.error };
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("partner_id", partner.id)
      .eq("kind", "in_app")
      .eq("direction", "inbound")
      .gte("created_at", since);
    if ((count ?? 0) >= OWNER_HOURLY_LIMIT) return { ok: false, error: "Too many messages in the last hour. Try again later." };
    const { data: row, error } = await admin
      .from("messages")
      .insert(inAppMessageRow({ partnerId: partner.id, senderId: context.userId, body: clean.body, from: "owner" }) as any)
      .select("id, created_at")
      .single();
    if (error || !row) return { ok: false, error: "Could not send your message. Try again." };
    return { ok: true, id: String(row.id), at: String(row.created_at) };
  });

// ------------------------------------------------------------------ staff side

export type OwnerConversationSummary = {
  key: string;
  partnerId: string;
  name: string;
  status: string | null;
  lastBody: string;
  lastChannel: string;
  lastKind: string | null;
  lastDirection: string;
  lastAt: string;
  unread: number;
};

export type OwnerThreadMessage = {
  id: string;
  body: string;
  subject: string | null;
  channel: string;
  kind: string | null;
  direction: "inbound" | "outbound" | "internal";
  deliveryState: string | null;
  createdAt: string;
};

export type OwnerInfo = {
  partnerId: string;
  name: string;
  businessName: string | null;
  status: string | null;
  email: string | null;
  hasLogin: boolean;
};

async function managerAdmin(userId: string) {
  const { requireManager } = await import("@/lib/roles.server");
  const actor = await requireManager(userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return { actor, sb: supabaseAdmin };
}

export const getOwnerConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: UUID }).parse(d))
  .handler(async ({ data, context }): Promise<{ owner: OwnerInfo; messages: OwnerThreadMessage[] }> => {
    const { sb } = await managerAdmin(context.userId);
    const { data: p, error } = await sb.from("partners").select("id, name, business_name, status, email, user_id").eq("id", data.partnerId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!p) throw new Error("Owner not found.");
    const { data: msgs } = await sb
      .from("messages")
      .select("id, body, subject, channel, kind, direction, delivery_state, created_at")
      .eq("partner_id", data.partnerId)
      .is("application_id", null)
      .order("created_at", { ascending: true })
      .limit(500);
    return {
      owner: {
        partnerId: p.id,
        name: p.name || p.business_name || "Owner",
        businessName: p.business_name ?? null,
        status: p.status ?? null,
        email: p.email ?? null,
        hasLogin: Boolean(p.user_id),
      },
      messages: (msgs ?? []).map((m: any) => ({
        id: m.id,
        body: m.body,
        subject: m.subject,
        channel: m.channel,
        kind: m.kind ?? null,
        direction: m.direction,
        deliveryState: m.delivery_state ?? null,
        createdAt: m.created_at,
      })),
    };
  });

export const markOwnerConversationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: UUID }).parse(d))
  .handler(async ({ data, context }) => {
    const { sb } = await managerAdmin(context.userId);
    await sb.from("messages").update({ read: true }).eq("partner_id", data.partnerId).is("application_id", null).eq("direction", "inbound").eq("read", false);
    return { ok: true };
  });

/** Staff reply to an Owner, in the portal only. Sends no email and no text. */
export const sendStaffOwnerMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: UUID, body: z.string().max(OWNER_MESSAGE_MAX + 200) }).parse(d))
  .handler(async ({ data, context }): Promise<OwnerSendResult> => {
    const { sb } = await managerAdmin(context.userId);
    const clean = cleanMessageBody(data.body);
    if (!clean.ok) return { ok: false, error: clean.error };
    const { data: p } = await sb.from("partners").select("id").eq("id", data.partnerId).maybeSingle();
    if (!p) return { ok: false, error: "Owner not found." };
    const { data: row, error } = await sb
      .from("messages")
      .insert(inAppMessageRow({ partnerId: data.partnerId, senderId: context.userId, body: clean.body, from: "staff" }) as any)
      .select("id, created_at")
      .single();
    if (error || !row) return { ok: false, error: "Could not send the message. Try again." };
    return { ok: true, id: String(row.id), at: String(row.created_at) };
  });

/** New Message search for Owners. Manager and up. */
export const searchMessageOwners = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ q: z.string().trim().min(2).max(80) }).parse(d))
  .handler(async ({ data, context }) => {
    const { getActor } = await import("@/lib/roles.server");
    const { tierAllows } = await import("@/lib/roles");
    const actor = await getActor(context.userId);
    if (!actor) throw new Error("Forbidden");
    if (!tierAllows(actor.tier, "manager")) return [];
    const { supabaseAdmin: sb } = await import("@/integrations/supabase/client.server");
    // Same allowlist as the people search: nothing that can alter filter syntax.
    const q = data.q.replace(/[^\p{L}\p{N} @._+-]/gu, " ").replace(/\s+/g, " ").trim();
    if (q.length < 2) return [];
    const pattern = "%" + q + "%";
    const filter = ["name", "business_name", "email"].map((col) => col + ".ilike." + pattern).join(",");
    const { data: rows } = await sb.from("partners").select("id, name, business_name, status").or(filter).order("created_at", { ascending: false }).limit(8);
    return (rows ?? []).map((r: any) => ({ id: r.id as string, key: ownerConversationKey(r.id), name: (r.name || r.business_name || "Owner") as string, status: (r.status ?? null) as string | null }));
  });
