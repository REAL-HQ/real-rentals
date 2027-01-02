// Browser-safe shapes and helpers for the Vehicles list (List 1).
import { isPublicHiddenVehicleStatus, isRetiredVehicleStatus } from "@/lib/fleet-summary";
import { isRentalReady, rentalReadyItems } from "@/lib/vehicle-readiness";

export const VEHICLE_LIST_PAGE_SIZE = 50;
export const VEHICLE_SORTS = ["unit", "make", "year", "color", "type", "rate", "newest"] as const;
export type VehicleSort = (typeof VEHICLE_SORTS)[number];

/** Sort the full filtered result before pagination, with missing values last. */
export function vehicleSortOrders(raw: string) {
  const primary = raw === "make" ? ["make", "model"]
    : raw === "year" ? ["year"]
    : raw === "color" ? ["color"]
    : raw === "type" ? ["body_type"]
    : raw === "rate" ? ["weekly_rate"]
    : raw === "newest" ? ["created_at"] : ["unit_number"];
  return [
    ...primary.map((column) => ({ column, options: { ascending: raw !== "newest", nullsFirst: false } })),
    { column: "id", options: { ascending: true } },
  ];
}

export type VehicleListRow = {
  id: string;
  unit_number: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  /** Used only to mark hybrid cars in the Vehicles list title. */
  fuel_type?: string | null;
  color: string | null;
  license_plate: string | null;
  gps_provider?: string | null;
  gps_device_id?: string | null;
  gps_serial?: string | null;
  gps_imei?: string | null;
  gps_status?: string | null;
  gps_installed_on?: string | null;
  /** vehicles.key_count: keys on record, null when not entered. */
  key_count?: number | null;
  /** When the tracker last reported (provider sync). */
  gps_last_ping_at?: string | null;
  vin: string | null;
  status: string | null;
  archived_at?: string | null;
  body_type: string | null;
  weekly_rate: number | null;
  partner_id: string | null;
  photo: string | null;
  /** Lead original in the private staff gallery; never a public photo URL. */
  thumbnailPath?: string | null;
  /** First AI listing photo (vehicle_media provenance ai_generated) in vehicles.photos; null when the car has none. */
  aiPhotoPath?: string | null;
  on_rent: boolean;
  /** vehicles.available_from, for the upcoming pill. Absent before the migration. */
  available_from?: string | null;
  /** Where this car sits on the two gates the fleet is actually judged by. */
  readiness: ReadinessBand;
  /** What is missing, named — so the list can say WHY, not just "not ready". */
  readinessGaps: string[];
  /** An open swap on this car (waiting for signature, or signed and not yet completed). */
  swap_notice?: import("@/lib/vehicle-swap").VehicleSwapNotice | null;
};

/**
 * Readiness across the whole fleet.
 *
 * The rental and listing rules are unchanged: rentalReadyItems() and one
 * published vehicle_media row, the same rules public.vehicle_rental_ready_missing
 * and public.vehicle_listing_ready_missing enforce. Listed vs Listing Ready is
 * whether that car is also in the public catalog (vehicles_public: archived_at
 * empty and status outside retired, archived, sold, and for sale). Unlisted is
 * the archive band: vehicles.status = archived. Retired is its own band, matching
 * the Vehicles header. Relist restores archived cars; Return To Fleet restores
 * retired cars. A band never changes status and never gates a rental. Needs Setup
 * is the not_ready band: status onboarding, or a working-fleet car missing rental
 * details. Never Unlisted.
 */
export const READINESS_BANDS = ["listed", "listing_ready", "unlisted", "retired", "rental_ready", "not_ready"] as const;
export type ReadinessBand = (typeof READINESS_BANDS)[number];
/**
 * Keys and tracker check (Dolmar t1540u): not a readiness band, so it never
 * counts in the Fleet Readiness chips or changes a band. A separate filter
 * value on the same `ready` URL key: cars with no tracker or fewer than 2 keys.
 */
export const KEYS_TRACKER_FILTER = "keys_tracker";
export const READINESS_FILTERS = ["all", ...READINESS_BANDS, KEYS_TRACKER_FILTER] as const;

export const READINESS_LABEL: Record<ReadinessBand, string> = {
  listed: "Listed",
  listing_ready: "Listing Ready",
  unlisted: "Unlisted",
  retired: "Retired",
  rental_ready: "Rental Ready",
  not_ready: "Needs Setup",
};

/** One line explaining what each band means, for the filter and the tooltip. */
export const READINESS_HINT: Record<ReadinessBand, string> = {
  listed: "On the public site. Rental Ready, with a published listing photo.",
  listing_ready: "Meets listing requirements, and is not on the public site.",
  unlisted: "Archived on purpose, so it is hidden from the public site. Relist puts it back.",
  retired: "Retired from the working fleet.",
  rental_ready:
    "Can be rented: year, make, model, a valid VIN and a weekly rate. No published photo yet.",
  not_ready: "Onboarding, or missing something a rental needs.",
};

export function emptyReadinessCounts(): ReadinessCounts {
  return { listed: 0, listing_ready: 0, unlisted: 0, retired: 0, rental_ready: 0, not_ready: 0 };
}

/** Stored status, folded the same way the public catalog compares it. */
export function vehicleStatusKey(status: unknown): string {
  return String(status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/**
 * Deliberate archive. archiveVehicle writes status archived, archived_at, and
 * a reason together. Sold and Retired also stamp archived_at, and they are
 * not this band: Relist restores archived cars; Return To Fleet restores retired.
 */
export function isUnlistedVehicle(v: Record<string, unknown>): boolean {
  return vehicleStatusKey(v.status) === "archived";
}

/** Retired cars stay off the working list, including when archived_at is also set. */
export function isRetiredVehicle(v: { status?: unknown }): boolean {
  return isRetiredVehicleStatus(v.status == null ? null : String(v.status));
}

/**
 * Default Vehicles page (Status: All, and no Unlisted readiness chip) hides
 * Unlisted (status archived) and Retired cars. Needs Setup / onboarding cars
 * stay visible: missing VIN, plate, or rate is not_ready, not Unlisted.
 */
export function isHiddenFromDefaultVehiclesView(v: { status?: unknown }): boolean {
  return isRetiredVehicle(v) || isUnlistedVehicle(v as Record<string, unknown>);
}

/** Explicit Status or Unlisted/Retired-chip filters that bring hidden cars back. */
export function vehiclesListShowsInactive(status: string, ready: string): boolean {
  if (status === "archived" || status === "retired") return true;
  return status === "all" && (ready === "unlisted" || ready === "retired");
}

/**
 * Display status for list badges. Retired is checked first so a scrap car
 * with archived_at set still reads Retired, never Unlisted or Archived.
 */
export function vehicleListDisplayStatus(v: { status?: unknown; archived_at?: unknown; on_rent?: boolean }): string {
  if (v.on_rent) return "on_rent";
  const status = vehicleStatusKey(v.status);
  if (status === "retired") return "retired";
  if (status === "archived") return "archived";
  const archivedAt = v.archived_at;
  if (archivedAt != null && String(archivedAt).trim() !== "") return "archived";
  return status;
}

/**
 * Membership of public.vehicles_public. A null status is excluded there,
 * because NOT IN does not match null.
 */
export function isPubliclyListedVehicle(v: Record<string, unknown>): boolean {
  if (isUnlistedVehicle(v)) return false;
  const archivedAt = v.archived_at;
  if (archivedAt != null && String(archivedAt).trim() !== "") return false;
  const status = vehicleStatusKey(v.status);
  if (!status) return false;
  return !isPublicHiddenVehicleStatus(status);
}

export function readinessBand(
  v: Record<string, unknown>,
  hasPublishedPhoto: boolean,
): ReadinessBand {
  // Unlisted is archived only, matching the Vehicles header. Retired is its own
  // band. Onboarding stays Needs Setup even when rental details are already filled.
  if (isRetiredVehicle(v)) return "retired";
  if (isUnlistedVehicle(v)) return "unlisted";
  if (vehicleStatusKey(v.status) === "onboarding") return "not_ready";
  if (!isRentalReady(v)) return "not_ready";
  if (!hasPublishedPhoto) return "rental_ready";
  return isPubliclyListedVehicle(v) ? "listed" : "listing_ready";
}

/** The missing pieces, in the order the profile checklist lists them. */
export function readinessGaps(v: Record<string, unknown>, hasPublishedPhoto: boolean): string[] {
  if (isRetiredVehicle(v) || isUnlistedVehicle(v)) return [];
  const gaps = rentalReadyItems(v)
    .filter((i) => !i.done)
    .map((i) => i.label);
  if (!gaps.length && !hasPublishedPhoto) gaps.push("Published Listing Photo");
  else if (!gaps.length && hasPublishedPhoto && !isPubliclyListedVehicle(v)) gaps.push("Public Listing");
  return gaps;
}

export function isReadinessFilter(v: unknown): v is (typeof READINESS_FILTERS)[number] {
  return (READINESS_FILTERS as readonly string[]).includes(String(v));
}

/** Fleet-wide tally, for the chips above the list. */
export type ReadinessCounts = Record<ReadinessBand, number>;

/** Position in the returned (sorted/filtered) list, not the vehicle unit ID. */
export function vehicleRowNumber(page: number, pageSize: number, index: number) {
  return (page - 1) * pageSize + index + 1;
}

/** Page title count: in-fleet cars, including Needs Setup. Unlisted and Retired stay out. */
export function vehiclesPageTitle(total: number | null | undefined): string {
  return total == null ? "Vehicles" : `Vehicles (${total})`;
}

export type VehicleListResult = {
  /** Exact whole-table count, including archived, retired, and unlisted rows. Independent of list filters. Null if unavailable. */
  fleetTotal?: number | null;
  /** Fleet-wide inventory snapshot for the Vehicles stat cards; independent of list filters. */
  fleetStats?: VehicleFleetStats;
  rows: VehicleListRow[];
  total: number;
  page: number;
  pageSize: number;
  statuses: string[];
  bodyTypes: string[];
  /**
   * Readiness across everything the current search and filters cover — not
   * just this page. Counting the page would make the chips change as you
   * paged, which is the opposite of a fleet-wide indicator.
   */
  readinessCounts: ReadinessCounts;
  /** Working-fleet cars in scope with no tracker or fewer than 2 keys. */
  keysTrackerNotReady?: number;
  /** Spare GPS Trackers: billed trackers not in a working car. Null when Fixed Costs cannot tell. */
  spareTrackers?: number | null;
  /** True when the fleet is larger than one readiness sweep can cover. */
  readinessPartial?: boolean;
};

const TEXT_FIELDS = [
  "unit_number",
  "vin",
  "license_plate",
  "make",
  "model",
  "trim",
  "color",
] as const;

/**
 * PostgREST `or` filter for the search box: unit, VIN, plate, make, model,
 * trim, color by substring; year by exact number. Characters that carry
 * meaning in the filter grammar are stripped so input cannot widen the query.
 */
export function buildVehicleSearchOr(raw: string): string | null {
  const q = raw
    .replace(/[,()*%\\"':]/g, " ")
    .trim()
    .slice(0, 100);
  if (!q) return null;
  const parts = TEXT_FIELDS.map((f) => `${f}.ilike.*${q}*`);
  if (/^\d{4}$/.test(q)) parts.push(`year.eq.${q}`);
  return parts.join(",");
}

/** Availability shown in the list: running rental first, then operational status. */
export function availabilityLabel(row: Pick<VehicleListRow, "on_rent" | "status"> & { archived_at?: string | null }): string {
  if (row.on_rent) return "Rented";
  const display = vehicleListDisplayStatus(row);
  if (display === "retired") return "Retired";
  if (display === "archived") return "Unlisted";
  if (row.status === "onboarding") return "Needs Setup";
  if (row.status === "for_sale") return "For Sale";
  if (row.status === "pending_reservation") return "Pending Reservation";
  return (row.status ?? "—").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * The line under a car's plate when nobody has it (Earnings By Vehicle): its Vehicles page status,
 * so a car in the shop reads Maintenance. Archived reads Unlisted, as on the Vehicles page. No
 * status at all reads Available, as before.
 */
export function idleVehicleLabel(status: string | null | undefined): string {
  const s = String(status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "Available";
  if (s === "retired") return "Retired";
  if (s === "archived") return "Unlisted";
  return availabilityLabel({ on_rent: false, status: s });
}

/** URL/Status filter value: vehicles with an active rental, not the stored status. */
export const ON_RENT_STATUS_FILTER = "on_rent";

export type VehicleFleetStats = {
  /** Whole table, archived and retired rows included (same scope as fleetTotal). The page shows total − archived − retired. */
  total: number;
  archived: number;
  retired: number;
  /** Working-fleet vehicles with an active rental. */
  rented: number;
  /** Working fleet, not on a rental, status available. */
  available: number;
  /** Working fleet, not on a rental, status maintenance. */
  maintenance: number;
  /** Onboarding cars, shown as Needs Setup. In the Total, out of utilization. */
  needsSetup: number;
  /** Working fleet, not on a rental, any other status. */
  other: number;
  /**
   * Rented ÷ working fleet, rounded. Archived and retired vehicles are excluded
   * from the denominator. Null when every vehicle is archived/retired or the working count is 0.
   */
  utilizationPct: number | null;
};

/**
 * Inventory counts for the Vehicles page cards.
 *
 * The page shows total − archived − retired as "N Vehicles Total" (Unlisted
 * and Retired cars are not counted). Rented follows the
 * list's Availability column (an active rental beats stored status).
 * Utilization is rented / (total − archived − retired).
 */
export function summarizeVehicleFleetStats(
  vehicles: { id?: string | null; status?: string | null }[],
  onRentIds: Set<string>,
  total = vehicles.length,
): VehicleFleetStats {
  let archived = 0;
  let retired = 0;
  let rented = 0;
  let available = 0;
  let maintenance = 0;
  let needsSetup = 0;
  let other = 0;
  for (const vehicle of vehicles) {
    const status = (vehicle.status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (status === "retired") {
      retired += 1;
      continue;
    }
    if (status === "archived") {
      archived += 1;
      continue;
    }
    // Onboarding cars are not in the working fleet yet, so they stay out of rented and utilization.
    if (status === "onboarding") {
      needsSetup += 1;
      continue;
    }
    const id = typeof vehicle.id === "string" ? vehicle.id : "";
    if (id && onRentIds.has(id)) {
      rented += 1;
      continue;
    }
    if (status === "available") available += 1;
    else if (status === "maintenance") maintenance += 1;
    else other += 1;
  }
  const onboarding = vehicles.filter((vehicle) => String(vehicle.status ?? "").trim().toLowerCase() === "onboarding").length;
  const working = Math.max(0, total - archived - retired - onboarding);
  return {
    total,
    archived,
    retired,
    rented,
    available,
    maintenance,
    needsSetup,
    other,
    utilizationPct: working > 0 ? Math.round((rented / working) * 100) : null,
  };
}

/**
 * Keys and tracker fields the Vehicles list sends to the browser for each row.
 * The list query selects them; this is the one place that copies them onto the
 * row, so the key and tracker icons see the same facts as the database.
 */
export function vehicleListKeysTrackerFields(r: Record<string, unknown>): Pick<VehicleListRow, "key_count" | "gps_provider" | "gps_device_id" | "gps_serial" | "gps_imei" | "gps_status" | "gps_installed_on"> {
  const s = (x: unknown) => (x == null ? null : String(x));
  return {
    key_count: r.key_count == null || r.key_count === "" ? null : Number(r.key_count),
    gps_provider: s(r.gps_provider),
    gps_device_id: s(r.gps_device_id),
    gps_serial: s(r.gps_serial),
    gps_imei: s(r.gps_imei),
    gps_status: s(r.gps_status),
    gps_installed_on: s(r.gps_installed_on),
  };
}
