/**
 * "ID Card Pending": the insurer issued an initial insurance ID card, and a
 * corrected or updated card is still coming (for example the start date was
 * moved after the first card went out).
 *
 * The first card still goes on the renter's file and counts as their card
 * (isIssuedRenterInsuranceCard), so "Waiting On Insurance Card" clears. This
 * flag only tells the team a newer card is on the way. It never verifies
 * insurance, never messages anyone, and is staff only (never shown to a
 * renter or an owner, and it never names the insurer or broker).
 *
 * The audit log is the record (no column, no migration): the newest
 * insurance.card_update_pending / insurance.card_update_pending_cleared row for
 * the application decides. It clears itself when a newer card is filed: a
 * current Insurance Card created after the card that was on file when the flag
 * was set ends it. Staff can also clear it by hand.
 */
import { isIssuedRenterInsuranceCard, isPendingReservationStatus } from "@/lib/pending-reservation";
import { isOnHoldStatus } from "@/lib/rental-hold";

export const CARD_PENDING_SET_ACTION = "insurance.card_update_pending";
export const CARD_PENDING_CLEARED_ACTION = "insurance.card_update_pending_cleared";
export const CARD_PENDING_ACTIONS = [CARD_PENDING_SET_ACTION, CARD_PENDING_CLEARED_ACTION] as const;

/** The chip staff see. */
export const CARD_PENDING_LABEL = "ID Card Pending";
/** Chip tooltip and checkbox label. */
export const CARD_PENDING_TITLE = "ID Card Pending";
/** Toast after staff clear the flag. */
export const CARD_PENDING_CLEARED_LABEL = "ID Card Pending Cleared";

/** Next tag in the process: a confirmed reservation waiting for pickup. */
export const PICKUP_PENDING_LABEL = "Pickup Pending";

export type ReservedStageTag = "id_card_pending" | "pickup_pending" | null;

/**
 * The one process tag for a Reserved row (staff only). A confirmed
 * reservation (status reserved) shows ID Card Pending while a corrected card
 * is coming, then Pickup Pending until the rental goes active. Pending
 * Reservation and On Hold keep their own displays; they still show ID Card
 * Pending when the flag is set, and never Pickup Pending.
 */
export function reservedStageTag(row: { status: string | null | undefined; cardPending: boolean }): ReservedStageTag {
  const status = String(row.status ?? "").trim().toLowerCase();
  if (row.cardPending) return status === "active" ? null : "id_card_pending";
  if (isPendingReservationStatus(status) || isOnHoldStatus(status)) return null;
  return status === "reserved" ? "pickup_pending" : null;
}
export const CARD_PENDING_NOTE_MAX = 120;

export type CardPending = {
  note: string | null;
  /** When it was marked, and by whom. */
  at: string | null;
  byEmail: string | null;
};

export type CardPendingAuditRow = {
  action: string;
  entity_id?: string | null;
  actor_email?: string | null;
  created_at?: string | null;
  metadata?: unknown;
};

export type CardPendingDoc = {
  category?: string | null;
  label?: string | null;
  is_current?: boolean | null;
  review_status?: string | null;
  created_at?: string | null;
};

export function checkCardPendingNote(note: unknown): { ok: true; note: string | null } | { ok: false; error: string } {
  const text = String(note ?? "").trim().replace(/\s+/g, " ");
  if (text.length > CARD_PENDING_NOTE_MAX) return { ok: false, error: `Keep The Note Under ${CARD_PENDING_NOTE_MAX} Characters.` };
  return { ok: true, note: text || null };
}

const ms = (v: string | null | undefined) => {
  const t = Date.parse(String(v ?? ""));
  return Number.isNaN(t) ? null : t;
};

/** Newest filed time among the current, issued Insurance Cards (not the application copy). */
export function latestIssuedCardAt(docs: readonly CardPendingDoc[]): string | null {
  let best: { t: number; raw: string } | null = null;
  for (const d of docs) {
    if (!isIssuedRenterInsuranceCard(d)) continue;
    const t = ms(d.created_at);
    if (t == null) continue;
    if (!best || t > best.t) best = { t, raw: String(d.created_at) };
  }
  return best?.raw ?? null;
}

/**
 * The flag in force for one application, or null. The newest set/cleared row
 * wins. A set flag is over when no issued card is on file, or when a card was
 * filed after the one that was on file when it was set.
 */
export function currentCardPending(rows: readonly CardPendingAuditRow[], docs: readonly CardPendingDoc[]): CardPending | null {
  const newest = rows
    .filter((r) => (CARD_PENDING_ACTIONS as readonly string[]).includes(r.action))
    .slice()
    .sort((a, b) => {
      const d = (ms(b.created_at) ?? 0) - (ms(a.created_at) ?? 0);
      // Same instant: a clear wins, so a flag never outlives a hand clear.
      return d !== 0 ? d : Number(b.action === CARD_PENDING_CLEARED_ACTION) - Number(a.action === CARD_PENDING_CLEARED_ACTION);
    })[0];
  if (!newest || newest.action !== CARD_PENDING_SET_ACTION) return null;
  const latest = latestIssuedCardAt(docs);
  if (!latest) return null;
  const meta = (newest.metadata && typeof newest.metadata === "object" ? newest.metadata : {}) as Record<string, unknown>;
  const baseline = ms(typeof meta["card_as_of"] === "string" ? (meta["card_as_of"] as string) : null) ?? ms(newest.created_at);
  const latestMs = ms(latest);
  if (baseline != null && latestMs != null && latestMs > baseline) return null;
  const note = typeof meta["note"] === "string" && meta["note"].trim() ? (meta["note"] as string).trim() : null;
  return { note, at: newest.created_at ?? null, byEmail: newest.actor_email ?? null };
}
