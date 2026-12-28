import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  PUBLIC_OVERLAY_AVAILABLE,
  PUBLIC_OVERLAY_FUEL,
  publicOverlayStatusClass,
  publicOverlayStatusLabel,
} from "../src/lib/public-overlay-badges";

const card = readFileSync("src/components/site/VehicleCard.tsx", "utf8");
const detail = readFileSync("src/routes/fleet.$id.tsx", "utf8");

const TRANSLUCENT = /rgba\(|bg-[a-z-]+\/\d+|bg-white\/\d+|backdrop-blur|\/\d+\]/;

describe("public vehicle photo overlay badges are opaque and high contrast", () => {
  it("Available pill uses the flat pastel green KPI palette", () => {
    for (const cls of ["bg-[#DCFCE7]", "border-[#86EFAC]", "text-[#15803D]", "font-semibold", "shadow-sm"]) {
      assert.ok(PUBLIC_OVERLAY_AVAILABLE.split(" ").includes(cls), cls);
    }
    assert.doesNotMatch(PUBLIC_OVERLAY_AVAILABLE, TRANSLUCENT);
  });

  it("fuel pill is solid white with dark slate text", () => {
    for (const cls of ["bg-white", "text-slate-900", "border-slate-200", "font-semibold", "shadow-sm"]) {
      assert.ok(PUBLIC_OVERLAY_FUEL.split(" ").includes(cls), cls);
    }
    assert.doesNotMatch(PUBLIC_OVERLAY_FUEL, TRANSLUCENT);
  });

  it("every public status variant gets an opaque fill, crisp border and dark text", () => {
    const cases: Record<string, string> = {
      available: "bg-[#DCFCE7]",
      reserved: "bg-[#FEF9C3]",
      pending_reservation: "bg-[#FEF9C3]",
      "Coming Soon": "bg-[#FEF9C3]",
      rented: "bg-[#EFF6FF]",
      on_rent: "bg-[#EFF6FF]",
      maintenance: "bg-[#FEE2E2]",
      unavailable: "bg-[#FEE2E2]",
      something_else: "bg-white",
    };
    for (const [status, fill] of Object.entries(cases)) {
      const cls = publicOverlayStatusClass(status);
      assert.ok(cls.split(" ").includes(fill), status + " -> " + cls);
      assert.match(cls, /\bborder-/, status);
      assert.match(cls, /shadow-sm/, status);
      assert.match(cls, /font-semibold/, status);
      assert.doesNotMatch(cls, TRANSLUCENT, status);
    }
  });

  it("keeps the detail gallery status wording", () => {
    assert.equal(publicOverlayStatusLabel("available"), "Available");
    assert.equal(publicOverlayStatusLabel("on_rent"), "Rented");
    assert.equal(publicOverlayStatusLabel("pending_reservation"), "Pending Reservation");
  });

  it("/fleet and homepage cards use the shared opaque overlay pills", () => {
    assert.match(card, /PUBLIC_OVERLAY_AVAILABLE/);
    assert.match(card, /cls: PUBLIC_OVERLAY_FUEL/);
    assert.doesNotMatch(card, /rgba\(76,217,100,0\.14\)/);
    assert.doesNotMatch(card, /rgba\(142,142,147,0\.14\)/);
    assert.doesNotMatch(card, /rgba\(0,122,255,0\.12\)/);
  });

  it("public vehicle detail gallery status pill uses the opaque overlay styles", () => {
    assert.match(detail, /publicOverlayStatusClass\(status\)/);
    assert.doesNotMatch(detail, /<VehicleStatusBadge/);
  });
});
