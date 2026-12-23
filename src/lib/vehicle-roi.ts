/**
 * Earnings > Vehicle ROI: invested cost (Purchase + Onboarding) against
 * lifetime operating earnings. Those investment rows stay in these figures.
 * Overview operating totals leave them out. Pure: no reads and no writes.
 * Amounts are whole cents.
 */
import type { OwnerPnlView, PnlCarRow } from "@/lib/owner-pnl-range";
import { capitalOrOnboardingCentsFromExpenseGroups } from "@/lib/vehicle-purchase-expense";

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

export type VehicleRoiSpecialRow = {
  id: "company" | "archived";
  label: string;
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
  archived: VehicleRoiSpecialRow | null;
  company: VehicleRoiSpecialRow | null;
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
  const purchaseCostCents = capitalOrOnboardingCentsFromExpenseGroups(car.expenseParts);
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

function specialRow(id: "company" | "archived", label: string, parts: Omit<VehicleRoiSpecialRow, "id" | "label" | "payback" | "operatingNetCents" | "netAfterPurchaseCents"> & { operatingNetCents?: number }): VehicleRoiSpecialRow {
  const operatingNetCents = parts.operatingNetCents ?? parts.lifetimeRevenueCents - parts.operatingCostsCents;
  return {
    id,
    label,
    purchaseCostCents: parts.purchaseCostCents,
    lifetimeRevenueCents: parts.lifetimeRevenueCents,
    operatingCostsCents: parts.operatingCostsCents,
    operatingNetCents,
    netAfterPurchaseCents: operatingNetCents - parts.purchaseCostCents,
    payback: paybackOf(operatingNetCents, parts.purchaseCostCents),
  };
}

function sumRows(rows: readonly Pick<VehicleRoiRow, "purchaseCostCents" | "lifetimeRevenueCents" | "operatingCostsCents">[]) {
  return {
    purchaseCostCents: rows.reduce((sum, row) => sum + row.purchaseCostCents, 0),
    lifetimeRevenueCents: rows.reduce((sum, row) => sum + row.lifetimeRevenueCents, 0),
    operatingCostsCents: rows.reduce((sum, row) => sum + row.operatingCostsCents, 0),
  };
}

/**
 * All-time Vehicle ROI from the Owner P&L. `view` still holds purchase and
 * onboarding in expense totals so Invested can be read from each car's
 * expense parts. Company Costs (Stripe fees, tolls, Spare Trackers, expenses
 * with no car) and Archived Vehicles sit on the table so Operating Net and
 * Net After Investment match the whole business.
 */
export function buildVehicleRoi(view: OwnerPnlView, tollsCents = 0): VehicleRoiReport {
  const fleet: VehicleRoiRow[] = [];
  const gone: VehicleRoiRow[] = [];
  for (const car of view.cars) {
    if (!car.id || car.id === "none") continue;
    const row = carRow(car);
    if (car.inFleet === false) gone.push(row);
    else fleet.push(row);
  }
  const archivedSum = sumRows(gone);
  const archived = gone.length
    ? specialRow("archived", "Archived Vehicles", archivedSum)
    : null;
  const carRevenue = fleet.reduce((sum, row) => sum + row.lifetimeRevenueCents, 0) + archivedSum.lifetimeRevenueCents;
  const carOperating = fleet.reduce((sum, row) => sum + row.operatingCostsCents, 0) + archivedSum.operatingCostsCents;
  const carInvested = fleet.reduce((sum, row) => sum + row.purchaseCostCents, 0) + archivedSum.purchaseCostCents;
  const noCar = view.current.vehicles.find((row) => row.id === "none")?.expenseCents ?? 0;
  const fees = view.current.feesCents ?? 0;
  const spare = view.fixed?.current?.spareCents ?? 0;
  const companyOperatingCents = fees + Math.max(0, tollsCents) + spare + noCar;
  const lifetimeRevenueCents = view.current.revenueCents != null && view.current.refundsCents != null
    ? view.current.revenueCents - view.current.refundsCents
    : carRevenue;
  const companyRevenueCents = lifetimeRevenueCents - carRevenue;
  const company = companyOperatingCents !== 0 || companyRevenueCents !== 0
    ? specialRow("company", "Company Costs", {
      purchaseCostCents: 0,
      lifetimeRevenueCents: companyRevenueCents,
      operatingCostsCents: companyOperatingCents,
    })
    : null;
  const operatingCostsCents = carOperating + companyOperatingCents;
  const operatingNetCents = lifetimeRevenueCents - operatingCostsCents;
  const totals: VehicleRoiTotals = {
    purchaseCostCents: carInvested,
    lifetimeRevenueCents,
    operatingCostsCents,
    operatingNetCents,
    netAfterPurchaseCents: operatingNetCents - carInvested,
    payback: paybackOf(operatingNetCents, carInvested),
  };
  return { rows: fleet, archived, company, totals, companyOperatingCents };
}

/** Manager Vehicle ROI from vehicle_pl rows plus purchase and onboarding expenses. No Fixed Costs. */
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
    inFleet?: boolean;
  }[];
}): VehicleRoiReport {
  const mapped: VehicleRoiRow[] = input.cars.map((car) => {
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
  const fleet = mapped.filter((_, i) => input.cars[i]?.inFleet !== false);
  const gone = mapped.filter((_, i) => input.cars[i]?.inFleet === false);
  const archivedSum = sumRows(gone);
  const archived = gone.length ? specialRow("archived", "Archived Vehicles", archivedSum) : null;
  const all = [...fleet, ...gone];
  const purchaseCostCents = all.reduce((sum, row) => sum + row.purchaseCostCents, 0);
  const lifetimeRevenueCents = all.reduce((sum, row) => sum + row.lifetimeRevenueCents, 0);
  const operatingCostsCents = all.reduce((sum, row) => sum + row.operatingCostsCents, 0);
  const operatingNetCents = lifetimeRevenueCents - operatingCostsCents;
  return {
    rows: fleet,
    archived,
    company: null,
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
