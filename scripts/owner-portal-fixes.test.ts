/**
 * Owner portal bug fixes (Dolmar t963u, Dec 2, 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { activeFixture } from "../src/lib/partner-portal-fixture";
import { partnerAlerts, partnerSearchItems } from "../src/lib/partner-overview";
import { PARTNER_STRIPE_CONNECT_ENABLED } from "../src/lib/partner-portal";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const route = read("src/routes/owner.tsx");

describe("owner portal fixes", () => {
  test("Earnings receipts column label cannot widen the page on mobile", () => {
    expect(route).toContain('<th className="relative p-3"><span className="sr-only">Receipts</span></th>');
  });

  test("View As can open expense receipts (a read), still never a write", () => {
    const src = read("src/components/portal/view-as.tsx");
    const list = src.slice(src.indexOf("const PORTAL_CALLS"), src.indexOf("]);", src.indexOf("const PORTAL_CALLS")));
    expect(list).toContain('[getMyVehicleReceipts, { kind: "file" }]');
    for (const w of ["updateMyPartnerProfile", "sendMyOwnerMessage", "signMyOwnerAgreement", "startMyPayoutSetup"]) expect(list).not.toContain(w);
  });

  test("the agreement card is hidden in every View As, Demo Owner included", () => {
    const src = read("src/components/partner/OwnerAgreementsCard.tsx");
    expect(src).toContain("const viewOnly = useViewOnly();");
    expect(src).toContain("const preview = previewProp || viewOnly;");
    expect(src).toMatch(/enabled: !preview/);
  });

  test("payment drawer has no block inside a paragraph", () => {
    const src = read("src/components/partner/PartnerPayouts.tsx");
    expect(src).toContain("<SheetDescription asChild>");
  });

  test("Service and Vehicles show thumbnail, plate and the last 6 of the VIN, never the full VIN", () => {
    const service = route.slice(route.indexOf("function ServiceTab"), route.indexOf("function Stat("));
    expect(service.match(/<VehicleCell/g)?.length).toBe(2);
    expect(service).not.toContain("VIN ${v.vin}");
    expect(route).not.toMatch(/`VIN \$\{(v|s)\.vin\}`|VIN \{s\.vin\}/);
    expect(route).toContain("VIN …${vinLast6(v.vin)}");
    expect(route).toContain("VIN …${vinLast6(s.vin)}");
  });

  test("no Bank Details nag while owners cannot add bank details themselves", () => {
    const { portal, financials } = activeFixture();
    const alerts = partnerAlerts({ ...portal, partner: { ...portal.partner, payoutsEnabled: false } }, financials);
    expect(alerts.some((a) => a.id === "bank:setup")).toBe(PARTNER_STRIPE_CONNECT_ENABLED);
    expect(read("src/components/partner/PartnerOverview.tsx")).toContain("PARTNER_STRIPE_CONNECT_ENABLED && !data.partner.payoutsEnabled");
  });

  test("search names a payment by month, like the Payments table", () => {
    const { portal, financials } = activeFixture();
    const items = partnerSearchItems(portal, financials).filter((i) => i.group === "Payments");
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.label).toMatch(/^Payment [A-Z][a-z]{2} \d{4}$/);
  });

  test("opening the team thread clears its New label", () => {
    const src = read("src/components/partner/PartnerInbox.tsx");
    expect(src).toContain("const teamUnread = !teamOpened &&");
    expect(src).toContain("if (id === TEAM_ID) setTeamOpened(true);");
  });

  test("demo copy points to Payments, not Payouts", () => {
    expect(read("src/lib/driver-view-as-demo.ts")).not.toContain("under Payouts");
  });

  test("Earnings labels the owner share as Your Expenses and line items as Full Cost", () => {
    const earnings = route.slice(route.indexOf("function EarningsTab"), route.indexOf("function ServiceTab"));
    expect(earnings).toContain('label="Your Expenses"');
    expect(earnings).toContain('<SortableColumnHeader label="Your Expenses" align="right" className="text-right p-3"');
    expect(earnings).toContain('<SortableColumnHeader label="Full Cost" align="right" className="text-right p-3"');
    expect(earnings).not.toMatch(/label="Expenses"/);
    expect(earnings).toContain("your share");
  });

  test("visible copy stays clean (no em dashes, no Partner wording) in the touched owner files", () => {
    for (const f of ["src/components/partner/PartnerInbox.tsx", "src/components/partner/OwnerAgreementsCard.tsx"]) {
      const s = read(f);
      expect(s).not.toMatch(/>[^<{]*\b(Partner|JV)\b[^<]*</);
    }
    const earnings = route.slice(route.indexOf("function EarningsTab"), route.indexOf("function Stat("));
    expect(earnings).not.toContain("—");
  });
});
