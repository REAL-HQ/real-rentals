/**
 * Ops Calendar events on the Fleet Calendar (VIB-326, Jan 2 2027).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildOpsEvents, calendarWindow, presentOpsTypes, rentDueDates, buildFleetCalendar, OPS_EVENT_TYPES } from "../src/lib/vehicles-calendar";

const TODAY = "2027-01-02";
const win = calendarWindow(TODAY); // 2026-12-26 .. 2027-01-22
const days = buildFleetCalendar({ today: TODAY, ...win, vehicleIds: [], rentals: [], downtime: [] }).days;
const at = (d: string) => days.indexOf(d);

describe("rentDueDates", () => {
  test("weekly from next_payment_due, today onward, inside the window", () => {
    expect(rentDueDates({ status: "active", start_date: "2026-11-01", next_payment_due: "2027-01-05", weekly_rate: 350 }, days[0]!, days.at(-1)!, TODAY))
      .toEqual(["2027-01-05", "2027-01-12", "2027-01-19"]);
  });
  test("a past next_payment_due still projects forward on the same weekday", () => {
    expect(rentDueDates({ status: "active", start_date: "2026-11-01", next_payment_due: "2026-12-29", weekly_rate: 350 }, days[0]!, days.at(-1)!, TODAY))
      .toEqual(["2027-01-05", "2027-01-12", "2027-01-19"]);
  });
  test("stops at end_date, skips a pause, ignores daily plans, closed rentals and $0 rates", () => {
    expect(rentDueDates({ status: "active", next_payment_due: "2027-01-05", weekly_rate: 350, end_date: "2027-01-13" }, days[0]!, days.at(-1)!, TODAY)).toEqual(["2027-01-05", "2027-01-12"]);
    expect(rentDueDates({ status: "active", next_payment_due: "2027-01-05", weekly_rate: 350, pause_started_on: "2027-01-04", pause_resume_on: "2027-01-15" }, days[0]!, days.at(-1)!, TODAY)).toEqual(["2027-01-19"]);
    expect(rentDueDates({ status: "active", next_payment_due: "2027-01-05", weekly_rate: 50, billing_cadence: "daily" }, days[0]!, days.at(-1)!, TODAY)).toEqual([]);
    expect(rentDueDates({ status: "closed", next_payment_due: "2027-01-05", weekly_rate: 350 }, days[0]!, days.at(-1)!, TODAY)).toEqual([]);
    expect(rentDueDates({ status: "active", next_payment_due: "2027-01-05", weekly_rate: 0 }, days[0]!, days.at(-1)!, TODAY)).toEqual([]);
  });
});

describe("buildOpsEvents", () => {
  const events = buildOpsEvents({
    today: TODAY, days, vehicleIds: ["a", "b", "c"],
    rentals: [
      { vehicle_id: "a", status: "active", start_date: "2026-12-28", end_date: null, next_payment_due: "2027-01-04", weekly_rate: 400 },
      { vehicle_id: "b", status: "closed", start_date: "2026-11-01", end_date: "2026-12-30", next_payment_due: "2027-01-06", weekly_rate: 350 },
      { vehicle_id: "b", status: "reserved", start_date: "2027-01-10", end_date: null },
      { vehicle_id: "zzz", status: "active", start_date: "2027-01-03" },
    ],
    vehicles: [
      { id: "a", registration_expires_on: "2027-01-15", available_from: null },
      { id: "c", registration_expires_on: "2028-01-15", available_from: "2027-01-05" },
      { id: "b", available_from: "2026-12-30" },
    ],
    schedules: [{ vehicle_id: "c", next_due_on: "2027-01-08", item: "Oil Change", is_active: true }, { vehicle_id: "c", next_due_on: "2027-01-09", is_active: false }],
  });
  const of = (v: string) => events.filter((e) => e.vehicleId === v).map((e) => [days[e.day], e.type]);
  test("pickup, rent due and registration for an active rental", () => {
    expect(of("a")).toEqual([["2026-12-28", "pickup"], ["2027-01-04", "rent_due"], ["2027-01-11", "rent_due"], ["2027-01-15", "registration"], ["2027-01-18", "rent_due"]]);
  });
  test("a closed rental returns, a reserved one picks up, no rent due after it ends, past available_from hidden", () => {
    expect(of("b")).toEqual([["2026-12-30", "return"], ["2027-01-10", "pickup"]]);
  });
  test("available and service due; inactive schedules and outside-window dates skipped", () => {
    expect(of("c")).toEqual([["2027-01-05", "available"], ["2027-01-08", "service_due"]]);
    expect(events.find((e) => e.type === "service_due")!.title).toBe("Service Due · Oil Change");
    expect(events.some((e) => e.vehicleId === "zzz")).toBe(false);
    expect(at("2027-01-05")).toBeGreaterThan(0);
  });
  test("only types with events get a chip", () => {
    expect(presentOpsTypes(events)).toEqual(["pickup", "return", "rent_due", "registration", "service_due", "available"]);
    expect(presentOpsTypes(events.filter((e) => e.type === "pickup"))).toEqual(["pickup"]);
    expect(presentOpsTypes([])).toEqual([]);
  });
  test("labels are Title Case, no em dashes", () => {
    for (const t of OPS_EVENT_TYPES) {
      expect(t.label).toMatch(/^([A-Z][a-z]+)( [A-Z][a-z]+)?$/);
    }
    const src = readFileSync(new URL("../src/components/admin/VehiclesCalendar.tsx", import.meta.url), "utf8") + readFileSync(new URL("../src/lib/vehicles-calendar.ts", import.meta.url), "utf8");
    expect(src.includes("\u2014")).toBe(false);
  });
  test("read only: the calendar server function never writes", () => {
    const fn = readFileSync(new URL("../src/lib/vehicles-calendar.functions.ts", import.meta.url), "utf8");
    expect(/\.(insert|update|upsert|delete|rpc)\(/.test(fn)).toBe(false);
  });
});
