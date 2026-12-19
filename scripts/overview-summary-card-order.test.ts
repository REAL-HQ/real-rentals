// Overview summary cards sit above Lead Priorities, in health-check order.
// Run: bun test scripts/overview-summary-card-order.test.ts
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

const GRID = 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4';

function mustIndex(source: string, marker: string, label = marker) {
  const index = source.indexOf(marker);
  expect(index, `missing ${label}`).toBeGreaterThanOrEqual(0);
  return index;
}

describe("Overview summary card placement", () => {
  const overview = readFileSync("src/components/admin/OverviewPanel.tsx", "utf8");

  it("places the summary cards after Overview Today and above Lead Priorities", () => {
    const today = mustIndex(overview, "<OverviewToday");
    const grid = mustIndex(overview, GRID, "summary card grid");
    const leads = mustIndex(overview, "<LeadPriorities");
    const followup = mustIndex(overview, "<BookingFollowupSlot");
    const conversion = mustIndex(overview, "<BookingConversion");
    const chip = mustIndex(overview, "<DocumentsExpiringChip");
    const recent = mustIndex(overview, "Recent Applications");

    expect(today).toBeLessThan(grid);
    expect(grid).toBeLessThan(leads);
    expect(leads).toBeLessThan(followup);
    expect(followup).toBeLessThan(conversion);
    expect(conversion).toBeLessThan(chip);
    expect(chip).toBeLessThan(recent);
    expect(recent).toBeLessThan(mustIndex(overview, "<BilledCollectedChart"));
    expect(overview.split(GRID)).toHaveLength(2);
    expect(overview).toContain('title="Fleet Snapshot"');
    expect(overview).toContain('title="Billed Vs Collected"');
    expect(overview).toContain("<RevenueCard");
  });

  it("shows Revenue, Collections, Service, then Active Renters once each", () => {
    const grid = mustIndex(overview, GRID);
    const leads = mustIndex(overview, "<LeadPriorities");
    const block = overview.slice(grid, leads);

    const revenue = mustIndex(block, "<RevenueCard");
    const collections = mustIndex(block, 'eyebrow="Collections"');
    const service = mustIndex(block, 'eyebrow="Service"');
    const renters = mustIndex(block, 'eyebrow="Active Renters"');
    expect(revenue).toBeLessThan(collections);
    expect(collections).toBeLessThan(service);
    expect(service).toBeLessThan(renters);
    expect(block).not.toContain('title="Add Vehicle"');
    expect(block).not.toContain('eyebrow="Fleet"');
    expect(block).toContain("{MAINTENANCE_LOG_ENABLED ? <MaintenanceDueTile /> : null}");
    expect(block.indexOf("<MaintenanceDueTile")).toBeGreaterThan(renters);
  });

  it("keeps each summary card's destination and Revenue range control", () => {
    const grid = mustIndex(overview, GRID);
    const leads = mustIndex(overview, "<LeadPriorities");
    const block = overview.slice(grid, leads);

    expect(block).toContain('search={{ tab: "accounting", view: "payments", filter: "overdue" }}');
    expect(block).toContain('search={{ tab: "maintenance" }}');
    expect(block).toContain('search={{ tab: "drivers", filter: "active" }}');
    expect(block).toContain("activeRentalCount");
    expect(block).toContain("onRangeKey={setRangeKey}");
  });
});
