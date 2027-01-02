import { describe, expect, test } from "bun:test";
import {
  OFFLINE_AFTER_HOURS,
  lastPingLabel,
  offlineAlertKey,
  parseOneStepDevices,
  perTrackerMonthly,
  planTrackerSync,
  sinceLabel,
  spareGpsTrackers,
  trackerHealth,
  trackerMonthlyCost,
} from "../src/lib/tracker-health";
import { runTrackerHealthSync, runTrackerOfflineAlerts } from "../src/lib/tracker-health.server";
import { AUTOMATIONS, isAutomationOn } from "../src/lib/automation-catalog";

const T = { gps_provider: "One Step GPS", gps_device_id: "4674061166", gps_status: "active" };
const NOW = Date.parse("2027-01-02T06:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

describe("trackerHealth", () => {
  test("no tracker, no ping, online, offline", () => {
    expect(trackerHealth({}, NOW).state).toBe("no_tracker");
    expect(trackerHealth({ ...T }, NOW)).toMatchObject({ state: "no_ping", label: "No Ping" });
    expect(trackerHealth({ ...T, gps_last_ping_at: hoursAgo(3) }, NOW)).toMatchObject({ state: "online", label: "Online", hoursSince: 3 });
    expect(trackerHealth({ ...T, gps_last_ping_at: hoursAgo(OFFLINE_AFTER_HOURS) }, NOW)).toMatchObject({ state: "offline", label: "Offline" });
    expect(trackerHealth({ ...T, gps_last_ping_at: hoursAgo(23.9) }, NOW).state).toBe("online");
  });
  test("a removed tracker is not a tracker, whatever its last ping", () => {
    expect(trackerHealth({ ...T, gps_status: "removed", gps_last_ping_at: hoursAgo(90) }, NOW).state).toBe("no_tracker");
  });
  test("a future ping is online, never offline", () => {
    expect(trackerHealth({ ...T, gps_last_ping_at: hoursAgo(-2) }, NOW).state).toBe("online");
  });
  test("labels", () => {
    expect(lastPingLabel(null)).toBe("Never");
    expect(lastPingLabel("2027-01-02T06:07:00Z")).toBe("Jan 2, 1:07 AM");
    expect(sinceLabel(0)).toBe("Just Now");
    expect(sinceLabel(1)).toBe("1 hr ago");
    expect(sinceLabel(30)).toBe("30 hrs ago");
    expect(sinceLabel(72)).toBe("3 days ago");
  });
});

describe("costs and spares", () => {
  const lines = [
    { kind: "gps", scope: "default", label: "Default GPS", amount: 13.95, frequency: "monthly" },
    { kind: "gps", scope: "fleet", label: "Spare Trackers", amount: 83.7, frequency: "monthly", quantity: 17 },
    { kind: "insurance", scope: "fleet", label: "Fleet", amount: 900, frequency: "monthly" },
  ];
  test("per tracker rate and car cost", () => {
    expect(perTrackerMonthly(lines)).toBe(13.95);
    expect(trackerMonthlyCost(T, 13.95)).toBe(13.95);
    expect(trackerMonthlyCost({}, 13.95)).toBe(0);
    expect(trackerMonthlyCost(T, null)).toBeNull();
  });
  test("spares are billed quantity minus trackers in working cars", () => {
    expect(spareGpsTrackers(lines, 10)).toBe(7);
    expect(spareGpsTrackers(lines, 20)).toBe(0);
  });
  test("without a quantity the label count is used", () => {
    const l = [lines[0], { kind: "gps", scope: "fleet", label: "Spare Trackers (6)", amount: 83.7, frequency: "monthly" }];
    expect(spareGpsTrackers(l, 10)).toBe(6);
  });
  test("no spare line means no count", () => {
    expect(spareGpsTrackers([lines[0]], 10)).toBeNull();
  });
});

const ONESTEP = {
  result_list: [
    { device_id: "4674061166", factory_id: "864000000000001", display_name: "EP79AY", latest_device_point: { dt_tracker: "2027-01-02T05:40:00Z", lat: 26.6, lng: -81.9, device_state: { odometer: { value: 141203.6, unit: "mi" } } } },
    { device_id: "999", factory_id: "SER-2", display_name: "Spare", latest_device_point: { dt_tracker: "2027-01-01T01:00:00Z", lat: 26.5, lng: -81.8 } },
    { device_id: "", latest_device_point: {} },
    { device_id: "555", latest_device_point: {} },
  ],
};

describe("One Step GPS", () => {
  test("parses device list", () => {
    const pts = parseOneStepDevices(ONESTEP);
    expect(pts.length).toBe(3);
    expect(pts[0]).toMatchObject({ deviceId: "4674061166", lastPingAt: "2027-01-02T05:40:00.000Z", lat: 26.6, lng: -81.9, odometerMiles: 141204 });
    expect(pts[1].odometerMiles).toBeNull();
    expect(pts[2].lastPingAt).toBeNull();
    expect(parseOneStepDevices(null)).toEqual([]);
  });
  test("matches by device id, then serial or IMEI; never moves Last Ping backwards", () => {
    const pts = parseOneStepDevices(ONESTEP);
    const plan = planTrackerSync([
      { id: "a", gps_device_id: "4674061166", gps_last_ping_at: "2027-01-02T05:00:00Z" },
      { id: "b", gps_serial: "ser-2", gps_last_ping_at: "2027-01-01T02:00:00Z" },
    ], pts);
    expect(plan.updates.map((u) => u.vehicleId)).toEqual(["a"]);
    expect(plan.updates[0].gps_odometer).toBe(141204);
  });
  test("a device matching two cars is skipped", () => {
    const plan = planTrackerSync([{ id: "a", gps_device_id: "4674061166" }, { id: "b", gps_device_id: "4674061166" }], parseOneStepDevices(ONESTEP));
    expect(plan.updates).toEqual([]);
    expect(plan.ambiguous).toEqual(["4674061166"]);
    expect(plan.unmatched).toEqual(["999"]);
  });
});

function fakeAdmin(vehicles: any[]) {
  const updates: any[] = [];
  const sends = new Map<string, any>();
  const admin = {
    updates, sends,
    from(table: string) {
      if (table === "vehicles") return {
        select: async () => ({ data: vehicles, error: null }),
        update: (patch: any) => ({ eq: async (_c: string, id: string) => { updates.push({ id, patch }); return { error: null }; } }),
      };
      if (table === "team_alert_sends") return {
        insert: async (row: any) => { if (sends.has(row.key)) return { error: { code: "23505", message: "duplicate" } }; sends.set(row.key, row); return { error: null }; },
        update: (patch: any) => ({ in: async (_c: string, keys: string[]) => { for (const k of keys) Object.assign(sends.get(k), patch); return { error: null }; } }),
        delete: () => ({ in: (_c: string, keys: string[]) => ({ eq: async () => { for (const k of keys) sends.delete(k); return { error: null }; } }) }),
      };
      throw new Error("unexpected table " + table);
    },
  };
  return admin;
}

describe("sync and alerts (server)", () => {
  test("no secret: does nothing", async () => {
    const admin = fakeAdmin([]);
    expect(await runTrackerHealthSync(admin, { apiKey: null })).toEqual({ status: "no_key" });
    expect(admin.updates).toEqual([]);
  });
  test("sync writes only the Last Reported columns, read only on One Step (GET)", async () => {
    const admin = fakeAdmin([{ id: "a", status: "rented", gps_device_id: "4674061166", gps_last_ping_at: null }, { id: "z", status: "retired", gps_device_id: "999" }]);
    const calls: string[] = [];
    const res = await runTrackerHealthSync(admin, { apiKey: "k", fetch: async (url, init) => { calls.push(url); expect((init as any)?.method ?? "GET").toBe("GET"); return { ok: true, status: 200, json: async () => ONESTEP }; } });
    expect(res).toMatchObject({ status: "synced", devices: 3, updated: 1 });
    expect(calls[0]).toContain("https://track.onestepgps.com/v3/api/public/device?latest_point=true&api-key=k");
    expect(Object.keys(admin.updates[0].patch).sort()).toEqual(["gps_last_location", "gps_last_ping_at", "gps_odometer"]);
  });
  test("a failed fetch writes nothing", async () => {
    const admin = fakeAdmin([{ id: "a", status: "rented", gps_device_id: "4674061166" }]);
    expect(await runTrackerHealthSync(admin, { apiKey: "k", fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }) })).toEqual({ status: "fetch_failed", http: 401 });
    expect(admin.updates).toEqual([]);
  });
  test("offline alert: working cars only, once per episode, team inbox", async () => {
    const cars = [
      { id: "a", status: "rented", year: 2016, make: "Ford", model: "Explorer", license_plate: "EP79AY", ...T, gps_last_ping_at: hoursAgo(30) },
      { id: "b", status: "rented", ...T, gps_last_ping_at: hoursAgo(2) },
      { id: "c", status: "retired", ...T, gps_last_ping_at: hoursAgo(300) },
      { id: "d", status: "available", ...T, gps_last_ping_at: null },
    ];
    const admin = fakeAdmin(cars);
    const sent: any[] = [];
    const send = async (a: any) => { sent.push(a); return { ok: true }; };
    const r1 = await runTrackerOfflineAlerts(admin, { now: new Date(NOW), sendEmail: send });
    expect(r1).toEqual({ status: "sent", cars: 1 });
    expect(sent[0].to).toBe("team@drivereal.com");
    expect(sent[0].subject).toBe("Trackers Offline: 1 Car");
    expect(sent[0].html).toContain("EP79AY");
    expect(sent[0].html).not.toContain("—");
    const r2 = await runTrackerOfflineAlerts(admin, { now: new Date(NOW), sendEmail: send });
    expect(r2.status).toBe("nothing_offline");
    expect(sent.length).toBe(1);
    expect(admin.sends.get(offlineAlertKey("a", hoursAgo(30)))?.status).toBe("sent");
  });
  test("a failed send releases the claim so it can go next time", async () => {
    const admin = fakeAdmin([{ id: "a", status: "rented", ...T, gps_last_ping_at: hoursAgo(30) }]);
    expect((await runTrackerOfflineAlerts(admin, { now: new Date(NOW), sendEmail: async () => ({ ok: false }) })).status).toBe("failed");
    expect(admin.sends.size).toBe(0);
  });
});

describe("switches", () => {
  test("both default Off, team only", () => {
    for (const key of ["tracker_health_sync", "tracker_offline_alerts"]) {
      const def = AUTOMATIONS.find((a) => a.key === key)!;
      expect(def.defaultOn).toBe(false);
      expect(def.audience).toBe("Team");
      expect(isAutomationOn({ off: {} }, key)).toBe(false);
    }
  });
});
