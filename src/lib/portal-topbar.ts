import { dateOnly, fmtDate } from "@/lib/date-format";

/**
 * Pure helpers for the owner and driver portal top bar (Dec 1, 2026): the same
 * bar the back office has, scoped to the signed-in person's own data. Nothing
 * here reads or writes anything. The bar reads only what its portal already
 * loaded.
 */

export type PortalSearchItem = {
  id: string;
  label: string;
  detail?: string | null;
  group: string;
  /** Portal tab the result opens. */
  tab: string;
};

/** Case-insensitive match on label, detail and group. Empty query returns nothing. */
export function searchPortalItems(items: readonly PortalSearchItem[], query: string, limit = 8): PortalSearchItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const hits: Array<{ item: PortalSearchItem; score: number }> = [];
  for (const item of items) {
    const hay = `${item.label} ${item.detail ?? ""} ${item.group}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const label = item.label.toLowerCase();
    hits.push({ item, score: label.startsWith(q) ? 0 : label.includes(q) ? 1 : 2 });
  }
  return hits
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((h) => h.item);
}

/** One alert in the bell or one message in the inbox list. */
export type PortalFeedItem = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  /** ISO date or timestamp. Null for an open action with no date. */
  at: string | null;
  tab?: string;
  /** An open action (for example a missing file). Listed with a dot, never counted as new. */
  action?: boolean;
};

function ms(v: string | null | undefined): number {
  if (!v) return 0;
  const t = Date.parse(v.length === 10 ? `${v}T12:00:00Z` : v);
  return Number.isNaN(t) ? 0 : t;
}

/** Dated items newer than the last time the list was opened. */
export function countUnseen(items: readonly Pick<PortalFeedItem, "at" | "action">[], seenAtMs: number): number {
  return items.filter((i) => !i.action && ms(i.at) > seenAtMs).length;
}

export function isUnseen(item: Pick<PortalFeedItem, "at" | "action">, seenAtMs: number): boolean {
  return !item.action && ms(item.at) > seenAtMs;
}

/** Newest first. Open actions stay on top. */
export function sortFeed<T extends Pick<PortalFeedItem, "at" | "action">>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (!!a.action !== !!b.action) return a.action ? -1 : 1;
    return ms(b.at) - ms(a.at);
  });
}

export function initialsOf(name: string | null | undefined, email?: string | null): string {
  const source = (name ?? "").trim() || (email ?? "").split("@")[0].replace(/[._-]+/g, " ").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase() || "U";
}

export type PortalFeedKind = "alerts" | "inbox";

/** localStorage key for "last opened" per portal, list and person. */
export function feedSeenKey(portal: "partner" | "driver", feed: PortalFeedKind, id: string): string {
  return `portal-${portal}-${feed}-seen:${id}`;
}

export function readSeen(storage: Pick<Storage, "getItem"> | null | undefined, key: string): number {
  try {
    const raw = storage?.getItem(key);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export function writeSeen(storage: Pick<Storage, "setItem"> | null | undefined, key: string, at: number): void {
  try {
    storage?.setItem(key, String(at));
  } catch {
    /* private mode: the count simply returns next visit */
  }
}

/** "9+" past nine, so the badge never grows wider than the bell. */
export function badgeLabel(count: number): string {
  return count > 9 ? "9+" : String(Math.max(0, Math.floor(count)));
}

/** "Dec 24, 2026" from an ISO date or timestamp (Eastern). */
export function portalDate(v: string | null | undefined): string {
  if (!v) return "";
  if (dateOnly(v)) return fmtDate(v);
  const t = ms(v);
  if (!t) return "";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
}
