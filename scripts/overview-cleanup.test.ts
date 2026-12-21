// Overview cleanup: consolidated leads, fleet occupancy, billed vs collected.
// Run: bun test scripts/overview-cleanup.test.ts
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  activeRentalVehicleIds,
  summarizeFleet,
  summarizeFleetOccupancy,
} from "../src/lib/fleet-summary";
import {
  buildWeeklyBilledCollected,
  isOverviewRevenueType,
} from "../src/lib/overview-weekly-revenue";
import {
  LEAD_ALL_PAGE_ORDER,
  LEAD_FILTER_LABELS,
  leadBucketSort,
  leadFilterBuckets,
} from "../src/lib/lead-priorities";

describe("fleet occupancy from active rentals", () => {
  it("counts distinct active rental vehicles as rented and flags status mismatches", () => {
    const vehicles = [
      { id: "v1", status: "available" },
      { id: "v2", status: "rented" },
      { id: "v3", status: "rented" },
      { id: "v4", status: "maintenance" },
      { id: "v5", status: "available", archived_at: "2026-01-01" },
    ];
    const active = activeRentalVehicleIds([
      { vehicle_id: "v1" },
      { vehicle_id: "v1" }, // same vehicle, two rows — still one
      { vehicle_id: "v2" },
      { vehicle_id: null },
      { vehicle_id: "" },
    ]);
    expect([...active].sort()).toEqual(["v1", "v2"]);

    const occupancy = summarizeFleetOccupancy(vehicles, active);
    expect(occupancy.rented).toBe(2); // v1 + v2
    expect(occupancy.available).toBe(1); // v3 was status-rented with no active rental
    expect(occupancy.maintenance).toBe(1);
    expect(occupancy.total).toBe(4); // archived excluded
    expect(occupancy.mismatches).toEqual([
      { vehicleId: "v1", status: "available", kind: "active_without_rented_status" },
      { vehicleId: "v3", status: "rented", kind: "status_rented_without_active" },
    ]);
    expect(occupancy.utilizationPct).toBe(Math.round((2 / (1 + 0 + 2)) * 100));
  });

  it("status-only summarizeFleet remains unchanged for waitlist callers", () => {
    expect(summarizeFleet([{ status: "rented" }, { status: "available" }]).rented).toBe(1);
  });
});

describe("billed vs collected series", () => {
  it("excludes deposits and aligns collected with multi-method revenue types", () => {
    expect(isOverviewRevenueType("deposit")).toBe(false);
    expect(isOverviewRevenueType("rent")).toBe(true);
    const now = new Date("2026-11-05T15:00:00Z");
    const series = buildWeeklyBilledCollected({
      now,
      weeks: 2,
      label: (d) => d.toISOString().slice(0, 10),
      collected: [
        { paid_date: "2026-11-05", net_collected: 300, type: "rent" },
        { paid_date: "2026-11-05", net_collected: 500, type: "deposit" },
        { paid_date: "2026-11-04", net_collected: 40, type: "late_fee" },
        { paid_date: "2026-10-28", net_collected: 200, type: "rent" }, // prior Sun–Sat week
      ],
      billed: [
        { due_date: "2026-11-05", amount: 300, type: "rent" },
        { due_date: "2026-11-05", amount: 500, type: "deposit" },
        { due_date: "2026-10-28", amount: 200, type: "rent" },
      ],
    });
    expect(series).toHaveLength(2);
    const thisWeek = series[1];
    expect(thisWeek.collected).toBe(340);
    expect(thisWeek.billed).toBe(300);
    expect(series[0].collected).toBe(200);
    expect(series[0].billed).toBe(200);
  });
});

describe("lead priority filters and sort", () => {
  it("surfaces new/interested before overdue in All page order", () => {
    expect(LEAD_ALL_PAGE_ORDER.slice(0, 4)).toEqual(["new", "incomplete", "interested", "overdue"]);
    expect(leadFilterBuckets("follow_up_due")).toEqual(["overdue", "today"]);
    expect(leadFilterBuckets("incomplete")).toEqual(["incomplete"]);
    expect(leadFilterBuckets("interested")).toEqual(["interested"]);
    expect(LEAD_FILTER_LABELS.all).toBe("All");
    expect(LEAD_FILTER_LABELS.incomplete).toBe("Incomplete");
    expect(leadBucketSort("new")).toEqual({ primary: "created_at", ascending: false });
    expect(leadBucketSort("incomplete")).toEqual({ primary: "created_at", ascending: false });
    expect(leadBucketSort("overdue").ascending).toBe(false);
  });
});

describe("Overview wiring", () => {
  it("drops Hot Prospects and StripeCollections; mounts Stripe under Payments", () => {
    const overview = readFileSync("src/components/admin/OverviewPanel.tsx", "utf8");
    const payments = readFileSync("src/components/admin/PaymentsPanel.tsx", "utf8");
    const leads = readFileSync("src/components/admin/LeadPriorities.tsx", "utf8");
    expect(overview).not.toContain("Hot Prospects");
    expect(overview).not.toContain("OilChangePhotoReminders");
    expect(overview).not.toContain("Needs Mileage Photo");
    expect(overview).not.toContain("isHotProspect");
    expect(overview).not.toContain("<StripeCollections");
    expect(overview).toContain("summarizeFleetOccupancy");
    expect(overview).toContain("buildWeeklyBilledCollected");
    expect(overview).toMatch(/refreshKey=\{opsRefreshKey\}/);
    expect(payments).toContain("<StripeCollections");
    const stripeCollections = readFileSync("src/components/admin/StripeCollections.tsx", "utf8");
    expect(stripeCollections).toContain("Stripe Collections");
    const cardCopy = readFileSync("src/lib/lead-card.ts", "utf8");
    expect(LEAD_FILTER_LABELS.follow_up_due).toBe("Follow-Up Due");
    expect(leads).toContain("ReadinessStatePill");
    expect(cardCopy).toContain("Applied");
    expect(cardCopy).toContain("Last contact");
  });

  it("puts Revenue, Collections, Service, then Active Renters above Lead Priorities", () => {
    const overview = readFileSync("src/components/admin/OverviewPanel.tsx", "utf8");
    const grid = 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4';
    expect(overview.indexOf("<OverviewToday")).toBeLessThan(overview.indexOf(grid));
    expect(overview.indexOf(grid)).toBeLessThan(overview.indexOf("<LeadPriorities"));
    const block = overview.slice(overview.indexOf(grid), overview.indexOf("<LeadPriorities"));
    const order = ["<RevenueCard", 'eyebrow="Collections"', 'eyebrow="Service"', 'eyebrow="Active Renters"']
      .map((marker) => block.indexOf(marker));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(overview).toContain('title="Fleet Snapshot"');
  });
});
