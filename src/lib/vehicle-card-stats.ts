/**
 * Vehicle card stats (plan step 6, Dolmar t985u, Dec 4 2026). Pure. For each
 * vehicle: money earned this year (recorded payments, the same collectedOn
 * rule the owner portal and cash totals use), utilization over the last 30
 * days, and what is next (on rent with the next payment date, or available).
 * Earned is money, so the server sends it to Owners only.
 */
import { collectedOn, etDay } from "@/lib/money-rules";
import { addDaysISO } from "@/lib/rent-standing";
import { inFleetDays, rentedDaysAndRates, type PerformanceSwap } from "@/lib/fleet-performance";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { revenueCentsOfCollected, type PassThroughIndex } from "@/lib/pass-through";

export type VehicleCardStat = {
  vehicleId: string;
  /** Null when the viewer may not see money. */
  earnedYearCents: number | null;
  /** 0 to 100, days on rent in the last 30 days. */
  utilizationPct: number;
  next: { kind: "on_rent"; nextPaymentDue: string | null } | { kind: "available" };
};

type Pay = { id?: unknown; type?: unknown; notes?: unknown; vehicle_id?: unknown; rental_id?: unknown; status?: unknown; paid_date?: unknown; due_date?: unknown; net_collected?: unknown; amount?: unknown; refunded_amount?: unknown };
type Rent = { id?: unknown; vehicle_id?: unknown; status?: unknown; start_date?: unknown; end_date?: unknown; next_payment_due?: unknown };

const ymd = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

function swapCarOnDay(rentalId: string, day: string, swaps: readonly PerformanceSwap[], fallback: string | null): string | null {
  const mine = swaps.filter((s) => String(s.rentalId ?? s.rental_id ?? "") === rentalId && (s.completedAt ?? s.completed_at)).slice()
    .sort((a, b) => String(a.completedAt ?? a.completed_at).localeCompare(String(b.completedAt ?? b.completed_at)));
  if (!mine.length || !day) return fallback;
  const done = mine.filter((s) => (etDay(String(s.completedAt ?? s.completed_at)) ?? String(s.completedAt ?? s.completed_at).slice(0, 10)) <= day);
  if (!done.length) return String(mine[0]!.fromVehicleId ?? mine[0]!.from_vehicle_id ?? fallback ?? "") || fallback;
  return String(done[done.length - 1]!.toVehicleId ?? done[done.length - 1]!.to_vehicle_id ?? fallback ?? "") || fallback;
}

export function buildVehicleCardStats(input: { today: string; vehicleIds: readonly string[]; payments: readonly Pay[]; rentals: readonly Rent[]; showMoney: boolean; passThrough?: PassThroughIndex | null; swaps?: readonly PerformanceSwap[]; createdAt?: Readonly<Record<string, unknown>> }): VehicleCardStat[] {
  const { today } = input;
  const year = today.slice(0, 4);
  const windowFrom = addDaysISO(today, -29);
  const rentalVehicle = new Map(input.rentals.map((r) => [String(r.id), r.vehicle_id == null ? null : String(r.vehicle_id)]));
  const earned = new Map<string, number>();
  for (const p of input.payments) {
    const got = collectedOn(p as never);
    if (!got || !got.day.startsWith(`${year}-`)) continue;
    const rentalId = p.rental_id == null ? "" : String(p.rental_id);
    const rent = String(p.type ?? "rent").toLowerCase() === "rent" || String(p.type ?? "").toLowerCase() === "reservation";
    const swapped = rent && rentalId && (input.swaps ?? []).some((s) => String(s.rentalId ?? s.rental_id ?? "") === rentalId);
    const covered = String(p.due_date ?? p.paid_date ?? "").slice(0, 10);
    const vid = swapped
      ? swapCarOnDay(rentalId, covered, input.swaps ?? [], rentalVehicle.get(rentalId) ?? null)
      : (p.vehicle_id != null ? String(p.vehicle_id) : rentalVehicle.get(rentalId) ?? null);
    if (!vid) continue;
    // Toll and ticket money counts only our fee (lib/pass-through.ts).
    const collected = Math.round(got.net * 100);
    const amount = Math.round(Number(p.amount ?? 0) * 100);
    const cents = revenueCentsOfCollected({ id: p.id == null ? null : String(p.id), type: p.type == null ? null : String(p.type), notes: p.notes == null ? null : String(p.notes) }, Number.isFinite(amount) && amount > 0 ? amount : collected, collected, input.passThrough);
    earned.set(vid, (earned.get(vid) ?? 0) + cents);
  }
  const { days: rentedDays } = rentedDaysAndRates(input.rentals, { from: windowFrom, through: today }, today, input.swaps ?? []);
  return input.vehicleIds.map((vehicleId) => {
    const mine = input.rentals.filter((r) => String(r.vehicle_id ?? "") === vehicleId && String(r.status ?? "") !== "cancelled");
    const days = rentedDays.get(vehicleId) ?? new Set<string>();
    const fleetDays = input.createdAt ? Math.max(1, inFleetDays(input.createdAt[vehicleId], { from: windowFrom, through: today }, today)) : 30;
    const onRent = mine.find((r) => String(r.status ?? "") === "active");
    return {
      vehicleId,
      earnedYearCents: input.showMoney ? earned.get(vehicleId) ?? 0 : null,
      utilizationPct: Math.round((days.size / fleetDays) * 100),
      next: onRent ? { kind: "on_rent", nextPaymentDue: ymd(onRent.next_payment_due) } : { kind: "available" },
    };
  });
}

/** The three short lines a card shows: Earned 2026 $1,234 · Used 30 Days 87% · Next Payment Dec 10, 2026. */
export function vehicleCardLines(stat: VehicleCardStat | null | undefined, year: string): { label: string; value: string }[] {
  if (!stat) return [];
  const out: { label: string; value: string }[] = [];
  if (stat.earnedYearCents != null) out.push({ label: `Earned ${year}`, value: formatEarnings(stat.earnedYearCents) });
  out.push({ label: "Utilization", value: `${stat.utilizationPct}%` });
  out.push(stat.next.kind === "on_rent"
    ? { label: "Next Payment", value: stat.next.nextPaymentDue ? formatEarningsDate(stat.next.nextPaymentDue) : "Not Set" }
    : { label: "Next Rental", value: "Available" });
  return out;
}

