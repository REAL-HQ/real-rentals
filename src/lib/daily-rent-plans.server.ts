// Daily rent plans live in app_settings (key daily_rent_plans), so a rental can
// move to a $/day arrangement without a schema change:
//   { "<rental uuid>": { "dailyRate": 50, "startsOn": "2026-11-16", "endsOn": null, "note": "..." } }
// A failed read is an empty map: every rental reads as weekly, which is what it
// was before this setting existed.
import { DAILY_RENT_PLANS_KEY, readDailyPlans, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";
import { dailyPlanFromRental } from "@/lib/daily-plan";

/**
 * Same read as loadDailyRentPlans, plus ok=false when the app_settings read
 * errors or throws (a missing row or empty value is ok=true). The plans on
 * failure are still an empty map, so the fallback math is unchanged.
 */
export async function loadDailyRentPlansWithStatus(admin: any): Promise<{ plans: Map<string, DailyRentPlan>; ok: boolean }> {
  try {
    const res = await admin.from("app_settings").select("value").eq("key", DAILY_RENT_PLANS_KEY).maybeSingle();
    if (res?.error) {
      console.error("[daily-rent-plans] read failed; treating every rental as weekly", res.error?.message ?? res.error);
      return { plans: new Map(), ok: false };
    }
    const plans = readDailyPlans(res?.data?.value ?? null);
    await overlayRentalDailyPlans(admin, plans);
    return { plans, ok: true };
  } catch (e) {
    console.error("[daily-rent-plans] read threw; treating every rental as weekly", e instanceof Error ? e.message : e);
    return { plans: new Map(), ok: false };
  }
}

/** Rental columns win over app_settings when a first-class daily plan is saved. */
async function overlayRentalDailyPlans(admin: any, plans: Map<string, DailyRentPlan>): Promise<void> {
  try {
    const res = await admin.from("rentals").select("id,billing_cadence,daily_rate,daily_plan_starts_on,daily_plan_ends_on,daily_plan_note").eq("billing_cadence", "daily");
    if (res?.error) return;
    for (const row of (res?.data ?? []) as Record<string, unknown>[]) {
      const plan = dailyPlanFromRental(row);
      if (plan) plans.set(String(row.id), plan);
    }
  } catch {
    /* columns absent until the Phase 2 migration: settings plans stay in force */
  }
}

export async function loadDailyRentPlans(admin: any): Promise<Map<string, DailyRentPlan>> {
  return (await loadDailyRentPlansWithStatus(admin)).plans;
}

/**
 * Paid rent rows per rental, in the shape rent-standing.ts reads. Used by the late
 * fee sweep to see a week already paid on another row. A failed read is an empty
 * map (the sweep then behaves exactly as before).
 */
export async function loadPaidRentByRental(admin: any, rentalIds: string[]): Promise<Map<string, StandingPayment[]>> {
  const out = new Map<string, StandingPayment[]>();
  if (!rentalIds.length) return out;
  try {
    const settled = ["paid"];
    const res = await admin.from("payments").select("rental_id,type,reason,notes,amount,status,due_date,paid_date").in("rental_id", rentalIds).in("status", settled);
    for (const x of (res?.error ? [] : res?.data ?? []) as any[]) {
      (out.get(x.rental_id) ?? out.set(x.rental_id, []).get(x.rental_id)!).push({
        type: x.type, reason: x.reason, notes: x.notes, amount: x.amount, status: x.status, dueDate: x.due_date, paidDate: x.paid_date,
      });
    }
  } catch {
    return new Map();
  }
  return out;
}

/**
 * After a paid daily-autopay charge, make sure the rental has a daily plan in
 * force (planAfterDailyCharge). Read, change one rental's entry, write back;
 * other rentals' entries are kept as they are. Never throws: a failed read or
 * write leaves plans unchanged and only logs.
 */
export async function ensureDailyPlanForCharge(
  admin: any,
  input: { rentalId: string; rate: number | null; day: string | null; subscriptionId: string | null },
): Promise<{ changed: boolean }> {
  try {
    const { planAfterDailyCharge } = await import("@/lib/daily-subscription");
    const res = await admin.from("app_settings").select("value").eq("key", DAILY_RENT_PLANS_KEY).maybeSingle();
    if (res?.error) return { changed: false };
    const raw = res?.data?.value;
    const all: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
    const existing = all[input.rentalId] as any;
    const next = planAfterDailyCharge(existing && typeof existing === "object" ? existing : null, input.rate, input.day, input.subscriptionId);
    if (!next) return { changed: false };
    all[input.rentalId] = next;
    const up = await admin.from("app_settings").upsert({ key: DAILY_RENT_PLANS_KEY, value: all, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (up?.error) {
      console.error("[daily-plan] save failed", up.error.message ?? up.error);
      return { changed: false };
    }
    return { changed: true };
  } catch (err) {
    console.error("[daily-plan] save failed", err);
    return { changed: false };
  }
}
