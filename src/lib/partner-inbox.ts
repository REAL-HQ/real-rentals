/**
 * Owner portal Inbox (Dec 1, 2026): the messages Real Rentals sent the owner
 * (email, text and system notes) and the owner's alerts, read from the existing
 * messages and notifications rows that carry the owner's partner id. No new
 * tables. Internal staff notes never reach the owner: only email, text and
 * system rows, and never the address a message went to.
 */
import { sortFeed, type PortalFeedItem } from "@/lib/portal-topbar";

export type PartnerMessageView = {
  id: string;
  subject: string | null;
  body: string;
  channel: "email" | "sms" | "system";
  /** True for a chat message written in the portal or the staff inbox (no email or text was sent). */
  inApp?: boolean;
  from: "Real Rentals" | "You";
  at: string;
};

export type PartnerNotificationView = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  at: string;
  read: boolean;
};

export type PartnerInbox = {
  messages: PartnerMessageView[];
  notifications: PartnerNotificationView[];
  /** True when the rows could not be read, so the page says so instead of looking empty. */
  unavailable: boolean;
};

/** Only these columns are read. No to_address, thread, delivery or staff fields. */
export const PARTNER_MESSAGE_COLUMNS = "id,subject,body,channel,direction,kind,created_at" as const;
export const PARTNER_NOTIFICATION_COLUMNS = "id,kind,title,body,read,created_at" as const;

const MAX_BODY = 4000;

export function toPartnerMessage(row: Record<string, unknown>): PartnerMessageView | null {
  const channel = String(row.channel ?? "").toLowerCase();
  const direction = String(row.direction ?? "").toLowerCase();
  if (channel !== "email" && channel !== "sms" && channel !== "system") return null;
  if (direction !== "outbound" && direction !== "inbound") return null;
  const body = String(row.body ?? "").trim();
  if (!body) return null;
  return {
    id: String(row.id),
    subject: typeof row.subject === "string" && row.subject.trim() ? row.subject.trim().slice(0, 200) : null,
    body: body.slice(0, MAX_BODY),
    channel,
    inApp: String(row.kind ?? "") === "in_app",
    from: direction === "inbound" ? "You" : "Real Rentals",
    at: String(row.created_at ?? ""),
  };
}

export function toPartnerNotification(row: Record<string, unknown>): PartnerNotificationView | null {
  const title = String(row.title ?? "").trim();
  if (!title) return null;
  return {
    id: String(row.id),
    kind: String(row.kind ?? "info"),
    title: title.slice(0, 200),
    body: typeof row.body === "string" && row.body.trim() ? row.body.trim().slice(0, MAX_BODY) : null,
    at: String(row.created_at ?? ""),
    read: row.read === true,
  };
}

export const EMPTY_PARTNER_INBOX: PartnerInbox = { messages: [], notifications: [], unavailable: false };

/** One line for a list row: the subject, else the first line of the body. */
export function messagePreview(m: Pick<PartnerMessageView, "subject" | "body">): string {
  return m.subject ?? m.body.split("\n")[0].slice(0, 120);
}


/** Messages from Real Rentals as inbox rows (what the Inbox icon counts). Replies from the owner are not "new". */
export function partnerInboxFeed(inbox: Pick<PartnerInbox, "messages"> | null | undefined): PortalFeedItem[] {
  return (inbox?.messages ?? [])
    .filter((m) => m.from === "Real Rentals")
    .map((m) => ({ id: `msg:${m.id}`, kind: "message", title: messagePreview(m), body: null, at: m.at, tab: "inbox" }));
}

/** The bell: derived portal alerts plus the owner's own notification rows, newest first. */
export function partnerBellFeed(alerts: readonly PortalFeedItem[], inbox: Pick<PartnerInbox, "notifications"> | null | undefined): PortalFeedItem[] {
  const rows: PortalFeedItem[] = (inbox?.notifications ?? []).map((n) => ({ id: `note:${n.id}`, kind: n.kind, title: n.title, body: n.body, at: n.at, tab: "inbox" }));
  return sortFeed([...alerts, ...rows]).slice(0, 25);
}
