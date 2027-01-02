// One Step GPS tracker sync and the offline team alert. Both default Off.
//
// tracker_health_sync: reads GET https://track.onestepgps.com/v3/api/public/device?latest_point=true
// with the ONESTEP_GPS_API_KEY secret and writes only the "Last Reported" columns
// on matched cars (gps_last_ping_at, gps_last_location, gps_odometer). It never
// writes to One Step, never changes vehicles.status and never touches a rental.
// Without the secret it returns "no_key" and does nothing.
//
// tracker_offline_alerts: one team email listing working cars whose tracker has
// not reported in 24 hours. Each car alerts once per offline episode (keyed by
// its last ping in team_alert_sends). Renters never get these.
import {
  ONESTEP_API_KEY_ENV,
  ONESTEP_BASE_URL,
  lastPingLabel,
  offlineAlertKey,
  parseOneStepDevices,
  planTrackerSync,
  sinceLabel,
  trackerHealth,
  type SyncVehicle,
} from "@/lib/tracker-health";

type Admin = any;
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type TrackerSyncOutcome =
  | { status: "no_key" }
  | { status: "fetch_failed"; http: number | null }
  | { status: "synced"; devices: number; updated: number; unmatched: number; ambiguous: number; errors: number };

const WORKING = (s: unknown) => !["archived", "retired", "sold", "totaled"].includes(String(s ?? ""));

export async function runTrackerHealthSync(admin: Admin, deps: { apiKey?: string | null; fetch?: FetchLike; now?: Date } = {}): Promise<TrackerSyncOutcome> {
  const env = typeof process !== "undefined" && process.env ? process.env : ({} as Record<string, string | undefined>);
  const apiKey = deps.apiKey !== undefined ? deps.apiKey : env[ONESTEP_API_KEY_ENV] ?? null;
  if (!apiKey) return { status: "no_key" };
  const doFetch: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init as RequestInit) as never);
  let body: unknown;
  try {
    const url = `${ONESTEP_BASE_URL}/device?latest_point=true&api-key=${encodeURIComponent(apiKey)}`;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 20_000) : null;
    const res = await doFetch(url, { headers: { Accept: "application/json" }, signal: ctrl?.signal });
    if (timer) clearTimeout(timer);
    if (!res.ok) return { status: "fetch_failed", http: res.status };
    body = await res.json();
  } catch {
    return { status: "fetch_failed", http: null };
  }
  const points = parseOneStepDevices(body);
  const { data, error } = await admin.from("vehicles").select("id,status,gps_device_id,gps_serial,gps_imei,gps_last_ping_at");
  if (error) return { status: "fetch_failed", http: null };
  const cars = ((data ?? []) as Array<SyncVehicle & { status?: string }>).filter((v) => WORKING(v.status));
  const plan = planTrackerSync(cars, points);
  let errors = 0;
  for (const u of plan.updates) {
    const patch: Record<string, unknown> = { gps_last_ping_at: u.gps_last_ping_at };
    if (u.gps_last_location) patch.gps_last_location = u.gps_last_location;
    if (u.gps_odometer != null) patch.gps_odometer = u.gps_odometer;
    const res = await admin.from("vehicles").update(patch).eq("id", u.vehicleId);
    if (res?.error) errors += 1;
  }
  return { status: "synced", devices: points.length, updated: plan.updates.length - errors, unmatched: plan.unmatched.length, ambiguous: plan.ambiguous.length, errors };
}

export const TRACKER_OFFLINE_KIND = "tracker_offline";
export const TRACKER_OFFLINE_WORKFLOW = "tracker_offline_alerts";

export type OfflineAlertOutcome = { status: "nothing_offline" | "no_table" | "failed"; cars: number } | { status: "sent"; cars: number };

type OfflineCar = { id: string; unit_number?: string | null; year?: number | null; make?: string | null; model?: string | null; license_plate?: string | null; gps_last_ping_at?: string | null };

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function offlineDigestHtml(cars: readonly (OfflineCar & { hoursSince: number | null })[]): string {
  const rows = cars.map((c) => `<tr><td style="padding:6px 10px">${esc([c.year, c.make, c.model].filter(Boolean).join(" "))}</td><td style="padding:6px 10px;text-align:center">${esc(c.license_plate ?? c.unit_number ?? "")}</td><td style="padding:6px 10px;text-align:center">${esc(lastPingLabel(c.gps_last_ping_at))}</td><td style="padding:6px 10px;text-align:center">${esc(sinceLabel(c.hoursSince))}</td></tr>`).join("");
  return `<p>These trackers have not reported in 24 hours.</p><table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px"><thead><tr><th style="padding:6px 10px;text-align:left">Vehicle</th><th style="padding:6px 10px">Plate</th><th style="padding:6px 10px">Last Ping</th><th style="padding:6px 10px">Since</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export async function runTrackerOfflineAlerts(admin: Admin, deps: { now?: Date; to?: string; sendEmail?: (a: any) => Promise<{ ok?: boolean } | null | undefined> } = {}): Promise<OfflineAlertOutcome> {
  const now = deps.now ?? new Date();
  const { data, error } = await admin
    .from("vehicles")
    .select("id,status,unit_number,year,make,model,license_plate,gps_provider,gps_device_id,gps_serial,gps_imei,gps_status,gps_last_ping_at");
  if (error) return { status: "failed", cars: 0 };
  const offline = ((data ?? []) as Array<Record<string, any>>)
    .filter((v) => WORKING(v.status))
    .map((v) => ({ v, h: trackerHealth(v, now) }))
    .filter((x) => x.h.state === "offline");
  if (!offline.length) return { status: "nothing_offline", cars: 0 };
  const claimed: (OfflineCar & { hoursSince: number | null; key: string })[] = [];
  for (const { v, h } of offline) {
    const key = offlineAlertKey(String(v.id), h.lastPingAt);
    const res = await admin.from("team_alert_sends").insert({ key, kind: TRACKER_OFFLINE_KIND, status: "claimed", vehicle_id: v.id, rental_id: null });
    if (res?.error) {
      const msg = String(res.error.message ?? "");
      if (String(res.error.code) === "42P01" || /does not exist|schema cache/i.test(msg)) return { status: "no_table", cars: 0 };
      continue;
    }
    claimed.push({ ...(v as OfflineCar), hoursSince: h.hoursSince, key });
  }
  if (!claimed.length) return { status: "nothing_offline", cars: 0 };
  const { TEAM_ALERT_EMAIL } = await import("@/lib/team-alerts");
  const send = deps.sendEmail ?? (async (a: any) => (await import("@/lib/email.server")).sendEmail(a));
  const keys = claimed.map((c) => c.key);
  let ok = false;
  try {
    const res = await send({
      to: deps.to ?? TEAM_ALERT_EMAIL,
      subject: "Trackers Offline: " + claimed.length + (claimed.length === 1 ? " Car" : " Cars"),
      html: offlineDigestHtml(claimed),
      track: { workflow: TRACKER_OFFLINE_WORKFLOW },
      idempotencyKey: "tracker-offline:" + keys.join(","),
    });
    ok = Boolean(res?.ok);
  } catch {
    ok = false;
  }
  if (!ok) {
    await admin.from("team_alert_sends").delete().in("key", keys).eq("status", "claimed");
    return { status: "failed", cars: 0 };
  }
  await admin.from("team_alert_sends").update({ status: "sent", detail: "email:sent" }).in("key", keys);
  return { status: "sent", cars: claimed.length };
}
