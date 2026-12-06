import { describe, expect, test } from "bun:test";
import {
  alertIsUnseen,
  conversationHasUnread,
  conversationUnreadCount,
  countsAsQuoStaffReply,
  shellUnread,
  staffReplyAfter,
  sumUnread,
  type QuoReplyCandidate,
  type UnreadRow,
} from "../src/lib/message-unread";

const at = (h: number) => `2026-12-01T${String(h).padStart(2, "0")}:00:00.000Z`;
const inbound = (h: number, read = false): UnreadRow => ({ direction: "inbound", createdAt: at(h), read });
const outbound = (h: number, deliveryState: string | null = "sent"): UnreadRow => ({
  direction: "outbound",
  createdAt: at(h),
  read: true,
  deliveryState,
});

describe("conversation unread", () => {
  test("an inbound nobody has opened or answered stays unread", () => {
    expect(conversationUnreadCount([inbound(9)])).toBe(1);
    expect(conversationHasUnread(1)).toBe(true);
    expect(conversationHasUnread(0)).toBe(false);
  });

  test("opening it here clears it", () => {
    expect(conversationUnreadCount([inbound(9, true)])).toBe(0);
  });

  test("a later outbound reply clears every inbound before it", () => {
    expect(conversationUnreadCount([inbound(9), outbound(10)])).toBe(0);
    expect(conversationUnreadCount([inbound(9), outbound(10), inbound(11)])).toBe(1);
    expect(conversationUnreadCount([inbound(9), inbound(10)], [{ at: at(12) }])).toBe(0);
    expect(conversationUnreadCount([inbound(11)], [{ at: at(10) }])).toBe(1);
  });

  test("a failed or skipped send is not a reply", () => {
    expect(conversationUnreadCount([inbound(9), outbound(10, "failed")])).toBe(1);
    expect(conversationUnreadCount([inbound(9), outbound(10, "skipped")])).toBe(1);
    expect(conversationUnreadCount([inbound(9), outbound(10, "bounced")])).toBe(1);
    expect(conversationUnreadCount([inbound(9), outbound(10, null)])).toBe(0);
  });

  test("an internal note does not clear an inbound", () => {
    const note: UnreadRow = { direction: "internal", createdAt: at(12), read: true };
    expect(conversationUnreadCount([inbound(9), note])).toBe(1);
  });

  test("a Quo read time clears inbounds at or before it", () => {
    expect(conversationUnreadCount([inbound(9)], [], at(9))).toBe(0);
    expect(conversationUnreadCount([inbound(9)], [], at(8))).toBe(1);
    expect(conversationUnreadCount([inbound(9), inbound(11)], [], at(9))).toBe(1);
  });

  test("a reply after a Quo read time still clears a newer inbound", () => {
    expect(conversationUnreadCount([inbound(9), inbound(11)], [{ at: at(12) }], at(9))).toBe(0);
  });

  test("rows with no time are ignored", () => {
    expect(conversationUnreadCount([{ direction: "inbound", createdAt: "nope", read: false }])).toBe(0);
    expect(conversationUnreadCount([inbound(9)], [{ at: "nope" }])).toBe(1);
  });
});

describe("badge, dots, and bell share one count", () => {
  test("the messages badge, the dot, and the bell drop together when a reply lands", () => {
    const open = conversationUnreadCount([inbound(9)]);
    const answered = conversationUnreadCount([inbound(9), outbound(10)]);
    const before = shellUnread({ messageUnread: sumUnread([open, answered]), alerts: [], seenAt: 0 });
    expect(open).toBe(1);
    expect(answered).toBe(0);
    expect(conversationHasUnread(open)).toBe(true);
    expect(conversationHasUnread(answered)).toBe(false);
    expect(before).toEqual({ messages: 1, bell: 1 });

    const after = shellUnread({
      messageUnread: sumUnread([
        conversationUnreadCount([inbound(9), outbound(10)]),
        answered,
      ]),
      alerts: [],
      seenAt: 0,
    });
    expect(after).toEqual({ messages: 0, bell: 0 });
  });

  test("other alerts add to the bell and a seen alert does not", () => {
    const seenAt = Date.parse(at(15));
    expect(alertIsUnseen(at(16), seenAt)).toBe(true);
    expect(alertIsUnseen(at(15), seenAt)).toBe(false);
    expect(shellUnread({
      messageUnread: 2,
      alerts: [{ createdAt: at(16) }, { createdAt: at(14) }],
      seenAt,
    })).toEqual({ messages: 2, bell: 3 });
  });

  test("a negative or blank message count does not light either badge", () => {
    expect(sumUnread([0, -1, Number.NaN])).toBe(0);
    expect(shellUnread({ messageUnread: Number.NaN, alerts: [], seenAt: 0 })).toEqual({ messages: 0, bell: 0 });
  });
});

describe("Quo staff reply", () => {
  const reply = (over: Partial<QuoReplyCandidate> = {}): QuoReplyCandidate => ({
    id: "ACsample",
    at: at(11),
    userId: "USstaff01",
    body: "Sample Reply",
    direction: "outgoing",
    ...over,
  });

  test("a Quo user reply counts; bots, system actors, and our own log do not", () => {
    expect(countsAsQuoStaffReply(reply())).toBe(true);
    expect(countsAsQuoStaffReply(reply({ userId: "SYUsona1" }))).toBe(false);
    expect(countsAsQuoStaffReply(reply({ userId: null }))).toBe(false);
    expect(countsAsQuoStaffReply(reply({ userId: "USbotuser" }))).toBe(true);
    expect(countsAsQuoStaffReply({ ...reply({ userId: "USbotuser" }), botUserIds: ["USbotuser"] })).toBe(false);
    expect(countsAsQuoStaffReply(reply({ ownLogMatched: true }))).toBe(false);
    expect(countsAsQuoStaffReply(reply({ direction: "incoming" }))).toBe(false);
    expect(countsAsQuoStaffReply(reply({ body: "Sample. Reply STOP to opt out." }))).toBe(false);
  });

  test("the latest staff reply after the inbound wins", () => {
    const hit = staffReplyAfter(
      [reply({ id: "ACearly", at: at(8) }), reply({ id: "AClate", at: at(12) }), reply({ id: "ACbot", at: at(13), userId: "USbotuser" })],
      at(10),
      ["USbotuser"],
    );
    expect(hit?.id).toBe("AClate");
    expect(staffReplyAfter([reply({ at: at(9) })], at(10))).toBeNull();
  });
});
