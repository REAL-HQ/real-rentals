/**
 * Server side of Card Pending (see insurance-card-pending.ts). Kept free of
 * createServerFn so tests drive it with a fake database. Audit rows only.
 */
import {
  CARD_PENDING_ACTIONS,
  CARD_PENDING_CLEARED_ACTION,
  CARD_PENDING_SET_ACTION,
  checkCardPendingNote,
  currentCardPending,
  latestIssuedCardAt,
  type CardPending,
  type CardPendingAuditRow,
  type CardPendingDoc,
} from "@/lib/insurance-card-pending";

type Admin = any;
export type CardPendingActor = { userId: string; email: string | null; role: string };

async function loadCards(admin: Admin, ids: readonly string[]): Promise<Map<string, CardPendingDoc[]> | null> {
  const res = await admin
    .from("documents")
    .select("driver_id,category,label,is_current,review_status,created_at")
    .in("driver_id", [...ids])
    .eq("category", "insurance")
    .limit(500);
  if (res?.error) return null;
  const out = new Map<string, CardPendingDoc[]>();
  for (const d of (res?.data ?? []) as (CardPendingDoc & { driver_id: string })[]) {
    out.set(d.driver_id, [...(out.get(d.driver_id) ?? []), d]);
  }
  return out;
}

/**
 * The Card Pending flag in force per application. A failed read returns no
 * flags: the tag is a hint for staff, never a gate.
 */
export async function loadCardPendings(admin: Admin, applicationIds: readonly string[]): Promise<Map<string, CardPending>> {
  const out = new Map<string, CardPending>();
  const ids = [...new Set(applicationIds.filter(Boolean))];
  if (!ids.length) return out;
  try {
    const res = await admin
      .from("audit_log")
      .select("action,entity_id,actor_email,created_at,metadata")
      .eq("entity_type", "application")
      .in("entity_id", ids)
      .in("action", [...CARD_PENDING_ACTIONS]);
    if (res?.error) return out;
    const byApp = new Map<string, CardPendingAuditRow[]>();
    for (const row of (res?.data ?? []) as CardPendingAuditRow[]) {
      const key = String(row.entity_id ?? "");
      if (key) byApp.set(key, [...(byApp.get(key) ?? []), row]);
    }
    if (!byApp.size) return out;
    const cards = await loadCards(admin, [...byApp.keys()]);
    if (!cards) return out;
    for (const [id, rows] of byApp) {
      const pending = currentCardPending(rows, cards.get(id) ?? []);
      if (pending) out.set(id, pending);
    }
  } catch (err) {
    console.error("[insurance-card-pending] read failed", String((err as Error)?.message ?? err));
  }
  return out;
}

/** The flag plus whether an issued card is on file (the control needs both). */
export async function loadCardPending(admin: Admin, applicationId: string): Promise<{ pending: CardPending | null; hasCard: boolean }> {
  const pending = (await loadCardPendings(admin, [applicationId])).get(applicationId) ?? null;
  let hasCard = false;
  try {
    const cards = await loadCards(admin, [applicationId]);
    hasCard = !!latestIssuedCardAt(cards?.get(applicationId) ?? []);
  } catch {
    hasCard = false;
  }
  return { pending, hasCard };
}

/**
 * Mark "Updated Card Pending". Needs an issued card already on file: the card
 * stays the renter's card, this only tells the team a newer one is coming.
 * Writes one audit row and nothing else. Throws when it is not saved.
 */
export async function markCardPending(admin: Admin, actor: CardPendingActor, input: { applicationId: string; note?: unknown }): Promise<CardPending> {
  const note = checkCardPendingNote(input.note);
  if (!note.ok) throw new Error(note.error);
  const app = await admin.from("applications").select("id,full_name").eq("id", input.applicationId).maybeSingle();
  if (app?.error || !app?.data) throw new Error("Renter Not Found.");
  const cards = await loadCards(admin, [input.applicationId]);
  const cardAsOf = latestIssuedCardAt(cards?.get(input.applicationId) ?? []);
  if (!cardAsOf) throw new Error("Upload The Card First.");
  const ins = await admin.from("audit_log").insert({
    actor_user_id: actor.userId,
    actor_email: actor.email,
    actor_role: actor.role,
    action: CARD_PENDING_SET_ACTION,
    entity_type: "application",
    entity_id: input.applicationId,
    summary: `Updated insurance card pending for ${String(app.data.full_name ?? "this renter")}`.slice(0, 300),
    metadata: { application_id: input.applicationId, note: note.note, card_as_of: cardAsOf },
  });
  if (ins?.error) throw new Error("Could Not Save. Nothing Was Changed.");
  return { note: note.note, at: new Date().toISOString(), byEmail: actor.email };
}

/** Clear by hand. The earlier row stays in the audit log. */
export async function clearCardPending(admin: Admin, actor: CardPendingActor, input: { applicationId: string }): Promise<void> {
  const ins = await admin.from("audit_log").insert({
    actor_user_id: actor.userId,
    actor_email: actor.email,
    actor_role: actor.role,
    action: CARD_PENDING_CLEARED_ACTION,
    entity_type: "application",
    entity_id: input.applicationId,
    summary: "Updated insurance card pending cleared",
    metadata: { application_id: input.applicationId, cleared_by: "staff" },
  });
  if (ins?.error) throw new Error("Could Not Clear. Nothing Was Changed.");
}
