import { conversationUnreadCount, unreadRowFromMessage } from "@/lib/message-unread";
import { ownerConversationKey } from "@/lib/owner-messages";
import type { OwnerConversationSummary } from "@/lib/owner-messages.functions";

/** Owner threads for the staff inbox. Callers check Manager and up first. */
export async function listOwnerConversationsFor(sb: any): Promise<OwnerConversationSummary[]> {
  const { data: rows, error } = await sb
    .from("messages")
    .select("partner_id, body, channel, kind, direction, read, created_at")
    .not("partner_id", "is", null)
    .is("application_id", null)
    .order("created_at", { ascending: false })
    .limit(2000);
  if (error) throw new Error(error.message);
  const by = new Map<string, any[]>();
  for (const r of rows ?? []) {
    const arr = by.get(r.partner_id as string) ?? [];
    arr.push(r);
    by.set(r.partner_id as string, arr);
  }
  const ids = [...by.keys()];
  const names: Record<string, { name: string; status: string | null }> = {};
  if (ids.length) {
    const { data: ps } = await sb.from("partners").select("id, name, business_name, status").in("id", ids);
    for (const p of ps ?? []) names[p.id] = { name: p.name || p.business_name || "Owner", status: p.status ?? null };
  }
  return ids.map((id) => {
    const items = by.get(id)!;
    const latest = items[0];
    return {
      key: ownerConversationKey(id),
      partnerId: id,
      name: names[id]?.name ?? "Owner",
      status: names[id]?.status ?? null,
      lastBody: String(latest.body ?? ""),
      lastChannel: String(latest.channel ?? "system"),
      lastKind: latest.kind ?? null,
      lastDirection: String(latest.direction ?? "outbound"),
      lastAt: String(latest.created_at),
      unread: conversationUnreadCount(items.map(unreadRowFromMessage)),
    };
  });
}

