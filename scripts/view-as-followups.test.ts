// View As follow-ups: partner picker empty state, demo row hidden while searching,
// renter car photo with fallback and compact placeholder, Void rows off Recent Invoices.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { showDemoInPicker, viewAsPickerEmpty } from "../src/lib/driver-view-as";
import { choosePortalListingPhotoUrl, portalVehiclePhotoCandidates } from "../src/lib/portal-vehicle-photo";
import { PORTAL_RECENT_PAYMENTS_LIMIT, portalRecentPayments } from "../src/lib/portal-recent-payments";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("View As picker", () => {
  test("demo row only while the search box is empty", () => {
    expect(showDemoInPicker("")).toBe(true);
    expect(showDemoInPicker("   ")).toBe(true);
    expect(showDemoInPicker("a")).toBe(false);
    expect(showDemoInPicker(" damon ")).toBe(false);
  });

  test("empty state says no accounts yet with no search, no match with a search", () => {
    expect(viewAsPickerEmpty("partner", "")).toEqual({
      title: "No Owner Accounts Yet",
      detailLines: [
        "Owners show here once an owner is approved.",
        "Use Demo Owner to preview.",
      ],
    });
    expect(viewAsPickerEmpty("partner", "a").title).toBe("No Owners Match");
    expect(viewAsPickerEmpty("driver", "")).toEqual({
      title: "No Driver Accounts Yet",
      detailLines: ["Use Demo Driver to preview."],
    });
    expect(viewAsPickerEmpty("driver", "zz").title).toBe("No Drivers Match");
    for (const p of ["partner", "driver"] as const) for (const q of ["", "x"]) {
      const e = viewAsPickerEmpty(p, q);
      expect(`${e.title} ${e.detailLines.join(" ")}`).not.toMatch(/—|Found/);
    }
  });

  test("ViewAsBar hides the demo row while searching and uses the new empty state", () => {
    const src = read("src/components/portal/ViewAsBar.tsx");
    expect(src).toContain("showDemoInPicker(q)");
    expect(src).toContain("viewAsPickerEmpty(portal, debounced)");
    expect(src).not.toContain("No {noun} Found");
  });

  test("owner empty hint is two centered rows, one sentence each, no mid-sentence wrap", () => {
    const empty = viewAsPickerEmpty("partner", "");
    expect(empty.detailLines).toEqual([
      "Owners show here once an owner is approved.",
      "Use Demo Owner to preview.",
    ]);
    expect(empty.detailLines).toHaveLength(2);
    const src = read("src/components/portal/ViewAsBar.tsx");
    expect(src).toContain("empty.detailLines.map((line)");
    expect(src).toContain('className="whitespace-nowrap"');
    expect(src).toContain('className="mt-0.5 text-[11px] leading-snug text-[#8E8E96]"');
    expect(src).not.toContain("{viewAsPickerEmpty(portal, debounced).detail}");
  });
});

describe("renter car photo", () => {
  const media = (over: Record<string, unknown>) => ({
    vehicle_id: "v1", kind: "marketing", storage_bucket: "vehicle-photos", storage_path: "v1/studio/a.png",
    published: true, is_primary: false, sort_order: 100, created_at: "2026-11-01T00:00:00Z", ...over,
  });

  test("listing fallback is the published primary photo, same-origin and encoded", () => {
    const url = choosePortalListingPhotoUrl("v1", [
      media({ storage_path: "v1/studio/side.png", sort_order: 101 }),
      media({ storage_path: "v1/studio/front one.png", is_primary: true, sort_order: 102 }),
      media({ storage_path: "v1/unpublished.png", published: false, is_primary: true, sort_order: 1 }),
      media({ vehicle_id: "v2", storage_path: "v2/x.png", is_primary: true }),
      media({ storage_bucket: "vehicle-docs", storage_path: "v1/title.png", is_primary: true }),
    ]);
    expect(url).toBe("/api/public/vehicle-photos/v1/studio/front%20one.png");
  });

  test("no published photo means no fallback", () => {
    expect(choosePortalListingPhotoUrl("v1", [media({ published: false })])).toBeNull();
    expect(choosePortalListingPhotoUrl("v1", [])).toBeNull();
  });

  test("candidates try the renter photo, then the listing photo, without blanks or repeats", () => {
    expect(portalVehiclePhotoCandidates({ photo: "https://s/x.jpg", photo_fallback: "/api/public/vehicle-photos/a.png" }))
      .toEqual(["https://s/x.jpg", "/api/public/vehicle-photos/a.png"]);
    expect(portalVehiclePhotoCandidates({ photo: null, photo_fallback: "/a.png" })).toEqual(["/a.png"]);
    expect(portalVehiclePhotoCandidates({ photo: "/a.png", photo_fallback: "/a.png" })).toEqual(["/a.png"]);
    expect(portalVehiclePhotoCandidates({ photo: " ", photo_fallback: null })).toEqual([]);
    expect(portalVehiclePhotoCandidates(null)).toEqual([]);
  });

  test("dashboard and Vehicle tab use RentalCarPhoto; no big empty box", () => {
    const portal = read("src/routes/portal.tsx");
    // The Vehicle tab keeps RentalCarPhoto; the Overview card uses a small thumbnail with the same fallback chain.
    expect(portal.match(/<RentalCarPhoto/g)?.length).toBe(1);
    const overview = read("src/components/portal/DriverOverview.tsx");
    expect(overview).toContain("photoFallback");
    expect(portal).not.toMatch(/\{v\.photo \? \(\s*<img[^]*?\) : null\}/);
    const comp = read("src/components/portal/RentalCarPhoto.tsx");
    expect(comp).toContain("onError");
    expect(comp).toContain('data-testid="rental-car-placeholder"');
    expect(comp).toMatch(/className="flex h-32/);
  });

  test("server sends the published listing photo as photo_fallback", () => {
    const fn = read("src/lib/portal.functions.ts");
    expect(fn).toContain("choosePortalListingPhotoUrl(v.id");
    expect(fn).toContain("photo_fallback,");
    expect(fn).toMatch(/review_status,published,is_primary/);
  });
});

describe("Recent Invoices", () => {
  test("Void rows are left out and order is kept", () => {
    const rows = [
      { id: "1", status: "paid" },
      { id: "2", status: "void" },
      { id: "3", status: "Voided" },
      { id: "4", status: "current" },
      { id: "5", status: null },
    ];
    expect(portalRecentPayments(rows).map((r) => r.id)).toEqual(["1", "4", "5"]);
  });

  test("at most 20 rows after Void rows are removed", () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: String(i), status: i % 2 ? "void" : "paid" }));
    const out = portalRecentPayments(rows);
    expect(out.length).toBe(PORTAL_RECENT_PAYMENTS_LIMIT);
    expect(out.every((r) => r.status === "paid")).toBe(true);
  });

  test("dashboard payments go through portalRecentPayments", () => {
    expect(read("src/lib/portal.functions.ts")).toContain("payments: portalRecentPayments(paymentsRes.data ?? [])");
  });
});
