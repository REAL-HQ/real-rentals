// Partner portal uses the full width, Account pills have no scroll box, and the
// mobile drawers show no blank close chip (Dec 1, 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("partner portal width", () => {
  const partner = read("src/routes/owner.tsx");

  test("main content fills the space beside the sidebar, with no max-width cap, in both shells", () => {
    expect(partner).not.toContain("max-w-5xl w-full min-w-0");
    expect(partner).not.toMatch(/p-5 md:p-8 max-w-/);
    expect(partner).not.toContain("max-w-[1600px]");
    expect(partner.match(/<main className=\{`flex-1 w-full min-w-0 \$\{shellSpace\.page\}`\}>/g)?.length).toBe(2);
  });

  test("forms stay readable: Add Vehicle, Profile and Bank keep their own max widths", () => {
    expect(partner).toMatch(/className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-5xl" data-testid="partner-add-vehicle"/);
    expect(partner).toContain('max-w-4xl" data-testid={section');
    expect(partner).toContain('max-w-2xl" data-testid="partner-bank"');
  });

  test("Overview and Inbox lay their cards out in grids so they stretch", () => {
    expect(read("src/components/partner/PartnerOverview.tsx")).toContain("xl:grid-cols-4");
    // The Inbox is the shared three-pane chat inbox now.
    expect(read("src/components/partner/PartnerInbox.tsx")).toContain("<ChatInboxShell");
    expect(read("src/components/inbox/ChatInbox.tsx")).toContain("xl:grid-cols-[320px_1fr_300px]");
  });
});

describe("driver portal width", () => {
  test("the driver content column already fills the space beside the sidebar, with no max-width cap", () => {
    const portal = read("src/routes/portal.tsx");
    const main = portal.match(/<main className="[^"]+">/)?.[0] ?? "";
    expect(main).toContain("flex-1");
    expect(main).toContain("min-w-0");
    expect(main).not.toMatch(/max-w-/);
  });
});

describe("owner Account pills", () => {
  test("the section row wraps instead of scrolling, so no scrollbar can appear", () => {
    const partner = read("src/routes/owner.tsx");
    expect(partner).toContain("<UnderlineTabs");
    const tabs = read("src/components/admin/ui.tsx");
    const nav = tabs.slice(tabs.indexOf("export function UnderlineTabs"), tabs.indexOf("export function underlineTabClass"));
    expect(nav).toContain("flex-wrap");
    expect(nav).not.toMatch(/overflow/);
  });
});

describe("mobile drawers", () => {
  const chrome = read("src/components/admin/ui.tsx");
  test("the shared drawer keeps the close button visible on the dark rail and takes no auto focus", () => {
    const drawer = chrome.slice(chrome.indexOf("drawer:"), chrome.indexOf("brand:"));
    expect(drawer).toContain("[&>button]:text-white");
    expect(drawer).toContain("[&>button]:bg-transparent!");
    expect(drawer).toContain("[&>button]:ring-offset-0");
    expect(drawer).toContain("bg-[#141416]");
    for (const file of ["src/routes/admin.tsx", "src/routes/owner.tsx", "src/routes/portal.tsx"]) {
      const src = read(file);
      expect(src).toContain("shellChrome.drawer");
      expect(src).toContain("onOpenAutoFocus={(e) => e.preventDefault()}");
    }
  });
});

describe("partner overview cards and links", () => {
  const overview = read("src/components/partner/PartnerOverview.tsx");
  const partner = read("src/routes/owner.tsx");
  const nav = read("src/lib/partner-portal-nav.ts");
  const helpers = read("src/lib/partner-overview.ts");

  test("the bottom quick-link pills are gone on every size", () => {
    expect(overview).not.toContain("partner-overview-links");
    expect(overview).not.toContain('aria-label="Portal links"');
  });

  test("the top cards are Earnings To Date, Revenue, Vehicles and Service, in that order", () => {
    const labels = [...overview.matchAll(/<SummaryCard[\s\S]*?\n\s+label="([^"]+)"/g)].map((m) => m[1]);
    // Dolmar t984u (Dec 4 2026): the first card says Earnings To Date.
    expect(labels).toEqual(["Earnings To Date", "Revenue", "Vehicles", "Service"]);
    expect(overview).toContain("partner-card-earnings");
    expect(overview).toContain("partner-card-revenue");
    expect(overview).toContain("Paid To Date");
    expect(overview).toContain("partnerPaidToDate");
    expect(overview).toContain('<CardDropdown label="Period"');
    expect(overview).not.toContain("Rent Collected");
    expect(overview).not.toContain("Your Share");
  });

  test("below the cards, Payments and Service sit side by side, with no Recent Activity or Vehicles list", () => {
    const sections = [...overview.matchAll(/<OverviewSection title="([^"]+)"/g)].map((m) => m[1]);
    expect(sections).toEqual(["Payments", "Service"]);
    expect(overview).toContain('testId="partner-overview-payouts"');
    expect(overview).toContain('testId="partner-overview-service"');
    expect(overview).toContain("Next Payout");
    expect(overview).toContain("Last Payout");
    expect(overview).not.toContain("Recent Activity");
    expect(overview).not.toContain("partner-overview-activity");
    expect(overview).not.toContain("partner-overview-vehicles");
    expect((overview.match(/grid grid-cols-1 lg:grid-cols-2/g) ?? []).length).toBe(1);
    expect(overview).toContain("items-stretch");
    expect(read("src/components/portal/OverviewCards.tsx")).toContain("h-full rounded-2xl");
  });

  test("the left menu has one Vehicles link, Payments merged into Earnings, and no section headings", () => {
    expect(nav).toContain('label: "Vehicles"');
    // Plan step 5 (Dec 4 2026): Payments lives on the Earnings tab now.
    expect(nav).not.toContain('label: "Payments"');
    expect(nav).not.toContain('label: "My Vehicles"');
    expect(nav).not.toContain('label: "Add Vehicle"');
    expect(nav).not.toContain('label: "Payouts"');
    expect(nav).not.toContain('group: "OVERVIEW"');
    expect(partner).not.toMatch(/>OVERVIEW</);
  });

  test("the top bar Add button opens the Add Vehicle modal and reuses the existing form", () => {
    expect(partner).toContain("onSelect: openAdd");
    expect(partner).toContain("<DialogTitle>Add Vehicle</DialogTitle>");
    expect(partner).toContain("<AddVehicleTab");
    expect(partner).toContain('data-testid="partner-add-vehicle"');
    expect(partner).not.toContain("{tab === \"add\" && <AddVehicleTab");
  });
});

describe("role left menus stay black for the full page scroll", () => {
  const files = {
    "src/routes/owner.tsx": 2,
    "src/routes/portal.tsx": 1,
  };

  test("the admin canvas stays light and the rail comes from the shared dark shell", () => {
    const admin = read("src/routes/admin.tsx");
    const ui = read("src/components/admin/ui.tsx");
    expect(admin).toContain('className="min-h-screen flex bg-[#FAFAFB] text-[#111114]"');
    expect(admin).toContain("shellChrome.rail");
    expect(ui).toContain("sticky top-0 h-screen");
    expect(ui).toContain("bg-[#141416]");
  });

  for (const [file, count] of Object.entries(files)) {
    test(`${file}: the shell does not use overflow-x-hidden, which would break a sticky rail`, () => {
      const src = read(file);
      expect(src).not.toMatch(/min-h-screen flex bg-white overflow-x-hidden/);
      expect(src.match(/shellChrome\.rail/g)?.length).toBe(count);
      expect(src).not.toContain("bg-[#0b0b0d]");
    });

    test(`${file}: the rail is the shared full-height shell and the menu scrolls inside it`, () => {
      const src = read(file);
      const ui = read("src/components/admin/ui.tsx");
      expect(src.match(/shellChrome\.rail/g)?.length).toBe(count);
      expect(ui).toContain("sticky top-0 h-screen");
      expect(ui).toContain("flex-col");
      expect(ui).toContain("overflow-y-auto");
      expect(src).toContain("shellChrome.scroll");
    });
  }
});
