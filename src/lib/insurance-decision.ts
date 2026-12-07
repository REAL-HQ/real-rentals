/**
 * "Insurance Declined / No Insurance": a deliberate decision that a renter is
 * renting without the insurance we arrange. It is the renter's decision or the
 * company's, recorded by a Manager or Owner with a short reason.
 *
 * The audit log is the record (no column): the newest
 * rental.insurance_declined / rental.insurance_decline_cleared row for the
 * application decides. Rows are entity_type "application" (one decision per
 * renter, so it follows them from reservation to rental); metadata.rental_id
 * names the reservation or rental it was set on.
 *
 * This is not Renter Policy "Declined" (applications.renter_policy_status,
 * RenterPolicyStatusCard): that one means the insurer turned the renter down
 * and can refund the Reservation Fee. This one never refunds anything, never
 * verifies insurance and never changes a rental's status.
 */
export const INSURANCE_DECLINED_ACTION = "rental.insurance_declined";
export const INSURANCE_DECLINE_CLEARED_ACTION = "rental.insurance_decline_cleared";
export const INSURANCE_DECISION_ACTIONS = [INSURANCE_DECLINED_ACTION, INSURANCE_DECLINE_CLEARED_ACTION] as const;

export type InsuranceDecidedBy = "renter" | "company";
export const INSURANCE_DECIDED_BY_LABEL: Record<InsuranceDecidedBy, string> = { renter: "Renter", company: "Company" };

export type InsuranceDecision = {
  decidedBy: InsuranceDecidedBy;
  reason: string;
  /** When it was recorded, and by which staff member. */
  at: string | null;
  byEmail: string | null;
  rentalId: string | null;
};

export type InsuranceDecisionAuditRow = {
  action: string;
  entity_id?: string | null;
  actor_email?: string | null;
  created_at?: string | null;
  metadata?: unknown;
};

export const INSURANCE_DECLINE_REASON_MIN = 3;
export const INSURANCE_DECLINE_REASON_MAX = 300;

export function isInsuranceDecidedBy(v: unknown): v is InsuranceDecidedBy {
  return v === "renter" || v === "company";
}

/** "Declined (Renter)": the short status shown on a checklist row. */
export function insuranceDeclinedDetail(d: Pick<InsuranceDecision, "decidedBy">): string {
  return `Declined (${INSURANCE_DECIDED_BY_LABEL[d.decidedBy]})`;
}

/** "Insurance: Declined (Renter)": the full label for badges and lists. */
export function insuranceDeclinedLabel(d: Pick<InsuranceDecision, "decidedBy">): string {
  return `Insurance: ${insuranceDeclinedDetail(d)}`;
}

/** True for a checklist detail produced by insuranceDeclinedDetail. */
export function isInsuranceDeclinedDetail(detail: string | null | undefined): boolean {
  return /^Declined \((Renter|Company)\)$/.test(String(detail ?? ""));
}

export function checkInsuranceDeclineReason(reason: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const text = String(reason ?? "").trim().replace(/\s+/g, " ");
  if (text.length < INSURANCE_DECLINE_REASON_MIN) return { ok: false, error: "Add A Short Reason." };
  if (text.length > INSURANCE_DECLINE_REASON_MAX) return { ok: false, error: `Keep The Reason Under ${INSURANCE_DECLINE_REASON_MAX} Characters.` };
  return { ok: true, reason: text };
}

/**
 * The decision in force for one application: the newest row wins, and a
 * cleared row (or a row that cannot be read) means no decision. A row with no
 * timestamp sorts oldest, so it never outranks a dated one.
 */
export function currentInsuranceDecision(rows: readonly InsuranceDecisionAuditRow[]): InsuranceDecision | null {
  const sorted = rows
    .filter((r) => (INSURANCE_DECISION_ACTIONS as readonly string[]).includes(r.action))
    .slice()
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  const newest = sorted[0];
  if (!newest || newest.action !== INSURANCE_DECLINED_ACTION) return null;
  const meta = (newest.metadata && typeof newest.metadata === "object" ? newest.metadata : {}) as Record<string, unknown>;
  const decidedBy = meta["decided_by"];
  if (!isInsuranceDecidedBy(decidedBy)) return null;
  return {
    decidedBy,
    reason: String(meta["reason"] ?? ""),
    at: newest.created_at ?? null,
    byEmail: newest.actor_email ?? null,
    rentalId: typeof meta["rental_id"] === "string" ? (meta["rental_id"] as string) : null,
  };
}
