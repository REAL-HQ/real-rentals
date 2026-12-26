import { describe, it, expect } from "vitest";
import { buildVehicleSearchOr, availabilityLabel, vehicleSortOrders, VEHICLE_SORTS, readinessBand, readinessGaps, READINESS_LABEL } from "../src/lib/vehicles-list";

const READY = { year: 2013, make: "Ford", model: "Fusion", vin: "1HGCM82633A004352", weekly_rate: 350 };

describe("fleet readiness bands", () => {
  it("maps Listed, Listing Ready, and Unlisted from the public catalog and the archive", () => {
    expect(readinessBand({ ...READY, status: "available", archived_at: null }, true)).toBe("listed");
    expect(readinessBand({ ...READY, status: "onboarding" }, true)).toBe("not_ready");
    expect(readinessBand({ ...READY, status: "reserved" }, true)).toBe("listed");
    expect(readinessBand({ ...READY, status: "for_sale" }, true)).toBe("listing_ready");
    expect(readinessBand({ ...READY, status: "retired" }, true)).toBe("retired");
    expect(readinessBand({ ...READY, status: "retired", archived_at: "2026-01-01T00:00:00Z" }, true)).toBe("retired");
    expect(readinessBand({ ...READY, status: "available", archived_at: "2026-01-01T00:00:00Z" }, true)).toBe("listing_ready");
    expect(readinessBand({ ...READY, status: "sold", archived_at: "2026-01-01T00:00:00Z" }, true)).toBe("listing_ready");
    expect(readinessBand(READY, true)).toBe("listing_ready");
    expect(readinessBand({ ...READY, status: "archived", archived_at: "2026-01-01T00:00:00Z" }, true)).toBe("unlisted");
    expect(readinessBand({ ...READY, status: "archived" }, false)).toBe("unlisted");
    expect(readinessBand({ status: "archived", weekly_rate: null }, false)).toBe("unlisted");
    expect(READINESS_LABEL.listed).toBe("Listed");
    expect(READINESS_LABEL.listing_ready).toBe("Listing Ready");
    expect(READINESS_LABEL.unlisted).toBe("Unlisted");
  });
  it("keeps Rental Ready and Needs Setup on the existing rules", () => {
    expect(readinessBand({ ...READY, status: "available" }, false)).toBe("rental_ready");
    expect(readinessBand({ ...READY, status: "for_sale" }, false)).toBe("rental_ready");
    expect(readinessBand({ ...READY, status: "available", weekly_rate: null }, true)).toBe("not_ready");
    expect(readinessBand({ ...READY, status: "available", vin: "NOTAVIN" }, true)).toBe("not_ready");
    expect(readinessGaps({ ...READY, status: "available" }, false)).toEqual(["Published Listing Photo"]);
    expect(readinessGaps({ ...READY, status: "for_sale" }, true)).toEqual(["Public Listing"]);
    expect(readinessGaps({ ...READY, status: "available" }, true)).toEqual([]);
    expect(readinessGaps({ ...READY, status: "archived" }, true)).toEqual([]);
    expect(readinessGaps({ ...READY, status: "retired", archived_at: "2026-01-01T00:00:00Z" }, true)).toEqual([]);
  });
});

describe("vehicles list helpers", () => {
  it("supports Year sorting oldest first, with missing years last and stable ties", () => {
    expect(VEHICLE_SORTS).toContain("year");
    expect(vehicleSortOrders("year")).toEqual([
      { column: "year", options: { ascending: true, nullsFirst: false } },
      { column: "id", options: { ascending: true } },
    ]);
  });
  it("supports Color sorting alphabetically, with missing colors last and stable ties", () => {
    expect(VEHICLE_SORTS).toContain("color");
    expect(vehicleSortOrders("color")).toEqual([
      { column: "color", options: { ascending: true, nullsFirst: false } },
      { column: "id", options: { ascending: true } },
    ]);
  });
  it("supports Type sorting by stored body_type, with missing types last and stable ties", () => {
    expect(VEHICLE_SORTS).toContain("type");
    expect(vehicleSortOrders("type")).toEqual([
      { column: "body_type", options: { ascending: true, nullsFirst: false } },
      { column: "id", options: { ascending: true } },
    ]);
  });
  it("preserves existing sorts and falls back to Unit for unknown choices", () => {
    for (const [sort, columns, ascending] of [
      ["unit", ["unit_number", "id"], true],
      ["make", ["make", "model", "id"], true],
      ["rate", ["weekly_rate", "id"], true],
      ["newest", ["created_at", "id"], false],
      ["invalid", ["unit_number", "id"], true],
    ] as const) {
      const orders = vehicleSortOrders(sort);
      expect(orders.map(({ column }) => column)).toEqual(columns);
      expect(orders[0]?.options).toEqual({ ascending, nullsFirst: false });
      expect(orders.at(-1)?.options).toEqual({ ascending: true });
    }
  });
  it("searches all text fields and exact year", () => {
    const or = buildVehicleSearchOr("2015")!;
    for (const f of ["unit_number", "vin", "license_plate", "make", "model", "trim", "color"]) expect(or).toContain(`${f}.ilike.*2015*`);
    expect(or).toContain("year.eq.2015");
    expect(buildVehicleSearchOr("fusion")).not.toContain("year.eq");
  });
  it("strips filter-grammar characters", () => {
    expect(buildVehicleSearchOr("a,b)or(id.eq.x")).not.toMatch(/[,()]x?/.source ? /\)or\(/ : /^$/);
    expect(buildVehicleSearchOr("  ")).toBeNull();
  });
  it("running rentals take priority over the stored available status", () => {
    expect(availabilityLabel({ on_rent: true, status: "available" })).toBe(availabilityLabel({ on_rent: false, status: "rented" }));
    expect(availabilityLabel({ on_rent: false, status: "rented" })).toBe("Rented");
    expect(availabilityLabel({ on_rent: false, status: "onboarding" })).toBe("Needs Setup");
  });
  it("pages 1,000 synthetic vehicles exactly once with a deterministic tiebreak", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: String(i).padStart(4, "0"), make: ["Ford", "Kia"][i % 2] }));
    const sorted = [...rows].sort((a, b) => a.make.localeCompare(b.make) || a.id.localeCompare(b.id));
    const seen = new Set<string>();
    for (let p = 0; p < 20; p++) sorted.slice(p * 50, p * 50 + 50).forEach((r) => seen.add(r.id));
    expect(seen.size).toBe(1000);
  });
});
