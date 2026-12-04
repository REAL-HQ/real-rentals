import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

const fn = readFileSync("src/lib/partner-portal.functions.ts", "utf8");
const block = fn.slice(fn.indexOf("export const getMyPartnerPerformance"));
const route = readFileSync("src/routes/partner.tsx", "utf8");
const panel = readFileSync("src/components/admin/accounting/FleetPerformancePanel.tsx", "utf8");

describe("owner portal Performance", () => {
  it("scopes to the owner's own vehicles through partnerScope and locks like Earnings", () => {
    expect(block).toContain('partnerScope(context.userId, data.previewPartnerId, "performance")');
    expect(block).toContain('if (String(partner.status).toLowerCase() !== "active") return { locked: true as const };');
    expect(block).toContain('.eq("partner_id", partner.id)');
    expect(block).toContain('.in("vehicle_id", ids)');
    expect(block).toContain("buildFleetPerformance(");
  });
  it("is read only and sends no renter details", () => {
    expect(block).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect(block).not.toMatch(/driver_id|phone|email|first_name|last_name/);
  });
  it("shows on the Earnings tab under the Tax Summary, with the same panel as Accounting", () => {
    expect(route).toContain('data-testid="owner-performance"');
    expect(route).toContain("<FleetPerformancePanel");
    expect(panel).toContain("getMyPartnerPerformance");
    expect(panel).toContain('["partner", "performance", period');
  });
});
