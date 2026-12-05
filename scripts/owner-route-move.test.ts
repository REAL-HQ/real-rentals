import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ownerPortalRedirect } from "../src/lib/owner-portal-path";
import { safeAuthNextPath } from "../src/lib/public-app-url";
import { resolveViewAsCall } from "../src/components/portal/view-as";

const read = (p: string) => readFileSync(p, "utf8");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const at = (path: string) => ownerPortalRedirect(new URL(`https://drivereal.com${path}`));

describe("Owner Portal moved from /partner to /owner", () => {
  it("301s /partner and its subpaths to /owner, keeping the query", () => {
    expect(at("/partner")).toBe("/owner");
    expect(at("/partner?tab=earnings")).toBe("/owner?tab=earnings");
    expect(at("/partner/")).toBe("/owner/");
    expect(at("/partner/anything?x=1")).toBe("/owner/anything?x=1");
    expect(at("/partners")).toBeNull();
    expect(at("/owners")).toBeNull();
    expect(at("/owner")).toBeNull();
    const server = read("src/server.ts");
    expect(server).toContain("ownerPortalRedirect(new URL(request.url))");
    expect(server).toContain("status: 301");
  });

  it("old invite and confirm links still land on /owner", () => {
    expect(safeAuthNextPath("/partner")).toBe("/owner");
    expect(read("src/routes/set-password.tsx")).toContain('s.next === "/partner" ? "/owner"');
    expect(read("src/lib/partner-invite.server.ts")).toContain('"/set-password?next=/owner"');
  });

  it("no app link points at /partner any more", () => {
    const allowed = new Set(["src/routes/partner.tsx", "src/lib/owner-portal-path.ts", "src/lib/public-app-url.ts", "src/routes/set-password.tsx", "src/components/site/public-dashboard.ts", "src/routeTree.gen.ts"]);
    const hits = walk("src").filter((f) => /\.(ts|tsx)$/.test(f) && !allowed.has(f)).filter((f) => /["'`(]\/partner(\b|\?)(?!-)/.test(read(f)));
    expect(hits).toEqual([]);
  });

  it("the portal page uses Owner wording on screen", () => {
    const page = read("src/routes/owner.tsx");
    expect(page).toContain('createFileRoute("/owner")');
    const visible = [...page.matchAll(/>([^<>{}]*)</g)].map((m) => m[1]).join(" ") + [...page.matchAll(/"([^"]*)"/g)].map((m) => m[1]).filter((s) => / /.test(s)).join(" ");
    expect(visible).not.toMatch(/\bPartners?\b/);
  });
});

describe("View As on owner Earnings reads", () => {
  it("Performance and Tax Summary are reads, so View As never blocks them", () => {
    const viewAs = read("src/components/portal/view-as.tsx");
    expect(viewAs).toContain('[getMyPartnerPerformance, { kind: "read" }]');
    expect(viewAs).toContain('[getMyOwnerTaxSummary, { kind: "read" }]');
    const panel = read("src/components/admin/accounting/FleetPerformancePanel.tsx");
    expect(panel).toContain("useViewAsServerFn(getMyPartnerPerformance)");
    expect(panel).toContain("e instanceof DemoEmptyError");
  });

  it("an unregistered owner call is treated as a write and blocked in View As (the bug this fixes)", () => {
    const call = (async () => "live") as () => Promise<string>;
    const real = { mode: "partner", partnerId: "p1" } as never;
    expect(resolveViewAsCall(real, null, call, call)).not.toBe(call);
  });
});
