// Vehicles page top KPI strip shows exactly five cards in one desktop row:
// Total, Rented, Available, Maintenance, Utilization. Needs Setup is no longer a
// top card, but stays in the Fleet Readiness chips and the Status filter.
// Run: bun test scripts/vehicles-kpi-five-cards.test.ts
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { READINESS_BANDS, READINESS_LABEL } from "../src/lib/vehicles-list";

const panel = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");

function kpiStrip(): string {
  const start = panel.indexOf('data-testid="vehicle-stat-cards"');
  expect(start).toBeGreaterThanOrEqual(0);
  const open = panel.lastIndexOf("<div", start);
  const end = panel.indexOf("<AdminToolbar", start);
  expect(end).toBeGreaterThan(start);
  return panel.slice(open, end);
}

describe("Vehicles KPI strip", () => {
  it("renders exactly five cards: Total, Rented, Available, Maintenance, Utilization", () => {
    const strip = kpiStrip();
    const labels = [...strip.matchAll(/<VehicleStatCard\s+label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(["Total", "Rented", "Available", "Maintenance", "Utilization"]);
    expect(strip.match(/<VehicleStatCard\b/g)?.length).toBe(5);
  });

  it("does not show a Needs Setup card at the top", () => {
    const strip = kpiStrip();
    expect(strip).not.toContain("Needs Setup");
    expect(strip).not.toContain("needsSetup");
    expect(strip).not.toContain('status: "onboarding"');
  });

  it("lays the five cards out in one row from the lg breakpoint up", () => {
    const strip = kpiStrip();
    const cls = strip.match(/className="([^"]*)"/)?.[1] ?? "";
    expect(cls.split(/\s+/)).toContain("lg:grid-cols-5");
    expect(cls).not.toContain("xl:grid-cols-5");
    expect(cls).not.toContain("grid-cols-6");
  });

  it("keeps Needs Setup in Fleet Readiness and the Status filter", () => {
    expect(READINESS_BANDS.map((b) => READINESS_LABEL[b])).toContain("Needs Setup");
    expect(panel).toContain('data-testid="fleet-readiness"');
    expect(panel).toContain("{READINESS_LABEL[band]}");
    // Status dropdown lists every status the server returns, including onboarding (Needs Setup).
    expect(panel).toContain("(result?.statuses ?? [])");
    expect(panel).toContain("availabilityLabel({ on_rent: false, status: s })");
  });
});
