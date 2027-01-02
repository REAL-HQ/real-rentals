import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildPrepChecklist, currentTicks, prepSummary, trackerOnline, PREP_ITEM_LABEL } from "../src/lib/vehicle-prep";

const now = new Date("2027-01-02T12:00:00Z");
const today = "2027-01-02";
const T = { gps_provider: "One Step GPS", gps_device_id: "4674061166", gps_status: "active" };
const good = { ...T, key_count: 2, gps_last_ping_at: "2027-01-02T09:00:00Z", registration_expires_on: "2027-08-01", insurance_expires_on: "2027-06-01" };
const tick = (item: string, at: string, checked = true) => ({ item, checked, checked_at: at, checked_by_label: "keisha" });

describe("Vehicle Prep Checklist", () => {
  test("labels: Title Case, no em dashes, no insurance company names", () => {
    const all = Object.values(PREP_ITEM_LABEL).join(" ");
    expect(all).not.toContain("\u2014");
    expect(all).not.toMatch(/Roamly|Bristol|Progressive/);
    expect(Object.values(PREP_ITEM_LABEL)).toEqual(["Cleaned", "Photos Taken", "2 Keys", "Tracker Online", "Tires & Fluids", "Registration & Insurance"]);
  });
  test("all six done is Ready", () => {
    const c = buildPrepChecklist(good, [tick("cleaned", "2027-01-01T15:00:00Z"), tick("photos", "2027-01-01T15:05:00Z"), tick("tires_fluids", "2027-01-02T10:00:00Z")], { today, now, since: "2027-01-01" });
    expect(c.ready).toBe(true);
    expect(prepSummary(c)).toBe("6 of 6");
  });
  test("ticks from before the last return do not count; untick wins", () => {
    const m = currentTicks([tick("cleaned", "2026-12-20T10:00:00Z"), tick("photos", "2027-01-01T10:00:00Z"), tick("photos", "2027-01-01T11:00:00Z", false)], "2027-01-01");
    expect([...m.keys()]).toEqual([]);
  });
  test("data items: keys unknown, no tracker, stale tracker, expired registration", () => {
    const c = buildPrepChecklist({ key_count: null, registration_expires_on: "2026-12-01", insurance_expires_on: "2027-06-01" }, [], { today, now, since: null });
    const by = Object.fromEntries(c.items.map((i) => [i.item, i]));
    expect(by.keys.value).toBe("Keys Unknown");
    expect(by.tracker.value).toBe("No Tracker");
    expect(by.reg_ins.state).toBe("missing");
    expect(by.reg_ins.value).toBe("Registration Expired");
    expect(c.done).toBe(0);
    expect(trackerOnline({ ...T, gps_last_ping_at: "2026-12-31T09:00:00Z" }, now)).toEqual({ ok: false, value: "Not Reporting" });
    expect(trackerOnline({ ...T, gps_last_ping_at: null }, now)).toEqual({ ok: false, value: "No Report" });
    const ins = buildPrepChecklist({ ...good, insurance_expires_on: null }, [], { today, now, since: null });
    expect(ins.items.find((i) => i.item === "reg_ins")!.value).toBe("Fleet Insurance Not Verified");
  });
  test("warning only: never touches status, rental-ready, availability or the automations cron", () => {
    for (const f of ["src/lib/vehicle-prep.ts", "src/lib/vehicle-prep.server.ts", "src/lib/vehicle-prep.functions.ts", "src/components/admin/VehiclePrepCard.tsx"]) {
      const raw = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      expect(raw).not.toContain("\u2014");
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(src).not.toMatch(/\.update\(|from\("vehicles"\)\.(update|upsert)|available_from|vehicle_rental_ready_missing\(|rpc\(/);
    }
    const mig = readFileSync(new URL("../supabase/migrations/20270102070000_vehicle_prep_checks.sql", import.meta.url), "utf8");
    expect(mig).not.toMatch(/CREATE (OR REPLACE )?(FUNCTION|TRIGGER)|ALTER TABLE public\.vehicles|vehicle_rental_ready_missing\s*\(/i);
    const cron = ["src/lib/available-from-flip.server.ts"].map((f) => { try { return readFileSync(new URL(`../${f}`, import.meta.url), "utf8"); } catch { return ""; } }).join("");
    expect(cron).not.toMatch(/vehicle_prep|vehicle-prep/);
  });
});
