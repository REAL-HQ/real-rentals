/**
 * Server side of the Insurance Declined decision (see insurance-decision.ts).
 * Kept free of createServerFn so tests drive it with a fake database.
 */
import {
  INSURANCE_DECISION_ACTIONS,
  INSURANCE_DECLINED_ACTION,
  INSURANCE_DECLINE_CLEARED_ACTION,
  INSURANCE_DECIDED_BY_LABEL,
  checkInsuranceDeclineReason,
  currentInsuranceDecision,
  isInsuranceDecidedBy,
  type InsuranceDecision,
  type InsuranceDecisionAuditRow,
} from "@/lib/insurance-decision";

type Admin = any;
export type InsuranceDecisionActor = { userId: string; email: string | null; role: string };

/**
 * The decision in force per application. A failed read returns no decisions:
 * the app then keeps asking for insurance, which is the safe direction.
 */
export async function loadInsuranceDecisions(admin: Admin, applicationIds: readonly string[]): Promise<Map<string, InsuranceDecision>> {
  const out = new Map<string, InsuranceDecision>();
  const ids = [...new Set(applicationIds.filter(Boolean))];
  if (!ids.length) return out;
  try {
    const res = await admin
      .from("audit_log")
      .select("action,entity_id,actor_email,created_at,metadata")
      .eq("entity_type", "application")
      .in("entity_id", ids)
      .in("action", [...INSURANCE_DECISION_ACTIONS]);
    if (res?.error) return out;
    const byApp = new Map<string, InsuranceDecisionAuditRow[]>();
    for (const row of (res?.data ?? []) as InsuranceDecisionAuditRow[]) {
      const key = String(row.entity_id ?? "");
      if (!key) continue;
      byApp.set(key, [...(byApp.get(key) ?? []), row]);
    }
    for (const [id, rows] of byApp) {
      const decision = currentInsuranceDecision(rows);
      if (decision) out.set(id, decision);
    }
  } catch (err) {
    console.error("[insurance-decision] read failed", String((err as Error)?.message ?? err));
  }
  return out;
}

export async function loadInsuranceDecision(admin: Admin, applicationId: string): Promise<InsuranceDecision | null> {
  return (await loadInsuranceDecisions(admin, [applicationId])).get(applicationId) ?? null;
}

/** The renter's open reservation or rental, named on the audit row. Null when there is none. */
async function openRentalId(admin: Admin, applicationId: string): Promise<string | null> {
  try {
    const res = await admin
      .from("rentals")
      .select("id,status,created_at")
      .eq("application_id", applicationId)
      .in("status", ["pending_reservation", "reserved", "on_hold", "active"]);
    const rows = ((res?.data ?? []) as { id: string; status: string; created_at?: string | null }[])
      .slice()
      .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
    return rows[0]?.id ?? null;
  } catch {
    return null;
  }
}

export type InsuranceDeclineInput = { applicationId: string; rentalId?: string | null; decidedBy: unknown; reason: unknown };

/**
 * Record "Insurance Declined". Writes one audit row and nothing else: no
 * status, no payment, no refund, no message. Throws when the row is not saved,
 * so staff never see a decision that is not on record.
 */
export async function recordInsuranceDeclined(admin: Admin, actor: InsuranceDecisionActor, input: InsuranceDeclineInput): Promise<InsuranceDecision> {
  if (!isInsuranceDecidedBy(input.decidedBy)) throw new Error("Choose Who Decided: Renter Or Company.");
  const reason = checkInsuranceDeclineReason(input.reason);
  if (!reason.ok) throw new Error(reason.error);
  const app = await admin.from("applications").select("id,full_name").eq("id", input.applicationId).maybeSingle();
  if (app?.error || !app?.data) throw new Error("Renter Not Found.");
  const rentalId = input.rentalId ?? (await openRentalId(admin, input.applicationId));
  const who = INSURANCE_DECIDED_BY_LABEL[input.decidedBy];
  const ins = await admin.from("audit_log").insert({
    actor_user_id: actor.userId,
    actor_email: actor.email,
    actor_role: actor.role,
    action: INSURANCE_DECLINED_ACTION,
    entity_type: "application",
    entity_id: input.applicationId,
    summary: `Insurance declined (${who.toLowerCase()} decision) for ${String(app.data.full_name ?? "this renter")}`.slice(0, 300),
    metadata: { application_id: input.applicationId, rental_id: rentalId, decided_by: input.decidedBy, reason: reason.reason },
  });
  if (ins?.error) throw new Error("Could Not Save The Insurance Decision. Nothing Was Changed.");
  return { decidedBy: input.decidedBy, reason: reason.reason, at: new Date().toISOString(), byEmail: actor.email, rentalId };
}

/** Undo a decision recorded by mistake. The earlier row stays in the audit log. */
export async function clearInsuranceDeclined(admin: Admin, actor: InsuranceDecisionActor, input: { applicationId: string; reason: unknown }): Promise<void> {
  const reason = checkInsuranceDeclineReason(input.reason);
  if (!reason.ok) throw new Error(reason.error);
  const current = await loadInsuranceDecision(admin, input.applicationId);
  if (!current) throw new Error("No Insurance Decision Is On Record.");
  const ins = await admin.from("audit_log").insert({
    actor_user_id: actor.userId,
    actor_email: actor.email,
    actor_role: actor.role,
    action: INSURANCE_DECLINE_CLEARED_ACTION,
    entity_type: "application",
    entity_id: input.applicationId,
    summary: "Insurance declined decision removed",
    metadata: { application_id: input.applicationId, rental_id: current.rentalId, reason: reason.reason, previous_decided_by: current.decidedBy },
  });
  if (ins?.error) throw new Error("Could Not Remove The Insurance Decision. Nothing Was Changed.");
}
