// Renewals: every date that expires, with cost totals. Pure rules, no database
// and no sends (Dolmar, Jan 2 2027: "reminders for important things expiring
// ... registration renewals ... the total amount owed for that and per vehicle").
//
// Sources, all existing columns:
//   Registration       vehicles.registration_expires_on
//   Fleet Insurance    vehicles.insurance_expires_on
//   License            applications.license_expiration, or the current
//                      license_front document's expires_at (soonest wins)
//   Renters Insurance  the current insurance document's expires_at, or
//                      applications.insurance_expires_on (soonest wins)
//   Inspection/Service maintenance_schedules next_due_on / next_due_miles
//                      (inspection when the category or item says inspect),
//                      and vehicles.last_oil_change_miles + oil_interval_miles
//                      when a car has no oil schedule.
//
// Est. Cost never invents a fee. Registration uses that car's last renewal
// (vehicle_expenses category "registration"; the first tag is "onboarding"
// and never counts), otherwise the staff "Registration Estimate" setting.
// Inspection and service use the last completed maintenance record of the
// same category. Insurance and renter items have no cost here.

export const RENEWALS_TIME_ZONE = "America/New_York";
export const RENEWAL_WINDOWS = [30, 60, 90] as const;
export type RenewalWindow = (typeof RENEWAL_WINDOWS)[number];
/** Due Soon: within 30 days, or within this many miles for a mileage item. */
export const DUE_SOON_DAYS = 30;
export const DUE_SOON_MILES = 1000;
/** Team reminder thresholds, in days left. 0 = the day it expires (or already expired). */
export const REMINDER_THRESHOLDS = [60, 30, 7, 0] as const;
export const RENEWAL_SETTINGS_KEY = "renewal_settings";
export const RENEWAL_REMINDERS_KEY = "renewal_reminders";
export const RENEWAL_REMINDER_KIND = "renewal_reminder";

export type RenewalKind = "registration" | "fleet_insurance" | "renter_license" | "renter_insurance" | "inspection" | "service";

export const RENEWAL_KIND_LABEL: Record<RenewalKind, string> = {
  registration: "Registration",
  fleet_insurance: "Fleet Insurance",
  renter_license: "License",
  renter_insurance: "Renters Insurance",
  inspection: "Inspection",
  service: "Service",
};

export const RENEWAL_KIND_ORDER: RenewalKind[] = ["registration", "fleet_insurance", "renter_license", "renter_insurance", "inspection", "service"];

export type RenewalStatus = "expired" | "due" | "ok";
export const RENEWAL_STATUS_LABEL: Record<RenewalStatus, string> = { expired: "Expired", due: "Due Soon", ok: "OK" };

export type CostSource = "last_renewal" | "estimate" | "last_service" | "set_estimate" | "none";

export type RenewalVehicle = {
  id: string;
  year: number | null;
  make: string | null;
  model: string | null;
  plate: string | null;
  vin: string | null;
  unitNumber: string | null;
};

export type RenewalItem = {
  key: string;
  kind: RenewalKind;
  /** Row label. Service rows keep the schedule's item exactly as typed. */
  label: string;
  vehicleId: string | null;
  renterName: string | null;
  renterId: string | null;
  dueOn: string | null;
  dueMiles: number | null;
  milesLeft: number | null;
  daysLeft: number | null;
  status: RenewalStatus;
  estCostCents: number | null;
  costSource: CostSource;
};

export type RenewalSettings = { registrationEstimateCents: number | null };

export type RenewalSourceVehicle = RenewalVehicle & {
  status: string | null;
  registrationExpiresOn: string | null;
  insuranceExpiresOn: string | null;
  currentOdometer: number | null;
  lastOilChangeMiles: number | null;
  oilIntervalMiles: number | null;
};

export type RenewalSourceRenter = {
  applicationId: string;
  vehicleId: string | null;
  name: string | null;
  licenseExpiration: string | null;
  insuranceExpiresOn: string | null;
  licenseDocExpiresAt: string | null;
  insuranceDocExpiresAt: string | null;
};

export type RenewalSourceSchedule = {
  id: string;
  vehicleId: string;
  item: string | null;
  category: string | null;
  nextDueOn: string | null;
  nextDueMiles: number | null;
};

export type RenewalSourceExpense = { vehicleId: string; category: string; amount: number | string | null; incurredOn: string | null };
export type RenewalSourceService = { vehicleId: string; category: string | null; totalCost: number | string | null; doneOn: string | null };

export type RenewalsInput = {
  today: string;
  vehicles: RenewalSourceVehicle[];
  renters: RenewalSourceRenter[];
  schedules: RenewalSourceSchedule[];
  registrationExpenses: RenewalSourceExpense[];
  services: RenewalSourceService[];
  settings: RenewalSettings;
};

export type RenewalWindowTotal = { days: RenewalWindow; count: number; costCents: number; unpriced: number };

export type RegistrationLine = {
  vehicleId: string;
  dueOn: string;
  daysLeft: number;
  status: RenewalStatus;
  estCostCents: number | null;
  costSource: CostSource;
};

export type RenewalsReport = {
  today: string;
  items: RenewalItem[];
  vehicles: RenewalVehicle[];
  expired: { count: number; costCents: number; unpriced: number };
  windows: RenewalWindowTotal[];
  registration: {
    lines: RegistrationLine[];
    totalCents: number;
    unpriced: number;
    estimateCents: number | null;
  };
  missingRegistration: RenewalVehicle[];
};

// ---------------------------------------------------------------- dates

export function parseIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return match[1] + "-" + match[2] + "-" + match[3];
}

export function renewalsToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: RENEWALS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year", "month", "day"].map((k) => parts.find((p) => p.type === k)!.value).join("-");
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso + "T00:00:00Z");
  const b = Date.parse(toIso + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000);
}

function soonest(...values: unknown[]): string | null {
  const dates = values.map(parseIsoDate).filter((d): d is string => !!d).sort();
  return dates[0] ?? null;
}

function miles(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

export function toCents(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

// ---------------------------------------------------------------- status

export function dateStatus(daysLeft: number): RenewalStatus {
  if (daysLeft < 0) return "expired";
  if (daysLeft <= DUE_SOON_DAYS) return "due";
  return "ok";
}

export function milesStatus(milesLeft: number): RenewalStatus {
  if (milesLeft < 0) return "expired";
  if (milesLeft <= DUE_SOON_MILES) return "due";
  return "ok";
}

const STATUS_RANK: Record<RenewalStatus, number> = { expired: 0, due: 1, ok: 2 };

function worse(a: RenewalStatus | null, b: RenewalStatus | null): RenewalStatus {
  if (!a) return b ?? "ok";
  if (!b) return a;
  return STATUS_RANK[a] <= STATUS_RANK[b] ? a : b;
}

/** Soonest first: dated items by date; a mileage-only item sits by its status (over first, then Due Soon ahead of dated OK items). */
export function compareRenewals(a: RenewalItem, b: RenewalItem): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  const ko = RENEWAL_KIND_ORDER.indexOf(a.kind) - RENEWAL_KIND_ORDER.indexOf(b.kind);
  if (ko) return ko;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function sortKey(item: RenewalItem): [number, number] {
  if (item.daysLeft != null) {
    // A mileage overrun on a dated item still sorts as expired.
    if (item.status === "expired" && item.daysLeft >= 0) return [0, -1];
    return [item.daysLeft < 0 ? 0 : 1, item.daysLeft];
  }
  if (item.status === "expired") return [0, -1];
  if (item.status === "due") return [1, DUE_SOON_DAYS];
  return [1, 100_000];
}

/** In the next N days: not expired, and the date is today through N days out (a mileage-only item counts when it is Due Soon). */
export function inWindow(item: RenewalItem, days: number): boolean {
  if (item.status === "expired") return false;
  if (item.daysLeft != null) return item.daysLeft <= days;
  return item.status === "due";
}

// ---------------------------------------------------------------- build

const INSPECTION = /inspect/i;

export function buildRenewals(input: RenewalsInput): RenewalsReport {
  const today = parseIsoDate(input.today) ?? input.today;
  const vehicles = input.vehicles.filter((v) => !/^(archived|retired)$/i.test(v.status ?? ""));
  const vehicleIds = new Set(vehicles.map((v) => v.id));
  const items: RenewalItem[] = [];

  const lastRenewal = new Map<string, { on: string; cents: number }>();
  for (const e of input.registrationExpenses) {
    if ((e.category ?? "").toLowerCase() !== "registration") continue;
    const cents = toCents(e.amount);
    if (cents == null || cents === 0) continue;
    const on = parseIsoDate(e.incurredOn) ?? "";
    const prev = lastRenewal.get(e.vehicleId);
    if (!prev || on > prev.on) lastRenewal.set(e.vehicleId, { on, cents });
  }
  const lastService = new Map<string, { on: string; cents: number }>();
  for (const s of input.services) {
    const cents = toCents(s.totalCost);
    if (cents == null || cents === 0) continue;
    const key = s.vehicleId + "|" + (s.category ?? "").toLowerCase();
    const on = parseIsoDate(s.doneOn) ?? "";
    const prev = lastService.get(key);
    if (!prev || on > prev.on) lastService.set(key, { on, cents });
  }
  const estimate = input.settings.registrationEstimateCents;

  const dated = (partial: Omit<RenewalItem, "daysLeft" | "status" | "milesLeft" | "dueMiles"> & { dueOn: string }): RenewalItem => {
    const daysLeft = daysBetween(today, partial.dueOn);
    return { ...partial, dueMiles: null, milesLeft: null, daysLeft, status: dateStatus(daysLeft) };
  };

  for (const v of vehicles) {
    const reg = parseIsoDate(v.registrationExpiresOn);
    if (reg) {
      const last = lastRenewal.get(v.id);
      const cost = last ? { estCostCents: last.cents, costSource: "last_renewal" as const } : estimate != null ? { estCostCents: estimate, costSource: "estimate" as const } : { estCostCents: null, costSource: "set_estimate" as const };
      items.push(dated({ key: "registration:" + v.id, kind: "registration", label: RENEWAL_KIND_LABEL.registration, vehicleId: v.id, renterName: null, renterId: null, dueOn: reg, ...cost }));
    }
    const ins = parseIsoDate(v.insuranceExpiresOn);
    if (ins) {
      items.push(dated({ key: "fleet_insurance:" + v.id, kind: "fleet_insurance", label: RENEWAL_KIND_LABEL.fleet_insurance, vehicleId: v.id, renterName: null, renterId: null, dueOn: ins, estCostCents: null, costSource: "none" }));
    }
  }

  for (const r of input.renters) {
    const vehicleId = r.vehicleId && vehicleIds.has(r.vehicleId) ? r.vehicleId : r.vehicleId ?? null;
    const lic = soonest(r.licenseExpiration, r.licenseDocExpiresAt);
    if (lic) items.push(dated({ key: "renter_license:" + r.applicationId, kind: "renter_license", label: RENEWAL_KIND_LABEL.renter_license, vehicleId, renterName: r.name, renterId: r.applicationId, dueOn: lic, estCostCents: null, costSource: "none" }));
    const ins = soonest(r.insuranceDocExpiresAt, r.insuranceExpiresOn);
    if (ins) items.push(dated({ key: "renter_insurance:" + r.applicationId, kind: "renter_insurance", label: RENEWAL_KIND_LABEL.renter_insurance, vehicleId, renterName: r.name, renterId: r.applicationId, dueOn: ins, estCostCents: null, costSource: "none" }));
  }

  const odometer = new Map(vehicles.map((v) => [v.id, miles(v.currentOdometer)]));
  const hasOilSchedule = new Set<string>();
  for (const s of input.schedules) {
    if (!vehicleIds.has(s.vehicleId)) continue;
    const category = (s.category ?? "").toLowerCase();
    if (category === "oil_change" || /oil/i.test(s.item ?? "")) hasOilSchedule.add(s.vehicleId);
    const dueOn = parseIsoDate(s.nextDueOn);
    const dueMiles = miles(s.nextDueMiles);
    const odo = odometer.get(s.vehicleId) ?? null;
    const milesLeft = dueMiles != null && odo != null ? dueMiles - odo : null;
    if (!dueOn && milesLeft == null) continue;
    const daysLeft = dueOn ? daysBetween(today, dueOn) : null;
    const inspection = INSPECTION.test(category) || INSPECTION.test(s.item ?? "");
    const kind: RenewalKind = inspection ? "inspection" : "service";
    const last = lastService.get(s.vehicleId + "|" + category);
    items.push({
      key: kind + ":" + s.id,
      kind,
      label: (s.item ?? "").trim() || RENEWAL_KIND_LABEL[kind],
      vehicleId: s.vehicleId,
      renterName: null,
      renterId: null,
      dueOn,
      dueMiles: milesLeft == null ? null : dueMiles,
      milesLeft,
      daysLeft,
      status: worse(daysLeft == null ? null : dateStatus(daysLeft), milesLeft == null ? null : milesStatus(milesLeft)),
      estCostCents: last?.cents ?? null,
      costSource: last ? "last_service" : "none",
    });
  }
  for (const v of vehicles) {
    if (hasOilSchedule.has(v.id)) continue;
    const odo = miles(v.currentOdometer);
    const lastOil = miles(v.lastOilChangeMiles);
    const interval = miles(v.oilIntervalMiles);
    if (odo == null || lastOil == null || !interval) continue;
    const dueMiles = lastOil + interval;
    const milesLeft = dueMiles - odo;
    const last = lastService.get(v.id + "|oil_change");
    items.push({ key: "service:oil:" + v.id, kind: "service", label: "Oil Change", vehicleId: v.id, renterName: null, renterId: null, dueOn: null, dueMiles, milesLeft, daysLeft: null, status: milesStatus(milesLeft), estCostCents: last?.cents ?? null, costSource: last ? "last_service" : "none" });
  }

  items.sort(compareRenewals);

  const sum = (list: RenewalItem[]) => ({
    count: list.length,
    costCents: list.reduce((t, i) => t + (i.estCostCents ?? 0), 0),
    unpriced: list.filter((i) => i.estCostCents == null && i.costSource === "set_estimate").length,
  });
  const expiredList = items.filter((i) => i.status === "expired");
  const windows = RENEWAL_WINDOWS.map((days) => ({ days, ...sum(items.filter((i) => inWindow(i, days))) }));

  const regLines: RegistrationLine[] = items
    .filter((i) => i.kind === "registration" && i.dueOn && i.daysLeft != null)
    .map((i) => ({ vehicleId: i.vehicleId!, dueOn: i.dueOn!, daysLeft: i.daysLeft!, status: i.status, estCostCents: i.estCostCents, costSource: i.costSource }));

  return {
    today,
    items,
    vehicles: vehicles.map(({ id, year, make, model, plate, vin, unitNumber }) => ({ id, year, make, model, plate, vin, unitNumber })),
    expired: sum(expiredList),
    windows,
    registration: {
      lines: regLines,
      totalCents: regLines.reduce((t, l) => t + (l.estCostCents ?? 0), 0),
      unpriced: regLines.filter((l) => l.estCostCents == null).length,
      estimateCents: estimate,
    },
    missingRegistration: vehicles
      .filter((v) => !parseIsoDate(v.registrationExpiresOn))
      .sort((a, b) => (a.unitNumber ?? "").localeCompare(b.unitNumber ?? "", undefined, { numeric: true }))
      .map(({ id, year, make, model, plate, vin, unitNumber }) => ({ id, year, make, model, plate, vin, unitNumber })),
  };
}

// ---------------------------------------------------------------- settings

export function readRenewalSettings(value: unknown): RenewalSettings {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>).registrationEstimateCents : null;
  const cents = typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw < 10_000_000 ? raw : null;
  return { registrationEstimateCents: cents };
}

/** "$289.10" or "289.1" or "" → cents, or null to clear. Throws on anything else. */
export function parseEstimateInput(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, "");
  if (clean === "") return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(clean)) throw new Error("Enter an amount like 289.10");
  const cents = Math.round(Number(clean) * 100);
  if (cents <= 0) throw new Error("Enter an amount above $0");
  return cents;
}

// ---------------------------------------------------------------- badges

export type RenewalBadgeItem = { kind: RenewalKind; label: string; status: "expired" | "due"; dueOn: string | null; dueMiles: number | null; milesLeft: number | null };
export type RenewalBadge = {
  status: "expired" | "due";
  label: string;
  title: string;
  /** Option A: the soonest item named, plus "+N" when more are due, e.g. "Reg Expiring +1". */
  namedLabel: string;
  /** Option B tooltip: one line per item, e.g. "Registration · Jun 30". */
  lines: string[];
  items: RenewalBadgeItem[];
};

/**
 * Which renewal indicator the Vehicles list and Cards show (Dolmar t1553u asked
 * to see both). "icon": a third colored icon beside the key and tracker icons.
 * "named": a pill that names the item. Default is the icon.
 */
export const RENEWAL_VEHICLE_INDICATOR: "icon" | "named" = "icon";

/** Short item name for the named pill. */
export function renewalShortName(item: Pick<RenewalItem, "kind" | "label">): string {
  switch (item.kind) {
    case "registration": return "Reg";
    case "fleet_insurance": return "Insurance";
    case "renter_insurance": return "Renters Insurance";
    case "renter_license": return "License";
    case "inspection": return "Inspection";
    default: return /oil/i.test(item.label) ? "Oil" : item.label.trim() || "Service";
  }
}

/** "Reg Expiring", "Reg Expired", "Oil Due", "Inspection Due". */
export function renewalNamedLabel(item: Pick<RenewalItem, "kind" | "label" | "status">): string {
  const name = renewalShortName(item);
  const service = item.kind === "service" || item.kind === "inspection";
  if (service) return name + " Due";
  return name + (item.status === "expired" ? " Expired" : " Expiring");
}

function shortDueDate(iso: string): string {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

/** "Registration · Jun 30", or "Oil Change · 872 mi Left" for a mileage item. */
export function renewalIconLine(item: RenewalBadgeItem): string {
  if (item.dueOn) return item.label + " · " + shortDueDate(item.dueOn);
  if (item.milesLeft != null) return item.label + " · " + (item.milesLeft < 0 ? formatMiles(-item.milesLeft) + " Over" : formatMiles(item.milesLeft) + " Left");
  if (item.dueMiles != null) return item.label + " · " + formatMiles(item.dueMiles);
  return item.label;
}

/** Vehicle rows and cards: a badge when something on that car expires within 30 days (or already has). */
export function renewalBadges(items: readonly RenewalItem[]): Record<string, RenewalBadge> {
  const out: Record<string, RenewalBadge> = {};
  const byVehicle = new Map<string, RenewalItem[]>();
  for (const i of items) {
    if (!i.vehicleId || i.status === "ok") continue;
    const list = byVehicle.get(i.vehicleId) ?? [];
    list.push(i);
    byVehicle.set(i.vehicleId, list);
  }
  for (const [id, list] of byVehicle) {
    const expired = list.some((i) => i.status === "expired");
    const sorted = [...list].sort(compareRenewals);
    const badgeItems: RenewalBadgeItem[] = sorted.map((i) => ({
      kind: i.kind,
      label: i.label,
      status: i.status === "expired" ? "expired" : "due",
      dueOn: i.dueOn,
      dueMiles: i.dueMiles,
      milesLeft: i.milesLeft,
    }));
    const named = renewalNamedLabel(sorted[0]);
    out[id] = {
      status: expired ? "expired" : "due",
      label: expired ? "Expired" : "Expiring",
      title: list.map((i) => i.label + " " + dueText(i)).join(", "),
      namedLabel: sorted.length > 1 ? named + " +" + (sorted.length - 1) : named,
      lines: badgeItems.map(renewalIconLine),
      items: badgeItems,
    };
  }
  return out;
}

// ---------------------------------------------------------------- display

export function formatDueDate(iso: string): string {
  const d = new Date(iso + "T12:00:00Z");
  return d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

export function formatMiles(n: number): string {
  return n.toLocaleString("en-US") + " mi";
}

export function daysLeftText(item: Pick<RenewalItem, "daysLeft" | "milesLeft">): string {
  if (item.daysLeft != null) {
    const d = item.daysLeft;
    if (d === 0) return "Today";
    if (d < 0) return Math.abs(d) + (d === -1 ? " Day Ago" : " Days Ago");
    return d + (d === 1 ? " Day" : " Days");
  }
  if (item.milesLeft != null) return item.milesLeft < 0 ? formatMiles(-item.milesLeft) + " Over" : formatMiles(item.milesLeft) + " Left";
  return "–";
}

function dueText(item: RenewalItem): string {
  if (item.dueOn) return formatDueDate(item.dueOn);
  if (item.dueMiles != null) return "at " + formatMiles(item.dueMiles);
  return "";
}

export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ---------------------------------------------------------------- reminders

export type ReminderBucket = (typeof REMINDER_THRESHOLDS)[number] | "miles_soon" | "miles_over";

/** The one threshold an item is at today, or null when it is further out than 60 days. */
export function reminderBucket(item: RenewalItem): ReminderBucket | null {
  if (item.daysLeft != null) {
    const d = item.daysLeft;
    if (d <= 0) return 0;
    if (d <= 7) return 7;
    if (d <= 30) return 30;
    if (d <= 60) return 60;
    // A dated service item can still be over on miles.
  }
  if (item.milesLeft != null) {
    if (item.milesLeft < 0) return "miles_over";
    if (item.milesLeft <= DUE_SOON_MILES) return "miles_soon";
  }
  return null;
}

/** One dedupe key per item, due date (or mileage) and threshold: each goes out once. */
export function reminderKey(item: RenewalItem, bucket: ReminderBucket): string {
  const due = item.dueOn ?? (item.dueMiles != null ? "mi" + item.dueMiles : "none");
  return (RENEWAL_REMINDER_KIND + ":" + item.key + ":" + due + ":" + bucket).slice(0, 300);
}

export function reminderBucketLabel(bucket: ReminderBucket): string {
  if (bucket === 0) return "Expires Today Or Expired";
  if (bucket === "miles_over") return "Over Mileage";
  if (bucket === "miles_soon") return "Due Soon By Mileage";
  return "Within " + bucket + " Days";
}
