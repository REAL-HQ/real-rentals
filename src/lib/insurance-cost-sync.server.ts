// Server half of insurance cost sync. Pure rules live in insurance-cost-sync.ts.
// Reminder writes go to app_settings. Auto-sync writes the rental's insurance
// row in fixed_cost_items when a rate is known. Every read here is best effort:
// a failure leaves Check Policy off rather than breaking Fixed Costs, a rental
// start, or a swap.
import {
  applyReminderAction,
  cleanReminders,
  INSURANCE_QUOTE_AUDIT_ACTIONS,
  insuranceFollowUps,
  INSURANCE_REMINDERS_SETTING,
  knownInsuranceRate,
  latestQuoteAmount,
  latestSignals,
  planInsuranceCostSync,
  type ExistingInsuranceCost,
  type InsuranceChangeReason,
  type InsuranceFollowUp,
  type InsuranceFollowUpItem,
  type InsuranceReminderAction,
  type InsuranceReminders,
  type InsuranceSyncPlan,
} from "./insurance-cost-sync";
import { FIXED_COSTS_ENABLED } from "./fixed-costs-flag";

type Admin = { from: (t: string) => any };

export const SWITCH_AUDIT_ACTION = "reservation.vehicle_switched";
export const INSURANCE_DOC_CATEGORIES = ["insurance", "insurance_quote"] as const;

export async function loadReminders(admin: Admin): Promise<InsuranceReminders> {
  try {
    const q = await admin
      .from("app_settings")
      .select("value")
      .eq("key", INSURANCE_REMINDERS_SETTING)
      .maybeSingle();
    if (q.error) return {};
    return cleanReminders(q.data?.value);
  } catch {
    return {};
  }
}

/** Read, change one rental, write back. Returns the new map. */
export async function updateReminder(
  admin: Admin,
  rentalId: string,
  action: InsuranceReminderAction,
  userId: string | null,
): Promise<InsuranceReminders> {
  const q = await admin
    .from("app_settings")
    .select("value")
    .eq("key", INSURANCE_REMINDERS_SETTING)
    .maybeSingle();
  if (q.error) throw new Error(q.error.message);
  const next = applyReminderAction(
    cleanReminders(q.data?.value),
    rentalId,
    action,
    new Date().toISOString(),
    userId,
  );
  const up = await admin
    .from("app_settings")
    .upsert({ key: INSURANCE_REMINDERS_SETTING, value: next }, { onConflict: "key" });
  if (up.error) throw new Error(up.error.message);
  return next;
}

/** Completed swaps, car switches, and new insurance cards or quotes, per rental. */
export async function loadChangeSignals(
  admin: Admin,
  rentals: { id: string; application_id: string | null }[],
) {
  const ids = rentals.map((r) => r.id);
  const changes: { rentalId: string; at: string | null; reason: InsuranceChangeReason }[] = [];
  if (!ids.length) return latestSignals(changes);
  const safe = async (run: () => Promise<{ data: any[] | null; error: unknown }>) => {
    try {
      const r = await run();
      return r.error ? [] : (r.data ?? []);
    } catch {
      return [];
    }
  };
  const [swaps, switches, docs] = await Promise.all([
    safe(() =>
      admin
        .from("rental_vehicle_swaps")
        .select("rental_id,completed_at")
        .in("rental_id", ids)
        .not("completed_at", "is", null)
        .limit(2000),
    ),
    safe(() =>
      admin
        .from("audit_log")
        .select("entity_id,created_at")
        .eq("action", SWITCH_AUDIT_ACTION)
        .eq("entity_type", "rental")
        .in("entity_id", ids)
        .limit(2000),
    ),
    (() => {
      const appIds = [
        ...new Set(rentals.map((r) => r.application_id).filter((x): x is string => !!x)),
      ];
      return appIds.length
        ? safe(() =>
            admin
              .from("documents")
              .select("driver_id,created_at")
              .in("driver_id", appIds)
              .in("category", INSURANCE_DOC_CATEGORIES as unknown as string[])
              .limit(2000),
          )
        : Promise.resolve([]);
    })(),
  ]);
  for (const s of swaps)
    changes.push({ rentalId: s.rental_id, at: s.completed_at, reason: "vehicle_swap" });
  for (const s of switches)
    changes.push({ rentalId: s.entity_id, at: s.created_at, reason: "vehicle_switch" });
  for (const d of docs) {
    for (const r of rentals)
      if (r.application_id && r.application_id === d.driver_id)
        changes.push({ rentalId: r.id, at: d.created_at, reason: "insurance_upload" });
  }
  return latestSignals(changes);
}

export async function loadFollowUps(
  admin: Admin,
  input: {
    rentals: {
      id: string;
      application_id: string | null;
      vehicle_id: string | null;
      renter: string | null;
    }[];
    items: InsuranceFollowUpItem[];
  },
): Promise<{ followUps: InsuranceFollowUp[]; reminders: InsuranceReminders }> {
  const [reminders, signals] = await Promise.all([
    loadReminders(admin),
    loadChangeSignals(admin, input.rentals),
  ]);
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
  rentals: {
    id: string;
    application_id: string | null;
    vehicle_id: string | null;
    renter: string | null;
  }[],
  items: {
    id: string;
    kind: string;
    scope: string;
    rental_id: string | null;
    updated_at?: string | null;
  }[],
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
    report.insurance = {
      followUps,
      missingCount: report.rentersWithoutPolicy.filter((r) => !muted.has(r.rentalId)).length,
    };
  } catch {
    // Check Policy is advisory; Fixed Costs still loads.
  }
}

export type InsuranceCostSyncResult =
  | { status: "off" }
  | { status: "skipped"; reason: "not_tracked" | "no_rental" }
  | { status: "needs_rate"; rentalId: string; vehicleId: string | null }
  | { status: "kept"; itemId: string; rentalId: string }
  | { status: "created"; itemId: string; rentalId: string }
  | { status: "updated"; itemId: string; rentalId: string };

const SYNC_RENTAL_STATUSES = ["active", "reserved", "rented"];

async function resolveSyncRental(
  admin: Admin,
  input: { rentalId?: string | null; applicationId?: string | null },
) {
  const cols = "id,vehicle_id,status,application_id,start_date,created_at";
  const q = input.rentalId
    ? await admin.from("rentals").select(cols).eq("id", input.rentalId).maybeSingle()
    : await admin
        .from("rentals")
        .select(cols)
        .eq("application_id", input.applicationId)
        .in("status", SYNC_RENTAL_STATUSES)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  if (q.error) throw new Error(q.error.message);
  return (q.data ?? null) as {
    id: string;
    vehicle_id: string | null;
    status: string;
    application_id: string | null;
    start_date: string | null;
  } | null;
}

async function loadExistingInsuranceCost(
  admin: Admin,
  rentalId: string,
): Promise<ExistingInsuranceCost | null> {
  const q = await admin
    .from("fixed_cost_items")
    .select("id,vehicle_id,amount,frequency,provider,next_due_on")
    .eq("active", true)
    .eq("kind", "insurance")
    .eq("scope", "rental")
    .eq("rental_id", rentalId)
    .maybeSingle();
  if (q.error) throw new Error(q.error.message);
  return (q.data ?? null) as ExistingInsuranceCost | null;
}

async function loadQuoteAmount(admin: Admin, applicationId: string | null): Promise<number | null> {
  if (!applicationId) return null;
  try {
    const q = await admin
      .from("audit_log")
      .select("metadata,created_at")
      .eq("entity_id", applicationId)
      .in("action", [...INSURANCE_QUOTE_AUDIT_ACTIONS])
      .order("created_at", { ascending: false })
      .limit(8);
    if (q.error) return null;
    return latestQuoteAmount(q.data ?? []);
  } catch {
    return null;
  }
}

async function applyInsuranceSyncPlan(
  admin: Admin,
  plan: InsuranceSyncPlan,
  actorUserId: string | null,
): Promise<InsuranceCostSyncResult> {
  if (plan.action === "skip") return { status: "skipped", reason: plan.reason };
  if (plan.action === "needs_rate")
    return { status: "needs_rate", rentalId: plan.rentalId, vehicleId: plan.vehicleId };
  if (plan.action === "keep") {
    if (plan.vehicleId) {
      const cur = await admin
        .from("fixed_cost_items")
        .select("id,vehicle_id")
        .eq("id", plan.itemId)
        .maybeSingle();
      if (!cur.error && cur.data && (cur.data.vehicle_id ?? null) !== plan.vehicleId) {
        const up = await admin
          .from("fixed_cost_items")
          .update({ vehicle_id: plan.vehicleId, updated_by: actorUserId })
          .eq("id", plan.itemId)
          .eq("active", true);
        if (up.error) throw new Error(up.error.message);
        return { status: "updated", itemId: plan.itemId, rentalId: plan.rentalId };
      }
    }
    return { status: "kept", itemId: plan.itemId, rentalId: plan.rentalId };
  }
  if (plan.action === "create") {
    const ins = await admin
      .from("fixed_cost_items")
      .insert({
        kind: "insurance",
        scope: "rental",
        rental_id: plan.rentalId,
        vehicle_id: plan.vehicleId,
        amount: plan.amount,
        frequency: plan.frequency,
        provider: plan.provider,
        next_due_on: plan.nextDueOn,
        label: "Renter Policy",
        created_by: actorUserId,
        updated_by: actorUserId,
      })
      .select("id")
      .single();
    if (ins.error) {
      if (ins.error.code === "23505") {
        const existing = await loadExistingInsuranceCost(admin, plan.rentalId);
        if (existing)
          return applyInsuranceSyncPlan(
            admin,
            planInsuranceCostSync({
              rentalId: plan.rentalId,
              vehicleId: plan.vehicleId,
              existing,
              rate: {
                amount: plan.amount,
                frequency: plan.frequency,
                provider: plan.provider,
                nextDueOn: plan.nextDueOn,
                source: "input",
              },
            }),
            actorUserId,
          );
      }
      throw new Error(ins.error.message);
    }
    try {
      await updateReminder(admin, plan.rentalId, { type: "resolve" }, actorUserId);
    } catch {
      /* reminder is advisory */
    }
    return { status: "created", itemId: ins.data.id as string, rentalId: plan.rentalId };
  }
  const up = await admin
    .from("fixed_cost_items")
    .update({
      vehicle_id: plan.vehicleId,
      amount: plan.amount,
      frequency: plan.frequency,
      provider: plan.provider,
      next_due_on: plan.nextDueOn,
      updated_by: actorUserId,
    })
    .eq("id", plan.itemId)
    .eq("active", true)
    .select("id")
    .maybeSingle();
  if (up.error) throw new Error(up.error.message);
  if (!up.data) throw new Error("Cost Not Found");
  try {
    await updateReminder(admin, plan.rentalId, { type: "resolve" }, actorUserId);
  } catch {
    /* reminder is advisory */
  }
  return { status: "updated", itemId: plan.itemId, rentalId: plan.rentalId };
}

/**
 * Create or update the rental's insurance fixed cost from a known rate, and
 * keep vehicle_id on the current car. Never invents an amount. Never throws
 * to the caller that started the rental or finished the swap.
 */
export async function syncRenterInsuranceCost(
  admin: Admin,
  input: {
    rentalId?: string | null;
    applicationId?: string | null;
    vehicleId?: string | null;
    amount?: number | null;
    frequency?: string | null;
    provider?: string | null;
    nextDueOn?: string | null;
    actorUserId?: string | null;
  },
): Promise<InsuranceCostSyncResult> {
  if (!FIXED_COSTS_ENABLED) return { status: "off" };
  try {
    const rental = await resolveSyncRental(admin, input);
    if (!rental) return { status: "skipped", reason: "no_rental" };
    const reminders = await loadReminders(admin);
    const existing = await loadExistingInsuranceCost(admin, rental.id);
    const quoteAmount = existing ? null : await loadQuoteAmount(admin, rental.application_id);
    const rate = knownInsuranceRate({
      amount: input.amount,
      frequency: input.frequency,
      provider: input.provider,
      nextDueOn: input.nextDueOn,
      existing,
      quoteAmount,
    });
    const plan = planInsuranceCostSync({
      rentalId: rental.id,
      vehicleId: input.vehicleId ?? rental.vehicle_id,
      notTracked: reminders[rental.id]?.status === "no_insurance",
      existing,
      rate,
    });
    return await applyInsuranceSyncPlan(admin, plan, input.actorUserId ?? null);
  } catch (e) {
    console.error("[insurance-cost-sync] sync failed", (e as Error)?.message ?? e);
    return { status: "skipped", reason: "no_rental" };
  }
}

/** Best-effort hook after a rental, swap, switch or insurance file. Never throws. */
export async function syncRenterInsuranceCostSafe(
  admin: Admin,
  input: Parameters<typeof syncRenterInsuranceCost>[1],
): Promise<InsuranceCostSyncResult> {
  try {
    return await syncRenterInsuranceCost(admin, input);
  } catch (e) {
    console.error("[insurance-cost-sync] sync hook failed", (e as Error)?.message ?? e);
    return { status: "skipped", reason: "no_rental" };
  }
}
