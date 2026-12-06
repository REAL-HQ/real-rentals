/**
 * Returning renters (Dolmar, Dec 6 2026, "New Rental").
 *
 * A past renter who left in good standing should not be approved again.
 * Staff press New Rental on the profile: the application goes back to
 * Approved (the original approval, who and when, is kept and recorded), the
 * old rental's car, contract dates, weekly rate and deposit are cleared, and a
 * secure Renewal link collects what a renter today must give us: home
 * address, a license front photo, the Insurance Authorization (exact current
 * text and version) and, optionally, text consent.
 *
 * Client-safe and pure. The server readers and writers live in
 * returning-renter.server.ts; the server functions in
 * returning-renter.functions.ts.
 *
 * The New Rental marker is an audit_log row (NEW_RENTAL_ACTION) on the
 * application. Everything the checklist and the per-rental agreement check
 * call "this rental" is what happened after the latest marker. No schema
 * change: applications has no renewal column and this does not add one.
 */

export const NEW_RENTAL_ACTION = "application.new_rental_started";
export const RENEWAL_COMPLETED_ACTION = "application.renewal_completed";
export const INSURANCE_CONSENT_SOURCE_RENEWAL = "website_renewal";
export const SMS_CONSENT_SOURCE_RENEWAL = "website_renewal";
export const RENEWAL_PATH = "/renew";

/** Application statuses a past renter may be reopened from. */
export const NEW_RENTAL_SOURCE_STATUSES = ["approved", "closed", "active", "complete"] as const;

/**
 * Old rental fields cleared on New Rental, so nothing carries over from the
 * last rental: car, contract dates, weekly rate, deposit, and the stale
 * pickup and return the applicant once typed.
 */
export const NEW_RENTAL_CLEARED_FIELDS = [
  "vehicle_id",
  "contract_start_date",
  "contract_end_date",
  "weekly_rent",
  "deposit_amount",
  "pickup_date",
  "pickup_time",
  "return_date",
  "return_time",
] as const;

export function newRentalClearPatch(): Record<(typeof NEW_RENTAL_CLEARED_FIELDS)[number], null> {
  return Object.fromEntries(NEW_RENTAL_CLEARED_FIELDS.map((k) => [k, null])) as Record<
    (typeof NEW_RENTAL_CLEARED_FIELDS)[number],
    null
  >;
}

export type NewRentalBlockerCode =
  | "no_past_rental"
  | "open_rental"
  | "blacklisted"
  | "dnc"
  | "balance_owed"
  | "status"
  | "in_progress";

export type NewRentalBlocker = { code: NewRentalBlockerCode; label: string; overridable: boolean };

/**
 * A Manager may override balance owed and the DNC List with a logged reason.
 * An open rental, the Blacklist (the database refuses approval anyway), a
 * status that was a deliberate decision (Declined, Suspended) and a New
 * Rental already in progress never can.
 */
const BLOCKER_LABELS: Record<NewRentalBlockerCode, string> = {
  no_past_rental: "No Past Rental",
  open_rental: "Rental Open",
  blacklisted: "Blacklisted",
  dnc: "On DNC List",
  balance_owed: "Balance Owed",
  status: "Status Locked",
  in_progress: "Already Started",
};
const OVERRIDABLE: ReadonlySet<NewRentalBlockerCode> = new Set(["dnc", "balance_owed"]);

export type NewRentalFacts = {
  applicationStatus: string | null | undefined;
  rentals: { id: string; status: string | null | undefined; created_at?: string | null }[];
  blacklisted: boolean;
  onDnc: boolean;
  /** Dollars still owed across the renter's rentals. */
  owed: number;
  /** created_at of the latest New Rental marker, or null. */
  newRentalStartedAt: string | null;
};

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Rental statuses that are over. Cancelled reservations count as closed too. */
export const CLOSED_RENTAL_STATUSES = ["closed", "cancelled", "canceled", "ended", "completed"] as const;
export function rentalIsClosed(status: unknown): boolean {
  return (CLOSED_RENTAL_STATUSES as readonly string[]).includes(lower(status));
}

/** A New Rental is in progress when a marker exists and no rental has started since it. */
export function newRentalInProgress(f: Pick<NewRentalFacts, "rentals" | "newRentalStartedAt">): boolean {
  if (!f.newRentalStartedAt) return false;
  const at = Date.parse(f.newRentalStartedAt);
  if (!Number.isFinite(at)) return false;
  return !f.rentals.some((r) => {
    const c = Date.parse(String(r.created_at ?? ""));
    return Number.isFinite(c) && c > at && rentalIsClosed(r.status);
  });
}

export type NewRentalEligibility = {
  /** Every rule passes: the button shows and works for a Manager. */
  eligible: boolean;
  /** Blockers exist but every one is overridable: a Manager sees the button with a reason box. */
  overridable: boolean;
  blockers: NewRentalBlocker[];
  inProgress: boolean;
};

/**
 * Visibility rules for New Rental. Shown only when the renter has at least one
 * past rental, every rental is closed, they are not blacklisted, not on the
 * DNC List, and owe $0.
 */
export function newRentalEligibility(f: NewRentalFacts): NewRentalEligibility {
  const blockers: NewRentalBlocker[] = [];
  const add = (code: NewRentalBlockerCode) =>
    blockers.push({ code, label: BLOCKER_LABELS[code], overridable: OVERRIDABLE.has(code) });
  const inProgress = newRentalInProgress(f);
  if (!f.rentals.length) add("no_past_rental");
  else if (f.rentals.some((r) => !rentalIsClosed(r.status))) add("open_rental");
  if (f.blacklisted) add("blacklisted");
  if (f.onDnc) add("dnc");
  if (Math.round(Number(f.owed || 0) * 100) > 0) add("balance_owed");
  if (!(NEW_RENTAL_SOURCE_STATUSES as readonly string[]).includes(lower(f.applicationStatus))) add("status");
  if (inProgress) add("in_progress");
  return {
    eligible: blockers.length === 0,
    overridable: blockers.length > 0 && blockers.every((b) => b.overridable),
    blockers,
    inProgress,
  };
}

export const NEW_RENTAL_OVERRIDE_MIN = 8;
export function overrideReasonProblem(reason: string | null | undefined): string | null {
  const r = String(reason ?? "").trim();
  if (r.length < NEW_RENTAL_OVERRIDE_MIN) return `Add A Reason (${NEW_RENTAL_OVERRIDE_MIN}+ Characters).`;
  if (r.length > 500) return "Keep The Reason Under 500 Characters.";
  return null;
}

// ---------------------------------------------------------------- agreements

export type AgreementScopeRow = {
  id?: string;
  rental_id?: string | null;
  created_at?: string | null;
  metadata?: { car_taken?: unknown } | null;
};

export type CurrentRentalScope = {
  /** Rentals that are over. An agreement tied to one belongs to a past rental. */
  closedRentalIds: ReadonlySet<string>;
  /** Latest New Rental marker. Agreements created before it belong to a past rental. */
  newRentalStartedAt: string | null;
};

/**
 * Does this agreement belong to the current (or new) rental? Car Taken
 * agreements never count (First To Pay). An agreement tied to a closed rental,
 * or created before the latest New Rental, is history, not "already out".
 */
export function agreementInCurrentRental(a: AgreementScopeRow, scope: CurrentRentalScope): boolean {
  if (a?.metadata?.car_taken) return false;
  if (a.rental_id && scope.closedRentalIds.has(a.rental_id)) return false;
  if (scope.newRentalStartedAt) {
    const start = Date.parse(scope.newRentalStartedAt);
    const created = Date.parse(String(a.created_at ?? ""));
    if (Number.isFinite(start) && Number.isFinite(created) && created < start) return false;
  }
  return true;
}

// ------------------------------------------------------------------ pickup

/**
 * Picked up for this rental? The documents gate (portal-pickup-gate.ts) says
 * any closed rental means "picked up", which is right for a first-time
 * renter but would lock a returning renter out of their Renewal link. Here
 * only an active application, an active rental, or a rental started after the
 * New Rental marker counts.
 */
export function pickedUpSinceNewRental(
  applicationStatus: unknown,
  rentals: { status: unknown; created_at?: string | null }[],
  newRentalStartedAt: string | null,
): boolean {
  if (lower(applicationStatus) === "active") return true;
  const start = newRentalStartedAt ? Date.parse(newRentalStartedAt) : NaN;
  return rentals.some((r) => {
    const s = lower(r.status);
    if (s === "active") return true;
    if (!Number.isFinite(start)) return false;
    const c = Date.parse(String(r.created_at ?? ""));
    return Number.isFinite(c) && c > start && !["reserved", "cancelled", "canceled", "pending_reservation", "on_hold"].includes(s);
  });
}

// ---------------------------------------------------------------- checklist

export type ChecklistKey = "renewal" | "dmv" | "insurance" | "vehicle" | "agreement" | "reservation_fee" | "pickup";

/** Labels: one word where possible, two at most (Dolmar, t1010u). */
export const CHECKLIST_LABELS: Record<ChecklistKey, string> = {
  renewal: "Renewal",
  dmv: "DMV",
  insurance: "Insurance",
  vehicle: "Vehicle",
  agreement: "Agreement",
  reservation_fee: "Reservation Fee",
  pickup: "Pickup",
};

export const CHECKLIST_ORDER: readonly ChecklistKey[] = [
  "renewal",
  "dmv",
  "insurance",
  "vehicle",
  "agreement",
  "reservation_fee",
  "pickup",
];

export type ChecklistFacts = {
  newRentalStartedAt: string | null;
  /** Latest Renewal link submission after the marker. */
  renewalCompletedAt: string | null;
  /** Latest DMV check (any time); freshness is judged here. */
  dmv: { status: string; checkedAt: string } | null;
  /** Current insurance quote file uploaded after the marker. */
  insuranceQuoteAt: string | null;
  /** application.insurance_quote_applied after the marker. */
  insuranceAppliedAt: string | null;
  vehicleId: string | null;
  /** Agreements for this rental (already scoped), newest first. */
  agreements: { id: string; status: string; signed_at?: string | null; sent_at?: string | null }[];
  /** Reservation Fee paid for an agreement of this rental, or a held reservation. */
  reservationFeePaidAt: string | null;
  /** A reserved (booked) pickup, or the rental already started. */
  pickup: { status: "reserved" | "active"; at: string | null } | null;
};

export type ChecklistStep = { key: ChecklistKey; label: string; done: boolean; detail: string };

const DMV_MAX_AGE_MS = 24 * 3600 * 1000;

export function returningChecklist(f: ChecklistFacts, now = Date.now()): ChecklistStep[] {
  const after = (iso: string | null | undefined) => {
    if (!iso) return false;
    if (!f.newRentalStartedAt) return true;
    return Date.parse(iso) >= Date.parse(f.newRentalStartedAt);
  };
  const step = (key: ChecklistKey, done: boolean, detail: string): ChecklistStep => ({
    key,
    label: CHECKLIST_LABELS[key],
    done,
    detail,
  });
  const dmvAge = f.dmv ? now - Date.parse(f.dmv.checkedAt) : NaN;
  const dmvFresh = !!f.dmv && f.dmv.status === "valid" && Number.isFinite(dmvAge) && dmvAge <= DMV_MAX_AGE_MS;
  const signed = f.agreements.find((a) => a.status === "signed");
  const out = f.agreements.find((a) => a.status === "sent" || a.status === "viewed");
  return [
    step("renewal", after(f.renewalCompletedAt), after(f.renewalCompletedAt) ? "Received" : "Pending"),
    step(
      "dmv",
      dmvFresh,
      dmvFresh ? "Valid" : f.dmv && f.dmv.status === "valid" ? "Expired" : f.dmv ? "Not Valid" : "Pending",
    ),
    step(
      "insurance",
      after(f.insuranceQuoteAt),
      after(f.insuranceQuoteAt) ? "Quote On File" : after(f.insuranceAppliedAt) ? "Applied" : "Pending",
    ),
    step("vehicle", !!f.vehicleId, f.vehicleId ? "Assigned" : "Pending"),
    step("agreement", !!signed, signed ? "Signed" : out ? "Sent" : "Pending"),
    step("reservation_fee", after(f.reservationFeePaidAt), after(f.reservationFeePaidAt) ? "Paid" : "Pending"),
    step(
      "pickup",
      !!f.pickup,
      f.pickup?.status === "active" ? "Picked Up" : f.pickup?.status === "reserved" ? "Booked" : "Pending",
    ),
  ];
}

// ------------------------------------------------------------ renewal form

export type RenewalInput = {
  address: string;
  city: string;
  state: string;
  zip: string;
  licensePath: string | null;
  insuranceConsent: boolean;
  smsConsent: boolean;
};

export function renewalProblems(i: RenewalInput, hasLicenseOnFileThisRental: boolean): string[] {
  const out: string[] = [];
  if (String(i.address ?? "").trim().length < 4) out.push("Enter your street address.");
  if (String(i.city ?? "").trim().length < 2) out.push("Enter your city.");
  if (!/^[A-Z]{2}$/.test(String(i.state ?? "").trim().toUpperCase())) out.push("Choose your state.");
  if (!/^\d{5}(-\d{4})?$/.test(String(i.zip ?? "").trim())) out.push("Enter a 5-digit ZIP code.");
  if (!i.licensePath && !hasLicenseOnFileThisRental) out.push("Upload a photo of the front of your license.");
  if (i.insuranceConsent !== true) out.push("Check the box to give the Insurance Authorization.");
  return out;
}
