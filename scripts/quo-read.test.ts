// Quo read sync. Fake database and a mocked fetch. Nothing is sent.
import { beforeEach, describe, expect, test } from "bun:test";
import { fakeDb } from "./fleet-fake-db";
import { conversationUnreadCount, unreadRowFromMessage } from "../src/lib/message-unread";

process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

const PHONE = "+15555550100";
const APP = "11111111-2222-4333-8444-555555555555";
const IN_AT = "2026-12-01T12:00:00.000Z";
const OUT_AT = "2026-12-01T13:00:00.000Z";
const KEY = "test-quo-key";

let db: ReturnType<typeof fakeDb>;
const calls: { method: string; url: string }[] = [];

function inboundRow() {
  return {
    id: "m-in",
    application_id: APP,
    body: "Sample Inbound",
    channel: "sms",
    kind: "inbound",
    direction: "inbound",
    read: false,
    delivery_state: "delivered",
    to_address: PHONE,
    created_at: IN_AT,
  };
}

beforeEach(() => {
  calls.length = 0;
  db = fakeDb({
    applications: [{ id: APP, phone: PHONE, status: "approved", created_at: "2026-11-01T00:00:00.000Z", deleted_at: null }],
    messages: [inboundRow()],
    outbound_messages: [],
    driver_contacts: [],
    app_settings: [],
  });
});

const { parseQuoMessagePage, recordDeliveredQuoReply, resetQuoReadCache, syncQuoRepliesForUnread } = await import("../src/lib/quo-read.server");

function page(messages: Record<string, unknown>[], nextCursor: string | null = null) {
  return { data: messages, nextCursor };
}

function outgoing(over: Record<string, unknown> = {}) {
  return {
    id: "ACsample",
    to: [PHONE],
    from: "+18885550100",
    text: "Sample Reply",
    direction: "outgoing",
    userId: "USstaff01",
    createdAt: OUT_AT,
    status: "delivered",
    ...over,
  };
}

function fetchFn(body: unknown): typeof fetch {
  return (async (url: any, init: any) => {
    calls.push({ method: String(init?.method ?? "GET"), url: String(url) });
    expect(String(init?.method ?? "GET")).toBe("GET");
    expect(String(url)).not.toContain(KEY);
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

describe("parse Quo message page", () => {
  test("keeps id, time, direction, and user, and drops a page with no data", () => {
    const parsed = parseQuoMessagePage(page([outgoing(), { id: "", createdAt: OUT_AT }, { nope: true }]));
    expect(parsed.messages).toHaveLength(1);
    expect(parsed.messages[0]).toMatchObject({ id: "ACsample", at: OUT_AT, direction: "outgoing", userId: "USstaff01", to: [PHONE] });
    expect(parseQuoMessagePage(null).messages).toEqual([]);
  });
});

describe("sync unread from a later Quo reply", () => {
  beforeEach(() => resetQuoReadCache());

  test("a staff reply after the inbound is stored and the thread is read", async () => {
    const groups = new Map([[APP, [inboundRow()]]]);
    await syncQuoRepliesForUnread(db, groups, { apiKey: KEY, fetchFn: fetchFn(page([outgoing()])) });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/messages");
    expect(calls[0].url).toContain("direction=outgoing");
    const rows = groups.get(APP)!;
    expect(conversationUnreadCount(rows.map(unreadRowFromMessage))).toBe(0);
    expect(rows.some((m) => m.direction === "outbound" && m.kind === "quo_reply")).toBe(true);
    expect(db.state.messages.filter((m: any) => m.kind === "quo_reply")).toHaveLength(1);
    expect(db.state.outbound_messages.filter((m: any) => m.kind === "quo_reply")).toHaveLength(0);

    calls.length = 0;
    const again = new Map([[APP, db.state.messages.filter((m: any) => m.application_id === APP)]]);
    await syncQuoRepliesForUnread(db, again, { apiKey: KEY, fetchFn: fetchFn(page([outgoing()])) });
    expect(calls).toHaveLength(0);
    expect(db.state.messages.filter((m: any) => m.kind === "quo_reply")).toHaveLength(1);
  });

  test("a bot user, a logged send, and a reply before the inbound do not clear it", async () => {
    db.state.app_settings.push({ key: "staff_text_pause", value: { bot_user_ids: ["USbotuser"] } });
    db.state.outbound_messages.push({ id: "log-1", provider: "quo", provider_message_id: "ACknown", kind: "automation", status: "sent", to_address: PHONE });
    const groups = new Map([[APP, [inboundRow()]]]);
    await syncQuoRepliesForUnread(db, groups, {
      apiKey: KEY,
      fetchFn: fetchFn(page([
        outgoing({ id: "ACbot", userId: "USbotuser", createdAt: "2026-12-01T14:00:00.000Z" }),
        outgoing({ id: "ACknown" }),
        outgoing({ id: "ACearly", createdAt: "2026-12-01T11:00:00.000Z" }),
      ])),
    });
    expect(conversationUnreadCount(groups.get(APP)!.map(unreadRowFromMessage))).toBe(1);
    expect(db.state.messages.filter((m: any) => m.kind === "quo_reply")).toHaveLength(0);
  });

  test("a refused read leaves the thread unread and backs off", async () => {
    const groups = new Map([[APP, [inboundRow()]]]);
    const refused = (async (url: any, init: any) => {
      calls.push({ method: String(init?.method ?? "GET"), url: String(url) });
      return new Response("no", { status: 401 });
    }) as typeof fetch;
    await syncQuoRepliesForUnread(db, groups, { apiKey: KEY, fetchFn: refused });
    expect(calls).toHaveLength(1);
    expect(conversationUnreadCount(groups.get(APP)!.map(unreadRowFromMessage))).toBe(1);
    calls.length = 0;
    await syncQuoRepliesForUnread(db, groups, { apiKey: KEY, fetchFn: refused });
    expect(calls).toHaveLength(0);
  });

  test("without a key, nothing is fetched", async () => {
    const groups = new Map([[APP, [inboundRow()]]]);
    await syncQuoRepliesForUnread(db, groups, { apiKey: "", fetchFn: fetchFn(page([outgoing()])) });
    expect(calls).toHaveLength(0);
    expect(conversationUnreadCount(groups.get(APP)!.map(unreadRowFromMessage))).toBe(1);
  });
});

describe("delivered webhook records a Quo staff reply", () => {
  test("one outgoing staff text is stored once and a bot text is not", async () => {
    const event = (userId: string, id: string) => ({
      type: "message.delivered",
      data: {
        resource: { id, direction: "outgoing", text: "Sample Reply", createdAt: OUT_AT, to: [PHONE] },
        context: { userId, recipientIdentifiers: [PHONE] },
      },
    });
    await recordDeliveredQuoReply(db, event("USstaff01", "ACdeliver"), { e164: "+18885550100" });
    await recordDeliveredQuoReply(db, event("USstaff01", "ACdeliver"), { e164: "+18885550100" });
    await recordDeliveredQuoReply(db, event("SYUsona1", "ACsona"), { e164: "+18885550100" });
    expect(db.state.messages.filter((m: any) => m.kind === "quo_reply")).toHaveLength(1);
    expect(db.state.outbound_messages.some((m: any) => m.kind === "quo_reply")).toBe(false);
  });
});
