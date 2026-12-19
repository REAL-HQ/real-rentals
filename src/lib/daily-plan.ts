/**
 * First-class daily plans. Staff-only: daily rent is offered privately
 * case-by-case and must never appear on public pages or default renter copy.
 *
 * Source of truth is rentals.billing_cadence / daily_rate / daily_plan_*.
 * app_settings.daily_rent_plans remains a fallback for plans saved earlier.
 */
import { readDailyPlan, type DailyRentPlan } from "@/lib/rent-standing";

export const DAILY_PLAN_COLUMNS =
  "id,billing_cadence,daily_rate,daily_plan_starts_on,daily_plan_ends_on,daily_plan_note,weekly_rate,stripe_subscription_id,status";

export type DailyPlanInput = {
  dailyRate: unknown;
  startsOn: unknown;
  endsOn?: unknown;
  note?: unknown;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => {
  const d = String(v ?? "").slice(0, 10);
  return ISO_DAY.test(d) ? d : null;
};

export function dailyPlanFromRental(row: Record<string, unknown> | null | undefined): DailyRentPlan | null {
  if (!row) return null;
  if (String(row.billing_cadence ?? "").toLowerCase() !== "daily") return null;
  return readDailyPlan({
    dailyRate: row.daily_rate,
    startsOn: row.daily_plan_starts_on,
    endsOn: row.daily_plan_ends_on,
    note: row.daily_plan_note,
  });
}

export function parseDailyPlanInput(input: DailyPlanInput): { ok: true; plan: DailyRentPlan } | { ok: false; error: string } {
  const rate = Number(input.dailyRate);
  const startsOn = day(input.startsOn);
  if (!Number.isFinite(rate) || rate <= 0) return { ok: false, error: "Enter a daily rate above $0." };
  if (!startsOn) return { ok: false, error: "Enter a start date." };
  const endsOn = input.endsOn == null || input.endsOn === "" ? null : day(input.endsOn);
  if (input.endsOn && !endsOn) return { ok: false, error: "End date must be a calendar day." };
  if (endsOn && endsOn < startsOn) return { ok: false, error: "End date cannot be before the start date." };
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : null;
  return { ok: true, plan: { dailyRate: Math.round(rate * 100) / 100, startsOn, endsOn, note } };
}

/** Public and default renter copy must stay weekly-only. */
export const PUBLIC_DAILY_COPY = /\$\s*\d+(?:\.\d+)?\s*\/\s*day|\bdaily rent\b|\bper day\b|\bdaily plan\b/i;
