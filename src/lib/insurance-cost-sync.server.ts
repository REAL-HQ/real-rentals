// Server half of insurance cost sync. Pure rules live in insurance-cost-sync.ts.
// Reads only; the one write is the reminders map in app_settings. Every read
// here is best effort: a failure leaves Check Policy off rather than breaking
// Fixed Costs or the swap that asked for the prompt.
import {
  applyReminderAction,
  cleanReminders,
  insuranceFollowUps,
  INSURANCE_REMINDERS_SETTING,
  latestSignals,
  type InsuranceChangeReason,
  type InsuranceFollowUp,
  type InsuranceFollowUpItem,
  type InsuranceReminderAction,
  type InsuranceReminders,
} from "./insurance-cost-sync";

type Admin = { from: (t: string) => any };

export const SWITCH_AUDIT_ACTION = "reservation.vehicle_switched";
export const INSURANCE_DOC_CATEGORIES = ["insurance", "insurance_quote"] as const;

export async function loadReminders(admin: Admin): Promise<InsuranceReminders> {
  try {
    const q = await admin.from("app_settings").select("value").eq("key", INSURANCE_REMINDERS_SETTING).maybeSingle();
    if (q.error) return {};
    return cleanReminders(q.data?.value);
  } catch {
    return {};
  }
}

/** Read, change one rental, write back. Returns the new map. */
export async function updateReminder(admin: Admin, rentalId: string, action: InsuranceReminderAction, userId: string | null): Promise<InsuranceReminders> {
  const q = await admin.from("app_settings").select("value").eq("key", INSURANCE_REMINDERS_SETTING).maybeSingle();
  if (q.error) throw new Error(q.error.message);
  const next = applyReminderAction(cleanReminders(q.data?.value), rentalId, action, new Date().toISOString(), userId);
  const up = await admin.from("app_settings").upsert({ key: INSURANCE_REMINDERS_SETTING, value: next }, { onConflict: "key" });
  if (up.error) throw new Error(up.error.message);
  return next;
}

/** Completed swaps, car switches, and new insurance cards or quotes, per rental. */
export async function loadChangeSignals(admin: Admin, rentals: { id: string; application_id: string | null }[]) {
  const ids = rentals.map((r) => r.id);
  const changes: { rentalId: string; at: string | null; reason: InsuranceChangeReason }[] = [];
  if (!ids.length) return latestSignals(changes);
  const safe = async (run: () => Promise<{ data: any[] | null; error: unknown }>) => {
    try {
      const r = await run();
      return r.error ? [] : r.data ?? [];
    } catch {
      return [];
    }
  };
  const [swaps, switches, docs] = await Promise.all([
    safe(() => admin.from("rental_vehicle_swaps").select("rental_id,completed_at").in("rental_id", ids).not("completed_at", "is", null).limit(2000)),
    safe(() => admin.from("audit_log").select("entity_id,created_at").eq("action", SWITCH_AUDIT_ACTION).eq("entity_type", "rental").in("entity_id", ids).limit(2000)),
    (() => {
      const appIds = [...new Set(rentals.map((r) => r.application_id).filter((x): x is string => !!x))];
      return appIds.length
        ? safe(() => admin.from("documents").select("driver_id,created_at").in("driver_id", appIds).in("category", INSURANCE_DOC_CATEGORIES as unknown as string[]).limit(2000))
        : Promise.resolve([]);
    })(),
  ]);
  for (const s of swaps) changes.push({ rentalId: s.rental_id, at: s.completed_at, reason: "vehicle_swap" });
  for (const s of switches) changes.push({ rentalId: s.entity_id, at: s.created_at, reason: "vehicle_switch" });
  for (const d of docs) {
    for (const r of rentals) if (r.application_id && r.application_id === d.driver_id) changes.push({ rentalId: r.id, at: d.created_at, reason: "insurance_upload" });
  }
  return latestSignals(changes);
}

export async function loadFollowUps(admin: Admin, input: {
  rentals: { id: string; application_id: string | null; vehicle_id: string | null; renter: string | null }[];
  items: InsuranceFollowUpItem[];
}): Promise<{ followUps: InsuranceFollowUp[]; reminders: InsuranceReminders }> {
  const [reminders, signals] = await Promise.all([loadReminders(admin), loadChangeSignals(admin, input.rentals)]);
  const followUps = insuranceFollowUps({
    rentals: input.rentals.map((r) => ({ id: r.id, renter: r.renter, vehicleId: r.vehicle_id })),
    items: input.items,
    reminders,
    signals,
  });
  return { followUps, reminders };
}

/** Marks Check Policy rows and adds follow-ups to a Fixed Costs report. Never throws. */
export async function attachInsuranceFollowUps(
  admin: Admin,
  report: import("./fixed-costs").FixedCostsReport,
  rentals: { id: string; application_id: string | null; vehicle_id: string | null; renter: string | null }[],
  items: { id: string; kind: string; scope: string; rental_id: string | null; updated_at?: string | null }[],
): Promise<void> {
  try {
    const { followUps } = await loadFollowUps(admin, {
      rentals,
      items: items.filter((i) => i.kind === "insurance" && i.scope === "rental"),
    });
    const byRental = new Map(followUps.map((f) => [f.rentalId, f]));
    for (const row of report.rows) {
      if (row.kind !== "insurance" || !row.target.rentalId) continue;
      if (byRental.get(row.target.rentalId)?.checkPolicy) row.checkPolicy = true;
    }
    const muted = new Set(followUps.filter((f) => f.notTracked).map((f) => f.rentalId));
    report.insurance = { followUps, missingCount: report.rentersWithoutPolicy.filter((r) => !muted.has(r.rentalId)).length };
  } catch {
    // Check Policy is advisory; Fixed Costs still loads.
  }
}
