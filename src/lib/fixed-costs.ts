// Fixed Costs: monthly insurance and GPS tracker tally. Pure, no I/O.
import { etDay } from "@/lib/money-rules";
import { bookingWeeklyRate } from "@/lib/booking-weekly-rate";
import { waiverWeeklyFor } from "@/lib/by-vehicle-waiver";
import type { AgreementWaiverLink } from "@/lib/owner-pnl";
import { ACTIVE_GPS_TRACKERS, FLEET_INSURANCE, RENTERS_INSURANCE, SPARE_GPS_TRACKERS, fixedCostDisplayLabel, gpsDisplayLabel } from "@/lib/insurance-labels";
//
// Rows are computed live from vehicles, active rentals and the cost lines in
// fixed_cost_items, so a new car or renter appears at once. Anything that
// should cost money but has no line is a Missing Cost row, never a guessed $0.
//
// Insurance follows the renter: one row per active rental (the renter's
// policy). GPS follows the car: one row per car still in the fleet. A default
// line (per-car amount) fills every car or renter without its own line.
// Lines still marked active on an ended rental or an archived car keep
// counting, flagged, because the bill keeps coming until someone ends it.

// Per car targets set by Dolmar (Nov 28 2026): keep at least $100 a month per car
// for maintenance, and every car should net at least $1,000 a month.
export const MAINTENANCE_RESERVE_PER_CAR = 100;
export const NET_GOAL_PER_CAR = 1000;

/**
 * The Owner's fleet-wide monthly net goal per car (Earnings > Overview > By Vehicle > Goal). One value
 * in app_settings; NET_GOAL_PER_CAR is the default when nothing is saved. Every car carries it as
 * `fleetGoal`, so By Vehicle, Fixed > Vehicles and the P&L reserve rule all read the same number.
 */
export const NET_GOAL_SETTING = "fixed_costs_net_goal";
export const NET_GOAL_MAX = 100000;

/** The saved goal in dollars, or the default when it is missing or not a sane number. */
export function cleanNetGoal(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= NET_GOAL_MAX ? Math.round(n * 100) / 100 : NET_GOAL_PER_CAR;
}

/**
 * Owner override for one car. reserve: a fixed monthly reserve for this car (it
 * is not reduced automatically). goal: this car's own monthly net goal. A blank
 * (null) part means use the rule: $100 reserve that shrinks as needed to keep
 * the car at the goal.
 */
export type CarOverride = { reserve?: number | null; goal?: number | null };
export const CAR_OVERRIDES_SETTING = "fixed_costs_car_overrides";

export type FixedCostKind = "insurance" | "gps";
export type FixedCostScope = "vehicle" | "rental" | "fleet" | "default";
export type FixedCostFrequency = "weekly" | "monthly" | "quarterly" | "semiannual" | "annual";

export const FIXED_COST_KINDS: readonly FixedCostKind[] = ["insurance", "gps"];
export const FIXED_COST_FREQUENCIES: readonly FixedCostFrequency[] = ["weekly", "monthly", "quarterly", "semiannual", "annual"];

export const FIXED_COSTS_COPY = {
  title: "Fixed Costs",
  insurance: "Insurance",
  gps: "GPS",
  grandTotal: "Monthly Costs",
  insuranceTotal: "Insurance",
  gpsTotal: "GPS",
  next30: "Next 30 Days",
  missingCost: "Missing Cost",
  addCost: "Add Cost",
  editCost: "Edit Cost",
  endCost: "End Cost",
  save: "Save",
  cancel: "Cancel",
  defaults: "Defaults",
  defaultShort: "Default",
  noVehicles: "No Vehicles",
  vehiclesAt: "Vehicles At",
  search: "Search",
  searchPlaceholder: "Search Vehicle, Plate, VIN, Renter",
  noMatches: "No Matches",
  totalsAllVehicles: "Totals Are For All Vehicles",
  setAside: "Set Aside",
  full: "Full",
  reserveHint: "Up to $100 a month per vehicle for maintenance. It shrinks as needed, down to $0, to keep a vehicle at its goal, unless an Override sets it.",
  sections: "Sections",
  defaultGps: ACTIVE_GPS_TRACKERS,
  defaultInsurance: "Default Insurance",
  fleetLine: "Fleet Line",
  addFleetLine: "Add Line",
  notSet: "Not Set",
  rentalEnded: "Rental Ended",
  archived: "Archived",
  usesDefault: "Default",
  fleetPolicy: FLEET_INSURANCE,
  setupNeeded: "Setup Needed",
  setupHint: "Fixed Costs needs a database update before costs can be saved.",
  unnamed: "Unnamed Renter",
  noVehicle: "No Vehicle",
  monthly: "Monthly",
  amount: "Amount",
  frequency: "Billed",
  dueDate: "Next Due",
  provider: "Provider",
  notes: "Notes",
  renter: "Renter",
  vehicle: "Vehicle",
  status: "Status",
  undatedNote: "lines with no due date are counted at their monthly amount",
  roamlyTotal: FLEET_INSURANCE,
  renterTotal: RENTERS_INSURANCE,
  reserveTotal: "Reserve",
  withReserve: "With Reserve",
  /** The reserve is a projected set-aside for maintenance, not money spent (Dolmar, Nov 30 2026). */
  reserveBasis: "Projected Set-Aside, Not Incurred",
  withoutReserve: "Without Reserve",
  perCar: "Vehicles",
  perVehicle: "Per Vehicle",
  perCarHint: "Commercial insurance and fleet lines are split evenly across vehicles",
  roamly: FLEET_INSURANCE,
  renterPolicy: RENTERS_INSURANCE,
  reserve: "Reserve",
  monthlyCost: "Monthly Cost",
  revenue: "Revenue",
  net: "Net",
  goal: "Goal",
  netGoal: "Net Goal",
  month: "Month",
  goalMet: "Met",
  goalBelow: "Below",
  goalBelowTip: "below goal",
  goalUnknown: "Unknown",
  goalIncomplete: "Missing Cost",
  totalRow: "All Vehicles",
  grandTotalRow: "Total",
  spares: "Spares",
  expenses: "Expenses",
  commercial: "Commercial",
  split: "Split",
  add: "Add",
  noPolicyYet: "No Policy Yet",
  noRenterPolicies: "No Renters Insurance Yet",
  commercialHint: "The commercial insurance policy is split evenly across every vehicle. The policy lists no premium per vehicle.",
  gpsHint: "A tracker fee only for a vehicle with a tracker installed. Trackers not in a vehicle are spares and stay fleet overhead.",
  noGps: "No GPS",
  spareTrackers: SPARE_GPS_TRACKERS,
  spareHint: "Billed trackers beyond one per vehicle. Fleet overhead, not charged to any one vehicle.",
  afterOverhead: "After Overhead",
  override: "Override",
  overrideReserve: "Reserve Override",
  overrideGoal: "Goal Override",
  overrideHint: "Leave blank to use the rule. A reserve override stays fixed and is never cut.",
  clearOverride: "Clear Override",
  reduced: "Reduced",
  target: "Target",
  byMonth: "Net By Month",
  byMonthHint: "Net per car for each month against the goal",
  colRent: "Rent",
  rentMonthly: "Monthly Price",
  perMonth: "/mo",
  perWeek: "/wk",
  fromWeekly: "from",
  rentFromWeekly: "From Weekly",
  // Renamed from "Revenue" (Dolmar t870u): the column is carLeftover = Rent - Monthly Cost,
  // a projection from today's rates, not collected money. Formula unchanged.
  colRevenue: "Projected Profit",
  projectedBasis: "Projected Monthly From Current Rates. Not Date Filtered.",
  colGps: "GPS",
  colCommercial: FLEET_INSURANCE,
  colRenter: RENTERS_INSURANCE,
  colReserve: "Reserve (Maintenance)",
  netNote: "Revenue is verified collections for the month. Net is revenue minus Monthly Cost minus other car expenses. The Reserve shrinks as needed, down to $0, to keep a car at its goal, unless an Override sets it. Insurance and GPS bills are not counted twice. Monthly Cost uses today's monthly amounts for every month.",
} as const;

/** GPS tile subline: "11 Vehicles", "1 Vehicle", or "" when no vehicle has a tracker fee counted. */
export function gpsCarsLabel(count: number | null | undefined): string {
  const n = Number(count ?? 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  return `${n} ${n === 1 ? "Car" : "Cars"}`;
}

/** A fleet GPS line for spare trackers (billed ahead, not on any one vehicle). */
export function isSpareTrackerLine(item: Pick<FixedCostItem, "kind" | "scope" | "label">): boolean {
  return item.kind === "gps" && item.scope === "fleet" && /spare/i.test(item.label ?? "");
}

/**
 * How many trackers a Spare Trackers line bills (Dolmar t857u). The line has no
 * quantity field, so read a count in its label ("Spare Trackers (6)"), else
 * its monthly amount over the per tracker price (the Default GPS) when that
 * comes out whole, else "6 trackers" in its notes. Null when none tells.
 */
export function spareTrackerCount(item: Pick<FixedCostItem, "label" | "notes" | "amount" | "frequency">, perTrackerMonthly: number | null | undefined): number | null {
  const fromText = (text: string | null | undefined) => {
    const m = /(\d+)\s*(?:spare\s+)?trackers?\b/i.exec(text ?? "") ?? /\((\d+)\)/.exec(text ?? "");
    return m ? Number(m[1]) : null;
  };
  const fromLabel = fromText(item.label);
  if (fromLabel != null) return fromLabel;
  const monthly = monthlyAmount(Number(item.amount), item.frequency);
  if (perTrackerMonthly && perTrackerMonthly > 0 && monthly > 0) {
    const n = monthly / perTrackerMonthly;
    if (Math.abs(n - Math.round(n)) < 0.01) return Math.round(n);
  }
  const fromNotes = fromText(item.notes);
  if (fromNotes != null) return fromNotes;
  return null;
}

/** "6 Spares", "1 Spare", "" with none; "Spares" when the count is unknown but spares are billed. */
export function sparesLabel(count: number | null | undefined, billed: boolean): string {
  if (count == null) return billed ? "Spares" : "";
  if (count <= 0) return "";
  return `${count} ${count === 1 ? "Spare" : "Spares"}`;
}

/** "Spare Trackers (6)" when the count is known. */
export function withTrackerCount(label: string, count: number | null | undefined): string {
  return count != null && count > 0 ? `${label} (${count})` : label;
}

/** Fixed Costs page sections, one tab each (Dolmar t856u, Nov 29 2026). Kept in the URL as &section=. */
export const FIXED_COST_SECTIONS = [
  { id: "vehicles", label: "Vehicles" },
  { id: "commercial", label: FLEET_INSURANCE },
  { id: "renter", label: RENTERS_INSURANCE },
  { id: "gps", label: "GPS" },
  { id: "reserve", label: "Reserve" },
] as const;
export type FixedCostSection = (typeof FIXED_COST_SECTIONS)[number]["id"];

/** The section in the URL, or Vehicles when it is missing or unknown. */
export function resolveFixedCostSection(raw: unknown): FixedCostSection {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (FIXED_COST_SECTIONS.find((s) => s.id === v)?.id ?? "vehicles") as FixedCostSection;
}

type SearchVehicle = { year?: number | null; make?: string | null; model?: string | null; plate?: string | null; vin?: string | null } | null | undefined;

/**
 * Text a Fixed Costs row is searched by: year, make, model, plate, the VIN and
 * its last 6, the renter, and any line label or provider.
 */
export function fixedCostSearchText(input: { vehicle?: SearchVehicle; renter?: string | null; label?: string | null; provider?: string | null }): string {
  const v = input.vehicle ?? null;
  const vin = v?.vin ?? "";
  return [v?.year, v?.make, v?.model, v?.plate, vin, vin ? vin.slice(-6) : "", input.renter, input.label, input.provider]
    .filter((x) => x != null && String(x).trim() !== "")
    .join(" ")
    .toLowerCase();
}

/** True when every word of the search is found in the row. An empty search matches every row. */
export function matchesFixedCostSearch(query: string, text: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => text.includes(w));
}

export const FREQUENCY_LABELS: Record<FixedCostFrequency, string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannual: "6 Months",
  annual: "Yearly",
};

export const KIND_LABELS: Record<FixedCostKind, string> = { insurance: "Insurance", gps: "GPS" };

/** Vehicle statuses that are out of the fleet: no GPS row unless a line still bills. */
export const OUT_OF_FLEET_STATUSES = ["sold", "retired", "totaled", "archived"] as const;
/** Rental statuses whose renter carries an insurance policy we pay for. */
export const INSURED_RENTAL_STATUSES = ["active"] as const;

export type FixedCostItem = {
  id: string;
  kind: FixedCostKind;
  scope: FixedCostScope;
  vehicle_id: string | null;
  rental_id: string | null;
  label: string | null;
  provider: string | null;
  amount: number;
  frequency: FixedCostFrequency;
  next_due_on: string | null;
  active: boolean;
  notes: string | null;
  /** Trackers billed on a fleet GPS line. Spares = this count minus trackers installed in in-fleet cars. */
  quantity?: number | null;
  /** Last save. Check Policy compares it with the rental's latest car or policy change. */
  updated_at?: string | null;
};

export type FixedCostVehicle = {
  id: string;
  year: number | null;
  make: string | null;
  model: string | null;
  license_plate: string | null;
  vin: string | null;
  status: string | null;
  archived_at: string | null;
  /** vehicles.created_at. Overview prorates a mid-month addition from this day. */
  created_at?: string | null;
  /** Listed weekly rate, used for expected revenue when nobody is renting the car. */
  weekly_rate?: number | null;
  /** The car's set monthly price (Vehicles > Pricing). When set, it is the car's monthly Rent. */
  monthly_rate?: number | string | null;
  gps_provider?: string | null;
  gps_device_id?: string | null;
  gps_serial?: string | null;
  gps_imei?: string | null;
  gps_status?: string | null;
  gps_installed_on?: string | null;
};

/** A tracker is on the car when any device field is filled, or status says installed or active. */
export function trackerInstalled(v: Pick<FixedCostVehicle, "gps_provider" | "gps_device_id" | "gps_serial" | "gps_imei" | "gps_status">): boolean {
  const filled = [v.gps_provider, v.gps_device_id, v.gps_serial, v.gps_imei].some((x) => String(x ?? "").trim() !== "");
  const status = String(v.gps_status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return filled || status === "installed" || status === "active";
}

/** Share of the month a tracker fee covers, from gps_installed_on when that day is mid-month. */
export function trackerMonthShare(installedOn: string | null | undefined, today: string): number {
  const day = installedOn ? String(installedOn).slice(0, 10) : null;
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return 1;
  const month = today.slice(0, 7);
  if (day.slice(0, 7) > month) return 0;
  if (day.slice(0, 7) < month) return 1;
  const dim = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  return (dim - Number(day.slice(8, 10)) + 1) / dim;
}

export type FixedCostRental = {
  id: string;
  vehicle_id: string | null;
  status: string;
  renter: string | null;
  /** The rental's weekly rate. */
  weekly_rate?: number | null;
  application_id?: string | null;
};

export type FixedCostRowStatus = "set" | "default" | "missing" | "fleet" | "rental_ended" | "archived";

export type FixedCostRow = {
  key: string;
  kind: FixedCostKind;
  /** Spare Trackers lines only: how many trackers the line bills. Null when it cannot be told. */
  trackerCount?: number | null;
  /** The line that prices this row (own line or the default). Null when Missing or Fleet Policy. */
  itemId: string | null;
  /** Where a new line for this row would be saved. */
  target: { scope: FixedCostScope; vehicleId: string | null; rentalId: string | null };
  vehicleId: string | null;
  vehicle: { year: number | null; make: string | null; model: string | null; plate: string | null; vin: string | null } | null;
  renter: string | null;
  label: string | null;
  provider: string | null;
  /** Original scope of the saved line, for its display name only. */
  sourceScope?: FixedCostScope;
  amount: number | null;
  frequency: FixedCostFrequency | null;
  nextDueOn: string | null;
  notes?: string | null;
  /** Normalized monthly cost; null when Missing or covered by a fleet line. */
  monthly: number | null;
  status: FixedCostRowStatus;
  /** The renter's car or policy changed after this cost was saved, or a Skip left a reminder. */
  checkPolicy?: boolean;
};

export type FixedCostTotals = {
  /** Roamly plus renter policies. */
  insuranceMonthly: number;
  /** Fleet-wide insurance lines (Roamly). */
  roamlyMonthly: number;
  /** One policy per renter. */
  renterPolicyMonthly: number;
  /** Maintenance reserve for every car in the fleet. */
  reserveMonthly: number;
  /** Bills plus the reserve. */
  withReserveMonthly: number;
  carCount: number;
  /** Cars actually carrying a commercial insurance share (in service, on the policy). */
  commercialCars: number;
  gpsMonthly: number;
  /** Fleet level tracker lines (Spare Trackers): billed but not charged to any one car. Part of gpsMonthly. */
  spareMonthly: number;
  /** How many spare trackers the Spare Trackers lines bill (0 with none). Null when a line's count cannot be told. */
  spareCount: number | null;
  grandMonthly: number;
  next30: number;
  undatedLines: number;
  missingInsurance: number;
  missingGps: number;
  /** Cars whose GPS tracker fee is counted in gpsMonthly (one per car; Spare Trackers are not cars). */
  gpsCars: number;
};

/** One car in the fleet: every monthly cost that lands on it. A null part is a Missing Cost. */
export type FixedCostCar = {
  vehicleId: string;
  vehicle: FixedCostRow["vehicle"];
  renter: string | null;
  /** This car's even share of the fleet insurance lines (Roamly). */
  roamly: number | null;
  /** The renter's own policy on this car. 0 when nobody is renting it. */
  /** Sum of this car's renter policy lines. 0 when its renter has none. */
  renterPolicy: number;
  /** This car's tracker plus its even share of fleet tracker lines. */
  gps: number | null;
  /** Reserve target for this car: $100, or the owner's override. */
  reserve: number;
  /** True when the owner set this car's reserve by hand. */
  reserveOverridden: boolean;
  /** The owner's goal for this car, when it differs from the $1,000 default. */
  goalOverride: number | null;
  /** The fleet-wide monthly net goal in force (the saved Goal, else NET_GOAL_PER_CAR). */
  fleetGoal?: number;
  /** Weekly rate for the budget: the active rental's, else the car's listed rate. Null when neither is set. */
  weeklyRate: number | null;
  /** The car's own weekly rate (vehicles.weekly_rate). Null when it is not set. */
  listedWeeklyRate: number | null;
  /** The Damage Waiver inside the booking's weekly rate ("Incl. $35 Waiver"), as By Vehicle shows it. Display only. */
  waiverWeekly?: number | null;
  /** The car's set monthly price, when one is set. */
  monthlyRate: number | null;
  /** Where Rent comes from: the car's monthly price, or weeklyRate x 52 / 12 when no monthly price is set. */
  rentSource: "monthly" | "weekly" | null;
  /** Expected monthly rent: the car's monthly price, else weeklyRate x 52 / 12. Null when there is no rate. */
  expectedRevenue: number | null;
  /** Sum of the known parts. */
  total: number;
  /** False when any part is a Missing Cost. */
  complete: boolean;
  /** vehicles.status. Overview leaves onboarding cars out of monthly fixed costs. */
  status?: string | null;
  /** vehicles.created_at. Overview prorates a mid-month addition from this day. */
  createdAt?: string | null;
};

export type FixedCostsReport = {
  today: string;
  /** The fleet-wide monthly net goal per car in force: the Owner's saved Goal, else NET_GOAL_PER_CAR. */
  netGoal: number;
  rows: FixedCostRow[];
  cars: FixedCostCar[];
  /** Renters in an insured rental with no policy line. Not an error: not every renter has a policy we pay for. */
  rentersWithoutPolicy: { rentalId: string; vehicleId: string | null; vehicle: FixedCostRow["vehicle"]; renter: string | null }[];
  defaults: Record<FixedCostKind, FixedCostItem | null>;
  totals: FixedCostTotals;
  /** Insurance follow-ups (Check Policy, reminders, No Insurance). Absent when not loaded. */
  insurance?: {
    followUps: import("./insurance-cost-sync").InsuranceFollowUp[];
    /** Insured renters with no cost row, leaving out No Insurance ones. */
    missingCount: number;
  };
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Monthly equivalent: weekly x 52 / 12, quarterly / 3, 6 months / 6, yearly / 12. */
export function monthlyAmount(amount: number, frequency: FixedCostFrequency): number {
  const a = Number(amount);
  if (!Number.isFinite(a) || a < 0) return 0;
  switch (frequency) {
    case "weekly": return round2((a * 52) / 12);
    case "monthly": return round2(a);
    case "quarterly": return round2(a / 3);
    case "semiannual": return round2(a / 6);
    case "annual": return round2(a / 12);
  }
}

function parseDay(d: string): Date {
  return new Date(`${d.slice(0, 10)}T12:00:00Z`);
}
function fmtDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function addMonthsUtc(d: Date, months: number, anchorDay: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(anchorDay, last), 12));
}
function step(d: Date, frequency: FixedCostFrequency, anchorDay: number): Date {
  if (frequency === "weekly") return new Date(d.getTime() + 7 * 86400000);
  const months = frequency === "monthly" ? 1 : frequency === "quarterly" ? 3 : frequency === "semiannual" ? 6 : 12;
  return addMonthsUtc(d, months, anchorDay);
}

/**
 * Payment dates in [today, today + days). A due date in the past rolls
 * forward by the billing cycle (it was presumably paid), so a stale date
 * still predicts the next bill.
 */
export function dueDatesWithin(nextDueOn: string, frequency: FixedCostFrequency, today: string, days = 30): string[] {
  const start = parseDay(today);
  const end = new Date(start.getTime() + days * 86400000);
  const anchorDay = parseDay(nextDueOn).getUTCDate();
  let d = parseDay(nextDueOn);
  let guard = 0;
  while (d < start && guard++ < 2000) d = step(d, frequency, anchorDay);
  const out: string[] = [];
  while (d < end && guard++ < 2000) {
    out.push(fmtDay(d));
    d = step(d, frequency, anchorDay);
  }
  return out;
}

/** What this line costs in the next `days` days: dated lines by their schedule, undated at the monthly amount. */
export function amountDueWithin(row: Pick<FixedCostRow, "amount" | "frequency" | "nextDueOn" | "monthly">, today: string, days = 30): { amount: number; dated: boolean } {
  if (row.amount == null || row.frequency == null) return { amount: 0, dated: false };
  if (!row.nextDueOn) return { amount: row.monthly ?? 0, dated: false };
  return { amount: round2(dueDatesWithin(row.nextDueOn, row.frequency, today, days).length * row.amount), dated: true };
}

function vehicleOf(v: FixedCostVehicle | undefined): FixedCostRow["vehicle"] {
  if (!v) return null;
  return { year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin };
}

function priced(item: FixedCostItem, status: FixedCostRowStatus): Pick<FixedCostRow, "itemId" | "label" | "provider" | "sourceScope" | "amount" | "frequency" | "nextDueOn" | "notes" | "monthly" | "status"> {
  return {
    itemId: item.id,
    label: item.label,
    provider: item.provider,
    ...(item.kind === "insurance" && item.scope === "vehicle" ? { sourceScope: item.scope } : {}),
    amount: Number(item.amount),
    frequency: item.frequency,
    nextDueOn: item.next_due_on,
    notes: item.notes,
    monthly: monthlyAmount(Number(item.amount), item.frequency),
    status,
  };
}

const UNPRICED = { itemId: null, label: null, provider: null, amount: null, frequency: null, nextDueOn: null, monthly: null } as const;

export function isInFleet(v: FixedCostVehicle): boolean {
  if (v.archived_at) return false;
  return !(OUT_OF_FLEET_STATUSES as readonly string[]).includes(String(v.status ?? ""));
}

/** Cars the fleet commercial policy covers today. Falls back to every in-fleet car when the policy notes name no change. */
function coveredFleetIds(vehicles: FixedCostVehicle[], notes: string | null): string[] {
  // Local import avoided: coverage lives in fixed-cost-period.ts, which imports this file.
  const change = parsePolicyChange(notes);
  const plates = (list: string[]) => new Set(list);
  if (!change) return vehicles.filter(isInFleet).map((v) => v.id);
  const removed = plates(change.removed);
  return vehicles.filter((v) => isInFleet(v) && !removed.has(String(v.license_plate ?? "").toUpperCase())).map((v) => v.id);
}

function parsePolicyChange(notes: string | null): { removed: string[] } | null {
  const text = String(notes ?? "");
  if (!/\beff(?:ective)?\b/i.test(text) || !/removing/i.test(text)) return null;
  const removedChunk = /removing\s+(.+?)(?:\s+eff|\.|$)/i.exec(text)?.[1] ?? "";
  const removed = [...removedChunk.toUpperCase().matchAll(/\b([A-Z0-9]{5,8})\b/g)].map((m) => m[1]!).filter((p) => /[A-Z]/.test(p) && /\d/.test(p));
  return removed.length ? { removed } : null;
}

export function buildFixedCosts(input: {
  today: string;
  vehicles: FixedCostVehicle[];
  rentals: FixedCostRental[];
  items: FixedCostItem[];
  overrides?: Record<string, CarOverride>;
  /** Damage Waiver choices on signed agreements, for the "Incl. $35 Waiver" line. Display only. */
  waivers?: readonly AgreementWaiverLink[];
  /** The Owner's saved fleet-wide monthly net goal per car. Omitted: NET_GOAL_PER_CAR. */
  goal?: number;
}): FixedCostsReport {
  const items = input.items.filter((i) => i.active);
  const vehicles = new Map(input.vehicles.map((v) => [v.id, v]));
  const defaults: Record<FixedCostKind, FixedCostItem | null> = {
    insurance: items.find((i) => i.kind === "insurance" && i.scope === "default") ?? null,
    gps: items.find((i) => i.kind === "gps" && i.scope === "default") ?? null,
  };
  const used = new Set<string>();
  const rows: FixedCostRow[] = [];
  const insured = input.rentals.filter((r) => (INSURED_RENTAL_STATUSES as readonly string[]).includes(r.status));
  const rentalsById = new Map(input.rentals.map((r) => [r.id, r]));
  const withoutPolicy: FixedCostsReport["rentersWithoutPolicy"] = [];

  // ---- Insurance: one row per active renter.
  for (const r of insured) {
    const own = items.find((i) => i.kind === "insurance" && i.scope === "rental" && i.rental_id === r.id)
      ?? (r.vehicle_id ? items.find((i) => i.kind === "insurance" && i.scope === "vehicle" && i.vehicle_id === r.vehicle_id && !used.has(i.id)) : undefined);
    const base = {
      key: `insurance:rental:${r.id}`,
      kind: "insurance" as const,
      target: { scope: "rental" as const, vehicleId: r.vehicle_id, rentalId: r.id },
      vehicleId: r.vehicle_id,
      vehicle: vehicleOf(r.vehicle_id ? vehicles.get(r.vehicle_id) : undefined),
      renter: r.renter,
    };
    if (own) {
      used.add(own.id);
      rows.push({ ...base, ...priced(own, "set") });
    } else {
      // Not every renter has a policy we pay for. No placeholder row: they are listed apart.
      withoutPolicy.push({ rentalId: r.id, vehicleId: r.vehicle_id, vehicle: base.vehicle, renter: r.renter });
    }
  }
  // Insurance lines not matched to an active renter still bill: show them flagged.
  for (const i of items) {
    if (i.kind !== "insurance" || used.has(i.id) || i.scope === "default" || i.scope === "fleet") continue;
    const rental = i.rental_id ? rentalsById.get(i.rental_id) : undefined;
    const vid = i.vehicle_id ?? rental?.vehicle_id ?? null;
    const v = vid ? vehicles.get(vid) : undefined;
    used.add(i.id);
    rows.push({
      key: `insurance:item:${i.id}`,
      kind: "insurance",
      target: { scope: i.scope, vehicleId: i.vehicle_id, rentalId: i.rental_id },
      vehicleId: vid,
      vehicle: vehicleOf(v),
      renter: rental?.renter ?? null,
      ...priced(i, i.scope === "rental" ? (rental?.status === "reserved" ? "set" : "rental_ended") : v && !isInFleet(v) ? "archived" : "set"),
    });
  }

  // ---- GPS: one row per car in the fleet.
  for (const v of input.vehicles) {
    const own = items.find((i) => i.kind === "gps" && i.scope === "vehicle" && i.vehicle_id === v.id);
    const inFleet = isInFleet(v);
    if (!inFleet && !own) continue;
    const renter = insured.find((r) => r.vehicle_id === v.id)?.renter ?? null;
    const base = {
      key: `gps:vehicle:${v.id}`,
      kind: "gps" as const,
      target: { scope: "vehicle" as const, vehicleId: v.id, rentalId: null },
      vehicleId: v.id,
      vehicle: vehicleOf(v),
      renter,
    };
    if (own) {
      used.add(own.id);
      rows.push({ ...base, ...priced(own, inFleet ? "set" : "archived") });
    } else if (!trackerInstalled(v)) {
      // No tracker on the car: no GPS cost. The billed tracker stays a spare.
      rows.push({ ...base, ...UNPRICED, monthly: 0, status: "default", label: FIXED_COSTS_COPY.noGps });
    } else if (defaults.gps) {
      const pricedRow = priced(defaults.gps, "default");
      const share = trackerMonthShare(v.gps_installed_on, input.today);
      rows.push({ ...base, ...pricedRow, monthly: pricedRow.monthly == null ? null : round2(pricedRow.monthly * share) });
    } else {
      rows.push({ ...base, ...UNPRICED, status: "missing" });
    }
  }

  // ---- Fleet-wide lines (a fleet policy, a tracker platform fee).
  const perTracker = defaults.gps ? monthlyAmount(Number(defaults.gps.amount), defaults.gps.frequency) : null;
  const installedCount = input.vehicles.filter((v) => isInFleet(v) && String(v.status ?? "").toLowerCase() !== "onboarding" && trackerInstalled(v)).length;
  for (const i of items) {
    if (i.scope !== "fleet") continue;
    const billed = i.quantity != null && Number.isFinite(Number(i.quantity)) ? Number(i.quantity) : null;
    const spareCount = isSpareTrackerLine(i) ? (billed != null ? Math.max(0, billed - installedCount) : spareTrackerCount(i, perTracker)) : null;
    const spareMonthly = isSpareTrackerLine(i) && billed != null && spareCount != null && perTracker != null ? round2(spareCount * perTracker) : null;
    const pricedRow = priced(i, "set");
    rows.push({
      ...(isSpareTrackerLine(i) ? { trackerCount: spareCount } : {}),
      key: `${i.kind}:fleet:${i.id}`,
      kind: i.kind,
      target: { scope: "fleet", vehicleId: null, rentalId: null },
      vehicleId: null,
      vehicle: null,
      renter: null,
      ...pricedRow,
      ...(spareMonthly != null ? { amount: spareMonthly, monthly: spareMonthly } : {}),
    });
  }

  let insuranceMonthly = 0;
  let roamlyMonthly = 0;
  let renterPolicyMonthly = 0;
  let gpsMonthly = 0;
  let spareMonthly = 0;
  let next30 = 0;
  let undatedLines = 0;
  const gpsCarIds = new Set<string>();
  for (const row of rows) {
    if (row.monthly == null) continue;
    if (row.kind === "insurance") {
      insuranceMonthly += row.monthly;
      if (row.target.scope === "fleet") roamlyMonthly += row.monthly;
      else renterPolicyMonthly += row.monthly;
    } else {
      gpsMonthly += row.monthly;
      if (row.target.scope === "fleet") spareMonthly += row.monthly;
      else if (row.target.vehicleId && (row.monthly ?? 0) > 0) gpsCarIds.add(row.target.vehicleId);
    }
    const due = amountDueWithin(row, input.today);
    next30 += due.amount;
    if (!due.dated) undatedLines++;
  }
  const spareRows = rows.filter((r) => r.trackerCount !== undefined);
  const spareCount = spareRows.some((r) => r.trackerCount == null) ? null : spareRows.reduce((sum, r) => sum + (r.trackerCount ?? 0), 0);
  const netGoal = cleanNetGoal(input.goal ?? NET_GOAL_PER_CAR);
  const cars = buildCars(rows, input.vehicles, insured, input.overrides ?? {}, input.today, input.waivers ?? []).map((c) => ({ ...c, fleetGoal: netGoal }));
  const reserveMonthly = round2(cars.reduce((sum, c) => sum + c.reserve, 0));
  return {
    today: input.today,
    netGoal,
    rows,
    cars,
    rentersWithoutPolicy: withoutPolicy,
    defaults,
    totals: {
      insuranceMonthly: round2(insuranceMonthly),
      roamlyMonthly: round2(roamlyMonthly),
      renterPolicyMonthly: round2(renterPolicyMonthly),
      gpsMonthly: round2(gpsMonthly),
      spareMonthly: round2(spareMonthly),
      spareCount,
      grandMonthly: round2(insuranceMonthly + gpsMonthly),
      reserveMonthly,
      withReserveMonthly: round2(insuranceMonthly + gpsMonthly + reserveMonthly),
      carCount: cars.length,
      commercialCars: cars.filter((c) => (c.roamly ?? 0) > 0).length,
      next30: round2(next30),
      undatedLines,
      missingInsurance: rows.filter((r) => r.kind === "insurance" && r.status === "missing").length,
      missingGps: rows.filter((r) => r.kind === "gps" && r.status === "missing").length,
      gpsCars: gpsCarIds.size,
    },
  };
}

/** Split a total evenly into `n` shares that add back to the total to the cent. */
export function evenShares(total: number, n: number): number[] {
  if (n <= 0) return [];
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  const extra = cents - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

/**
 * A car's monthly Rent on Fixed Costs (Dolmar t840u, Nov 29 2026): the car's own set monthly
 * price, read live from the vehicle record, so a price change shows on the next load. A car
 * with no monthly price falls back to its weekly rate x 52 / 12, marked From Weekly.
 */
export function carMonthlyRent(v: Pick<FixedCostVehicle, "monthly_rate">, weeklyRate: number | null): { amount: number | null; monthlyRate: number | null; source: "monthly" | "weekly" | null } {
  const monthlyRate = positiveRate(v.monthly_rate);
  if (monthlyRate != null) return { amount: monthlyRate, monthlyRate, source: "monthly" };
  if (weeklyRate != null) return { amount: monthlyAmount(weeklyRate, "weekly"), monthlyRate: null, source: "weekly" };
  return { amount: null, monthlyRate: null, source: null };
}

function positiveRate(n: number | string | null | undefined): number | null {
  const v = Number(n);
  return n != null && Number.isFinite(v) && v > 0 ? round2(v) : null;
}

/**
 * Monthly budget for one car (Fixed Costs page): expected rent from the weekly
 * rate, the fixed bills, and the reserve. The reserve shrinks (down to $0) to
 * keep the car at its goal, unless an Override sets it. No car expenses here;
 * those are on the P&L.
 */
export function carBudget(car: FixedCostCar, goal?: number): CarNetRow {
  return computeCarNet({ car, revenue: car.expectedRevenue, expenses: 0, goal });
}

/** Budget totals: monthly bills without and with the reserve that the rule applies. */
export function budgetTotals(cars: FixedCostCar[], goal?: number) {
  const rows = cars.map((c) => carBudget(c, goal));
  const sum = (f: (r: CarNetRow) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
  const known = rows.every((r) => r.revenue != null);
  return {
    rows,
    revenue: known ? sum((r) => r.revenue ?? 0) : null,
    gps: sum((r) => r.gpsCost),
    commercial: sum((r) => r.roamlyCost),
    renter: sum((r) => r.renterCost),
    reserve: sum((r) => r.reserveApplied),
    cost: sum((r) => r.cost),
    /** Rent from every car that has a rate. */
    rent: sum((r) => r.revenue ?? 0),
    /** What is left after every car's Monthly Cost, cars with no rent included. */
    leftover: round2(sum((r) => r.revenue ?? 0) - sum((r) => r.cost)),
    met: rows.filter((r) => r.status === "met").length,
  };
}

export type FixedCostOverheadLine = { key: string; kind: FixedCostKind; label: string; gps: number; commercial: number; renter: number; monthly: number; trackerCount?: number | null };

/**
 * One calculation for the Fixed Costs top cards and the Per Car table (Dolmar t837u, Nov 29 2026).
 * Cars carry their own costs; anything billed but not on a car (Spare Trackers, a tracker or
 * policy on a car that left the fleet) is an Overhead line shown under All Cars. The cards are
 * the All Cars totals plus those lines, so the cards and the table's Total always match.
 */
export function fixedCostSummary(report: { rows: FixedCostRow[]; cars: FixedCostCar[] }, goal?: number) {
  const budget = budgetTotals(report.cars, goal);
  const carIds = new Set(report.cars.map((c) => c.vehicleId));
  const onCar = (r: FixedCostRow) => {
    if (r.target.scope === "fleet") return r.kind === "insurance" && report.cars.length > 0;
    return r.vehicleId != null && carIds.has(r.vehicleId);
  };
  const overhead: FixedCostOverheadLine[] = report.rows
    .filter((r) => r.monthly != null && r.monthly !== 0 && !onCar(r))
    .map((r) => {
      const monthly = round2(r.monthly ?? 0);
      const commercial = r.kind === "insurance" && r.target.scope === "fleet" ? monthly : 0;
      const renter = r.kind === "insurance" && r.target.scope !== "fleet" ? monthly : 0;
      const plate = r.vehicle?.plate ? ` ${r.vehicle.plate}` : "";
      const label = r.kind === "insurance" ? fixedCostDisplayLabel(r) : (r.kind === "gps" ? gpsDisplayLabel(r.label) : null) ?? (r.label?.trim() || `${KIND_LABELS[r.kind]}${plate}`);
      return { key: r.key, kind: r.kind, label, gps: r.kind === "gps" ? monthly : 0, commercial, renter, monthly, ...(r.trackerCount !== undefined ? { trackerCount: r.trackerCount } : {}) };
    });
  const add = (f: (l: FixedCostOverheadLine) => number) => round2(overhead.reduce((sum, l) => sum + f(l), 0));
  const fleetCommercial = round2(report.rows.filter((r) => r.kind === "insurance" && r.target.scope === "fleet").reduce((sum, r) => sum + (r.monthly ?? 0), 0));
  const onboardingCommercial = round2(Math.max(0, fleetCommercial - budget.commercial - add((l) => l.commercial)));
  if (onboardingCommercial > 0) overhead.push({ key: "onboarding-commercial", kind: "insurance", label: FLEET_INSURANCE, gps: 0, commercial: onboardingCommercial, renter: 0, monthly: onboardingCommercial });
  const overheadTotals = { gps: add((l) => l.gps), commercial: add((l) => l.commercial), renter: add((l) => l.renter), monthly: add((l) => l.monthly) };
  const gps = round2(budget.gps + overheadTotals.gps);
  const commercial = round2(budget.commercial + overheadTotals.commercial);
  const renter = round2(budget.renter + overheadTotals.renter);
  const withoutReserve = round2(gps + commercial + renter);
  return {
    budget,
    overhead,
    overheadTotals,
    total: {
      gps,
      commercial,
      renter,
      reserve: budget.reserve,
      withoutReserve,
      withReserve: round2(withoutReserve + budget.reserve),
      rent: budget.rent,
      leftover: round2(budget.leftover - overheadTotals.monthly),
    },
  };
}

/** Projected Profit column (was "Revenue", Dolmar Nov 29 2026): the car's Rent minus its Monthly Cost. Null when the car has no rent. */
/**
 * How far a car is under its monthly net goal (its own override, else the
 * default), from the same row as the Revenue column and the Goal badge.
 * Null unless the car is Below.
 */
export function goalShortfall(row: Pick<CarNetRow, "status" | "net" | "goal">): number | null {
  if (row.status !== "below" || row.net == null) return null;
  const short = round2(row.goal - row.net);
  return short > 0 ? short : null;
}

/** Whole dollars for tight table cells: 1400 -> "$1,400", 19.72 -> "$20". */
export function wholeDollars(n: number): string {
  const r = Math.round(Math.abs(n));
  return `${n < 0 && r > 0 ? "-" : ""}$${r.toLocaleString("en-US")}`;
}

export function carLeftover(row: Pick<CarNetRow, "revenue" | "cost">): number | null {
  return row.revenue == null ? null : round2(row.revenue - row.cost);
}

/**
 * One car's projected monthly net, for tables outside the Fixed Costs page (Earnings > Overview > By Vehicle).
 * It is the Fixed Costs page's own row: carBudget for the costs and goal, carLeftover for the figure
 * ("Projected Profit" = Rent minus Monthly Cost), and the same Met / Below status as its Goal column.
 * Monthly, from today's rates; never date filtered. A car with no rent has no figure and no status.
 */
export type ProjectedCarNet = {
  /** Rent minus Monthly Cost for one month. Null when the car has no rent or rate. */
  netCents: number | null;
  /** The car's monthly net goal: its override, else the fleet goal (the saved Goal, default NET_GOAL_PER_CAR). */
  goalCents: number;
  goalOverridden: boolean;
  /** Null when the car has no rent or rate. */
  status: CarNetStatus | null;
};

export function projectedCarNet(car: FixedCostCar, goal?: number): ProjectedCarNet {
  const row = carBudget(car, goal);
  const profit = car.expectedRevenue == null ? null : carLeftover(row);
  return {
    netCents: profit == null ? null : Math.round(profit * 100),
    goalCents: Math.round(row.goal * 100),
    goalOverridden: row.goalOverridden,
    status: car.expectedRevenue == null ? null : row.status,
  };
}

/** The Goal column wording, shared by Fixed Costs and By Vehicle. */
export function goalStatusLabel(status: CarNetStatus | null | undefined): string | null {
  if (status == null) return null;
  if (status === "met") return FIXED_COSTS_COPY.goalMet;
  if (status === "below") return FIXED_COSTS_COPY.goalBelow;
  if (status === "incomplete") return FIXED_COSTS_COPY.goalIncomplete;
  return FIXED_COSTS_COPY.goalUnknown;
}

/**
 * Every monthly cost that lands on each car in the fleet: its share of the
 * fleet insurance lines (Roamly), its renter's policy, its own tracker fee (every car
 * carries one, installed or not; spare trackers stay fleet overhead), and the maintenance reserve. A car that is not in the
 * fleet is left out. Archived cars with a bill still show in the line tables.
 */
function buildCars(rows: FixedCostRow[], vehicles: FixedCostVehicle[], insured: FixedCostRental[], overrides: Record<string, CarOverride>, today: string, waivers: readonly AgreementWaiverLink[] = []): FixedCostCar[] {
  const fleet = vehicles.filter(isInFleet);
  const fleetLines = (kind: FixedCostKind) => rows.filter((r) => r.kind === kind && r.target.scope === "fleet");
  const fleetTotal = (kind: FixedCostKind) => round2(fleetLines(kind).reduce((sum, r) => sum + (r.monthly ?? 0), 0));
  const fleetNotes = fleetLines("insurance").map((r) => r.notes).filter(Boolean).join(" ") || null;
  const coveredToday = coveredFleetIds(vehicles, fleetNotes);
  const roamlyShares = fleetLines("insurance").length && coveredToday.length ? evenShares(fleetTotal("insurance"), coveredToday.length) : null;
  const roamlyOf = (id: string) => {
    if (!roamlyShares) return null;
    const at = coveredToday.indexOf(id);
    return at >= 0 ? roamlyShares[at]! : 0;
  };
  return fleet.map((v) => {
    const policies = rows.filter((r) => r.kind === "insurance" && r.target.scope !== "fleet" && r.vehicleId === v.id);
    const tracker = rows.find((r) => r.kind === "gps" && r.target.scope !== "fleet" && r.vehicleId === v.id);
    const renterPolicy = round2(policies.reduce((sum, r) => sum + (r.monthly ?? 0), 0));
    const onboardingCar = String(v.status ?? "").trim().toLowerCase() === "onboarding";
    // An onboarding car's commercial share stays in company overhead, not on the car.
    const roamly = onboardingCar ? 0 : roamlyOf(v.id);
    const gps = tracker?.monthly == null ? null : round2(tracker.monthly);
    const parts = [roamly, gps];
    const ov = overrides[v.id];
    const onboarding = onboardingCar;
    const born = etDay(v.created_at ?? null);
    const month = today.slice(0, 7);
    const dim = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    const reserveShare = onboarding ? 0 : born && born.slice(0, 7) === month ? (dim - Number(born.slice(8, 10)) + 1) / dim : born && born.slice(0, 7) > month ? 0 : 1;
    const reserve = ov?.reserve != null && Number.isFinite(ov.reserve) && ov.reserve >= 0 ? round2(ov.reserve) : round2(MAINTENANCE_RESERVE_PER_CAR * reserveShare);
    const goalOverride = ov?.goal != null && Number.isFinite(ov.goal) && ov.goal >= 0 ? round2(ov.goal) : null;
    const rental = insured.find((r) => r.vehicle_id === v.id);
    // The booking's weekly rate, the same rule as Earnings > By Vehicle (bookingWeeklyRate): the active
    // rental's rate, else the car's listed rate.
    const weeklyRate = bookingWeeklyRate(undefined, rental ? { weeklyRate: rental.weekly_rate } : null, v.weekly_rate).weeklyRate;
    const fromRental = bookingWeeklyRate(undefined, rental ? { weeklyRate: rental.weekly_rate } : null, v.weekly_rate).fromRental;
    const waiverWeekly = fromRental && rental ? waiverWeeklyFor(waivers, { id: rental.id, applicationId: rental.application_id ?? null }) : null;
    const rent = carMonthlyRent(v, weeklyRate);
    return {
      vehicleId: v.id,
      vehicle: vehicleOf(v),
      renter: rental?.renter ?? null,
      weeklyRate,
      listedWeeklyRate: positiveRate(v.weekly_rate),
      waiverWeekly,
      monthlyRate: rent.monthlyRate,
      rentSource: rent.source,
      expectedRevenue: rent.amount,
      roamly,
      renterPolicy,
      gps,
      reserve,
      reserveOverridden: ov?.reserve != null && reserve === round2(ov.reserve),
      goalOverride,
      total: round2(parts.reduce<number>((sum, p) => sum + (p ?? 0), 0) + renterPolicy + reserve),
      complete: parts.every((p) => p != null),
      status: v.status ?? null,
      createdAt: v.created_at ?? null,
    };
  });
}

export type CarNetStatus = "met" | "below" | "unknown" | "incomplete";

export type CarNetRow = {
  vehicleId: string;
  revenue: number | null;
  roamlyCost: number;
  renterCost: number;
  gpsCost: number;
  /** Monthly Cost with the reserve that was applied. */
  cost: number;
  /** Reserve target for the car. */
  reserveTarget: number;
  /** Reserve actually set aside: the target, cut as needed (down to $0) to protect the goal, unless the owner overrode it. */
  reserveApplied: number;
  /** True when the rule cut the reserve below its target. */
  reserveReduced: boolean;
  reserveOverridden: boolean;
  goalOverridden: boolean;
  /** Other car expenses in the month (repairs, registration, maintenance). Null when they could not be read. */
  expenses: number | null;
  net: number | null;
  goal: number;
  /** Net minus the goal (negative when short). */
  gap: number | null;
  status: CarNetStatus;
};

/**
 * One car's net for a month, or a part of one. `fraction` is the share of the
 * month covered (1 for a whole month). Costs, the reserve target and the goal
 * all scale by it, so Fixed Costs and the P&L use the same math. Revenue is
 * collections after refunds (null when unknown). `expenses` are the car's
 * other expenses (insurance and GPS already covered by Fixed Costs are not in it).
 * The reserve is what is left above the goal, from $0 up to its target,
 * unless the owner set it by hand.
 */
export function computeCarNet(input: {
  car: FixedCostCar; revenue: number | null | undefined; expenses: number | null | undefined; goal?: number; fraction?: number;
  /**
   * Share of the monthly GPS and insurance bills counted: 1 or 0, since they are flat fees booked in
   * full on the 1st. Defaults to `fraction`. The reserve set-aside is unchanged by it: it is still
   * worked out by the day, against the day-share of the bills, so it grows as it always has.
   */
  costFraction?: number;
}): CarNetRow {
  const car = input.car;
  const f = input.fraction ?? 1;
  const cf = input.costFraction ?? f;
  const goal = round2((car.goalOverride ?? input.goal ?? car.fleetGoal ?? NET_GOAL_PER_CAR) * f);
  const revenue = input.revenue == null ? null : round2(input.revenue);
  const expenses = input.expenses == null ? null : round2(input.expenses);
  const roamlyCost = round2((car.roamly ?? 0) * cf);
  const renterCost = round2(car.renterPolicy * cf);
  const gpsCost = round2((car.gps ?? 0) * cf);
  const reserveTarget = round2(car.reserve * f);
  const costBeforeReserve = round2(roamlyCost + renterCost + gpsCost);
  // The reserve is by the day: what is left above the goal after the day-share of the bills.
  const dailyCost = cf === f ? costBeforeReserve : round2(round2((car.roamly ?? 0) * f) + round2(car.renterPolicy * f) + round2((car.gps ?? 0) * f));
  const known = revenue != null && expenses != null;
  const applied = !known
    ? reserveTarget
    : car.reserveOverridden
      ? reserveTarget
      : round2(Math.min(reserveTarget, Math.max(0, round2(revenue - dailyCost - expenses) - goal)));
  const net = known ? round2(round2(revenue - costBeforeReserve - expenses) - applied) : null;
  let status: CarNetStatus;
  if (net == null) status = "unknown";
  else if (net < goal) status = "below";
  else status = car.complete ? "met" : "incomplete";
  return {
    vehicleId: car.vehicleId,
    revenue,
    roamlyCost,
    renterCost,
    gpsCost,
    cost: round2(costBeforeReserve + applied),
    reserveTarget,
    reserveApplied: applied,
    reserveReduced: !car.reserveOverridden && applied < reserveTarget,
    reserveOverridden: car.reserveOverridden,
    goalOverridden: car.goalOverride != null,
    expenses,
    net,
    goal,
    gap: net == null ? null : round2(net - goal),
    status,
  };
}

export type CarNetTotals = { revenue: number | null; cost: number; expenses: number | null; reserveApplied: number; reserveTarget: number; net: number | null; overhead: number; netAfterOverhead: number | null; goal: number; met: number; below: number };

/**
 * Net per car against the monthly goal. Revenue is the verified collections for
 * the month (null when it could not be read). Net is revenue minus the car's
 * costs minus other car expenses. The Reserve shrinks as needed, down to $0, to
 * keep a car at its goal, unless an Override sets it.
 */
export function buildCarNet(input: {
  cars: FixedCostCar[];
  revenueByVehicle: Record<string, number | null | undefined>;
  /** Fleet overhead not charged to any one car (Spare Trackers). Shown under the totals, never in a car's net. */
  overheadMonthly?: number;
  /** Car expenses other than insurance and GPS (those are already in Monthly Cost). */
  expensesByVehicle?: Record<string, number | null | undefined>;
  goal?: number;
  /** Share of the month covered. */
  fraction?: number;
  /** Share of the monthly bills counted (1 or 0). Defaults to `fraction`. */
  costFraction?: number;
}): { rows: CarNetRow[]; totals: CarNetTotals } {
  const rows = input.cars.map((car) => computeCarNet({
    car,
    revenue: input.revenueByVehicle[car.vehicleId],
    expenses: input.expensesByVehicle ? input.expensesByVehicle[car.vehicleId] : 0,
    goal: input.goal,
    fraction: input.fraction,
    costFraction: input.costFraction,
  }));
  const known = rows.every((r) => r.revenue != null && r.expenses != null);
  const overhead = round2((input.overheadMonthly ?? 0) * (input.costFraction ?? input.fraction ?? 1));
  return {
    rows,
    totals: {
      revenue: known ? round2(rows.reduce((sum, r) => sum + (r.revenue ?? 0), 0)) : null,
      cost: round2(rows.reduce((sum, r) => sum + r.cost, 0)),
      expenses: known ? round2(rows.reduce((sum, r) => sum + (r.expenses ?? 0), 0)) : null,
      reserveApplied: round2(rows.reduce((sum, r) => sum + r.reserveApplied, 0)),
      reserveTarget: round2(rows.reduce((sum, r) => sum + r.reserveTarget, 0)),
      net: known ? round2(rows.reduce((sum, r) => sum + (r.net ?? 0), 0)) : null,
      overhead,
      netAfterOverhead: known ? round2(rows.reduce((sum, r) => sum + (r.net ?? 0), 0) - overhead) : null,
      goal: round2(rows.reduce((sum, r) => sum + r.goal, 0)),
      met: rows.filter((r) => r.status === "met").length,
      below: rows.filter((r) => r.status === "below").length,
    },
  };
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2026-12-24 becomes Dec 24, 2026. Anything that is not a date comes back unchanged. */
export function formatDateUs(ymd: string | null | undefined): string {
  if (!ymd) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return ymd;
  const month = MONTH_SHORT[Number(m[2]) - 1];
  if (!month) return ymd;
  return `${month} ${Number(m[3])}, ${m[1]}`;
}

export const ROW_STATUS_LABELS: Record<FixedCostRowStatus, string> = {
  set: "Set",
  default: "Default",
  missing: "Missing Cost",
  fleet: FLEET_INSURANCE,
  rental_ended: "Rental Ended",
  archived: "Archived",
};

/** Validate a save request before it reaches the database. Returns an error label or null. */
export function fixedCostInputError(input: {
  kind: string;
  scope: string;
  vehicleId?: string | null;
  rentalId?: string | null;
  amount: number;
  frequency: string;
}): string | null {
  if (!(FIXED_COST_KINDS as readonly string[]).includes(input.kind)) return "Pick A Type";
  if (!["vehicle", "rental", "fleet", "default"].includes(input.scope)) return "Pick A Scope";
  if (!(FIXED_COST_FREQUENCIES as readonly string[]).includes(input.frequency)) return "Pick How Often";
  if (!Number.isFinite(input.amount) || input.amount < 0 || input.amount > 100000) return "Enter An Amount";
  if (input.scope === "vehicle" && !input.vehicleId) return "Pick A Vehicle";
  if (input.scope === "rental" && !input.rentalId) return "Pick A Renter";
  if ((input.scope === "fleet" || input.scope === "default") && (input.vehicleId || input.rentalId)) return "Fleet Lines Have No Vehicle";
  return null;
}
