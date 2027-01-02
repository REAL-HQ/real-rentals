// Keys and tracker check before a car goes out for rent (Dolmar t1540u, Jan 2 2027).
//
// Display only. A car is Ready To Hand Over when it has a GPS tracker installed
// and at least REQUIRED_KEYS keys on record (vehicles.key_count). This never
// changes vehicles.status, never feeds public.vehicle_rental_ready_missing and
// never blocks a status change or a rental. Making it blocking is a separate
// decision for the owner.

export const REQUIRED_KEYS = 2;

export type KeysTrackerFacts = {
  key_count?: number | string | null;
  gps_provider?: string | null;
  gps_device_id?: string | null;
  gps_serial?: string | null;
  gps_imei?: string | null;
  gps_status?: string | null;
};

/** Keys on record, or null when nobody has entered a count. Never guesses. */
export function vehicleKeyCount(v: KeysTrackerFacts): number | null {
  const raw = v.key_count;
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * Has tracker (Dolmar, Jan 2 2027): gps_device_id or gps_provider is set, and
 * gps_status is not Removed or Not Installed. A null gps_installed_on never matters.
 */
export function hasTracker(v: KeysTrackerFacts): boolean {
  const status = String(v.gps_status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (status === "removed" || status === "not_installed") return false;
  return [v.gps_device_id, v.gps_provider].some((x) => String(x ?? "").trim() !== "");
}

export function keysOk(v: KeysTrackerFacts): boolean {
  const n = vehicleKeyCount(v);
  return n !== null && n >= REQUIRED_KEYS;
}

/** "2 Keys", "1 Key", "0 Keys", or "Keys Unknown" when no count is recorded. */
export function keysLabel(n: number | null): string {
  if (n === null) return "Keys Unknown";
  return n === 1 ? "1 Key" : `${n} Keys`;
}

export function trackerLabel(installed: boolean): string {
  return installed ? "Tracker" : "No Tracker";
}

export type KeysTrackerCheck = {
  tracker: boolean;
  keys: number | null;
  keysOk: boolean;
  ready: boolean;
  trackerLabel: string;
  keysLabel: string;
  /** What is missing, in Title Case: "Tracker", "2 Keys". */
  gaps: string[];
};

export function keysTrackerCheck(v: KeysTrackerFacts): KeysTrackerCheck {
  const tracker = hasTracker(v);
  const keys = vehicleKeyCount(v);
  const kOk = keys !== null && keys >= REQUIRED_KEYS;
  const gaps: string[] = [];
  if (!tracker) gaps.push("Tracker");
  if (!kOk) gaps.push(`${REQUIRED_KEYS} Keys`);
  return { tracker, keys, keysOk: kOk, ready: tracker && kOk, trackerLabel: trackerLabel(tracker), keysLabel: keysLabel(keys), gaps };
}

/** True when the car should not go out yet: no tracker, or fewer than 2 keys (unknown counts as not ready). */
export function isKeysTrackerNotReady(v: KeysTrackerFacts): boolean {
  return !keysTrackerCheck(v).ready;
}

/** Vehicles columns the check reads. */
export const KEYS_TRACKER_COLUMNS = "key_count,gps_provider,gps_device_id,gps_serial,gps_imei,gps_status";
