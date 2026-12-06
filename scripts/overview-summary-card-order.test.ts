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

  it("places the work tiles after Overview Today and above Lead Priorities", () => {
    const today = mustIndex(overview, "<OverviewToday");
    const grid = mustIndex(overview, GRID, "summary card grid");
    const leads = mustIndex(overview, "<LeadPriorities");
    const followup = mustIndex(overview, "<BookingFollowupSlot");
    const conversion = mustIndex(overview, "<BookingConversion");
    const chip = mustIndex(overview, "<DocumentsExpiringChip");
    const recent = mustIndex(overview, 'title="Recent Applications"');

    expect(today).toBeLessThan(grid);
    expect(grid).toBeLessThan(leads);
    expect(leads).toBeLessThan(followup);
    expect(followup).toBeLessThan(conversion);
    expect(conversion).toBeLessThan(chip);
    expect(chip).toBeLessThan(recent);
    expect(recent).toBeLessThan(mustIndex(overview, "<BilledCollectedChart"));
    expect(overview.split(GRID)).toHaveLength(2);
    expect(overview).not.toContain('title="Fleet Snapshot"');
    expect(overview).toContain('aria-label="Billed Vs Collected"');
    expect(overview).not.toContain("<RevenueCard");
  });

  it("shows unpaid rent, service, active renters, then next return once each", () => {
    const grid = mustIndex(overview, GRID);
    const leads = mustIndex(overview, "<LeadPriorities");
    const block = overview.slice(grid, leads);

    const unpaid = mustIndex(block, 'tab: "payments", filter: "overdue"');
    const service = mustIndex(block, 'tab: "maintenance"');
    const renters = mustIndex(block, 'tab: "drivers", filter: "active"');
    const nextReturn = mustIndex(block, 'aria-label="Next Return"');
    expect(unpaid).toBeLessThan(service);
    expect(service).toBeLessThan(renters);
    expect(renters).toBeLessThan(nextReturn);
    expect(block).not.toContain('title="Add Vehicle"');
    expect(block).not.toContain('eyebrow="Fleet"');
    expect(block).toContain("{MAINTENANCE_LOG_ENABLED ? <MaintenanceDueTile /> : null}");
    expect(block.indexOf("<MaintenanceDueTile")).toBeGreaterThan(renters);
  });

  it("keeps each tile's destination", () => {
    const grid = mustIndex(overview, GRID);
    const leads = mustIndex(overview, "<LeadPriorities");
    const block = overview.slice(grid, leads);

    expect(block).toContain('search={{ tab: "payments", filter: "overdue" }}');
    expect(block).toContain('search={{ tab: "maintenance" }}');
    expect(block).toContain('search={{ tab: "drivers", filter: "active" }}');
    expect(block).toContain('search={{ tab: "bookings" }}');
    expect(block).toContain("activeRentalCount");
    expect(block).not.toContain("onRangeKey={setRangeKey}");
  });
});
