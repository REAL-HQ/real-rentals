import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import { auditStatusEvents, buildDowntime, mergeStatusEvents, monthLabel, outOfServiceIntervals } from "../src/lib/vehicle-downtime";

const NOW = Date.parse("2027-01-02T12:00:00-05:00");

describe("downtime", () => {
  test("maintenance to available is one interval; still down runs to now", () => {
    const iv = outOfServiceIntervals([{ at: "2026-12-01T12:00:00Z", to: "maintenance" }, { at: "2026-12-04T12:00:00Z", to: "available" }, { at: "2027-01-01T17:00:00Z", to: "unavailable" }], NOW);
    expect(iv.length).toBe(2);
    expect((iv[0][1] - iv[0][0]) / 86_400_000).toBe(3);
  });
  test("days per month and lost rent = days x weekly / 7", () => {
    const r = buildDowntime({
      events: [{ at: "2026-11-20T17:00:00Z", to: "rented" }, { at: "2026-12-10T17:00:00Z", to: "maintenance" }, { at: "2026-12-17T17:00:00Z", to: "available" }],
      rentals: [{ start: "2026-11-20", end: "2026-12-10", status: "closed" }],
      weeklyRate: 350,
      now: NOW,
    });
    expect(r.months.map((m) => [m.month, m.days, m.lostRent])).toEqual([["2027-01", 0, 0], ["2026-12", 7, 350], ["2026-11", 0, 0]]);
    expect(r.totalDays).toBe(7);
    expect(r.totalLostRent).toBe(350);
  });
  test("a month boundary splits the days", () => {
    const r = buildDowntime({ events: [{ at: "2026-12-29T17:00:00Z", to: "maintenance" }, { at: "2027-01-02T17:00:00Z", to: "available" }], rentals: [{ start: "2026-10-01", end: "2026-12-01" }], weeklyRate: 400, now: NOW + 86_400_000 });
    const dec = r.months.find((m) => m.month === "2026-12")!.days;
    const jan = r.months.find((m) => m.month === "2027-01")!.days;
    expect(dec + jan).toBe(4);
    expect(dec).toBe(3);
  });
  test("prep before the first rental is not downtime", () => {
    const r = buildDowntime({ events: [{ at: "2026-10-01T12:00:00Z", to: "maintenance" }], rentals: [], weeklyRate: 350, now: NOW });
    expect(r).toMatchObject({ trackedFrom: null, totalDays: 0, months: [] });
  });
  test("time on a rental never counts, even if the status says maintenance", () => {
    const r = buildDowntime({ events: [{ at: "2026-12-01T17:00:00Z", to: "maintenance" }], rentals: [{ start: "2026-11-01", end: null, status: "active" }], weeklyRate: 350, now: NOW });
    expect(r.totalDays).toBe(0);
  });
  test("no weekly rate: days without lost rent", () => {
    const r = buildDowntime({ events: [{ at: "2026-12-10T17:00:00Z", to: "maintenance" }, { at: "2026-12-12T17:00:00Z", to: "available" }], rentals: [{ start: "2026-11-01", end: "2026-12-01" }], weeklyRate: null, now: NOW });
    expect(r.totalDays).toBe(2);
    expect(r.totalLostRent).toBeNull();
  });
  test("audit and trigger rows for the same change count once", () => {
    const m = mergeStatusEvents([{ at: "2026-12-10T17:00:30Z", to: "maintenance" }], auditStatusEvents([{ created_at: "2026-12-10T17:00:00Z", metadata: { from: "available", to: "maintenance" } }, { created_at: "2026-12-12T17:00:00Z", metadata: {} }]));
    expect(m.length).toBe(1);
  });
  test("labels", () => {
    expect(monthLabel("2027-01")).toBe("Jan 2027");
  });
});

describe("wiring", () => {
  test("migration is additive: new table, insert-only trigger, seed", () => {
    const sql = fs.readFileSync("supabase/migrations/20270102110000_vehicle_status_events.sql", "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.vehicle_status_events");
    // The trigger can never block or fail a status update (available_from auto-flip cron included).
    expect(sql).toContain("EXCEPTION WHEN OTHERS THEN");
    expect(sql).toContain("AFTER INSERT OR UPDATE OF status ON public.vehicles");
    expect(sql).toContain("AFTER INSERT OR UPDATE OF status ON public.vehicles");
    expect(sql.replace(/^--.*$/gm, "")).not.toMatch(/^\s*(UPDATE|DELETE FROM|DROP TABLE)\b/im);
  });
  test("profile shows Downtime to managers only (with Lifetime P&L)", () => {
    const profile = fs.readFileSync("src/components/admin/VehicleProfile.tsx", "utf8");
    expect(profile).toContain("{p.financials && <DowntimeSection vehicleId={v.id} />}");
    expect(fs.readFileSync("src/lib/vehicle-downtime.functions.ts", "utf8")).toContain("requireManager");
  });
});
