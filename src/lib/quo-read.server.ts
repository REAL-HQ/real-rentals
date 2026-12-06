/**
 * Quo read sync for the staff inbox.
 *
 * Inbound texts arrive on the Quo webhook (message.received) and land in
 * `messages` with read=false. Opening the thread here is the only thing that
 * used to set read. A reply typed in the Quo app never touched that flag, so
 * the badge kept counting it.
 *
 * GET /conversations does not return a read/unread field (mark-as-read is
 * write-only). The signal we can see is a later outgoing message on that
 * conversation. We prefer rows we already store. A Quo staff reply that is
 * not in our log yet is written into the existing messages table (kind
 * quo_reply). It is not written to outbound_messages: that log is how a
 * delivered webhook tells a bot send from a person, and a second row there
 * would hide the pause. No new column.
 *
 * This module only reads Quo and writes messages. It never sends.
 */
import { QUO_API_BASE, QUO_API_VERSION } from "@/lib/quo.server";
import { toE164 } from "@/lib/sms.server";
import {
  conversationUnreadCount,
  isOutboundReply,
  staffReplyAfter,
  unreadRowFromMessage,
  type QuoReplyCandidate,
} from "@/lib/message-unread";
import { loadStaffTextPauseSettings, ownLogMatch } from "@/lib/staff-text-pause.server";

const PAGE = 20;
const PAGES_PER_PHONE = 3;
const BATCH = 24;
const CONCURRENCY = 4;
const TIMEOUT_MS = 5_000;
const CHECK_TTL_MS = 10 * 60 * 1000;
const DOWN_TTL_MS = 2 * 60 * 1000;
const KIND = "quo_reply";

const checkedUntil = new Map<string, number>();
let quoDownUntil = 0;

export function resetQuoReadCache(): void {
  checkedUntil.clear();
  quoDownUntil = 0;
}

type ReplyBody = { id: string; at: string; body: string; fromE164: string | null };

function clip(body: unknown): string {
  const text = String(body ?? "").replace(/\u0000/g, "").trim().slice(0, 1600);
  return text || "(no text)";
}

type ListedMessage = QuoReplyCandidate & { to: string[]; from: string | null };

export function parseQuoMessagePage(payload: unknown): { messages: ListedMessage[]; nextCursor: string | null } {
  const root = payload && typeof payload === "object" ? (payload as { data?: unknown; nextCursor?: unknown }) : null;
  const nextCursor = typeof root?.nextCursor === "string" && root.nextCursor ? root.nextCursor : null;
  if (!root || !Array.isArray(root.data)) return { messages: [], nextCursor };
  const messages: ListedMessage[] = [];
  for (const row of root.data) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id : "";
    const at = typeof rec.createdAt === "string" ? rec.createdAt : "";
    if (!id || !at) continue;
    const toRaw = Array.isArray(rec.to) ? rec.to : [];
    messages.push({
      id,
      at,
      userId: typeof rec.userId === "string" ? rec.userId : null,
      body: typeof rec.text === "string" ? rec.text : "",
      direction: typeof rec.direction === "string" ? rec.direction : "",
      to: toRaw.map((x) => (typeof x === "string" ? toE164(x) : null)).filter((x): x is string => !!x),
      from: toE164(typeof rec.from === "string" ? rec.from : null),
    });
  }
  return { messages, nextCursor };
}

async function markOwnLog(admin: any, page: QuoReplyCandidate[]): Promise<void> {
  const ids = page.map((c) => c.id).filter(Boolean);
  if (!ids.length) return;
  try {
    const res = await admin.from("outbound_messages").select("provider_message_id").eq("provider", "quo").in("provider_message_id", ids).limit(ids.length);
    if (res.error) return;
    const known = new Set((res.data ?? []).map((r: any) => String(r.provider_message_id)));
    for (const c of page) if (known.has(c.id)) c.ownLogMatched = true;
  } catch {
    /* a missed log match may record a duplicate; the id check on insert stops a second row */
  }
}

async function fetchStaffReply(
  admin: any,
  apiKey: string,
  phone: string,
  inboundAt: string,
  botUserIds: readonly string[],
  fetchFn: typeof fetch,
  budget: { left: number; down: boolean },
): Promise<ListedMessage | null> {
  let after: string | null = null;
  const seen: ListedMessage[] = [];
  for (let page = 0; page < PAGES_PER_PHONE && budget.left > 0 && !budget.down; page++) {
    budget.left -= 1;
    const url = new URL(`${QUO_API_BASE}/messages`);
    url.searchParams.set("direction", "outgoing");
    url.searchParams.set("to", phone);
    url.searchParams.set("limit", String(PAGE));
    if (after) url.searchParams.set("after", after);
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "GET",
        headers: { Authorization: apiKey, "Quo-Api-Version": QUO_API_VERSION },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return staffReplyAfter(seen, inboundAt, botUserIds) as ListedMessage | null;
    }
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      budget.down = true;
      quoDownUntil = Date.now() + DOWN_TTL_MS;
      console.error("[quo-read] list messages refused", res.status);
      return staffReplyAfter(seen, inboundAt, botUserIds) as ListedMessage | null;
    }
    if (!res.ok) {
      console.error("[quo-read] list messages failed", res.status);
      return staffReplyAfter(seen, inboundAt, botUserIds) as ListedMessage | null;
    }
    const payload = await res.json().catch(() => null);
    const parsed = parseQuoMessagePage(payload);
    const matched = parsed.messages.filter((c) => c.to.includes(phone));
    await markOwnLog(admin, matched);
    seen.push(...matched);
    const hit = staffReplyAfter(seen, inboundAt, botUserIds);
    if (hit) return hit as ListedMessage;
    const oldest = matched.reduce<number | null>((min, c) => {
      const t = Date.parse(c.at);
      if (!Number.isFinite(t)) return min;
      return min == null || t < min ? t : min;
    }, null);
    if (!parsed.nextCursor || matched.length === 0 || (oldest != null && oldest <= Date.parse(inboundAt))) break;
    after = parsed.nextCursor;
  }
  return staffReplyAfter(seen, inboundAt, botUserIds) as ListedMessage | null;
}

async function ensureStored(
  admin: any,
  input: { applicationId: string; phone: string; reply: ReplyBody },
): Promise<boolean> {
  const { applicationId, phone, reply } = input;
  const body = clip(reply.body);
  try {
    const msg = await admin
      .from("messages")
      .select("id")
      .eq("application_id", applicationId)
      .eq("kind", KIND)
      .eq("to_address", phone)
      .eq("created_at", reply.at)
      .limit(1);
    if (msg.error) return false;
    if ((msg.data ?? []).length) return true;
    const ins = await admin.from("messages").insert({
      thread_id: applicationId,
      application_id: applicationId,
      body,
      kind: KIND,
      channel: "sms",
      direction: "outbound",
      delivery_state: "delivered",
      to_address: phone,
      read: true,
      created_at: reply.at,
    });
    if (ins.error) {
      console.error("[quo-read] could not store reply");
      return false;
    }
    return true;
  } catch {
    console.error("[quo-read] could not store reply");
    return false;
  }
}

function mergeReply(items: any[], reply: { at: string; body: string; phone: string }): void {
  const exists = items.some((m) => m.kind === KIND && String(m.created_at) === reply.at && m.direction === "outbound");
  if (!exists) {
    items.push({
      body: clip(reply.body),
      channel: "sms",
      kind: KIND,
      direction: "outbound",
      read: true,
      delivery_state: "delivered",
      to_address: reply.phone,
      created_at: reply.at,
    });
  }
  items.sort((a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at)));
}

type Pending = { applicationId: string; phone: string; inboundAt: string; items: any[] };

function pendingThreads(groups: Map<string, any[]>): Pending[] {
  const out: Pending[] = [];
  for (const [applicationId, items] of groups) {
    if (conversationUnreadCount(items.map(unreadRowFromMessage)) === 0) continue;
    let latestReply = Number.NEGATIVE_INFINITY;
    for (const m of items) {
      const row = unreadRowFromMessage(m);
      if (!isOutboundReply(row)) continue;
      const t = Date.parse(row.createdAt);
      if (Number.isFinite(t) && t > latestReply) latestReply = t;
    }
    let inbound: { at: string; phone: string } | null = null;
    for (const m of items) {
      if (m.direction !== "inbound" || m.channel !== "sms" || m.read) continue;
      const at = String(m.created_at ?? "");
      const t = Date.parse(at);
      if (!Number.isFinite(t) || t < latestReply) continue;
      const phone = toE164(typeof m.to_address === "string" ? m.to_address : null);
      if (!phone) continue;
      if (!inbound || t > Date.parse(inbound.at)) inbound = { at, phone };
    }
    if (!inbound) continue;
    out.push({ applicationId, phone: inbound.phone, inboundAt: inbound.at, items });
  }
  return out;
}

/**
 * For inbox threads that are still unread, fold in a Quo staff reply sent
 * after the latest inbound. Rows already in `groups` count first. A bounded
 * read of Quo's outgoing messages fills replies the webhook has not stored.
 * Mutates `groups` so the caller counts the reply in this same response.
 */
export async function syncQuoRepliesForUnread(
  admin: any,
  groups: Map<string, any[]>,
  deps: { fetchFn?: typeof fetch; apiKey?: string; now?: number } = {},
): Promise<void> {
  const now = deps.now ?? Date.now();
  if (now < quoDownUntil) return;
  const pending = pendingThreads(groups);
  if (!pending.length) return;

  const apiKey = (deps.apiKey ?? process.env.QUO_API_KEY ?? "").trim();
  if (!apiKey) return;
  const fetchFn = deps.fetchFn ?? fetch;
  let settings: { botUserIds: string[] };
  try {
    settings = await loadStaffTextPauseSettings(admin);
  } catch {
    settings = { botUserIds: [] };
  }
  const due = pending.filter((p) => (checkedUntil.get(p.phone) ?? 0) <= now).slice(0, BATCH);
  const budget = { left: 30, down: false };
  let cursor = 0;
  async function worker() {
    for (;;) {
      const i = cursor++;
      if (i >= due.length || budget.down) return;
      const p = due[i];
      const hit = await fetchStaffReply(admin, apiKey, p.phone, p.inboundAt, settings.botUserIds, fetchFn, budget);
      if (budget.down) return;
      if (!hit) {
        checkedUntil.set(p.phone, now + CHECK_TTL_MS);
        continue;
      }
      const reply: ReplyBody = { id: hit.id, at: hit.at, body: hit.body, fromE164: hit.from };
      const ok = await ensureStored(admin, { applicationId: p.applicationId, phone: p.phone, reply });
      if (ok) mergeReply(p.items, { at: hit.at, body: hit.body, phone: p.phone });
    }
  }
  const n = Math.min(CONCURRENCY, due.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
}

/** Webhook: a delivered outgoing text. Records a Quo staff reply. Never sends. */
export async function recordDeliveredQuoReply(
  admin: any,
  event: any,
  line: { e164: string },
): Promise<void> {
  if (String(event?.type ?? "") !== "message.delivered") return;
  const resource = event?.data?.resource ?? {};
  const context = event?.data?.context ?? {};
  if (resource.direction && resource.direction !== "outgoing") return;
  const messageId = typeof resource.id === "string" ? resource.id : "";
  if (!messageId) return;
  const body = String(resource.text ?? resource.body ?? "");
  const at = typeof resource.createdAt === "string" && !Number.isNaN(Date.parse(resource.createdAt))
    ? resource.createdAt
    : new Date().toISOString();
  const userId = context.userId ?? resource.userId ?? null;
  const recips: string[] = [];
  for (const raw of [...(Array.isArray(context.recipientIdentifiers) ? context.recipientIdentifiers : []), ...(Array.isArray(resource.to) ? resource.to : [])]) {
    const e = toE164(typeof raw === "string" ? raw : null);
    if (e && e !== line.e164 && !recips.includes(e)) recips.push(e);
  }
  if (!recips.length) return;
  let settings: { botUserIds: string[] } = { botUserIds: [] };
  try {
    settings = await loadStaffTextPauseSettings(admin);
  } catch {
    /* empty bot list: a US user still counts, a logged bot send does not */
  }
  const when = new Date(at);
  const { matchLeadByPhone } = await import("@/lib/driver-contacts.server");
  for (const phone of recips) {
    const own = await ownLogMatch(admin, { messageId, to: phone, body, now: when });
    if (own === "unavailable") continue;
    const candidate: QuoReplyCandidate = {
      id: messageId,
      at,
      userId: typeof userId === "string" ? userId : null,
      body,
      direction: "outgoing",
      ownLogMatched: own.matched,
    };
    if (!staffReplyAfter([candidate], new Date(Date.parse(at) - 1).toISOString(), settings.botUserIds)) continue;
    let applicationId: string | null = null;
    try {
      applicationId = await matchLeadByPhone(admin, phone);
    } catch {
      continue;
    }
    if (!applicationId) continue;
    await ensureStored(admin, {
      applicationId,
      phone,
      reply: { id: messageId, at, body, fromE164: line.e164 },
    });
  }
}
