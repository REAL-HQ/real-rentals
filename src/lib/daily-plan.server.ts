/**
 * Save / clear a first-class daily plan on the rental, keep app_settings in
 * sync for older readers, and switch a live Stripe subscription to daily or
 * weekly billing on the renter's existing customer.
 */
import { DAILY_RENT_PLANS_KEY, type DailyRentPlan } from "@/lib/rent-standing";
import { dailyPlanFromRental, parseDailyPlanInput, type DailyPlanInput } from "@/lib/daily-plan";
import { loadDailyRentPlans } from "@/lib/daily-rent-plans.server";

type Admin = any;
type StripeLike = {
  subscriptions: {
    retrieve: (id: string) => Promise<any>;
    update: (id: string, params: Record<string, unknown>) => Promise<any>;
  };
};

function missingColumn(err: { message?: string; code?: string } | null | undefined): boolean {
  return err?.code === "42703" || /billing_cadence|daily_rate|column .* does not exist/i.test(String(err?.message ?? ""));
}

async function writeSettingsPlan(admin: Admin, rentalId: string, plan: DailyRentPlan | null) {
  const res = await admin.from("app_settings").select("value").eq("key", DAILY_RENT_PLANS_KEY).maybeSingle();
  const raw = res?.data?.value;
  const all: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
  if (plan) all[rentalId] = { dailyRate: plan.dailyRate, startsOn: plan.startsOn, endsOn: plan.endsOn ?? null, note: plan.note ?? "" };
  else delete all[rentalId];
  await admin.from("app_settings").upsert({ key: DAILY_RENT_PLANS_KEY, value: all, updated_at: new Date().toISOString() }, { onConflict: "key" });
}

async function switchSubscription(
  stripe: StripeLike | null | undefined,
  subId: string | null,
  cadence: "daily" | "weekly",
  amount: number,
): Promise<void> {
  if (!stripe || !subId || !subId.startsWith("sub_") || !(amount > 0)) return;
  const sub = await stripe.subscriptions.retrieve(subId);
  const item = sub?.items?.data?.[0];
  if (!item) return;
  const product = typeof item.price?.product === "string" ? item.price.product : item.price?.product?.id;
  if (!product) return;
  await stripe.subscriptions.update(subId, {
    items: [{
      id: item.id,
      price_data: {
        currency: "usd",
        product,
        unit_amount: Math.round(amount * 100),
        recurring: { interval: cadence === "daily" ? "day" : "week" },
      },
    }],
    proration_behavior: "none",
  });
}

export async function saveDailyPlan(
  admin: Admin,
  stripe: StripeLike | null | undefined,
  input: { rentalId: string } & DailyPlanInput,
): Promise<{ ok: true; plan: DailyRentPlan } | { ok: false; error: string }> {
  const parsed = parseDailyPlanInput(input);
  if (!parsed.ok) return parsed;
  const rentalRes = await admin.from("rentals").select("id,status,weekly_rate,stripe_subscription_id,billing_cadence").eq("id", input.rentalId).maybeSingle();
  if (rentalRes?.error) {
    if (missingColumn(rentalRes.error)) return { ok: false, error: "Daily plans need the Phase 2 migration. Nothing was saved." };
    return { ok: false, error: rentalRes.error.message };
  }
  if (!rentalRes?.data) return { ok: false, error: "Rental not found." };
  if (String(rentalRes.data.status) !== "active") return { ok: false, error: "Only an active rental can take a daily plan." };

  const up = await admin.from("rentals").update({
    billing_cadence: "daily",
    daily_rate: parsed.plan.dailyRate,
    daily_plan_starts_on: parsed.plan.startsOn,
    daily_plan_ends_on: parsed.plan.endsOn ?? null,
    daily_plan_note: parsed.plan.note ?? null,
  }).eq("id", input.rentalId);
  if (up?.error) return { ok: false, error: missingColumn(up.error) ? "Daily plans need the Phase 2 migration. Nothing was saved." : up.error.message };

  await writeSettingsPlan(admin, input.rentalId, parsed.plan);
  try {
    await switchSubscription(stripe, rentalRes.data.stripe_subscription_id ?? null, "daily", parsed.plan.dailyRate);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The plan was saved, but Stripe billing was not switched." };
  }
  return { ok: true, plan: parsed.plan };
}

export async function clearDailyPlan(
  admin: Admin,
  stripe: StripeLike | null | undefined,
  rentalId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rentalRes = await admin.from("rentals").select("id,weekly_rate,stripe_subscription_id").eq("id", rentalId).maybeSingle();
  if (rentalRes?.error) return { ok: false, error: rentalRes.error.message };
  if (!rentalRes?.data) return { ok: false, error: "Rental not found." };
  const up = await admin.from("rentals").update({
    billing_cadence: "weekly",
    daily_rate: null,
    daily_plan_starts_on: null,
    daily_plan_ends_on: null,
    daily_plan_note: null,
  }).eq("id", rentalId);
  if (up?.error) return { ok: false, error: up.error.message };
  await writeSettingsPlan(admin, rentalId, null);
  try {
    await switchSubscription(stripe, rentalRes.data.stripe_subscription_id ?? null, "weekly", Number(rentalRes.data.weekly_rate) || 0);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The plan was cleared, but Stripe billing was not switched back." };
  }
  return { ok: true };
}

/** Merge rental-column plans over app_settings so every ledger read sees one plan. */
export async function loadMergedDailyPlans(admin: Admin): Promise<Map<string, DailyRentPlan>> {
  const fromSettings = await loadDailyRentPlans(admin);
  try {
    const res = await admin.from("rentals").select("id,billing_cadence,daily_rate,daily_plan_starts_on,daily_plan_ends_on,daily_plan_note").eq("billing_cadence", "daily");
    if (res?.error) return fromSettings;
    for (const row of (res.data ?? []) as Record<string, unknown>[]) {
      const plan = dailyPlanFromRental(row);
      if (plan) fromSettings.set(String(row.id), plan);
    }
  } catch {
    return fromSettings;
  }
  return fromSettings;
}
