/**
 * One definition of "still unread" for the admin Messages badge, the inbox
 * unread dots, and the notification bell.
 *
 * An inbound counts as read when any of these is true:
 *   - it was opened here (`read`),
 *   - a later outbound reply exists (our composer, or a Quo staff reply we
 *     stored), or
 *   - Quo reports the conversation read at or after that inbound.
 *
 * Quo's list-conversations payload has no read field (mark-as-read is
 * write-only). The live signal is the later outbound reply. `quoReadAt` is
 * here so a real read time, if one is ever supplied, uses the same rule.
 */

export type UnreadRow = {
  direction: string;
  createdAt: string;
  read?: boolean;
  /** Null when the row has no delivery column (in-app Owner messages). */
  deliveryState?: string | null;
};

/** A reply that is not already one of the rows, for example a Quo send. */
export type ReplyStamp = { at: string };

const NOT_A_REPLY = new Set(["failed", "skipped", "bounced", "complained"]);

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** An outbound the other person was actually sent. A failed send is not a reply. */
export function isOutboundReply(row: UnreadRow): boolean {
  if (row.direction !== "outbound") return false;
  if (row.deliveryState && NOT_A_REPLY.has(row.deliveryState)) return false;
  return true;
}

/**
 * How many inbounds in this conversation are still unread.
 * `replies` are outbound times that are not already in `rows` (a Quo reply
 * stored beside the thread). A reply clears inbounds strictly before it.
 * `quoReadAt` clears every inbound at or before that time.
 */
export function conversationUnreadCount(
  rows: readonly UnreadRow[],
  replies: readonly ReplyStamp[] = [],
  quoReadAt: string | null = null,
): number {
  let latestReply: number | null = null;
  for (const row of rows) {
    if (!isOutboundReply(row)) continue;
    const t = time(row.createdAt);
    if (t == null) continue;
    if (latestReply == null || t > latestReply) latestReply = t;
  }
  for (const reply of replies) {
    const t = time(reply.at);
    if (t == null) continue;
    if (latestReply == null || t > latestReply) latestReply = t;
  }
  const readAt = time(quoReadAt);
  let unread = 0;
  for (const row of rows) {
    if (row.direction !== "inbound" || row.read) continue;
    const t = time(row.createdAt);
    if (t == null) continue;
    if (readAt != null && t <= readAt) continue;
    if (latestReply != null && t < latestReply) continue;
    unread++;
  }
  return unread;
}

export function sumUnread(counts: readonly number[]): number {
  let n = 0;
  for (const c of counts) {
    if (Number.isFinite(c) && c > 0) n += Math.trunc(c);
  }
  return n;
}

/** Inbox dot, Unread filter, and Mark All As Read all use this. */
export function conversationHasUnread(unread: number | null | undefined): boolean {
  return typeof unread === "number" && Number.isFinite(unread) && unread > 0;
}

export function alertIsUnseen(createdAt: string | null | undefined, seenAt: number): boolean {
  const t = time(createdAt);
  return t != null && t > seenAt;
}

/**
 * Header badges. `messages` is the Messages button and the sum of the inbox
 * dots. `bell` is that same message unread plus other alerts newer than
 * `seenAt`, so a thread Quo already answered drops out of both.
 */
export function shellUnread(input: {
  messageUnread: number;
  alerts: readonly { createdAt: string | null | undefined }[];
  seenAt: number;
}): { messages: number; bell: number } {
  const messages = Number.isFinite(input.messageUnread) ? Math.max(0, Math.trunc(input.messageUnread)) : 0;
  const unseen = input.alerts.filter((a) => alertIsUnseen(a.createdAt, input.seenAt)).length;
  return { messages, bell: messages + unseen };
}

const AUTOMATED_MARKER = /reply\s+stop\s+to\s+opt[\s-]*out/i;

export type QuoReplyCandidate = {
  id: string;
  at: string;
  userId: string | null;
  body: string;
  direction: string;
  /** Already in our send log: our own text, or a bot send. Not a new Quo reply. */
  ownLogMatched?: boolean;
};

/**
 * A person replied from Quo. Our own logged sends are not counted twice.
 * System actors (no user, or Sona's SYU id), listed bot users, and automated
 * opt-out wording are not replies.
 */
export function countsAsQuoStaffReply(input: {
  userId: unknown;
  body: unknown;
  direction?: unknown;
  ownLogMatched?: boolean;
  botUserIds?: readonly string[];
}): boolean {
  if (input.ownLogMatched) return false;
  const direction = input.direction == null || input.direction === "" ? "outgoing" : String(input.direction);
  if (direction !== "outgoing") return false;
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!/^US/.test(userId)) return false;
  if (input.botUserIds?.includes(userId)) return false;
  if (AUTOMATED_MARKER.test(String(input.body ?? ""))) return false;
  return true;
}

/** Latest Quo staff reply strictly after the inbound, or null. */
export function staffReplyAfter(
  candidates: readonly QuoReplyCandidate[],
  inboundAt: string,
  botUserIds: readonly string[] = [],
): QuoReplyCandidate | null {
  const inbound = time(inboundAt);
  if (inbound == null) return null;
  let best: QuoReplyCandidate | null = null;
  let bestT = inbound;
  for (const c of candidates) {
    if (!countsAsQuoStaffReply({ ...c, botUserIds })) continue;
    const t = time(c.at);
    if (t == null || t <= bestT) continue;
    best = c;
    bestT = t;
  }
  return best;
}

export function unreadRowFromMessage(m: {
  direction?: unknown;
  created_at?: unknown;
  read?: unknown;
  delivery_state?: unknown;
}): UnreadRow {
  return {
    direction: String(m.direction ?? ""),
    createdAt: String(m.created_at ?? ""),
    read: m.read === true,
    deliveryState: m.delivery_state == null ? null : String(m.delivery_state),
  };
}
