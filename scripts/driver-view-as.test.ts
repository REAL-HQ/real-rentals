// Staff View As (t895u): auth guard, view-only blocking and Demo Driver data.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";

// ---------------------------------------------------------------- fakes
type Row = Record<string, any>;
const db: { tables: Record<string, Row[]>; audits: any[] } = { tables: {}, audits: [] };
function fakeAdmin() {
  const from = (table: string) => {
    let rows = [...(db.tables[table] ?? [])];
    const b: any = {
      select: () => b,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b; },
      order: () => b,
      limit: (n: number) => { rows = rows.slice(0, n); return b; },
      contains: (k: string, v: Row) => { rows = rows.filter((r) => Object.entries(v).every(([kk, vv]) => r[k]?.[kk] === vv)); return b; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok: any, bad: any) => Promise.resolve({ data: rows, error: null }).then(ok, bad),
    };
    return b;
  };
  return { from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id.slice(0, 4)}@staff.test` } } }) } } };
}
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeAdmin() }));
mock.module("@/lib/audit", () => ({ logAudit: async (actor: any, entry: any) => { db.audits.push({ actor, entry }); } }));
mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b: any = { middleware: () => b, inputValidator: (v: any) => { b.v = v; return b; }, handler: (fn: any) => (args: any) => fn({ ...args, data: b.v(args.data) }) };
    return b;
  },
  createServerOnlyFn: (fn: any) => fn,
}));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: "auth" }));

const { portalScope, refuseStaffPortalWrite } = await import("../src/lib/driver-preview.server");
const { recordDriverPreview, plateSearchKey } = await import("../src/lib/driver-preview.functions");
const { recordPartnerPreview } = await import("../src/lib/partner-preview.functions");
const { partnerScope } = await import("../src/lib/partner-portal.functions");
const {
  canViewAsDriver, parseViewAs, viewAsHref, partnerViewAsHref, viewAsCallAction, isViewOnlyError, ViewOnlyError, VIEW_ONLY,
} = await import("../src/lib/driver-view-as");
const { buildDemoPortal, demoDay, DEMO_IDS, DEMO_PLATE } = await import("../src/lib/driver-view-as-demo");
const { DEMO_SONATA_SUBMISSION_ID, DEMO_VEHICLE_PHOTOS, demoSubmissionPhotoUrl } = await import("../src/lib/demo-vehicle-photos");
const { availableExperiences, experienceHref, isPortalPreview, EXPERIENCE_LABELS } = await import("../src/lib/experience");

const OWNER = "11111111-1111-4111-8111-111111111111";
const MANAGER = "22222222-2222-4222-8222-222222222222";
const COORD = "33333333-3333-4333-8333-333333333333";
const DRIVER = "44444444-4444-4444-8444-444444444444";
const STRANGER = "55555555-5555-4555-8555-555555555555";
const PARTNER = "77777777-7777-4777-8777-777777777777";

beforeEach(() => {
  db.audits = [];
  db.tables = {
    user_roles: [
      { user_id: OWNER, role: "admin" },
      { user_id: MANAGER, role: "team" },
      { user_id: COORD, role: "coordinator" },
      { user_id: DRIVER, role: "driver" },
    ],
    applications: [{ id: "a1", user_id: DRIVER, full_name: "Sam Driver", email: "sam@example.com" }],
    partners: [{ id: PARTNER, name: "Pat Partner", business_name: "Pat Fleet", email: "pat@example.com", status: "active", user_id: null, revenue_split_pct: 50 }],
    audit_log: [],
  };
});

// ---------------------------------------------------------------- auth guard
describe("View As auth guard (server)", () => {
  const ctx = (userId: string) => ({ supabase: { own: true }, userId });

  test("Owner and Manager can read a driver's portal, scoped to that driver, and it is audit logged", async () => {
    for (const staff of [OWNER, MANAGER]) {
      db.audits = [];
      const s = await portalScope(ctx(staff), { previewDriverId: DRIVER }, "dashboard");
      expect(s.userId).toBe(DRIVER);
      expect(s.preview).toBe(true);
      expect(db.audits).toHaveLength(1);
      expect(db.audits[0].actor.userId).toBe(staff);
      expect(db.audits[0].entry.entityId).toBe(DRIVER);
      expect(db.audits[0].entry.action).toBe("driver_preview.access");
    }
  });

  test("Coordinators, drivers and unknown accounts are refused before any driver data", async () => {
    for (const who of [COORD, DRIVER, STRANGER]) {
      await expect(portalScope(ctx(who), { previewDriverId: DRIVER }, "dashboard")).rejects.toThrow("Forbidden");
    }
    expect(db.audits).toHaveLength(0);
  });

  test("A non-driver id is refused even for the Owner", async () => {
    await expect(portalScope(ctx(OWNER), { previewDriverId: MANAGER }, "dashboard")).rejects.toThrow("Driver not found");
  });

  test("Without a View As id the caller only ever reads their own scope", async () => {
    const s = await portalScope(ctx(DRIVER), {}, "dashboard");
    expect(s).toEqual({ supabase: { own: true } as any, userId: DRIVER, preview: false });
  });

  test("Portal writes refuse staff on the server with View Only; drivers pass", async () => {
    await expect(refuseStaffPortalWrite(OWNER)).rejects.toThrow(VIEW_ONLY);
    await expect(refuseStaffPortalWrite(MANAGER)).rejects.toThrow(VIEW_ONLY);
    await expect(refuseStaffPortalWrite(DRIVER)).resolves.toBeUndefined();
  });

  test("Starting View As logs staff user, driver id and time; Coordinator is refused", async () => {
    const r = await (recordDriverPreview as any)({ data: { driverId: DRIVER, event: "start", sessionKey: "66666666-6666-4666-8666-666666666666" }, context: { userId: OWNER } });
    expect(r.name).toBe("Sam Driver");
    expect(db.audits).toHaveLength(1);
    const { actor, entry } = db.audits[0];
    expect(actor.userId).toBe(OWNER);
    expect(entry.action).toBe("driver_preview.started");
    expect(entry.entityId).toBe(DRIVER);
    expect(entry.metadata.staff_user_id).toBe(OWNER);
    expect(entry.metadata.driver_id).toBe(DRIVER);
    expect(Number.isNaN(Date.parse(entry.metadata.at))).toBe(false);
    await expect((recordDriverPreview as any)({ data: { driverId: DRIVER, event: "start" }, context: { userId: COORD } })).rejects.toThrow("Forbidden");
  });

  test("Driver search is Manager+ and never returns phone numbers", () => {
    const src = readFileSync("src/lib/driver-preview.functions.ts", "utf8");
    const search = src.slice(src.indexOf("export const searchPreviewDrivers"), src.indexOf("/** Records start/end"));
    expect(search.indexOf("requireViewAsStaff(context.userId)")).toBeGreaterThan(0);
    expect(search.indexOf("requireViewAsStaff(context.userId)")).toBeLessThan(search.indexOf("supabaseAdmin\n"));
    const guard = readFileSync("src/lib/view-as.server.ts", "utf8");
    expect(guard).toContain("requireManager(userId)");
    expect(search).toContain('.ilike("license_plate"');
    expect(search).not.toMatch(/select\("[^"]*phone/);
    expect(plateSearchKey("ab-12 3")).toBe("AB123");
  });

  test("Only Owner and Manager tiers may open View As in the browser", () => {
    expect(canViewAsDriver("owner")).toBe(true);
    expect(canViewAsDriver("manager")).toBe(true);
    expect(canViewAsDriver("coordinator")).toBe(false);
    expect(canViewAsDriver(null)).toBe(false);
  });
});

// ---------------------------------------------------------------- view only
describe("View Only blocking", () => {
  test("URL parsing: Demo Driver by default, a real driver only with a valid id", () => {
    expect(parseViewAs("")).toBeNull();
    expect(parseViewAs("?preview=1")).toEqual({ mode: "demo", portal: "driver" });
    expect(parseViewAs(`?preview=1&driver=${DRIVER}`)).toEqual({ mode: "driver", driverId: DRIVER });
    expect(parseViewAs("?preview=1&driver=not-a-uuid")).toEqual({ mode: "demo", portal: "driver" });
    expect(parseViewAs("?preview=1", "partner")).toEqual({ mode: "demo", portal: "partner" });
    expect(parseViewAs(`?preview=1&partner=${PARTNER}`, "partner")).toEqual({ mode: "partner", partnerId: PARTNER });
    // A driver id never opens a partner, and the reverse.
    expect(parseViewAs(`?preview=1&driver=${DRIVER}`, "partner")).toEqual({ mode: "demo", portal: "partner" });
    expect(partnerViewAsHref()).toBe("/partner?preview=1");
    expect(partnerViewAsHref({ partnerId: PARTNER })).toBe(`/partner?preview=1&partner=${PARTNER}`);
    expect(viewAsHref()).toBe("/portal?preview=1");
    expect(viewAsHref({ driverId: DRIVER })).toBe(`/portal?preview=1&driver=${DRIVER}`);
    expect(viewAsHref({ driverId: "x" })).toBe("/portal?preview=1");
  });

  test("Every write is blocked in both modes; reads go to server only for a real driver", () => {
    const demo = { mode: "demo", portal: "driver" } as const;
    const real = { mode: "driver", driverId: DRIVER } as const;
    const partner = { mode: "partner", partnerId: PARTNER } as const;
    expect(viewAsCallAction(partner, "write")).toBe("block");
    expect(viewAsCallAction(partner, "demo")).toBe("server");
    expect(viewAsCallAction({ mode: "demo", portal: "partner" }, "demo")).toBe("sample");
    expect(viewAsCallAction(null, "write")).toBe("server");
    expect(viewAsCallAction(demo, "write")).toBe("block");
    expect(viewAsCallAction(real, "write")).toBe("block");
    expect(viewAsCallAction(demo, "demo")).toBe("sample");
    expect(viewAsCallAction(demo, "read")).toBe("empty");
    expect(viewAsCallAction(demo, "file")).toBe("block");
    expect(viewAsCallAction(real, "demo")).toBe("server");
    expect(viewAsCallAction(real, "file")).toBe("server");
    const e = new ViewOnlyError();
    expect(e.message).toBe("View Only");
    expect(isViewOnlyError(e)).toBe(true);
    expect(isViewOnlyError(new Error("View Only"))).toBe(false);
  });

  test("The read list holds no write, payment, upload, sign, message or profile call", () => {
    const src = readFileSync("src/components/portal/view-as.tsx", "utf8");
    const list = src.slice(src.indexOf("const PORTAL_CALLS"), src.indexOf("]);", src.indexOf("const PORTAL_CALLS")));
    for (const w of [
      "signMyAgreement", "signCheckoutInspection", "recordReservationFeeSmsConsent", "createDriverIssue",
      "createDriverReferral", "updateDriverProfile", "payRentalBalance", "payAddDriver", "submitAddDriver",
      "createAddDriverUploadUrl", "createDocumentUploadUrl", "confirmDocumentUpload", "updateDocumentMeta",
      "deleteDocument", "archiveDocument", "restoreDocument", "createConditionUploadUrl", "confirmConditionUpload",
      "setRenterVendorView", "recordDriverPreview", "recordPartnerPreview", "claimMyPartnerAccess",
      "updateMyPartnerProfile", "startMyPayoutSetup", "refreshMyPayoutSetup", "startPartnerVehicle", "finishPartnerIntake",
    ]) expect(list).not.toContain(w);
    // Unknown calls default to write.
    expect(src).toContain('PORTAL_CALLS.get(fn)?.kind ?? "write"');
  });

  test("Portal code routes every server call through the View As guard", () => {
    const portal = readFileSync("src/routes/portal.tsx", "utf8");
    const raw = [...portal.matchAll(/useServerFn\((\w+)\)/g)].map((m) => m[1]).sort();
    // Only the staff/driver shell calls (gate and the audit start) stay raw.
    expect(raw).toEqual(["getMyPortalGate", "recordDriverPreview"]);
    expect(portal).toMatch(/function usePortalWrite[\s\S]{0,200}useViewAsServerFn\(fn\)/);
    expect(portal).toContain("payBalance({");
    expect(portal).not.toMatch(/await payRentalBalance\(/);
    expect(portal).not.toMatch(/getRentalBilling\(\{/);
    for (const f of readdirSync("src/components/portal")) {
      if (!f.endsWith(".tsx") || f === "view-as.tsx" || f === "view-as-context.tsx" || f === "ViewAsBar.tsx" || f === "ApplicantHome.tsx") continue;
      expect(`${f}: ${/useServerFn\(/.test(readFileSync(`src/components/portal/${f}`, "utf8"))}`).toBe(`${f}: false`);
    }
    expect(readFileSync("src/components/admin/DocumentVault.tsx", "utf8")).not.toMatch(/useServerFn\(/);
  });

  test("The View As bar has a white searchable picker and Exit View As, with no native select", () => {
    const bar = readFileSync("src/components/portal/ViewAsBar.tsx", "utf8");
    expect(bar).not.toMatch(/<select[\s>]/);
    expect(bar).toContain("bg-white");
    expect(bar).toContain("Exit View As");
    expect(bar).toContain("DEMO_DRIVER_LABEL");
    expect(bar).toContain("Search Name, Plate Or Email");
    expect(bar).not.toMatch(/\u2014/);
    expect(bar).not.toMatch(/kill switch|gps|tracker/i);
  });

  test("Driver profile has a View As Driver shortcut for Owner/Manager", () => {
    const panel = readFileSync("src/components/admin/DriversPanel.tsx", "utf8");
    expect(panel).toMatch(/\(isOwner \|\| isManager\) && driver\.user_id \? \(/);
    expect(panel).toContain("View As Driver");
    expect(panel).toContain("viewAsHref({ driverId: driver.user_id })");
  });
});

// ---------------------------------------------------------------- partner
describe("Partner View As", () => {
  test("Role switcher has Partner with Preview Partner Portal, Owner and Manager only", () => {
    expect(availableExperiences("owner", false)).toEqual(["owner", "admin", "driver", "partner"]);
    expect(availableExperiences("manager", false)).toEqual(["admin", "driver", "partner"]);
    expect(availableExperiences("coordinator", false)).toEqual(["admin"]);
    expect(EXPERIENCE_LABELS.partner).toBe("Owner");
    expect(experienceHref("partner")).toBe("/partner?preview=1");
    expect(experienceHref("driver")).toBe("/portal?preview=1");
    expect(isPortalPreview("partner")).toBe(true);
    expect(isPortalPreview("admin")).toBe(false);
    expect(readFileSync("src/components/ExperienceSwitcher.tsx", "utf8")).toContain('partner: "Preview Owner Portal"');
  });

  test("Partner reads: own record without an id; Owner/Manager only with one, audit logged", async () => {
    const ok = await partnerScope(OWNER, PARTNER, "portal");
    expect(ok.partner.id).toBe(PARTNER);
    expect(db.audits).toHaveLength(1);
    expect(db.audits[0].entry.action).toBe("partner_preview.access");
    expect(db.audits[0].entry.entityId).toBe(PARTNER);
    expect(db.audits[0].actor.userId).toBe(OWNER);
    await partnerScope(MANAGER, PARTNER, "financials");
    for (const who of [COORD, DRIVER, STRANGER]) await expect(partnerScope(who, PARTNER, "portal")).rejects.toThrow("Forbidden");
    await expect(partnerScope(OWNER, STRANGER, "portal")).rejects.toThrow("Owner not found");
    // No id: only the caller's own partner record (staff have none).
    await expect(partnerScope(OWNER, null, "portal")).rejects.toThrow("Forbidden");
  });

  test("Starting a partner View As logs staff, partner id and time; Coordinator refused", async () => {
    const r = await (recordPartnerPreview as any)({ data: { partnerId: PARTNER, event: "start", sessionKey: "88888888-8888-4888-8888-888888888888" }, context: { userId: MANAGER } });
    expect(r.name).toBe("Pat Fleet");
    const { actor, entry } = db.audits[0];
    expect(actor.userId).toBe(MANAGER);
    expect(entry.action).toBe("partner_preview.started");
    expect(entry.metadata.partner_id).toBe(PARTNER);
    expect(entry.metadata.staff_user_id).toBe(MANAGER);
    expect(Number.isNaN(Date.parse(entry.metadata.at))).toBe(false);
    await expect((recordPartnerPreview as any)({ data: { partnerId: PARTNER, event: "start" }, context: { userId: COORD } })).rejects.toThrow("Forbidden");
  });

  test("Partner portal: writes are guarded, reads carry the View As id, staff never claim a partner", () => {
    const page = readFileSync("src/routes/partner.tsx", "utf8");
    const raw = [...page.matchAll(/useServerFn\((\w+)\)/g)].map((m) => m[1]).sort();
    expect(raw).toEqual(["claimMyPartnerAccess", "recordPartnerPreview"]);
    for (const w of ["updateMyPartnerProfile", "startMyPayoutSetup", "refreshMyPayoutSetup", "startPartnerVehicle", "finishPartnerIntake"]) {
      expect(page).toContain(`useViewAsServerFn(${w})`);
    }
    expect(page).toContain("fetchPortal({ data: previewData })");
    expect(page).toContain("months: 6, ...previewData");
    // View As routes before PartnerGate (which claims), and only for Owner/Manager.
    expect(page).toMatch(/if \(!canViewAsDriver\(tier\)\) return <PartnerGate/);
    expect(page).toMatch(/if \(viewOnly \|\| !PARTNER_STRIPE_CONNECT_ENABLED/);
    const fns = readFileSync("src/lib/partner-portal.functions.ts", "utf8");
    for (const w of ["updateMyPartnerProfile", "startMyPayoutSetup", "refreshMyPayoutSetup"]) {
      const body = fns.slice(fns.indexOf(`export const ${w}`), fns.indexOf("});", fns.indexOf(`export const ${w}`)));
      expect(body).not.toContain("previewPartnerId");
      expect(body).toContain("requirePartner(context.userId)");
    }
    const search = readFileSync("src/lib/partner-preview.functions.ts", "utf8");
    expect(search).toContain('.ilike("license_plate"');
    expect(search).not.toMatch(/select\("[^"]*phone/);
  });

  test("Partner profile in admin has View As Partner", () => {
    const panel = readFileSync("src/components/admin/PartnersPanel.tsx", "utf8");
    expect(panel).toContain("View As Owner");
    expect(panel).toContain("partnerViewAsHref({ partnerId: p.id })");
  });
});

// ---------------------------------------------------------------- demo data
describe("Demo Driver data", () => {
  const now = new Date("2026-11-30T15:00:00-05:00");
  const demo = buildDemoPortal(now);
  const json = JSON.stringify(demo);

  test("Covers every portal section", () => {
    expect(demo.dashboard.rental?.status).toBe("active");
    expect(demo.dashboard.vehicle?.plate).toBe(DEMO_PLATE);
    expect(demo.dashboard.vehicle?.vin_last6).toHaveLength(6);
    expect(demo.dashboard.payments.length).toBeGreaterThan(0);
    expect(demo.dashboard.maintenance.length).toBeGreaterThan(0);
    expect(demo.documents.length).toBeGreaterThan(0);
    expect(demo.vault.documents.length).toBe(demo.documents.length);
    expect(demo.agreements.some((a) => a.status === "sent")).toBe(true);
    expect(demo.rentalHistory[0].agreement?.status).toBe("signed");
    expect(demo.paymentHistory.payments.length).toBeGreaterThan(0);
    expect(demo.paymentHistory.payments.some((p) => p.typeLabel === "Reservation Fee")).toBe(true);
    // Every payment must have a charge row, or the card never draws it.
    const chargeIds = new Set(demo.paymentHistory.charges.map((c) => c.id));
    expect(demo.paymentHistory.payments.every((p) => chargeIds.has(p.id))).toBe(true);
    expect(demo.paymentHistory.charges.filter((c) => c.statusLabel === "Paid").length).toBeGreaterThanOrEqual(5);
    expect(demo.paymentHistory.balanceDueCents).toBe(0);
    expect(demo.billing.rentalId).toBe(DEMO_IDS.rental);
    expect(demo.charges.length).toBeGreaterThan(0);
    expect(demo.vendors.vendors.length).toBeGreaterThan(0);
    expect(demo.profile.full_name).toBe("Demo Driver");
    expect(demo.renterPortal.stage).toBe("active");
    expect(demo.issues.length + demo.referrals.length).toBeGreaterThan(0);
    // Demo Partner: vehicles, a submission, earnings, expenses and a paid payout with a receipt.
    expect(demo.partnerPortal.partner.name).toBe("Demo Owner");
    expect(demo.partnerPortal.sections.earnings && demo.partnerPortal.sections.payouts).toBe(true);
    expect(demo.partnerPortal.vehicles.map((v) => v.plate)).toEqual(["DEMO01", "DEMO02"]);
    expect(demo.partnerPortal.submissions.length).toBe(1);
    expect(demo.partnerFinancials.months.length).toBe(3);
    expect(demo.partnerFinancials.expenses.length).toBeGreaterThan(0);
    expect(demo.partnerFinancials.payouts[0].status).toBe("paid");
    expect(demo.partnerFinancials.payouts[0].periodEnd < demoDay(now, 0)).toBe(true);
  });

  test("Due dates are current: next payment after today, payments before", () => {
    const today = demoDay(now, 0);
    expect(today).toBe("2026-11-30");
    expect(demo.dashboard.rental!.next_due!.date > today).toBe(true);
    expect(demo.billing.nextChargeDate! > today).toBe(true);
    for (const p of demo.dashboard.payments) expect(p.paid_date! < today).toBe(true);
  });

  test("Never real renter data: fake ids, example.com emails, no phones, no files", () => {
    for (const m of json.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) {
      expect(m[0].startsWith("00000000-0000-4000-8000-")).toBe(true);
    }
    for (const m of json.matchAll(/[\w.+-]+@[\w.-]+/g)) expect(m[0].endsWith("@example.com")).toBe(true);
    const noIds = json.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "ID").replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?/g, "DATE");
    expect(noIds).not.toMatch(/\(?\d{3}\)?[ .-]?\d{3}[ .-]\d{4}/);
    expect(json).not.toMatch(/https?:\/\//);
    expect(json).not.toMatch(/insurer|broker|geico|progressive|state farm|allstate/i);
    expect(json).not.toMatch(/kill|gps|tracker|deposit is/i);
    expect(json).not.toMatch(/\u2014/);
    expect(buildDemoPortal(now)).toEqual(demo);
  });

  test("Demo vehicles use bundled real photos, not the Sample Car drawing", () => {
    expect(demo.dashboard.vehicle?.photo).toBe(DEMO_VEHICLE_PHOTOS.camrySeSilver);
    expect(demo.rentalHistory[0].vehicle?.photo).toBe(DEMO_VEHICLE_PHOTOS.camrySeSilver);
    const [camry, accord] = demo.partnerPortal.vehicles;
    expect(camry.photoPath).toBe(DEMO_VEHICLE_PHOTOS.camrySeSilver);
    expect(accord.photoPath).toBe(DEMO_VEHICLE_PHOTOS.accordWhite);
    const sub = demo.partnerPortal.submissions[0];
    expect(sub.photoCount).toBe(1);
    expect(sub.photoUrl).toBe(DEMO_VEHICLE_PHOTOS.sonata);
    expect(demoSubmissionPhotoUrl(DEMO_SONATA_SUBMISSION_ID)).toBe(DEMO_VEHICLE_PHOTOS.sonata);
    expect(demoSubmissionPhotoUrl("00000000-0000-4000-8000-00000000dead")).toBeNull();
    expect(json).not.toContain("/preview/sample-car.svg");
    expect(json).not.toMatch(/https?:\/\//);
    for (const rel of Object.values(DEMO_VEHICLE_PHOTOS)) {
      expect(rel.startsWith("/demo-vehicles/")).toBe(true);
      expect(existsSync(`public${rel}`)).toBe(true);
    }
    expect(existsSync("public/demo-vehicles/CREDITS.md")).toBe(true);
    const viewAs = readFileSync("src/components/portal/view-as.tsx", "utf8");
    expect(viewAs).toContain("submissionPhoto: true");
    expect(viewAs).toContain("demoSubmissionPhotoUrl");
    expect(readFileSync("src/lib/partner-portal-fixture.ts", "utf8")).not.toContain("/preview/sample-car.svg");
  });
});

describe("Portal copy and View Only order", () => {
  test("The driver portal says nothing about a security deposit: no tile, no tab, no page", () => {
    const portal = readFileSync("src/routes/portal.tsx", "utf8");
    expect(portal).not.toContain('label="Security Deposit"');
    expect(portal).not.toContain('label="Deposit Held"');
    expect(portal).not.toContain('id: "deposit"');
    expect(portal).not.toContain("DepositView");
    expect(portal).not.toMatch(/Refundable Deposit/);
    expect(readFileSync("src/components/portal/DriverOverview.tsx", "utf8")).not.toMatch(/deposit/i);
  });

  test("Portal date ranges use Mon D, YYYY and 'to', never ISO, arrows or en dashes", () => {
    const portal = readFileSync("src/routes/portal.tsx", "utf8");
    expect(portal).not.toContain("Open-ended");
    expect(portal).not.toMatch(/\{r\.start_date \?\? /);
    expect(portal).toContain('"Open Ended"');
    const partner = readFileSync("src/routes/partner.tsx", "utf8");
    expect(partner).not.toMatch(/fmtDate\([^)]*\)\} \u2013 \{fmtDate/);
    expect(readFileSync("src/lib/driver-receipts.ts", "utf8")).not.toMatch(/\$\{start\} \u2013 \$\{end\}/);
  });

  test("Partner forms say View Only before any field checks", () => {
    const partner = readFileSync("src/routes/partner.tsx", "utf8");
    for (const marker of ["Enter a 10-digit phone number", "validateVehicle(vehicle)"]) {
      const at = partner.indexOf(marker);
      expect(at).toBeGreaterThan(0);
      const before = partner.slice(partner.lastIndexOf("async function submit", at), at);
      expect(before).toContain("if (viewOnly) { viewOnlyToast(); return; }");
    }
  });
});
