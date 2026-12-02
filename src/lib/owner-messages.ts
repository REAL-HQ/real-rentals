/**
 * In-app Owner messaging (Dec 2, 2026). A chat message between an Owner and
 * the Real Rentals team is one row in the existing messages table: the
 * owner's partner_id, channel "system", kind "in_app", direction "inbound"
 * when the Owner wrote it and "outbound" when staff did. No new table, no
 * email and no text: nothing leaves the site.
 */
export const IN_APP_KIND = "in_app" as const;
export const IN_APP_CHANNEL = "system" as const;
export const OWNER_MESSAGE_MAX = 2000;
/** Owner send guard: at most this many in-app messages per rolling hour. */
export const OWNER_HOURLY_LIMIT = 30;

/** Conversation key for an Owner thread in the staff inbox (?msg=owner:<id>). */
export const OWNER_CONVERSATION_PREFIX = "owner:" as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ownerConversationKey(partnerId: string): string {
  return `${OWNER_CONVERSATION_PREFIX}${partnerId}`;
}

/** The partner id inside an Owner conversation key, or null for anything else. */
export function partnerIdFromKey(key: string | null | undefined): string | null {
  if (!key || !key.startsWith(OWNER_CONVERSATION_PREFIX)) return null;
  const id = key.slice(OWNER_CONVERSATION_PREFIX.length);
  return UUID.test(id) ? id : null;
}

export type InAppRowInput = {
  partnerId: string;
  senderId: string;
  body: string;
  from: "owner" | "staff";
};

/** The one insert shape both sides use. */
export function inAppMessageRow(i: InAppRowInput) {
  return {
    thread_id: i.partnerId,
    partner_id: i.partnerId,
    sender_id: i.senderId,
    body: i.body,
    subject: null,
    kind: IN_APP_KIND,
    channel: IN_APP_CHANNEL,
    direction: i.from === "owner" ? "inbound" : "outbound",
    delivery_state: null,
    to_address: null,
    // Staff read their own sends; an Owner's message waits for staff.
    read: i.from === "staff",
  };
}

/** Trim and check a message body. Returns the clean text or an error. */
export function cleanMessageBody(raw: unknown): { ok: true; body: string } | { ok: false; error: string } {
  const body = String(raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!body) return { ok: false, error: "Write a message first." };
  if (body.length > OWNER_MESSAGE_MAX) return { ok: false, error: `Messages can be at most ${OWNER_MESSAGE_MAX} characters.` };
  return { ok: true, body };
}

/** Short channel label for a bubble. */
export function channelLabelFor(channel: string, kind: string | null | undefined): string {
  if (kind === IN_APP_KIND) return "In App";
  if (channel === "sms") return "Text";
  if (channel === "email") return "Email";
  if (channel === "internal") return "Note";
  return "System";
}
