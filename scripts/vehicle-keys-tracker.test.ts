import { describe, expect, test } from "bun:test";
import { hasTracker, isKeysTrackerNotReady, keysLabel, keysTrackerCheck, REQUIRED_KEYS, vehicleKeyCount } from "../src/lib/vehicle-keys-tracker";
import { isReadinessFilter, KEYS_TRACKER_FILTER, READINESS_BANDS } from "../src/lib/vehicles-list";
import { trackerInstalled } from "../src/lib/fixed-costs";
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
  test("tracker rule matches Fixed Costs, except Removed or Not Installed", () => {
    const cases = [tracked, { gps_status: "active" }, { gps_status: "installed" }, { gps_imei: "123" }, {}, { gps_status: "inactive" }, { gps_provider: "  " }];
    for (const v of cases) expect(hasTracker(v)).toBe(trackerInstalled(v));
    expect(hasTracker({ ...tracked, gps_status: "removed" })).toBe(false);
    expect(hasTracker({ ...tracked, gps_status: "not_installed" })).toBe(false);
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
