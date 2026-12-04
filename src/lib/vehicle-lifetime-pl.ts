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

export type VehicleLifetimePl = { revenue: number; expenses: number; maintenance: number; net: number; days_on_rent: number };

type Pay = { vehicle_id?: unknown; rental_id?: unknown; status?: unknown; paid_date?: unknown; net_collected?: unknown; amount?: unknown; refunded_amount?: unknown };
type PlRow = { vehicle_id?: unknown; revenue?: unknown; expenses?: unknown; maintenance?: unknown; net?: unknown; days_on_rent?: unknown };

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Lifetime revenue for one vehicle in dollars, rounded to cents. */
export function vehicleLifetimeRevenue(vehicleId: string, rentalIds: readonly string[], payments: readonly Pay[]): number {
  const rentals = new Set(rentalIds);
  let cents = 0;
  for (const p of payments) {
    const mine = (p.vehicle_id != null && String(p.vehicle_id) === vehicleId) || (p.vehicle_id == null && p.rental_id != null && rentals.has(String(p.rental_id)));
    if (!mine) continue;
    const got = collectedOn(p as never);
    if (got) cents += Math.round(got.net * 100);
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
}): VehicleLifetimePl | null {
  const revenue = vehicleLifetimeRevenue(input.vehicleId, input.rentalIds, input.payments);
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
