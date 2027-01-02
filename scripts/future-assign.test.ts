// Assigning a future-dated car (vehicles.available_from) and editing that date.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  availableFromEditRefusal,
  defaultStartForVehicle,
  futureAssignCheck,
  futureAssignPill,
  heldStatusForRental,
  isFutureAssignable,
  isFutureDated,
  isAvailableFromOnlyEdit,
} from "../src/lib/future-assign";
import { earliestAssignedStart, futureAssignRefusal, heldVehicleIds } from "../src/lib/future-assign.server";
import { canAssign } from "../src/lib/available-cars";

// Sat Jan 2 2027, 12:30 AM ET.
const now = new Date("2027-01-02T05:30:00Z");
const car = (over: Record<string, unknown> = {}) => ({ id: "c1", status: "maintenance", available_from: "2027-01-05", archived_at: null, ...over });
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("future-dated cars can be picked", () => {
  test("a Maintenance or Unavailable car with a future date is assignable", () => {
    for (const status of ["maintenance", "unavailable", "available", "needs_setup", "onboarding"]) {
      expect(isFutureAssignable(car({ status }), now)).toBe(true);
    }
  });
  test("never Sold, Retired, Archived, For Sale, Rented, or already held", () => {
    for (const status of ["sold", "retired", "archived", "for_sale", "rented", "reserved", "pending_reservation"]) {
      expect(isFutureAssignable(car({ status }), now)).toBe(false);
    }
    expect(isFutureAssignable(car({ archived_at: "2026-12-01" }), now)).toBe(false);
  });
  test("no date, or a date that is today or past, is not future-dated", () => {
    expect(isFutureDated(car({ available_from: null }), now)).toBe(false);
    expect(isFutureDated(car({ available_from: "2027-01-02" }), now)).toBe(false);
    expect(isFutureDated(car({ available_from: "2027-01-03" }), now)).toBe(true);
  });
  test("picker pill reads Available: Tue, Jan 5", () => {
    expect(futureAssignPill(car(), now)).toBe("Available: Tue, Jan 5");
    expect(futureAssignPill(car({ available_from: "2027-01-06" }), now)).toBe("Available: Wed, Jan 6");
    expect(futureAssignPill(car({ status: "sold" }), now)).toBeNull();
    expect(futureAssignPill(car({ available_from: null, status: "available" }), now)).toBeNull();
  });
});

describe("start date", () => {
  test("defaults to available_from when empty or earlier, keeps a later one", () => {
    expect(defaultStartForVehicle(car(), "", now)).toBe("2027-01-05");
    expect(defaultStartForVehicle(car(), "2027-01-03", now)).toBe("2027-01-05");
    expect(defaultStartForVehicle(car(), "2027-01-09", now)).toBe("2027-01-09");
    expect(defaultStartForVehicle(car({ available_from: null }), "2027-01-03", now)).toBe("2027-01-03");
    expect(defaultStartForVehicle(null, "2027-01-03", now)).toBe("2027-01-03");
  });
  test("a start before available_from is refused with a clear error", () => {
    expect(futureAssignCheck(car(), "2027-01-04", now)).toEqual({ ok: false, code: "start_before_available_from", error: "Start Date is before Available From Tue, Jan 5." });
    expect(futureAssignCheck(car(), "2027-01-05", now)).toEqual({ ok: true, future: true });
    expect(futureAssignCheck(car(), "2027-01-20", now)).toEqual({ ok: true, future: true });
  });
  test("a future-dated car needs a start date", () => {
    expect(futureAssignCheck(car(), "", now)).toMatchObject({ ok: false, code: "start_required", error: "Pick A Start Date On Or After Tue, Jan 5." });
  });
  test("status rules still hold", () => {
    expect(futureAssignCheck(car({ status: "sold" }), "2027-01-05", now)).toMatchObject({ ok: false, code: "status" });
    expect(futureAssignCheck(car({ status: "reserved" }), "2027-01-05", now)).toMatchObject({ ok: false, code: "status" });
    // Not future-dated: the caller's own status rule applies (future: false).
    expect(futureAssignCheck(car({ status: "available", available_from: null }), "2027-01-03", now)).toEqual({ ok: true, future: false });
  });
  test("copy has no em dash", () => {
    for (const s of [futureAssignCheck(car(), "2027-01-04", now), futureAssignCheck(car(), "", now)]) {
      expect(JSON.stringify(s)).not.toContain("\u2014");
    }
  });
});

describe("editing the date on an assigned car", () => {
  test("not after the assigned start; clearing is fine", () => {
    expect(availableFromEditRefusal("2027-01-07", "2027-01-06")).toBe("Available From can't be after the assigned Start Date, Wed, Jan 6.");
    expect(availableFromEditRefusal("2027-01-06", "2027-01-06")).toBeNull();
    expect(availableFromEditRefusal("2027-01-04", "2027-01-06")).toBeNull();
    expect(availableFromEditRefusal(null, "2027-01-06")).toBeNull();
    expect(availableFromEditRefusal("2027-01-09", null)).toBeNull();
  });
  test("held status for a reservation", () => {
    expect(heldStatusForRental("reserved")).toBe("reserved");
    expect(heldStatusForRental("on_hold")).toBe("reserved");
    expect(heldStatusForRental("pending_reservation")).toBe("pending_reservation");
  });
});

describe("Available Cars board", () => {
  test("a future-dated car can be assigned", () => {
    const realNow = Date.now;
    expect(canAssign({ status: "approved", vehicle_id: null }, { status: "maintenance", available_from: "2999-01-05" }, "d").ok).toBe(true);
    expect(canAssign({ status: "approved", vehicle_id: null }, { status: "maintenance", available_from: null }, "d").ok).toBe(false);
    expect(canAssign({ status: "approved", vehicle_id: null }, { status: "sold", available_from: "2999-01-05" }, "d").ok).toBe(false);
    void realNow;
  });
});

// Minimal supabase fake for the server helpers.
function fake(db: Record<string, any[]>, ready: Record<string, string[]> = {}) {
  return {
    from(table: string) {
      const f: Array<(r: any) => boolean> = [];
      let single = false;
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => (f.push((r) => r[c] === v), q),
        in: (c: string, v: any[]) => (f.push((r) => v.includes(r[c])), q),
        is: (c: string, v: any) => (f.push((r) => (r[c] ?? null) === v), q),
        limit: () => q,
        maybeSingle: () => ((single = true), q),
        then: (res: any, rej: any) => {
          const rows = (db[table] ?? []).filter((r) => f.every((x) => x(r)));
          return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(res, rej);
        },
      };
      return q;
    },
    rpc: async (_fn: string, a: { _vehicle_id: string }) => ({ data: ready[a._vehicle_id] ?? [], error: null }),
  };
}

describe("server checks", () => {
  const vehicles = [
    { id: "v1", status: "maintenance", available_from: "2027-01-05", archived_at: null, weekly_rate: 400 },
    { id: "v2", status: "maintenance", available_from: "2027-01-06", archived_at: null, weekly_rate: 400 },
    { id: "v3", status: "unavailable", available_from: "2027-01-06", archived_at: null, weekly_rate: 400 },
    { id: "v4", status: "available", available_from: null, archived_at: null, weekly_rate: 400 },
  ];
  test("allows a Rental Ready, unheld future car on or after its date", async () => {
    const r = await futureAssignRefusal(fake({ vehicles, rentals: [], rental_vehicle_swaps: [] }), { vehicleId: "v1", start: "2027-01-05" }, now);
    expect(r).toMatchObject({ future: true, error: null });
  });
  test("refuses an earlier start, a car not Rental Ready, and a held car", async () => {
    const db = { vehicles, rentals: [{ id: "r1", vehicle_id: "v3", status: "reserved" }], rental_vehicle_swaps: [] };
    expect((await futureAssignRefusal(fake(db), { vehicleId: "v1", start: "2027-01-04" }, now)).error).toBe("Start Date is before Available From Tue, Jan 5.");
    expect((await futureAssignRefusal(fake(db, { v2: ["vin"] }), { vehicleId: "v2", start: "2027-01-06" }, now)).error).toBe("That Vehicle Is Not Rental Ready (Missing: vin).");
    expect((await futureAssignRefusal(fake(db), { vehicleId: "v3", start: "2027-01-06" }, now)).error).toBe("That Vehicle Already Has A Rental Or Reservation.");
    // Its own reservation does not count against it (Switch Vehicle).
    expect((await futureAssignRefusal(fake(db), { vehicleId: "v3", start: "2027-01-06", ignoreRentalId: "r1" }, now)).error).toBeNull();
  });
  test("an open swap holds a car", async () => {
    const held = await heldVehicleIds(fake({ rentals: [], rental_vehicle_swaps: [{ id: "s1", to_vehicle_id: "v2", status: "signed" }] }), ["v1", "v2"]);
    expect([...held]).toEqual(["v2"]);
  });
  test("a car that is not future-dated keeps the caller's status rule", async () => {
    const r = await futureAssignRefusal(fake({ vehicles, rentals: [] }), { vehicleId: "v4", start: "2027-01-03" }, now);
    expect(r).toMatchObject({ future: false, error: null });
  });
  test("earliest assigned start: reservations and Approved applicants", async () => {
    const db = {
      rentals: [{ vehicle_id: "v1", status: "reserved", start_date: "2027-01-08" }, { vehicle_id: "v1", status: "completed", start_date: "2026-10-01" }],
      applications: [{ vehicle_id: "v1", status: "approved", deleted_at: null, contract_start_date: "2027-01-06" }],
    };
    expect(await earliestAssignedStart(fake(db), "v1")).toBe("2027-01-06");
    expect(await earliestAssignedStart(fake(db), "v2")).toBeNull();
  });
});

describe("every assignment entry point is wired", () => {
  test("Reserve Car and Switch Vehicle list future-dated cars and check the date", () => {
    const res = src("src/lib/reservations.functions.ts");
    expect(res).toContain("FUTURE_HOLD_FROM_STATUSES");
    expect(res).toContain("isFutureAssignable(v)");
    expect(res).toContain("available_from: typeof v.available_from");
    expect(res).toContain("futureAssignRefusal(admin, { vehicleId: data.vehicleId, start: pickup");
    expect(src("src/lib/reservation-switch.server.ts")).toContain("futureAssignRefusal(admin, { vehicleId: data.newVehicleId");
    expect(src("src/lib/pending-reservation.server.ts")).toContain("futureHoldFrom(admin, vehicleId)");
  });
  test("pickers show the yellow pill and default the start date", () => {
    expect(src("src/components/admin/VehicleCombobox.tsx")).toContain("futureAssignPill");
    const reserve = src("src/components/admin/ReserveCarDialog.tsx");
    expect(reserve).toContain("defaultStartForVehicle(v, pickupDate)");
    expect(reserve).toContain('role="alert"');
    expect(src("src/components/admin/TermsConfirmedControl.tsx")).toContain("defaultStartForVehicle(v, cur)");
    expect(src("src/components/admin/SwitchReservationVehicleDialog.tsx")).toContain("futureAssignCheck(picked, pickupDate)");
    expect(src("src/components/admin/ActivateRentalDialog.tsx")).toContain("defaultStartForVehicle(v, cur)");
    expect(src("src/components/admin/DriversPanel.tsx")).toContain("defaultStartForVehicle(picked, cur)");
    expect(src("src/components/admin/AvailableCarsBoard.tsx")).toContain("futureAssignPill");
  });
  test("board, FLEET assign, swap and the application save check the date", () => {
    expect(src("src/lib/available-cars.functions.ts")).toContain("futureAssignRefusal(sb, { vehicleId: data.vehicleId, start })");
    const fleet = src("src/lib/fleet-assign.server.ts");
    expect(fleet).toContain("includeUpcoming: true");
    expect(fleet).toContain("cars.find((c) => !c.available_from)");
    const swap = src("src/lib/vehicle-swap.server.ts");
    expect(swap).toContain("isFutureAssignable(v)");
    expect(swap).toContain("The replacement car can be handed over from");
    expect(src("src/lib/agreements.functions.ts")).toContain("isFutureAssignable(dated)");
    expect(src("src/lib/application-lifecycle.functions.ts")).toContain("assigning a car checks the Start Date already on file");
  });
  test("team can edit the date from the pill or the status menu, and the save refuses a date after the assigned start", () => {
    const panel = src("src/components/admin/VehiclesPanel.tsx");
    expect(panel).toContain('data-testid="available-from-pill"');
    // Jan 2 2027: the separate Available From item is gone; Available opens the date box.
    expect(panel).not.toContain('data-testid="available-from-menu-item"');
    expect(src("src/components/admin/AvailableDateEditor.tsx")).toContain("Clear");
    expect(src("src/lib/vehicles.functions.ts")).toContain("planAvailableChoice(before, data.day, easternTodayIso())");
    const vf = src("src/lib/vehicles.functions.ts");
    expect(vf).toContain("earliestAssignedStart(supabaseAdmin, data.id)");
    // Available From alone is Coordinator+ (the whole team); anything else is Manager+.
    expect(vf).toMatch(/updateVehicleSection[\s\S]{0,1600}isAvailableFromOnlyEdit\(data\.section, data\.values\)\s*\?\s*await requireStaff\(context\.userId\)\s*:\s*await requireManager\(context\.userId\)/);
    expect(panel).toContain("const availabilityMenu = ");
    expect(panel).toContain("<Availability v={v} menu={availabilityMenu(v)} />");
    expect(src("src/routes/admin.tsx")).toContain('canEditAvailableFrom={tierAllows(tier, "coordinator")}');
  });
});

describe("who can edit Available From", () => {
  test("only an Available From-only identity save is open to Coordinators", () => {
    expect(isAvailableFromOnlyEdit("identity", { available_from: "2027-01-05" })).toBe(true);
    expect(isAvailableFromOnlyEdit("identity", { available_from: null })).toBe(true);
    expect(isAvailableFromOnlyEdit("identity", { available_from: "2027-01-05", status: "available" })).toBe(false);
    expect(isAvailableFromOnlyEdit("identity", { status: "available" })).toBe(false);
    expect(isAvailableFromOnlyEdit("insurance", { available_from: "2027-01-05" })).toBe(false);
    expect(isAvailableFromOnlyEdit("identity", {})).toBe(false);
  });
});
