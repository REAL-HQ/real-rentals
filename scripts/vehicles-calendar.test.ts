/**
 * Vehicles Calendar view (plan step 9, Dolmar t985u, Dec 4 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildFleetCalendar, calendarWindow, dayLabel, segmentsOf } from "../src/lib/vehicles-calendar";

const TODAY = "2026-12-04";
const win = calendarWindow(TODAY);

describe("buildFleetCalendar", () => {
  const cal = buildFleetCalendar({
    today: TODAY, ...win, vehicleIds: ["a", "b", "c"],
    rentals: [
      { vehicle_id: "a", status: "active", start_date: "2026-10-01", end_date: null },
      { vehicle_id: "b", status: "reserved", start_date: "2026-12-10", end_date: "2026-12-12" },
      { vehicle_id: "b", status: "closed", start_date: "2026-11-20", end_date: "2026-11-29" },
      { vehicle_id: "c", status: "cancelled", start_date: "2026-12-01", end_date: "2026-12-20" },
    ],
    downtime: [{ vehicle_id: "a", started_at: "2026-12-15T14:00:00Z", ended_at: "2026-12-16T14:00:00Z" }],
  });
  test("28 days from a week back", () => {
    expect(win).toEqual({ from: "2026-11-27", dayCount: 28 });
    expect(cal.days[0]).toBe("2026-11-27");
    expect(cal.days.at(-1)).toBe("2026-12-24");
  });
  test("an active rental is booked through the window, service wins on overlap", () => {
    const a = cal.rows[0]!;
    expect(a.segments).toEqual([
      { kind: "booked", start: 0, span: 18 },
      { kind: "service", start: 18, span: 2 },
      { kind: "booked", start: 20, span: 8 },
    ]);
  });
  test("reserved and past rentals, cancelled never shows", () => {
    const b = cal.rows[1]!;
    expect(b.segments).toEqual([{ kind: "booked", start: 0, span: 3 }, { kind: "reserved", start: 13, span: 3 }]);
    expect(cal.rows[2]!.segments).toEqual([]);
  });
});

describe("helpers", () => {
  test("segments merge runs", () => {
    expect(segmentsOf(["open", "booked", "booked", "reserved", "open"])).toEqual([{ kind: "booked", start: 1, span: 2 }, { kind: "reserved", start: 3, span: 1 }]);
  });
  test("day labels show the month on the first day and the 1st", () => {
    expect(dayLabel("2026-11-27", 0)).toBe("Nov 27");
    expect(dayLabel("2026-12-01", 4)).toBe("Dec 1");
    expect(dayLabel("2026-12-02", 5)).toBe("2");
  });
  test("server reads no renter details and writes nothing", () => {
    const fn = readFileSync(new URL("../src/lib/vehicles-calendar.functions.ts", import.meta.url), "utf8");
    expect(fn).toContain('select("id,vehicle_id,application_id,status,start_date,end_date,next_payment_due,weekly_rate,billing_cadence,pause_started_on,pause_resume_on")');
    expect(fn).not.toMatch(/driver_id|drivers/);
    // VIB-332 (Dolmar): admin bars show the renter's first name, read from applications.full_name. Still read only, no contact details.
    expect(fn).not.toMatch(/phone|email|\.(insert|update|upsert|delete)\(/);
    const ui = readFileSync(new URL("../src/components/admin/VehiclesCalendar.tsx", import.meta.url), "utf8");
    // VIB-332: the row shows the AI listing photo thumbnail instead of the shared cell.
    expect(ui).toContain("<VehicleCardPhoto");
    expect(ui).not.toMatch(/<select/);
  });
});
