import { describe, expect, test } from "bun:test";
import { hasTracker, isKeysTrackerNotReady, keysLabel, keysTrackerCheck, REQUIRED_KEYS, vehicleKeyCount } from "../src/lib/vehicle-keys-tracker";
import { isReadinessFilter, KEYS_TRACKER_FILTER, READINESS_BANDS } from "../src/lib/vehicles-list";
import { vehicleListKeysTrackerFields } from "../src/lib/vehicles-list";
import { readFileSync } from "node:fs";

const tracked = { gps_provider: "One Step GPS", gps_device_id: "4674061166", gps_status: "active" };

describe("keys and tracker check (display only)", () => {
  test("two keys and a tracker is ready", () => {
    const c = keysTrackerCheck({ ...tracked, key_count: 2 });
    expect(c).toMatchObject({ tracker: true, keys: 2, keysOk: true, ready: true, trackerLabel: "Tracker", keysLabel: "2 Keys", gaps: [] });
    expect(isKeysTrackerNotReady({ ...tracked, key_count: 3 })).toBe(false);
  });
  test("fewer than 2 keys is not ready", () => {
    expect(REQUIRED_KEYS).toBe(2);
    const c = keysTrackerCheck({ ...tracked, key_count: 1 });
    expect(c.ready).toBe(false);
    expect(c.keysLabel).toBe("1 Key");
    expect(c.gaps).toEqual(["2 Keys"]);
    expect(keysTrackerCheck({ ...tracked, key_count: 0 }).keysLabel).toBe("0 Keys");
  });
  test("no key count recorded is unknown and not ready, never guessed", () => {
    for (const k of [null, undefined, ""]) {
      expect(vehicleKeyCount({ key_count: k as never })).toBeNull();
      expect(keysTrackerCheck({ ...tracked, key_count: k as never }).keysLabel).toBe("Keys Unknown");
      expect(isKeysTrackerNotReady({ ...tracked, key_count: k as never })).toBe(true);
    }
    expect(vehicleKeyCount({ key_count: "2" })).toBe(2);
    expect(vehicleKeyCount({ key_count: -1 })).toBeNull();
  });
  test("no tracker is not ready, whatever the keys", () => {
    const c = keysTrackerCheck({ key_count: 2 });
    expect(c).toMatchObject({ tracker: false, ready: false, trackerLabel: "No Tracker", gaps: ["Tracker"] });
    expect(keysTrackerCheck({ key_count: null }).gaps).toEqual(["Tracker", "2 Keys"]);
  });
  test("tracker rule: device id or provider set, unless Removed or Not Installed; installed date never matters", () => {
    expect(hasTracker(tracked)).toBe(true);
    expect(hasTracker({ gps_provider: "One Step GPS" })).toBe(true);
    expect(hasTracker({ gps_device_id: "4674061166" })).toBe(true);
    expect(hasTracker({ ...tracked, gps_installed_on: null } as never)).toBe(true);
    expect(hasTracker({ ...tracked, gps_status: "removed" })).toBe(false);
    expect(hasTracker({ ...tracked, gps_status: "Not Installed" })).toBe(false);
    expect(hasTracker({})).toBe(false);
    expect(hasTracker({ gps_provider: "  ", gps_device_id: "" })).toBe(false);
    expect(hasTracker({ gps_serial: "S1", gps_imei: "123" })).toBe(false);
  });
  test("labels are Title Case with no em dash", () => {
    for (const s of [keysLabel(null), keysLabel(1), keysLabel(2), "No Tracker", "Tracker"]) expect(s).not.toMatch(/\u2014/);
  });
});

describe("Not Ready filter", () => {
  test("is a filter value, not a readiness band", () => {
    expect(isReadinessFilter(KEYS_TRACKER_FILTER)).toBe(true);
    expect((READINESS_BANDS as readonly string[]).includes(KEYS_TRACKER_FILTER)).toBe(false);
    expect(KEYS_TRACKER_FILTER.length).toBeLessThanOrEqual(20);
  });
  test("never changes the DB rental-ready rule or status", () => {
    const src = readFileSync(new URL("../src/lib/vehicle-keys-tracker.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/updateVehicleSection|\.update\(|rpc\(/);
    const migrations = readFileSync(new URL("../src/lib/vehicle-readiness.ts", import.meta.url), "utf8");
    expect(migrations).not.toMatch(/key_count/);
  });
});

// Live rows read on Jan 2 2027 (SELECT only). Nine cars have a One Step GPS
// tracker with gps_status active and gps_installed_on null.
describe("Vehicles list loader row shape (No Tracker on every car bug)", () => {
  const live = [
    ["RR-001", "SIVZ88", "One Step GPS", "4674061166"], ["RR-002", "SIVZ89", "One Step GPS", "4675937751"],
    ["RR-005", "FQJP48", "One Step GPS", "4774099440"], ["RR-006", "CZO7DA", "One Step GPS", "4675937716"],
    ["RR-007", "EC20LK", "One Step GPS", "7000490980"], ["RR-009", "CZO6DA", "One Step GPS", "4675937728"],
    ["RR-027", "ED40NC", "One Step GPS", "7000490990"], ["RR-029", "EP45AY", "One Step GPS", "7000490774"],
    ["RR-030", "EP79AY", "One Step GPS", "7000492148"],
  ].map(([unit_number, license_plate, gps_provider, gps_device_id]) => ({ unit_number, license_plate, gps_provider, gps_device_id, gps_serial: null, gps_imei: null, gps_status: "active", gps_installed_on: null, key_count: null }));
  const untracked = ["RR-026", "RR-028", "RR-031", "RR-032", "RR-033", "RR-034", "RR-035", "RR-036", "RR-037", "RR-038", "RR-039", "RR-040", "RR-041", "RR-042", "RR-043", "RR-044"]
    .map((unit_number) => ({ unit_number, gps_provider: null, gps_device_id: null, gps_serial: null, gps_imei: null, gps_status: null, gps_installed_on: null, key_count: null }));

  test("the loader copies the gps fields onto each row it returns", () => {
    const row = vehicleListKeysTrackerFields(live[0]);
    expect(row).toMatchObject({ gps_provider: "One Step GPS", gps_device_id: "4674061166", gps_status: "active", gps_installed_on: null, key_count: null });
    const src = readFileSync(new URL("../src/lib/vehicles-list.functions.ts", import.meta.url), "utf8");
    const mapping = src.slice(src.indexOf("rows: (rows ?? []).map("));
    expect(mapping).toContain("...vehicleListKeysTrackerFields(r)");
    const select = src.match(/const LIST_COLUMNS =\s*\n?\s*"([^"]+)"/)?.[1] ?? "";
    for (const c of ["gps_provider", "gps_device_id", "gps_status", "key_count"]) expect(select.split(",")).toContain(c);
  });

  test("after the loader mapping, the 9 tracked cars are green and the other 16 working cars are red", () => {
    const rows = [...live, ...untracked].map((r) => vehicleListKeysTrackerFields(r));
    const green = rows.filter((r) => hasTracker(r));
    expect(green.length).toBe(9);
    expect(rows.length - green.length).toBe(16);
    for (const r of live.map((x) => vehicleListKeysTrackerFields(x))) expect(keysTrackerCheck(r).trackerLabel).toBe("Tracker");
    for (const r of untracked.map((x) => vehicleListKeysTrackerFields(x))) expect(keysTrackerCheck(r).trackerLabel).toBe("No Tracker");
  });

  test("a row that lost its gps fields reads as no tracker (the bug's shape)", () => {
    expect(hasTracker({ key_count: null })).toBe(false);
  });
});
