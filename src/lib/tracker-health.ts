// Tracker Health (Dolmar t1543u, Jan 2 2027): when each car's GPS tracker last
// reported, an Offline badge when it has been quiet for OFFLINE_AFTER_HOURS,
// the tracker cost per car and the spare tracker count.
//
// Pure helpers only. The One Step GPS sync that fills vehicles.gps_last_ping_at
// lives in tracker-health.server.ts behind the default-off switch
// tracker_health_sync; nothing here reads the network or the database.
import { hasTracker, type KeysTrackerFacts } from "@/lib/vehicle-keys-tracker";
import { isSpareTrackerLine, spareTrackerCount } from "@/lib/fixed-costs";

export const OFFLINE_AFTER_HOURS = 24;
export const TRACKER_HEALTH_SYNC_KEY = "tracker_health_sync";
export const TRACKER_OFFLINE_ALERTS_KEY = "tracker_offline_alerts";
/** The secret the sync reads. Not set yet: with it missing the sync does nothing. */
export const ONESTEP_API_KEY_ENV = "ONESTEP_GPS_API_KEY";
export const ONESTEP_BASE_URL = "https://track.onestepgps.com/v3/api/public";

export type TrackerHealthFacts = KeysTrackerFacts & { gps_last_ping_at?: string | null };

export type TrackerHealthState = "online" | "offline" | "no_ping" | "no_tracker";

export type TrackerHealth = {
  state: TrackerHealthState;
  /** "Online", "Offline", "No Ping", or "" when the car has no tracker. */
  label: string;
  lastPingAt: string | null;
  /** Whole hours since the last ping, null without one. */
  hoursSince: number | null;
};

function parseTime(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : null;
}

/**
 * A car with a tracker is Online when it reported within the last 24 hours,
 * Offline when it has not, and No Ping when nothing has ever been received.
 * A ping from the future (clock skew) counts as Online, never Offline.
 */
export function trackerHealth(v: TrackerHealthFacts, now: Date | number = Date.now()): TrackerHealth {
  const nowMs = typeof now === "number" ? now : now.getTime();
  if (!hasTracker(v)) return { state: "no_tracker", label: "", lastPingAt: null, hoursSince: null };
  const t = parseTime(v.gps_last_ping_at);
  if (t == null) return { state: "no_ping", label: "No Ping", lastPingAt: null, hoursSince: null };
  const hours = Math.max(0, Math.floor((nowMs - t) / 3_600_000));
  const offline = nowMs - t >= OFFLINE_AFTER_HOURS * 3_600_000;
  return { state: offline ? "offline" : "online", label: offline ? "Offline" : "Online", lastPingAt: new Date(t).toISOString(), hoursSince: hours };
}

export function isTrackerOffline(v: TrackerHealthFacts, now: Date | number = Date.now()): boolean {
  return trackerHealth(v, now).state === "offline";
}

/** "Jan 2, 1:07 AM" in Eastern time, or "Never" without a ping. */
export function lastPingLabel(iso: string | null | undefined): string {
  const t = parseTime(iso);
  if (t == null) return "Never";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(t));
}

/** "3 hrs ago", "2 days ago", "Just Now". */
export function sinceLabel(hours: number | null): string {
  if (hours == null) return "";
  if (hours < 1) return "Just Now";
  if (hours < 48) return hours === 1 ? "1 hr ago" : `${hours} hrs ago`;
  const days = Math.floor(hours / 24);
  return `${days} days ago`;
}

/** The per-tracker monthly fee on this car: the Default GPS rate when a tracker is installed, else 0. */
export function trackerMonthlyCost(v: KeysTrackerFacts, perTrackerMonthly: number | null | undefined): number | null {
  if (!hasTracker(v)) return 0;
  if (perTrackerMonthly == null || !Number.isFinite(Number(perTrackerMonthly))) return null;
  return Math.round(Number(perTrackerMonthly) * 100) / 100;
}

export type GpsFixedLine = {
  kind: string;
  scope: string;
  label: string | null;
  notes?: string | null;
  amount: number | string;
  frequency: string;
  quantity?: number | string | null;
  vehicle_id?: string | null;
  active?: boolean | null;
};

/** The default per-car tracker rate (the "Default GPS" line), monthly. */
export function perTrackerMonthly(lines: readonly GpsFixedLine[]): number | null {
  const line = lines.find((l) => l.kind === "gps" && l.scope === "default" && l.active !== false);
  if (!line) return null;
  const amount = Number(line.amount);
  if (!Number.isFinite(amount)) return null;
  const f = String(line.frequency);
  const monthly = f === "weekly" ? (amount * 52) / 12 : f === "quarterly" ? amount / 3 : f === "semiannual" ? amount / 6 : f === "annual" ? amount / 12 : amount;
  return Math.round(monthly * 100) / 100;
}

/**
 * Spare GPS Trackers: the same rule as Fixed Costs. A Spare Trackers line with a
 * billed quantity gives quantity minus trackers installed in working cars;
 * without one, the count in its label ("Spare Trackers (6)") or amount.
 * Null when no line says how many.
 */
export function spareGpsTrackers(lines: readonly GpsFixedLine[], installedInFleet: number): number | null {
  const per = perTrackerMonthly(lines);
  let total: number | null = null;
  for (const l of lines) {
    if (l.active === false || !isSpareTrackerLine({ kind: l.kind as never, scope: l.scope as never, label: l.label ?? "" })) continue;
    const billed = l.quantity != null && l.quantity !== "" && Number.isFinite(Number(l.quantity)) ? Number(l.quantity) : null;
    const n = billed != null
      ? Math.max(0, billed - installedInFleet)
      : spareTrackerCount({ label: l.label ?? "", notes: l.notes ?? null, amount: Number(l.amount), frequency: l.frequency as never }, per);
    if (n == null) return null;
    total = (total ?? 0) + n;
  }
  return total;
}

/**
 * Staff-set Spare GPS Trackers count (app_settings key below). When set, it is the
 * number shown, because new trackers bought outright never appear on a Fixed Costs
 * line (Dolmar, Jan 2 2027: "I have 15 spare tracker now"). Fixed Costs amounts are
 * never read or changed by this.
 */
export const SPARE_TRACKERS_SETTING = "spare_gps_trackers";
export const SPARE_TRACKERS_MAX = 999;

/** The stored count ({ count: 15 } or 15), or null when unset or not a whole number 0..999. */
export function parseSpareTrackersSetting(value: unknown): number | null {
  const raw = value != null && typeof value === "object" && !Array.isArray(value) ? (value as { count?: unknown }).count : value;
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= SPARE_TRACKERS_MAX ? n : null;
}

// ---- One Step GPS public API (read only) ----------------------------------

export type OneStepPoint = {
  deviceId: string;
  factoryId: string | null;
  name: string | null;
  lastPingAt: string | null;
  lat: number | null;
  lng: number | null;
  odometerMiles: number | null;
};

const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * Reads GET {base}/device?latest_point=true. Each device carries
 * latest_device_point.dt_tracker (when the tracker last reported) and lat/lng.
 * An odometer reading is taken only when the point names one in miles.
 */
export function parseOneStepDevices(body: unknown): OneStepPoint[] {
  const list = (body as { result_list?: unknown[] } | null)?.result_list;
  if (!Array.isArray(list)) return [];
  const out: OneStepPoint[] = [];
  for (const d of list as Array<Record<string, any>>) {
    const deviceId = d?.device_id != null ? String(d.device_id).trim() : "";
    if (!deviceId) continue;
    const p = (d.latest_device_point ?? {}) as Record<string, any>;
    const t = parseTime(p.dt_tracker ?? p.device_point_detail?.transmit_time ?? null);
    const odo = p.device_state?.odometer ?? p.device_point_detail?.odometer ?? null;
    const odoMiles = odo && typeof odo === "object" && /mi/i.test(String(odo.unit ?? "")) ? num(odo.value) : null;
    out.push({
      deviceId,
      factoryId: d.factory_id != null && String(d.factory_id).trim() ? String(d.factory_id).trim() : null,
      name: d.display_name != null ? String(d.display_name) : null,
      lastPingAt: t == null ? null : new Date(t).toISOString(),
      lat: num(p.lat),
      lng: num(p.lng),
      odometerMiles: odoMiles == null ? null : Math.round(odoMiles),
    });
  }
  return out;
}

export type SyncVehicle = {
  id: string;
  gps_device_id?: string | null;
  gps_serial?: string | null;
  gps_imei?: string | null;
  gps_last_ping_at?: string | null;
};

export type TrackerSyncUpdate = {
  vehicleId: string;
  deviceId: string;
  gps_last_ping_at: string;
  gps_last_location: { lat: number; lng: number } | null;
  gps_odometer: number | null;
};

const norm = (s: unknown) => String(s ?? "").trim().toUpperCase();

/**
 * Matches One Step devices to cars by device id first, then serial or IMEI
 * against the device's factory id. A device that matches two cars is skipped
 * (never guess). Only newer pings produce an update, so a replay never moves
 * Last Ping backwards.
 */
export function planTrackerSync(vehicles: readonly SyncVehicle[], points: readonly OneStepPoint[]): { updates: TrackerSyncUpdate[]; unmatched: string[]; ambiguous: string[] } {
  const updates: TrackerSyncUpdate[] = [];
  const unmatched: string[] = [];
  const ambiguous: string[] = [];
  for (const p of points) {
    if (!p.lastPingAt) continue;
    const byId = vehicles.filter((v) => norm(v.gps_device_id) && norm(v.gps_device_id) === norm(p.deviceId));
    const matches = byId.length ? byId : p.factoryId ? vehicles.filter((v) => [v.gps_serial, v.gps_imei].some((x) => norm(x) && norm(x) === norm(p.factoryId))) : [];
    if (matches.length === 0) { unmatched.push(p.deviceId); continue; }
    if (matches.length > 1) { ambiguous.push(p.deviceId); continue; }
    const v = matches[0];
    const prev = parseTime(v.gps_last_ping_at);
    if (prev != null && prev >= Date.parse(p.lastPingAt)) continue;
    updates.push({
      vehicleId: v.id,
      deviceId: p.deviceId,
      gps_last_ping_at: p.lastPingAt,
      gps_last_location: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null,
      gps_odometer: p.odometerMiles,
    });
  }
  return { updates, unmatched, ambiguous };
}

/** The dedupe key for one offline episode: a car alerts once per last ping. */
export function offlineAlertKey(vehicleId: string, lastPingAt: string | null): string {
  return `tracker-offline:${vehicleId}:${lastPingAt ?? "never"}`;
}
