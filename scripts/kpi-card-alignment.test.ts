// Shared admin KPI cards stay top-aligned when some cards omit the subtext line.
// Run: bun test scripts/kpi-card-alignment.test.ts
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { KPI_CARD_SHELL_CLASS } from "../src/components/admin/KpiCard";

describe("shared KPI card top alignment", () => {
  it("uses a top-aligned flex column instead of vertically centering card content", () => {
    const classes = KPI_CARD_SHELL_CLASS.split(/\s+/);
    expect(classes).toContain("flex");
    expect(classes).toContain("flex-col");
    expect(classes).toContain("justify-start");
    expect(classes).toContain("items-stretch");
    expect(classes).not.toContain("justify-center");
    expect(KPI_CARD_SHELL_CLASS).toContain("rounded-xl border p-5");
    expect(KPI_CARD_SHELL_CLASS).toContain("text-left");
  });

  it("keeps Vehicles, MetricCard, and other admin KPI shells on the shared class", () => {
    const kpiCard = readFileSync("src/components/admin/KpiCard.tsx", "utf8");
    const vehicles = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
    const metric = readFileSync("src/components/admin/ui.tsx", "utf8");
    const overview = readFileSync("src/components/admin/OverviewPanel.tsx", "utf8");
    const maintenance = readFileSync("src/components/admin/MaintenanceLog.tsx", "utf8");
    expect(kpiCard).toContain("KPI_CARD_SHELL_CLASS");
    expect(KPI_CARD_SHELL_CLASS.split(/\s+/)).not.toContain("justify-center");
    expect(vehicles).toContain("<KpiCard");
    expect(vehicles).toContain('label="Available"');
    expect(vehicles).toContain('label="Maintenance"');
    expect(metric).toContain("KPI_CARD_SHELL_CLASS");
    expect(overview).toContain("KPI_CARD_SHELL_CLASS");
    expect(maintenance).toContain("KPI_CARD_SHELL_CLASS");
  });
});
