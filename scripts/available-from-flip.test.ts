import { describe, expect, test } from "bun:test";
import { decideAvailableFromFlip, flipDueAvailableFrom } from "../src/lib/available-from-flip.server";

const READY = { year: 2020, make: "Ford", model: "Explorer", vin: "1FM5K8GC7LGA12345", weekly_rate: 400 };
// Tue Jan 5 2027, 12:03 AM ET.
const jan5 = new Date("2027-01-05T05:03:00Z");
// Mon Jan 4 2027, 11:58 PM ET.
const jan4Late = new Date("2027-01-05T04:58:00Z");

describe("decideAvailableFromFlip", () => {
  const base = { id: "a", status: "maintenance", available_from: "2027-01-05" };
  test("flips maintenance and unavailable on the day", () => {
    expect(decideAvailableFromFlip(base, { today: "2027-01-05", onRent: false, missing: [] }).action).toBe("flip");
    expect(decideAvailableFromFlip({ ...base, status: "unavailable" }, { today: "2027-01-06", onRent: false, missing: [] }).action).toBe("flip");
  });
  test("not before the day", () => {
    const d = decideAvailableFromFlip(base, { today: "2027-01-04", onRent: false, missing: [] });
    expect(d).toMatchObject({ action: "skip", reason: "not_due" });
  });
  test("never touches other statuses", () => {
    for (const status of ["sold", "retired", "archived", "rented", "available", "for_sale"]) {
      expect(decideAvailableFromFlip({ ...base, status }, { today: "2027-01-05", onRent: false, missing: [] })).toMatchObject({ action: "skip", reason: "status" });
    }
  });
  test("a car already Reserved or Pending Reservation only has its date cleared", () => {
    for (const status of ["reserved", "pending_reservation"]) {
      expect(decideAvailableFromFlip({ ...base, status }, { today: "2027-01-05", onRent: false, missing: [] })).toMatchObject({ action: "clear", from: status });
    }
  });
  test("a car assigned ahead flips to the held status, never Available", () => {
    expect(decideAvailableFromFlip(base, { today: "2027-01-05", onRent: false, missing: [], held: "reserved" })).toMatchObject({ action: "flip", to: "reserved" });
    expect(decideAvailableFromFlip(base, { today: "2027-01-05", onRent: false, missing: [], held: "pending_reservation" })).toMatchObject({ action: "flip", to: "pending_reservation" });
    expect(decideAvailableFromFlip(base, { today: "2027-01-05", onRent: false, missing: [] })).toMatchObject({ action: "flip", to: "available" });
  });
  test("skips a car on an active rental, an archived row, or a car not rental ready", () => {
    expect(decideAvailableFromFlip(base, { today: "2027-01-05", onRent: true, missing: [] })).toMatchObject({ reason: "on_rent" });
    expect(decideAvailableFromFlip({ ...base, archived_at: "2026-12-01" }, { today: "2027-01-05", onRent: false, missing: [] })).toMatchObject({ reason: "archived" });
    expect(decideAvailableFromFlip(base, { today: "2027-01-05", onRent: false, missing: ["Weekly Rate"] })).toMatchObject({ reason: "not_rental_ready", missing: ["Weekly Rate"] });
  });
});

// Tiny fake of the supabase query builder: records filters, applies them to in-memory rows.
function fakeAdmin(db: { vehicles: any[]; rentals: any[]; audit_log: any[] }, readyMissing: Record<string, string[]> = {}) {
  function q(table: keyof typeof db) {
    const filters: Array<(r: any) => boolean> = [];
    let patch: any = null; let insert: any = null;
    const api: any = {
      select: () => api,
      not: (c: string, _op: string, _v: null) => (filters.push((r) => r[c] != null), api),
      lte: (c: string, v: any) => (filters.push((r) => r[c] != null && r[c] <= v), api),
      in: (c: string, v: any[]) => (filters.push((r) => v.includes(r[c])), api),
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), api),
      contains: (c: string, v: any) => (filters.push((r) => Object.entries(v).every(([k, x]) => r[c]?.[k] === x)), api),
      limit: () => api,
      update: (p: any) => ((patch = p), api),
      insert: (row: any) => { insert = row; db[table].push(row); return Promise.resolve({ data: null, error: null }); },
      then: (res: any, rej: any) => {
        const rows = db[table].filter((r) => filters.every((f) => f(r)));
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(res, rej);
      },
    };
    void insert;
    return api;
  }
  return {
    from: q,
    rpc: async (_fn: string, args: { _vehicle_id: string }) => ({ data: readyMissing[args._vehicle_id] ?? [], error: null }),
  };
}

describe("flipDueAvailableFrom", () => {
  test("flips due cars once, clears the date, logs, and repeats safely", async () => {
    const db = {
      vehicles: [
        { id: "v1", status: "maintenance", available_from: "2027-01-05", archived_at: null, unit_number: "RR-032", ...READY },
        { id: "v2", status: "maintenance", available_from: "2027-01-06", archived_at: null, ...READY },
        { id: "v3", status: "unavailable", available_from: "2027-01-05", archived_at: null, ...READY },
        { id: "v4", status: "maintenance", available_from: "2027-01-05", archived_at: null, ...READY },
        { id: "v5", status: "sold", available_from: "2027-01-05", archived_at: null, ...READY },
        { id: "v6", status: "maintenance", available_from: "2027-01-05", archived_at: null, ...READY },
      ],
      rentals: [{ vehicle_id: "v4", status: "active" }],
      audit_log: [] as any[],
    };
    const admin = fakeAdmin(db, { v6: ["Valid VIN"] });

    const early = await flipDueAvailableFrom(admin, jan4Late);
    expect(early.flipped).toEqual([]);
    expect(db.vehicles[0].status).toBe("maintenance");

    const r1 = await flipDueAvailableFrom(admin, jan5);
    expect(r1.today).toBe("2027-01-05");
    expect(r1.flipped.sort()).toEqual(["v1", "v3"]);
    expect(db.vehicles.find((v) => v.id === "v1")).toMatchObject({ status: "available", available_from: null });
    expect(db.vehicles.find((v) => v.id === "v2")).toMatchObject({ status: "maintenance", available_from: "2027-01-06" });
    expect(db.vehicles.find((v) => v.id === "v4")).toMatchObject({ status: "maintenance", available_from: "2027-01-05" });
    expect(db.vehicles.find((v) => v.id === "v5")).toMatchObject({ status: "sold" });
    expect(db.vehicles.find((v) => v.id === "v6")).toMatchObject({ status: "maintenance", available_from: "2027-01-05" });
    expect(r1.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "v4", reason: "on_rent" }),
      expect.objectContaining({ id: "v6", reason: "not_rental_ready", missing: ["Valid VIN"] }),
    ]));
    expect(db.audit_log.filter((l) => l.action === "vehicle.available_from_flipped").length).toBe(2);
    expect(db.audit_log.filter((l) => l.action === "vehicle.available_from_skipped").length).toBe(2);

    // A later manual status change back to Maintenance is not undone.
    db.vehicles[0].status = "maintenance";
    const r2 = await flipDueAvailableFrom(admin, new Date("2027-01-05T05:08:00Z"));
    expect(r2.flipped).toEqual([]);
    expect(db.vehicles[0].status).toBe("maintenance");
    // Skips are logged once per day, not every 5 minutes.
    expect(db.audit_log.filter((l) => l.action === "vehicle.available_from_skipped").length).toBe(2);
  });
});

describe("flipDueAvailableFrom with cars assigned ahead", () => {
  test("held cars flip to Reserved / Pending Reservation; Reserved cars only lose the date", async () => {
    const db = {
      vehicles: [
        { id: "h1", status: "maintenance", available_from: "2027-01-05", archived_at: null, ...READY },
        { id: "h2", status: "unavailable", available_from: "2027-01-05", archived_at: null, ...READY },
        { id: "h3", status: "reserved", available_from: "2027-01-05", archived_at: null, ...READY },
        { id: "h4", status: "maintenance", available_from: "2027-01-05", archived_at: null, ...READY },
      ],
      rentals: [
        { vehicle_id: "h1", status: "reserved" },
        { vehicle_id: "h2", status: "pending_reservation" },
        { vehicle_id: "h3", status: "reserved" },
        { vehicle_id: "h4", status: "completed" },
      ],
      audit_log: [] as any[],
    };
    const r = await flipDueAvailableFrom(fakeAdmin(db), jan5);
    expect(db.vehicles.find((v) => v.id === "h1")).toMatchObject({ status: "reserved", available_from: null });
    expect(db.vehicles.find((v) => v.id === "h2")).toMatchObject({ status: "pending_reservation", available_from: null });
    expect(db.vehicles.find((v) => v.id === "h3")).toMatchObject({ status: "reserved", available_from: null });
    // A finished rental is not a hold: that car becomes Available as before.
    expect(db.vehicles.find((v) => v.id === "h4")).toMatchObject({ status: "available", available_from: null });
    expect(r.flipped.sort()).toEqual(["h1", "h2", "h4"]);
    expect(r.cleared).toEqual(["h3"]);
    expect(db.audit_log.some((l) => l.action === "vehicle.available_from_cleared" && l.entity_id === "h3")).toBe(true);
    expect(db.audit_log.find((l) => l.entity_id === "h1" && l.action === "vehicle.available_from_flipped")?.metadata).toMatchObject({ to_status: "reserved" });
  });
});
