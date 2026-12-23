/**
 * Earnings > Vehicle ROI: purchase cost against lifetime operating earnings.
 * Purchase expenses stay in these figures. Overview operating totals leave
 * them out. Pure: no reads and no writes. Amounts are whole cents.
 */
import type { OwnerPnlView, PnlCarRow } from "@/lib/owner-pnl-range";
import { purchaseCentsFromExpenseGroups } from "@/lib/vehicle-purchase-expense";

export type VehicleRoiPayback = { kind: "none" } | { kind: "paid" } | { kind: "pct"; pct: number };

export type VehicleRoiRow = {
  id: string;
  label: string;
  year: number | null;
  make: string | null;
  model: string | null;
  plate: string | null;
  vinLast6: string | null;
  thumbnailPath: string | null;
  purchaseCostCents: number;
  lifetimeRevenueCents: number;
  operatingCostsCents: number;
  operatingNetCents: number;
  netAfterPurchaseCents: number;
  payback: VehicleRoiPayback;
};

export type VehicleRoiTotals = {
  purchaseCostCents: number;
  lifetimeRevenueCents: number;
  operatingCostsCents: number;
  operatingNetCents: number;
  netAfterPurchaseCents: number;
  payback: VehicleRoiPayback;
};

export type VehicleRoiReport = {
  rows: VehicleRoiRow[];
  totals: VehicleRoiTotals;
  companyOperatingCents: number;
};

export function paybackOf(operatingNetCents: number, purchaseCostCents: number): VehicleRoiPayback {
  if (!purchaseCostCents) return { kind: "none" };
  if (operatingNetCents >= purchaseCostCents) return { kind: "paid" };
  return { kind: "pct", pct: Math.round((operatingNetCents / purchaseCostCents) * 1000) / 10 };
}

export function paybackLabel(payback: VehicleRoiPayback): string {
  if (payback.kind === "none") return "-";
  if (payback.kind === "paid") return "Paid Off";
  return `${payback.pct}%`;
}

function carRefunds(car: PnlCarRow): number {
  if (car.refundsCents != null) return car.refundsCents;
  const fixed = car.fixedCents ?? 0;
  return car.revenueCents - car.expenseCents - fixed - car.netCents;
}

function carRow(car: PnlCarRow): VehicleRoiRow {
  const purchaseCostCents = purchaseCentsFromExpenseGroups(car.expenseParts);
  const lifetimeRevenueCents = car.revenueCents - carRefunds(car);
  const operatingCostsCents = (car.expenseCents - purchaseCostCents) + (car.fixedCents ?? 0);
  const operatingNetCents = lifetimeRevenueCents - operatingCostsCents;
  return {
    id: car.id,
    label: car.label,
    year: car.year ?? null,
    make: car.make ?? null,
    model: car.model ?? null,
    plate: car.plate ?? null,
    vinLast6: car.vinLast6 ?? null,
    thumbnailPath: car.thumbnailPath ?? null,
    purchaseCostCents,
    lifetimeRevenueCents,
    operatingCostsCents,
    operatingNetCents,
    netAfterPurchaseCents: operatingNetCents - purchaseCostCents,
    payback: paybackOf(operatingNetCents, purchaseCostCents),
  };
}

/**
 * All-time Vehicle ROI from the Owner P&L. `view` still holds purchase in
 * expense totals so Purchase Cost can be read from each car's expense parts.
 * Company costs (Stripe fees, tolls, Spare Trackers, expenses with no car)
 * sit on the fleet totals so Operating Net matches Overview All Time Actual
 * Net after purchase is left out of Overview.
 */
export function buildVehicleRoi(view: OwnerPnlView, tollsCents = 0): VehicleRoiReport {
  const rows = view.cars.filter((car) => car.id && car.id !== "none").map(carRow);
  const purchaseCostCents = rows.reduce((sum, row) => sum + row.purchaseCostCents, 0);
  const carRevenue = rows.reduce((sum, row) => sum + row.lifetimeRevenueCents, 0);
  const carOperating = rows.reduce((sum, row) => sum + row.operatingCostsCents, 0);
  const noCar = view.current.vehicles.find((row) => row.id === "none")?.expenseCents ?? 0;
  const fees = view.current.feesCents ?? 0;
  const spare = view.fixed?.current?.spareCents ?? 0;
  const companyOperatingCents = fees + Math.max(0, tollsCents) + spare + noCar;
  const lifetimeRevenueCents = view.current.revenueCents != null && view.current.refundsCents != null
    ? view.current.revenueCents - view.current.refundsCents
    : carRevenue;
  const operatingCostsCents = carOperating + companyOperatingCents;
  const operatingNetCents = lifetimeRevenueCents - operatingCostsCents;
  const totals: VehicleRoiTotals = {
    purchaseCostCents,
    lifetimeRevenueCents,
    operatingCostsCents,
    operatingNetCents,
    netAfterPurchaseCents: operatingNetCents - purchaseCostCents,
    payback: paybackOf(operatingNetCents, purchaseCostCents),
  };
  return { rows, totals, companyOperatingCents };
}

/** Manager Vehicle ROI from vehicle_pl rows plus purchase expenses. No Fixed Costs. */
export function buildManagerVehicleRoi(input: {
  cars: readonly {
    id: string;
    label: string;
    year?: number | null;
    make?: string | null;
    model?: string | null;
    plate?: string | null;
    vinLast6?: string | null;
    thumbnailPath?: string | null;
    revenueCents: number;
    expenseCents: number;
    maintenanceCents: number;
    purchaseCostCents: number;
  }[];
}): VehicleRoiReport {
  const rows: VehicleRoiRow[] = input.cars.map((car) => {
    const operatingCostsCents = Math.max(0, car.expenseCents - car.purchaseCostCents) + car.maintenanceCents;
    const operatingNetCents = car.revenueCents - operatingCostsCents;
    return {
      id: car.id,
      label: car.label,
      year: car.year ?? null,
      make: car.make ?? null,
      model: car.model ?? null,
      plate: car.plate ?? null,
      vinLast6: car.vinLast6 ?? null,
      thumbnailPath: car.thumbnailPath ?? null,
      purchaseCostCents: car.purchaseCostCents,
      lifetimeRevenueCents: car.revenueCents,
      operatingCostsCents,
      operatingNetCents,
      netAfterPurchaseCents: operatingNetCents - car.purchaseCostCents,
      payback: paybackOf(operatingNetCents, car.purchaseCostCents),
    };
  });
  const purchaseCostCents = rows.reduce((sum, row) => sum + row.purchaseCostCents, 0);
  const lifetimeRevenueCents = rows.reduce((sum, row) => sum + row.lifetimeRevenueCents, 0);
  const operatingCostsCents = rows.reduce((sum, row) => sum + row.operatingCostsCents, 0);
  const operatingNetCents = lifetimeRevenueCents - operatingCostsCents;
  return {
    rows,
    companyOperatingCents: 0,
    totals: {
      purchaseCostCents,
      lifetimeRevenueCents,
      operatingCostsCents,
      operatingNetCents,
      netAfterPurchaseCents: operatingNetCents - purchaseCostCents,
      payback: paybackOf(operatingNetCents, purchaseCostCents),
    },
  };
}
