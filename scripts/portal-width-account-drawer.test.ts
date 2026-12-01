// Owner portal uses the full width, Account pills have no scroll box, and the
// mobile drawers show no blank close chip (Dec 1, 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("owner portal width", () => {
  const partner = read("src/routes/partner.tsx");

  test("main content is not capped at the old narrow width, in both shells", () => {
    expect(partner).not.toContain("max-w-5xl w-full min-w-0");
    expect(partner.match(/p-5 md:p-8 max-w-\[1600px\] w-full min-w-0/g)?.length).toBe(2);
  });

  test("forms stay readable: Add Vehicle, Profile and Bank keep their own max widths", () => {
    expect(partner).toMatch(/className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-5xl" data-testid="partner-add-vehicle"/);
    expect(partner).toContain('max-w-4xl" data-testid={section');
    expect(partner).toContain('max-w-2xl" data-testid="partner-bank"');
  });

  test("Overview and Inbox lay their cards out in grids", () => {
    expect(read("src/components/partner/PartnerOverview.tsx")).toContain("xl:grid-cols-4");
    expect(read("src/components/partner/PartnerInbox.tsx")).toContain("lg:grid-cols-3");
  });
});

describe("owner Account pills", () => {
  test("the pill row wraps instead of scrolling, so no scrollbar can appear", () => {
    const partner = read("src/routes/partner.tsx");
    const nav = partner.match(/<nav aria-label="Account sections"[^>]*>/)?.[0] ?? "";
    expect(nav).toContain("flex-wrap");
    expect(nav).not.toMatch(/overflow/);
  });
});

describe("mobile drawers", () => {
  for (const file of ["src/routes/partner.tsx", "src/routes/portal.tsx"]) {
    test(`${file}: the close button is visible on the dark drawer and takes no auto focus`, () => {
      const src = read(file);
      const tag = src.match(/<SheetContent side="left"[^]*?">/)?.[0] ?? "";
      expect(tag).toContain("onOpenAutoFocus={(e) => e.preventDefault()}");
      expect(tag).toContain("[&>button]:text-white");
      expect(tag).toContain("[&>button]:bg-transparent!");
      expect(tag).toContain("[&>button]:ring-offset-0");
    });
  }
});
