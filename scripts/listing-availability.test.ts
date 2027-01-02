import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  easternTodayIso,
  earliestStartIso,
  isAvailableNowListing,
  isListedByDefault,
  isUpcomingListing,
  listingBadgeLabel,
  schemaAvailability,
  fleetShownCount,
  adminUpcomingPill,
  vehicleWord,
  startBeforeAvailableFrom,
  upcomingBadgeLabel,
} from "../src/lib/listing-availability";
import { inventoryCardModel } from "../src/lib/public-vehicle-card";

// Jan 1 2027, 12:00 PM ET.
const noon = new Date("2027-01-01T17:00:00Z");

describe("dated availability badge", () => {
  test("future date shows Available: Ddd, Mon D", () => {
    expect(listingBadgeLabel({ status: "maintenance", available_from: "2027-01-05" }, noon)).toBe("Available: Tue, Jan 5");
    expect(listingBadgeLabel({ status: "maintenance", available_from: "2027-01-06" }, noon)).toBe("Available: Wed, Jan 6");
    expect(upcomingBadgeLabel({ status: "available", available_from: "2027-01-05" }, noon)).toBe("Available: Tue, Jan 5");
  });

  test("from that day on the normal status display returns", () => {
    expect(listingBadgeLabel({ status: "available", available_from: "2027-01-01" }, noon)).toBe("Available");
    expect(listingBadgeLabel({ status: "available", available_from: "2026-12-20" }, noon)).toBe("Available");
    expect(listingBadgeLabel({ status: "available" }, noon)).toBe("Available");
    // Still in maintenance after the date: no "Available now".
    expect(listingBadgeLabel({ status: "maintenance", available_from: "2027-01-01" }, noon)).toBeNull();
    expect(listingBadgeLabel({ status: "maintenance" }, noon)).toBeNull();
  });

  test("Eastern day boundary, not UTC midnight", () => {
    // Jan 5 2027 03:30 UTC is still Jan 4, 10:30 PM ET: Jan 5 is upcoming.
    const lateJan4 = new Date("2027-01-05T03:30:00Z");
    expect(easternTodayIso(lateJan4)).toBe("2027-01-04");
    expect(listingBadgeLabel({ status: "maintenance", available_from: "2027-01-05" }, lateJan4)).toBe("Available: Tue, Jan 5");
    // Jan 5 2027 05:00 UTC is Jan 5, 12:00 AM ET: the date has arrived.
    const startJan5 = new Date("2027-01-05T05:00:00Z");
    expect(easternTodayIso(startJan5)).toBe("2027-01-05");
    expect(isUpcomingListing({ status: "maintenance", available_from: "2027-01-05" }, startJan5)).toBe(false);
    // Just before Eastern midnight on Jan 4 (04:59:59 UTC) is still Jan 4.
    expect(easternTodayIso(new Date("2027-01-05T04:59:59Z"))).toBe("2027-01-04");
    // Summer time (EDT, UTC-4): Jul 6 03:30 UTC is Jul 5 11:30 PM ET.
    expect(easternTodayIso(new Date("2027-07-06T03:30:00Z"))).toBe("2027-07-05");
  });

  test("rented and hidden cars are never upcoming", () => {
    expect(isUpcomingListing({ status: "rented", available_from: "2027-01-05" }, noon)).toBe(false);
    expect(isUpcomingListing({ status: "sold", available_from: "2027-01-05" }, noon)).toBe(false);
  });

  test("card model carries the dated badge", () => {
    const base = { id: "9c00f36d-ff88-4e75-9f2f-448319c6598e", make: "Ford", model: "Fusion", status: "maintenance", weekly_rate: 350 } as any;
    const upcoming = inventoryCardModel({ ...base, available_from: "2027-01-05" });
    expect(upcoming?.availabilityNote).toBe("Available: Tue, Jan 5");
    expect(upcoming?.availabilityUpcoming).toBe(true);
    const avail = inventoryCardModel({ ...base, status: "available" });
    expect(avail?.availabilityNote).toBe("Available");
    expect(avail?.availabilityUpcoming).toBe(false);
  });
});

describe("upcoming vs available counts", () => {
  const rows = [
    { status: "available", available_from: null },
    { status: "available", available_from: "2027-01-05" },
    { status: "maintenance", available_from: "2027-01-05" },
    { status: "maintenance", available_from: "2027-01-06" },
    { status: "maintenance", available_from: null },
    { status: "rented", available_from: null },
  ];
  test("default list shows available now plus upcoming", () => {
    expect(rows.filter((r) => isListedByDefault(r, noon)).length).toBe(4);
  });
  test("available-now count leaves upcoming out", () => {
    expect(rows.filter((r) => isAvailableNowListing(r, noon)).length).toBe(1);
  });
  test("fleet page and homepage use those rules", () => {
    const fleet = readFileSync("src/routes/fleet.index.tsx", "utf8");
    expect(fleet).toContain("!onlyAvail || isListedByDefault(v)");
    expect(fleet).toContain("fleetShownCount(filtered,");
    const home = readFileSync("src/routes/index.tsx", "utf8");
    expect(home).toContain("isAvailableNowListing(");
  });
});

describe("schema availability", () => {
  test("upcoming is PreOrder with the start day", () => {
    expect(schemaAvailability({ status: "maintenance", available_from: "2027-01-05" }, noon)).toEqual({
      availability: "https://schema.org/PreOrder",
      availabilityStarts: "2027-01-05",
    });
  });
  test("available is InStock, other statuses claim nothing", () => {
    expect(schemaAvailability({ status: "available" }, noon)).toEqual({ availability: "https://schema.org/InStock" });
    expect(schemaAvailability({ status: "available", available_from: "2026-12-01" }, noon)).toEqual({ availability: "https://schema.org/InStock" });
    expect(schemaAvailability({ status: "maintenance", available_from: "2027-01-01" }, noon)).toBeNull();
    expect(schemaAvailability({ status: "rented" }, noon)).toBeNull();
  });
});

describe("booking and agreement start blocking", () => {
  const car = { available_from: "2027-01-05" };
  test("days before available_from are blocked, the day itself is not", () => {
    expect(startBeforeAvailableFrom("2027-01-04", car)).toBe(true);
    expect(startBeforeAvailableFrom("2027-01-01", car)).toBe(true);
    expect(startBeforeAvailableFrom("2027-01-05", car)).toBe(false);
    expect(startBeforeAvailableFrom("2027-01-08", car)).toBe(false);
  });
  test("no date or no start blocks nothing", () => {
    expect(startBeforeAvailableFrom("2027-01-01", { available_from: null })).toBe(false);
    expect(startBeforeAvailableFrom(null, car)).toBe(false);
    expect(earliestStartIso(car)).toBe("2027-01-05");
  });
  test("server paths check available_from", () => {
    for (const f of [
      "src/lib/rental-start-date.server.ts",
      "src/lib/application-lifecycle.functions.ts",
      "src/lib/agreements.functions.ts",
      "src/lib/rentals.functions.ts",
      "src/lib/applications.functions.ts",
    ]) {
      expect(readFileSync(f, "utf8")).toMatch(/availableFromStartRefusal|assertStartOnOrAfterAvailableFrom/);
    }
  });
});

describe("fleet count plural", () => {
  const avail = { status: "available", available_from: null };
  const up1 = { status: "maintenance", available_from: "2027-01-05" };
  const up2 = { status: "maintenance", available_from: "2027-01-06" };
  const label = (rows: Array<{ status: string; available_from: string | null }>, only = true) => {
    const n = fleetShownCount(rows, only, noon);
    return `Showing ${n} ${only ? "Available " : ""}${vehicleWord(n)}`;
  };
  test("one available now plus upcoming reads Vehicle", () => {
    expect(label([avail, up1, up2, up1])).toBe("Showing 1 Available Vehicle");
  });
  test("several available now reads Vehicles", () => {
    expect(label([avail, avail, up1])).toBe("Showing 2 Available Vehicles");
  });
  test("no upcoming keeps counting every card", () => {
    expect(label([avail])).toBe("Showing 1 Available Vehicle");
    expect(label([avail, avail])).toBe("Showing 2 Available Vehicles");
    expect(label([avail, up1], false)).toBe("Showing 2 Vehicles");
  });
  test("fleet page uses the shown count for the plural", () => {
    const fleet = readFileSync("src/routes/fleet.index.tsx", "utf8");
    expect(fleet).toContain("vehicleWord(fleetShownCount(");
    expect(fleet).not.toContain('filtered.length === 1 ? "Vehicle"');
  });
});

describe("admin Vehicles list upcoming pill", () => {
  test("future available_from shows the yellow dated pill", () => {
    expect(adminUpcomingPill({ status: "maintenance", available_from: "2027-01-05" }, noon)).toEqual({ label: "Available: Tue, Jan 5", variant: "pending" });
    expect(adminUpcomingPill({ status: "available", available_from: "2027-01-06" }, noon)).toEqual({ label: "Available: Wed, Jan 6", variant: "pending" });
  });
  test("from that day on the normal status pill shows", () => {
    expect(adminUpcomingPill({ status: "maintenance", available_from: "2027-01-01" }, noon)).toBeNull();
    expect(adminUpcomingPill({ status: "maintenance" }, noon)).toBeNull();
    // Jan 5 03:30 UTC is still Jan 4 in Eastern time.
    expect(adminUpcomingPill({ status: "maintenance", available_from: "2027-01-05" }, new Date("2027-01-05T03:30:00Z"))?.label).toBe("Available: Tue, Jan 5");
    expect(adminUpcomingPill({ status: "maintenance", available_from: "2027-01-05" }, new Date("2027-01-05T05:00:00Z"))).toBeNull();
  });
  test("rented, unlisted and retired cars keep their status", () => {
    expect(adminUpcomingPill({ status: "available", available_from: "2027-01-05", on_rent: true }, noon)).toBeNull();
    expect(adminUpcomingPill({ status: "archived", available_from: "2027-01-05", archived_at: "2026-12-01" }, noon)).toBeNull();
    expect(adminUpcomingPill({ status: "rented", available_from: "2027-01-05" }, noon)).toBeNull();
  });
  test("list and cards views share the Availability pill, and the status dropdown is kept", () => {
    const panel = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
    expect(panel.match(/<Availability v=\{v\} menu=\{availabilityMenu\(v\)\} \/>/g)?.length).toBe(2);
    expect(panel).toContain("adminUpcomingPill(v)");
    expect(panel).toContain('<StatusPillMenu v={v} menu={menu} status={menu.status} name="Availability" onAvailableFrom={dates ? () => setEditing(true) : undefined}>{children}</StatusPillMenu>');
    expect(panel).toContain("statusMenu(pill)");
  });
});
