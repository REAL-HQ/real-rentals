/**
 * Pricing suggestions (Dolmar t993u, Dec 4 2026). Pure, staff only, read only.
 * Suggests a weekly and a daily rate per vehicle from our own numbers: last 90
 * days utilization and rent collected per rented day (fleet-performance.ts, the
 * same collectedOn rule as Earnings), the vehicle's current weekly rate, and
 * the daily plan rates we already charge. Nothing here changes a price.
 */
import type { PerformanceRow } from "@/lib/fleet-performance";

export type PricingSignal = "raise" | "hold" | "lower" | "no_rate";
export const PRICING_SIGNAL_LABEL: Record<PricingSignal, string> = { raise: "Raise", hold: "Hold", lower: "Lower", no_rate: "No Rate" };

export type PricingRow = {
  vehicleId: string;
  utilizationPct: number;
  daysRented: number;
  collectedPerDay: number | null;
  weeklyRate: number | null;
  suggestedWeekly: number | null;
  dailyRate: number | null;
  suggestedDaily: number | null;
  signal: PricingSignal;
  reason: string;
};

const to5 = (v: number) => Math.round(v / 5) * 5;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Daily plan rate as a share of weekly/7, from the plans we already run. 1 when there are none. */
export function dailyPremium(plans: readonly { dailyRate: number; weeklyRate: number | null }[]): number {
  const ratios = plans.filter((p) => p.weeklyRate && p.weeklyRate > 0 && p.dailyRate > 0).map((p) => p.dailyRate / (p.weeklyRate! / 7));
  const m = median(ratios);
  return m == null ? 1 : Math.round(m * 100) / 100;
}

export function buildPricingSuggestions(input: {
  vehicles: readonly { id: string; weeklyRate: number | null; dailyPlanRate: number | null }[];
  performance: readonly PerformanceRow[];
  premium: number;
}): { rows: PricingRow[]; fleetMedianWeekly: number | null } {
  const perf = new Map(input.performance.map((r) => [r.vehicleId, r]));
  const fleetMedianWeekly = median(input.vehicles.map((v) => v.weeklyRate ?? 0).filter((w) => w > 0));
  const floor = fleetMedianWeekly ? fleetMedianWeekly * 0.85 : 0;
  const rows = input.vehicles.map((v): PricingRow => {
    const p = perf.get(v.id);
    const utilizationPct = p?.utilizationPct ?? 0;
    const daysRented = p?.daysRented ?? 0;
    const collectedPerDay = p?.avgDailyRate ?? null;
    const w = v.weeklyRate && v.weeklyRate > 0 ? v.weeklyRate : null;
    const base = { vehicleId: v.id, utilizationPct, daysRented, collectedPerDay, weeklyRate: w, dailyRate: v.dailyPlanRate ?? (w ? Math.round((w / 7) * input.premium) : null) };
    if (!w) return { ...base, suggestedWeekly: null, suggestedDaily: null, signal: "no_rate", reason: "Set a weekly rate first." };
    const windowDays = p?.windowDays ?? 90;
    const windowLabel = windowDays === 90 ? "the last 90 days" : `the last ${windowDays} days`;
    if (windowDays < 30) {
      return { ...base, suggestedWeekly: w, suggestedDaily: Math.round((w / 7) * input.premium), signal: "hold", reason: `In fleet ${windowDays} days. Hold until 30 days.` };
    }
    let signal: PricingSignal = "hold";
    let next = w;
    let reason = "Booked steadily at this rate.";
    if (collectedPerDay != null && daysRented >= 14 && collectedPerDay < (w / 7) * 0.85) {
      reason = "Collected less than the rate. Check overdue rent before changing price.";
    } else if (utilizationPct >= 90) {
      signal = "raise"; next = to5(w * 1.05); reason = `Rented 90% or more of ${windowLabel}.`;
    } else if (utilizationPct < 40) {
      signal = "lower"; next = Math.max(to5(w * 0.9), to5(floor)); reason = `Rented under 40% of ${windowLabel}.`;
    } else if (utilizationPct < 70) {
      signal = "lower"; next = Math.max(to5(w * 0.95), to5(floor)); reason = `Rented under 70% of ${windowLabel}.`;
    }
    if (signal === "lower" && next >= w) { signal = "hold"; next = w; reason = "Already near the fleet floor."; }
    return { ...base, suggestedWeekly: next, suggestedDaily: Math.round((next / 7) * input.premium), signal, reason };
  });
  return { rows, fleetMedianWeekly };
}
