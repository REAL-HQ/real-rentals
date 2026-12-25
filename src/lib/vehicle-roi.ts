/**
 * Earnings > ROI: all-in invested cost against lifetime operating earnings.
 * Purchase and onboarding expenses stay in these figures. Overview operating
 * totals leave them out. Pure: no reads and no writes. Amounts are whole cents.
 */
import type { OwnerPnlView, PnlCarRow } from "@/lib/owner-pnl-range";
import { capitalCentsFromExpenseGroups } from "@/lib/vehicle-purchase-expense";
import { vehicleEarningPotential, type VehicleEarningPotential } from "@/lib/vehicle-earning-potential";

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
  weeklyRate: number | null;
  potential: VehicleEarningPotential | null;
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
  cars?: { id: string; label: string }[];
};

export type VehicleRoiTotals = {
  purchaseCostCents: number;
  lifetimeRevenueCents: number;
  operatingCostsCents: number;
  operatingNetCents: number;
  netAfterPurchaseCents: number;
  payback: VehicleRoiPayback;
  annualPotentialCents: number;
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
  const purchaseCostCents = capitalCentsFromExpenseGroups(car.expenseParts);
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
    weeklyRate: car.weeklyRate ?? null,
    potential: vehicleEarningPotential(car.weeklyRate, (car.fixedMonthly?.gpsCents ?? 0) + (car.fixedMonthly?.commercialCents ?? 0) + (car.fixedMonthly?.renterCents ?? 0)),
  };
}

function sumRows(rows: readonly Pick<VehicleRoiRow, "purchaseCostCents" | "lifetimeRevenueCents" | "operatingCostsCents" | "operatingNetCents" | "netAfterPurchaseCents">[]) {
  return rows.reduce(
    (sum, row) => ({
      purchaseCostCents: sum.purchaseCostCents + row.purchaseCostCents,
      lifetimeRevenueCents: sum.lifetimeRevenueCents + row.lifetimeRevenueCents,
      operatingCostsCents: sum.operatingCostsCents + row.operatingCostsCents,
      operatingNetCents: sum.operatingNetCents + row.operatingNetCents,
      netAfterPurchaseCents: sum.netAfterPurchaseCents + row.netAfterPurchaseCents,
    }),
    { purchaseCostCents: 0, lifetimeRevenueCents: 0, operatingCostsCents: 0, operatingNetCents: 0, netAfterPurchaseCents: 0 },
  );
}

function specialRow(id: "company" | "archived", label: string, parts: ReturnType<typeof sumRows>, cars?: { id: string; label: string }[]): VehicleRoiSpecialRow {
  return {
    id,
    label,
    ...parts,
    payback: paybackOf(parts.operatingNetCents, parts.purchaseCostCents),
    ...(cars ? { cars } : {}),
  };
}

function annualPotentialOf(rows: readonly VehicleRoiRow[]): number {
  return rows.reduce((sum, row) => sum + (row.potential?.annualCents ?? 0), 0);
}

function totalsOf(parts: ReturnType<typeof sumRows>, annualPotentialCents = 0): VehicleRoiTotals {
  return { ...parts, payback: paybackOf(parts.operatingNetCents, parts.purchaseCostCents), annualPotentialCents };
}

function hasMoney(parts: ReturnType<typeof sumRows>): boolean {
  return parts.purchaseCostCents !== 0 || parts.lifetimeRevenueCents !== 0 || parts.operatingCostsCents !== 0 || parts.operatingNetCents !== 0;
}

/**
 * All-time ROI from the Owner P&L. `view` still holds purchase and onboarding
 * in expense totals so Invested can be read from each car's expense parts.
 * Company Costs and Archived Vehicles sit on the table so the Total row and
 * the KPI cards are the whole business.
 */
export function buildVehicleRoi(view: OwnerPnlView, tollsCents = 0): VehicleRoiReport {
  const live: VehicleRoiRow[] = [];
  const gone: VehicleRoiRow[] = [];
  for (const car of view.cars.filter((row) => row.id && row.id !== "none")) {
    const row = carRow(car);
    if (car.inFleet === false) gone.push(row);
    else live.push(row);
  }
  const archivedParts = sumRows(gone);
  const archived = gone.length
    ? specialRow("archived", "Archived Vehicles", archivedParts, gone.map((row) => ({ id: row.id, label: row.label })))
    : null;
  const noCar = view.current.vehicles.find((row) => row.id === "none")?.expenseCents ?? 0;
  const fees = view.current.feesCents ?? 0;
  const spare = view.fixed?.current?.spareCents ?? 0;
  // tollsCents is the unrepaid pass-through balance. A bill the renter already paid is not a company cost.
  const companyOperatingCents = fees + Math.max(0, tollsCents) + spare + noCar;
  const carRevenue = [...live, ...gone].reduce((sum, row) => sum + row.lifetimeRevenueCents, 0);
  const lifetimeRevenueCents = view.current.revenueCents != null && view.current.refundsCents != null
    ? view.current.revenueCents - view.current.refundsCents
    : carRevenue;
  const companyRevenueCents = lifetimeRevenueCents - carRevenue;
  const companyParts = {
    purchaseCostCents: 0,
    lifetimeRevenueCents: companyRevenueCents,
    operatingCostsCents: companyOperatingCents,
    operatingNetCents: companyRevenueCents - companyOperatingCents,
    netAfterPurchaseCents: companyRevenueCents - companyOperatingCents,
  };
  const company = hasMoney(companyParts) ? specialRow("company", "Company Costs", companyParts) : null;
  const carParts = sumRows([...live, ...gone]);
  const operatingCostsCents = carParts.operatingCostsCents + companyOperatingCents;
  const operatingNetCents = lifetimeRevenueCents - operatingCostsCents;
  const totals = totalsOf({
    purchaseCostCents: carParts.purchaseCostCents,
    lifetimeRevenueCents,
    operatingCostsCents,
    operatingNetCents,
    netAfterPurchaseCents: operatingNetCents - carParts.purchaseCostCents,
  }, annualPotentialOf([...live, ...gone]));
  return { rows: live, archived, company, totals, companyOperatingCents };
}

/** Manager ROI from vehicle_pl rows plus purchase and onboarding expenses. No Fixed Costs. */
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
    weeklyRate?: number | null;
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
      weeklyRate: car.weeklyRate ?? null,
      potential: vehicleEarningPotential(car.weeklyRate, (() => { const fixed = (car as { fixedMonthly?: { gpsCents: number; commercialCents: number; renterCents: number } }).fixedMonthly; return (fixed?.gpsCents ?? 0) + (fixed?.commercialCents ?? 0) + (fixed?.renterCents ?? 0); })()),
    };
  });
  const live = mapped.filter((_, i) => input.cars[i]?.inFleet !== false);
  const gone = mapped.filter((_, i) => input.cars[i]?.inFleet === false);
  const archivedParts = sumRows(gone);
  const archived = gone.length ? specialRow("archived", "Archived Vehicles", archivedParts, gone.map((row) => ({ id: row.id, label: row.label }))) : null;
  const totals = totalsOf(sumRows(mapped), annualPotentialOf(mapped));
  return { rows: live, archived, company: null, totals, companyOperatingCents: 0 };
}
