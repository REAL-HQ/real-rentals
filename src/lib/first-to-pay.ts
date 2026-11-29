/**
 * First To Pay (Dolmar, Nov 29 2026, t842u): staff and FLEET may send
 * agreements to several applicants for the same car without voiding anyone.
 * Whoever pays the Reservation Fee first gets the car. Then, and only then,
 * the other agreement holders on that car are marked Car Taken and (when the
 * Automations switch is on) get one text.
 *
 * Client-safe: rules, labels and the exact text. No I/O. The server half is
 * first-to-pay.server.ts. See docs/first-to-pay.md.
 */

/** Back Office > Automations switch for the Car Taken text. Default Off. */
export const CAR_TAKEN_AUTOMATION_KEY = "car_taken_notice";
/** outbound_messages kind for the text (a bot outreach kind: staff text pause holds it). */
export const CAR_TAKEN_SMS_KIND = "car_taken_notice";
/** Queue table (migration 20261129220000_first_to_pay_reservations.sql). */
export const CAR_TAKEN_JOBS_TABLE = "car_taken_notice_jobs";

/** Rentals that hold a car. One per car (rentals_one_holding_per_vehicle_idx). */
export const HOLDING_RENTAL_STATUSES = ["pending_reservation", "reserved", "on_hold", "active"] as const;

/** Agreement statuses that still count as "out" for a car. */
export const OPEN_AGREEMENT_STATUSES = ["sent", "viewed", "signed"] as const;

/** Only agreements sent in the last 30 days are part of a same-car race. */
export const SAME_CAR_WINDOW_DAYS = 30;

export type CarTakenMark = {
  at: string;
  vehicle_id: string;
  winner_rental_id: string | null;
  winner_application_id: string | null;
};

type AgreementLike = {
  id?: string | null;
  status?: string | null;
  application_id?: string | null;
  vehicle_id?: string | null;
  rental_id?: string | null;
  created_at?: string | null;
  sent_at?: string | null;
  metadata?: unknown;
};

function meta(a: AgreementLike): Record<string, unknown> {
  const m = a?.metadata;
  return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
}

/** The Car Taken mark on an agreement, or null. */
export function carTakenMark(a: AgreementLike | null | undefined): CarTakenMark | null {
  if (!a) return null;
  const m = meta(a).car_taken;
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (!r.at || !r.vehicle_id) return null;
  return {
    at: String(r.at),
    vehicle_id: String(r.vehicle_id),
    winner_rental_id: r.winner_rental_id ? String(r.winner_rental_id) : null,
    winner_application_id: r.winner_application_id ? String(r.winner_application_id) : null,
  };
}

export function isCarTaken(a: AgreementLike | null | undefined): boolean {
  return carTakenMark(a) !== null;
}

export function isAmendment(a: AgreementLike): boolean {
  return Boolean(meta(a).amendment);
}

/**
 * True when this agreement is still in the race for its car: an original
 * agreement (not an amendment), sent, viewed or signed, not yet turned into a
 * rental, not marked Car Taken, and sent inside the 30-day window.
 */
export function inSameCarRace(a: AgreementLike, now: Date = new Date()): boolean {
  const status = String(a.status ?? "").toLowerCase();
  if (!(OPEN_AGREEMENT_STATUSES as readonly string[]).includes(status)) return false;
  if (!a.vehicle_id || !a.application_id) return false;
  if (a.rental_id) return false;
  if (isAmendment(a) || isCarTaken(a)) return false;
  const when = Date.parse(String(a.sent_at ?? a.created_at ?? ""));
  if (!Number.isFinite(when)) return false;
  return now.getTime() - when <= SAME_CAR_WINDOW_DAYS * 86_400_000;
}

/**
 * The text each other agreement holder gets. Plain wording, no dashes, says
 * Reservation Fee (never deposit), never names an insurer, broker or tracking
 * provider, no plates and no other renter's details.
 *
 * otherCars = Available cars with a listed rate and no hold, not counting the
 * car that was just taken. 0 uses the variant without the other-car line.
 */
export function carTakenSms(otherCars: number): string {
  const n = Number.isFinite(otherCars) && otherCars > 0 ? Math.floor(otherCars) : 0;
  // Plain characters only: an emoji would switch the text to a smaller segment size.
  const head = "Real Rentals: Uh oh! Another driver beat you to it and paid the Reservation Fee first, so the car in your agreement is now reserved.";
  const tail = "Once the Reservation Fee is paid, we set up insurance in your name and schedule your pickup. Reply STOP to opt out.";
  if (n === 0) {
    return `${head} We don't have another car open right now. If you still want to move forward, just reply to this text and we'll send you an updated agreement as soon as a car opens up. Be ready to move fast next time! ${tail}`;
  }
  const have = n === 1 ? "But don't worry, we have another car available for you!" : `But don't worry, we have ${n} other cars available for you!`;
  const which = n === 1 ? "it" : "one of them";
  // No reply keyword such as YES: carriers treat YES as an opt-in keyword.
  return `${head} ${have} If you still want to move forward and reserve ${which}, just reply to this text and we'll send you an updated agreement. Don't let this one get away! ${tail}`;
}

/** Sample texts for the Automations card (both variants). */
export const CAR_TAKEN_SMS_PREVIEWS: { label: string; body: string }[] = [
  { label: "Other Cars", body: carTakenSms(1) },
  { label: "No Cars", body: carTakenSms(0) },
];

/** "Dec 24, 2026" in Eastern time. */
export function shortDate(value: string | null | undefined): string {
  const t = Date.parse(String(value ?? ""));
  if (!Number.isFinite(t)) return "";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }).format(new Date(t));
}

export type SameCarState = "Won" | "Car Taken" | "Signed" | "Sent" | "Viewed";

export type SameCarRow = {
  agreementId: string;
  applicationId: string;
  name: string;
  sentAt: string | null;
  sentLabel: string;
  state: SameCarState;
};

export type SameCarSummary = {
  rows: SameCarRow[];
  /** Agreements out on this car (all rows). */
  count: number;
  winnerApplicationId: string | null;
  /** Show the panel only when more than one agreement went out, or someone won over others. */
  show: boolean;
};

/**
 * Staff view for one car: every agreement that went out on it in the window,
 * who won (the application holding the car) and who is Car Taken.
 */
export function summarizeSameCar(input: {
  agreements: AgreementLike[];
  names: Record<string, string | null | undefined>;
  winnerApplicationId: string | null;
  now?: Date;
}): SameCarSummary {
  const now = input.now ?? new Date();
  const rows: SameCarRow[] = [];
  const seen = new Set<string>();
  const sorted = [...input.agreements].sort((a, b) => String(a.sent_at ?? a.created_at ?? "").localeCompare(String(b.sent_at ?? b.created_at ?? "")));
  for (const a of sorted) {
    if (!a.id || !a.application_id) continue;
    if (isAmendment(a)) continue;
    const status = String(a.status ?? "").toLowerCase();
    if (!(OPEN_AGREEMENT_STATUSES as readonly string[]).includes(status)) continue;
    const when = Date.parse(String(a.sent_at ?? a.created_at ?? ""));
    const won = input.winnerApplicationId !== null && a.application_id === input.winnerApplicationId;
    if (!won && (!Number.isFinite(when) || now.getTime() - when > SAME_CAR_WINDOW_DAYS * 86_400_000)) continue;
    if (!won && a.rental_id) continue;
    if (seen.has(String(a.id))) continue;
    seen.add(String(a.id));
    const state: SameCarState = won ? "Won" : isCarTaken(a) ? "Car Taken" : status === "signed" ? "Signed" : status === "viewed" ? "Viewed" : "Sent";
    const sentAt = (a.sent_at ?? a.created_at ?? null) as string | null;
    rows.push({
      agreementId: String(a.id),
      applicationId: String(a.application_id),
      name: String(input.names[String(a.application_id)] ?? "").trim() || "Applicant",
      sentAt,
      sentLabel: shortDate(sentAt),
      state,
    });
  }
  const others = rows.filter((r) => r.state !== "Won").length;
  return {
    rows,
    count: rows.length,
    winnerApplicationId: input.winnerApplicationId,
    show: rows.length > 1 || (input.winnerApplicationId !== null && others > 0),
  };
}

/** Staff copy for a Reservation Fee paid after the car went to someone else. */
export function paidAfterCarTakenNotice(name: string, amount: number): { title: string; body: string } {
  return {
    title: "Reservation Fee Paid After Car Taken",
    body: `${name} paid $${Number(amount).toFixed(2)} after the car was rented by someone else. The fee was kept and nothing was refunded. Offer another car with an updated agreement, or refund it (no car for them is an approved refund reason).`,
  };
}

/** Message shown on the signing page and returned to staff/FLEET for a Car Taken agreement. */
export const CAR_TAKEN_SIGN_MESSAGE = "This car was rented by someone else. Text us and we can send you an updated agreement for another car.";
export const CAR_TAKEN_FEE_MESSAGE = "This Car Was Rented By Someone Else. Send An Updated Agreement For Another Car.";
export const OTHER_AGREEMENTS_OUT_MESSAGE = "Other Agreements Are Out On This Car. The First To Pay The Reservation Fee Gets It.";
