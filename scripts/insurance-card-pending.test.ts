// ID Card Pending: the first insurance card stays on file and counts; staff see an
// "ID Card Pending" chip until a newer card is filed or staff clear it. Then a
// confirmed reservation shows "Pickup Pending" until the rental goes active.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CARD_PENDING_CLEARED_ACTION,
  CARD_PENDING_CLEARED_LABEL,
  CARD_PENDING_LABEL,
  CARD_PENDING_TITLE,
  PICKUP_PENDING_LABEL,
  reservedStageTag,
  CARD_PENDING_SET_ACTION,
  checkCardPendingNote,
  currentCardPending,
  latestIssuedCardAt,
} from "@/lib/insurance-card-pending";
import { clearCardPending, loadCardPending, loadCardPendings, markCardPending } from "@/lib/insurance-card-pending.server";
import { WAITING_ON_INSURANCE_CARD, isIssuedRenterInsuranceCard } from "@/lib/pending-reservation";

const APP = "11111111-1111-4111-8111-111111111111";
const actor = { userId: "u1", email: "staff@example.test", role: "team" };
const card = (created_at: string, extra: Record<string, unknown> = {}) => ({ driver_id: APP, category: "insurance", label: "Insurance ID Card", is_current: true, review_status: "uploaded", created_at, ...extra });

/** Tiny fake of the two tables this feature reads and the audit insert. */
function fakeDb(docs: any[], audit: any[] = []) {
  const state = { docs, audit, inserts: [] as any[] };
  const builder = (table: string) => {
    const q: any = { table, filters: [] as any[] };
    q.select = () => q;
    q.eq = (k: string, v: unknown) => (q.filters.push((r: any) => r[k] === v), q);
    q.in = (k: string, v: unknown[]) => (q.filters.push((r: any) => v.includes(r[k])), q);
    q.limit = () => q;
    q.maybeSingle = async () => ({ data: table === "applications" ? { id: APP, full_name: "Test Renter" } : null, error: null });
    q.insert = async (row: any) => { state.inserts.push({ table, row }); if (table === "audit_log") state.audit.push({ ...row, created_at: new Date().toISOString() }); return { error: null }; };
    q.then = (res: any, rej: any) => {
      const rows = (table === "documents" ? state.docs : state.audit).filter((r) => q.filters.every((f: any) => f(r)));
      return Promise.resolve({ data: rows, error: null }).then(res, rej);
    };
    return q;
  };
  return { from: builder, state } as any;
}

describe("ID Card Pending rules", () => {
  test("the label is the wording Dolmar asked for, and the note is trimmed and capped", () => {
    // Dolmar asked for exactly "ID Card Pending" (Dec 13 2026), so this label is three words.
    expect(CARD_PENDING_LABEL).toBe("ID Card Pending");
    expect(CARD_PENDING_TITLE).toBe("ID Card Pending");
    expect(CARD_PENDING_CLEARED_LABEL).toBe("ID Card Pending Cleared");
    expect(PICKUP_PENDING_LABEL).toBe("Pickup Pending");
    // no old wording left on any staff label
    for (const l of [CARD_PENDING_LABEL, CARD_PENDING_TITLE, CARD_PENDING_CLEARED_LABEL]) expect(l).not.toMatch(/^Card Pending|Updated Card/);
    expect(checkCardPendingNote("  Dec 15  start   date ")).toEqual({ ok: true, note: "Dec 15 start date" });
    expect(checkCardPendingNote("   ")).toEqual({ ok: true, note: null });
    expect(checkCardPendingNote("x".repeat(121)).ok).toBe(false);
  });

  test("the first card counts as the renter's card, so the Waiting label has no reason to show", () => {
    expect(isIssuedRenterInsuranceCard(card("2026-12-11T14:50:00Z"))).toBe(true);
    expect(WAITING_ON_INSURANCE_CARD).toBe("Waiting On Insurance Card");
    expect(latestIssuedCardAt([card("2026-12-11T14:50:00Z")])).toBe("2026-12-11T14:50:00Z");
    // the application-wizard copy is not an issued card
    expect(latestIssuedCardAt([card("2026-12-11T14:50:00Z", { label: "Insurance (from application)" })])).toBeNull();
  });

  const set = (at: string, cardAsOf: string, note = "Start date moved to Dec 15") => ({ action: CARD_PENDING_SET_ACTION, entity_id: APP, actor_email: "staff@example.test", created_at: at, metadata: { note, card_as_of: cardAsOf } });
  const cleared = (at: string) => ({ action: CARD_PENDING_CLEARED_ACTION, entity_id: APP, created_at: at, metadata: {} });

  test("a flag shows while the same card is the newest one on file", () => {
    const p = currentCardPending([set("2026-12-13T15:00:00Z", "2026-12-11T14:50:00Z")], [card("2026-12-11T14:50:00Z")]);
    expect(p?.note).toBe("Start date moved to Dec 15");
    expect(p?.byEmail).toBe("staff@example.test");
  });

  test("a newer card clears it on its own, a hand clear ends it, and a later mark brings it back", () => {
    const docs = [card("2026-12-11T14:50:00Z", { is_current: false }), card("2026-12-15T13:00:00Z")];
    expect(currentCardPending([set("2026-12-13T15:00:00Z", "2026-12-11T14:50:00Z")], docs)).toBeNull();
    expect(currentCardPending([set("2026-12-13T15:00:00Z", "2026-12-11T14:50:00Z"), cleared("2026-12-13T16:00:00Z")], [card("2026-12-11T14:50:00Z")])).toBeNull();
    const again = [set("2026-12-13T15:00:00Z", "2026-12-11T14:50:00Z"), cleared("2026-12-13T16:00:00Z"), set("2026-12-13T17:00:00Z", "2026-12-11T14:50:00Z", "")];
    expect(currentCardPending(again, [card("2026-12-11T14:50:00Z")])?.note).toBeNull();
  });

  test("a rejected or application-only card never keeps or starts a flag", () => {
    expect(currentCardPending([set("2026-12-13T15:00:00Z", "2026-12-11T14:50:00Z")], [])).toBeNull();
    expect(currentCardPending([set("2026-12-13T15:00:00Z", "2026-12-11T14:50:00Z")], [card("2026-12-11T14:50:00Z", { review_status: "rejected" })])).toBeNull();
  });
});

describe("Reserved process tag", () => {
  test("confirmed reservation: ID Card Pending while a card is coming, then Pickup Pending", () => {
    expect(reservedStageTag({ status: "reserved", cardPending: true })).toBe("id_card_pending");
    expect(reservedStageTag({ status: "reserved", cardPending: false })).toBe("pickup_pending");
    expect(reservedStageTag({ status: " Reserved ", cardPending: false })).toBe("pickup_pending");
  });
  test("Pending Reservation and On Hold never show Pickup Pending, but keep ID Card Pending", () => {
    expect(reservedStageTag({ status: "pending_reservation", cardPending: false })).toBeNull();
    expect(reservedStageTag({ status: "on_hold", cardPending: false })).toBeNull();
    expect(reservedStageTag({ status: "pending_reservation", cardPending: true })).toBe("id_card_pending");
    expect(reservedStageTag({ status: "on_hold", cardPending: true })).toBe("id_card_pending");
  });
  test("picked up (active) or anything else shows no process tag", () => {
    expect(reservedStageTag({ status: "active", cardPending: false })).toBeNull();
    expect(reservedStageTag({ status: "active", cardPending: true })).toBeNull();
    expect(reservedStageTag({ status: "ended", cardPending: false })).toBeNull();
    expect(reservedStageTag({ status: null, cardPending: false })).toBeNull();
  });
});

describe("ID Card Pending server", () => {
  test("marking needs a card on file", async () => {
    const db = fakeDb([]);
    await expect(markCardPending(db, actor, { applicationId: APP, note: "x" })).rejects.toThrow("Upload The Card First.");
    expect(db.state.inserts.length).toBe(0);
  });

  test("mark, read, clear: writes audit rows only", async () => {
    const db = fakeDb([card("2026-12-11T14:50:00Z")]);
    const saved = await markCardPending(db, actor, { applicationId: APP, note: "Corrected Dec 15 card coming" });
    expect(saved.note).toBe("Corrected Dec 15 card coming");
    expect(db.state.inserts.map((i: any) => i.table)).toEqual(["audit_log"]);
    const read = await loadCardPending(db, APP);
    expect(read.hasCard).toBe(true);
    expect(read.pending?.note).toBe("Corrected Dec 15 card coming");
    await clearCardPending(db, actor, { applicationId: APP });
    expect((await loadCardPendings(db, [APP])).size).toBe(0);
    expect(db.state.inserts.every((i: any) => i.table === "audit_log")).toBe(true);
  });

  test("filing a newer card clears the flag with no extra write", async () => {
    const db = fakeDb([card("2026-12-11T14:50:00Z")]);
    await markCardPending(db, actor, { applicationId: APP });
    expect((await loadCardPendings(db, [APP])).has(APP)).toBe(true);
    db.state.docs.push(card(new Date(Date.now() + 60_000).toISOString()));
    expect((await loadCardPendings(db, [APP])).has(APP)).toBe(false);
  });

  test("a failed read shows no chip instead of failing the list", async () => {
    const broken = { from: () => { throw new Error("down"); } } as any;
    expect((await loadCardPendings(broken, [APP])).size).toBe(0);
  });
});

describe("ID Card Pending screens (source checks)", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const ui = read("src/components/admin/InsuranceCardPending.tsx");
  test("chip is on Reserved rows, Active rows, the profile and the booking header", () => {
    expect(read("src/components/admin/ReservationsPanel.tsx")).toContain("<ReservedStageChip");
    expect(read("src/components/admin/ActiveRentalsPanel.tsx")).toContain("<CardPendingChip");
    expect(read("src/components/admin/DriversPanel.tsx")).toContain("<CardPendingBadge");
    expect(read("src/components/admin/DriversPanel.tsx")).toContain("<InsuranceCardPendingCard");
    expect(read("src/components/admin/BookingDetails.tsx")).toContain("<CardPendingBadge");
    expect(read("src/components/admin/BookingDetails.tsx")).toContain("<ReservedStageBadge");
    expect(ui).toContain('data-testid="pickup-pending-chip"');
    expect(ui).not.toContain('"Card Pending Cleared"');
  });
  test("Reserved row drops Waiting On Insurance Card when a card is on file", () => {
    expect(read("src/components/admin/ReservationsPanel.tsx")).toContain("row.cardPending ? null : WAITING_ON_INSURANCE_CARD");
  });
  test("staff only: no renter or owner surface reads it, and no insurer is named", () => {
    for (const f of ["src/lib/renter-portal.ts", "src/lib/renter-portal.functions.ts"]) {
      try { expect(read(f)).not.toContain("card-pending"); } catch (e) { if ((e as any)?.code !== "ENOENT") throw e; }
    }
    expect(read("src/lib/insurance-card-pending.functions.ts")).toContain("requireStaff");
    expect(ui).not.toMatch(/Allcom|Roamly|Progressive|broker/i);
    expect(ui).not.toContain("<select");
    expect(ui).not.toContain("\u2014");
  });
  test("no migration: the flag lives in the audit log", () => {
    expect(read("src/lib/insurance-card-pending.ts")).toContain("audit log is the record");
  });
});
