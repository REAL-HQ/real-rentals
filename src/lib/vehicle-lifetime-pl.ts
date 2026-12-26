/**
 * Vehicle profile Lifetime P&L on the shared earnings math (plan step 6
 * follow-up, Dolmar t991u, Dec 4 2026). Pure.
 *
 * Revenue uses collectedOn from money-rules, the same rule behind the Earnings
 * hub, the vehicle cards and the owner portal: paid or refunded rows, net of
 * refunds. Expenses, Maintenance and Days On Rent still come from vehicle_pl,
 * with linked service taken back out of Maintenance exactly like the
 * Accounting Expenses tab (dedupeLinkedMaintenance). Read only.
 */
import { collectedOn } from "@/lib/money-rules";
import { dedupeLinkedMaintenance, type LinkedMaintenance } from "@/lib/accounting-overview";
import { revenueCentsOfCollected, type PassThroughIndex } from "@/lib/pass-through";

export type VehicleLifetimePl = { revenue: number; expenses: number; maintenance: number; net: number; days_on_rent: number };

type Pay = { id?: unknown; type?: unknown; notes?: unknown; vehicle_id?: unknown; rental_id?: unknown; status?: unknown; paid_date?: unknown; due_date?: unknown; net_collected?: unknown; amount?: unknown; refunded_amount?: unknown };
type Swap = { rental_id?: unknown; rentalId?: unknown; from_vehicle_id?: unknown; to_vehicle_id?: unknown; fromVehicleId?: unknown; toVehicleId?: unknown; completed_at?: unknown; completedAt?: unknown };
type PlRow = { vehicle_id?: unknown; revenue?: unknown; expenses?: unknown; maintenance?: unknown; net?: unknown; days_on_rent?: unknown };

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Lifetime revenue for one vehicle in dollars, rounded to cents. */
export function vehicleLifetimeRevenue(vehicleId: string, rentalIds: readonly string[], payments: readonly Pay[], passThrough?: PassThroughIndex | null, swaps: readonly Swap[] = []): number {
  const rentals = new Set(rentalIds);
  let cents = 0;
  for (const p of payments) {
    const rentalId = p.rental_id == null ? "" : String(p.rental_id);
    const rent = String(p.type ?? "rent").toLowerCase() === "rent" || String(p.type ?? "").toLowerCase() === "reservation";
    const swapped = rent && swaps.some((s) => String(s.rentalId ?? s.rental_id ?? "") === rentalId && (s.completedAt ?? s.completed_at));
    let car = p.vehicle_id == null ? null : String(p.vehicle_id);
    if (swapped) {
      const day = String(p.due_date ?? p.paid_date ?? "").slice(0, 10);
      const mineSwaps = swaps.filter((s) => String(s.rentalId ?? s.rental_id ?? "") === rentalId && (s.completedAt ?? s.completed_at)).slice()
        .sort((a, b) => String(a.completedAt ?? a.completed_at).localeCompare(String(b.completedAt ?? b.completed_at)));
      const done = mineSwaps.filter((s) => String(s.completedAt ?? s.completed_at).slice(0, 10) <= day);
      car = !done.length
        ? String(mineSwaps[0]?.fromVehicleId ?? mineSwaps[0]?.from_vehicle_id ?? car ?? "")
        : String(done[done.length - 1]?.toVehicleId ?? done[done.length - 1]?.to_vehicle_id ?? car ?? "");
    }
    const mine = car === vehicleId || (car == null && rentalId && rentals.has(rentalId));
    if (!mine) continue;
    const got = collectedOn(p as never);
    if (!got) continue;
    // Toll and ticket money counts only our fee (lib/pass-through.ts).
    const collected = Math.round(got.net * 100);
    const amount = Math.round(num(p.amount) * 100);
    cents += revenueCentsOfCollected({ id: p.id == null ? null : String(p.id), type: p.type == null ? null : String(p.type), notes: p.notes == null ? null : String(p.notes) }, amount || collected, collected, passThrough);
  }
  return cents / 100;
}

/** Null when vehicle_pl has no row and no payment counts, so the card stays hidden. */
export function buildVehicleLifetimePl(input: {
  vehicleId: string;
  rentalIds: readonly string[];
  payments: readonly Pay[];
  plRow: PlRow | null | undefined;
  linked: readonly LinkedMaintenance[] | null;
  /** Toll and ticket bills by payment row. Omitted: every payment counts in full. */
  passThrough?: PassThroughIndex | null;
  swaps?: readonly Swap[];
}): VehicleLifetimePl | null {
  const revenue = vehicleLifetimeRevenue(input.vehicleId, input.rentalIds, input.payments, input.passThrough, input.swaps ?? []);
  if (!input.plRow && revenue === 0) return null;
  const base = {
    vehicle_id: input.vehicleId,
    label: "",
    revenue,
    expenses: num(input.plRow?.expenses),
    maintenance: num(input.plRow?.maintenance),
    net: 0,
    days_on_rent: num(input.plRow?.days_on_rent),
  };
  const [row] = input.linked ? dedupeLinkedMaintenance([base], input.linked, null, null).rows : [base];
  const net = Math.round((row.revenue - row.expenses - row.maintenance) * 100) / 100;
  return { revenue: row.revenue, expenses: row.expenses, maintenance: row.maintenance, net, days_on_rent: row.days_on_rent };
}
