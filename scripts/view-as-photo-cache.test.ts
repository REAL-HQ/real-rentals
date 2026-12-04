// Your Rental car photo always shows something (renter photo, listing photo,
// inline placeholder); Payment History hides Void rows; one query cache per View As identity.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildDemoPortal } from "../src/lib/driver-view-as-demo";
import { DEMO_VEHICLE_PHOTOS } from "../src/lib/demo-vehicle-photos";
import { portalVehiclePhotoCandidates } from "../src/lib/portal-vehicle-photo";
import { buildPortalPaymentHistory } from "../src/lib/portal-payment-history";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const comp = read("src/components/portal/RentalCarPhoto.tsx");

describe("Your Rental car photo", () => {
  test("Demo Driver uses the bundled Camry photo, same file as the Demo Partner Camry", () => {
    const demo = buildDemoPortal(new Date("2026-12-01T12:00:00Z"));
    expect(portalVehiclePhotoCandidates(demo.dashboard.vehicle)).toEqual([DEMO_VEHICLE_PHOTOS.camrySeSilver]);
    expect(portalVehiclePhotoCandidates(demo.rentalHistory[0].vehicle)).toEqual([DEMO_VEHICLE_PHOTOS.camrySeSilver]);
  });

  test("placeholder is drawn inline: no external image that can fail to load", () => {
    const placeholder = comp.slice(comp.indexOf("export function CarPlaceholder"), comp.indexOf("export function RentalCarPhoto"));
    expect(placeholder).toContain("<svg");
    expect(placeholder).not.toContain("<img");
    expect(placeholder).not.toMatch(/sample-car\.svg|src=/);
    expect(placeholder).toContain('data-testid="rental-car-placeholder"');
    expect(placeholder).toMatch(/className="flex h-32 /);
    expect(placeholder).toContain('aria-label="No Car Photo"');
  });

  test("no candidates renders the placeholder; a failed or empty image moves to the next one", () => {
    const body = comp.slice(comp.indexOf("export function RentalCarPhoto"));
    expect(body).toContain("if (!src) return <CarPlaceholder />;");
    expect(body).toContain("onError={next}");
    expect(body).toMatch(/onLoad=\{\(e\) => \{ if \(!e\.currentTarget\.naturalWidth\) next\(\); \}\}/);
    // An image that already failed before hydration is caught after mount.
    expect(body).toMatch(/el\.complete && !el\.naturalWidth\) next\(\)/);
  });

  test("Vehicle tab uses RentalCarPhoto; the Overview card uses a thumbnail with the same fallbacks", () => {
    expect(read("src/routes/portal.tsx").match(/<RentalCarPhoto/g)?.length).toBe(1);
    expect(read("src/components/portal/DriverOverview.tsx")).toContain("photoFallback");
  });
});

describe("Payment History", () => {
  const row = (id: string, status: string, balance: number) => ({
    id, type: "rent", status, amount: 350, balance_due: balance, net_collected: 0, refunded_amount: 0,
    payment_method: null, stripe_payment_intent_id: null, stripe_invoice_id: null, stripe_receipt_url: null,
    due_date: "2026-11-20", paid_date: null, created_at: `2026-11-${id.padStart(2, "0")}T00:00:00.000Z`,
  }) as any;

  test("Void and Voided rows are not listed and never owed", () => {
    const h = buildPortalPaymentHistory({ truncated: false, rows: [row("1", "void", 350), row("2", "Voided", 350), row("3", "current", 350)] });
    expect(h.charges.map((c) => c.id)).toEqual(["3"]);
    expect(h.balanceDueCents).toBe(35000);
    expect(h.balanceState).toBe("known");
  });
});

describe("View As query cache", () => {
  test("each View As identity gets its own QueryClient", async () => {
    const src = read("src/components/portal/view-as.tsx");
    expect(src).toContain("const client = useMemo(() => new QueryClient(), [driverKey]);");
    expect(src).toContain("<QueryClientProvider client={client}>");
    const { viewAsCacheKey } = await import("../src/components/portal/view-as");
    const keys = [
      viewAsCacheKey({ mode: "demo", portal: "driver" }),
      viewAsCacheKey({ mode: "demo", portal: "partner" }),
      viewAsCacheKey({ mode: "driver", driverId: "11111111-1111-4111-8111-111111111111" }),
      viewAsCacheKey({ mode: "driver", driverId: "22222222-2222-4222-8222-222222222222" }),
      viewAsCacheKey({ mode: "partner", partnerId: "11111111-1111-4111-8111-111111111111" }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
