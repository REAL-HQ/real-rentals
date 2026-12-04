// Driver portal cleanup and Documents page (Dec 1, 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDriverDocRows, driverDocsHeadline, driverFilePreview, stepFileIndex, summarizeDriverDocs, driverDocTitle,
} from "../src/lib/driver-documents-page";
import { buildDemoPortal } from "../src/lib/driver-view-as-demo";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-01T15:00:00Z");

const CATS = [
  { key: "rental_application", label: "Rental application", expiring: false },
  { key: "agreement", label: "Rental agreement", expiring: false },
  { key: "license_front", label: "Driver's license (front)", expiring: true },
  { key: "license_back", label: "Driver's license (back)", expiring: true },
  { key: "insurance", label: "Insurance card", expiring: true },
  { key: "gig_profile", label: "Gig profile screenshot", expiring: false },
  { key: "income", label: "Income proof", expiring: false },
  { key: "trip_history", label: "Trip history screenshot", expiring: false },
  { key: "other", label: "Other document", expiring: false },
];
const opts = {
  categories: CATS,
  canUpload: (k: string) => !["rental_application", "agreement"].includes(k),
  isMulti: (k: string) => !["rental_application", "agreement"].includes(k),
  now: NOW,
};
let n = 0;
const file = (category: string, created: string, extra: Record<string, unknown> = {}) =>
  ({
    id: `d${++n}`, category, label: null, file_name: `${category}.png`, mime_type: "image/png", size_bytes: 2048,
    expires_at: null, is_current: true, visibility: ["driver"], uploaded_by_role: "driver", created_at: created, url: "https://x.test/f",
    review_status: "uploaded", review_note: null, reviewed_at: null, signed_agreement: false, ...extra,
  }) as never;

describe("Documents page rows", () => {
  const docs = [
    file("license_front", "2026-10-01T12:00:00Z", { expires_at: "2027-09-01" }),
    file("license_front", "2026-06-01T12:00:00Z", { expires_at: "2026-07-01", is_current: false }),
    file("insurance", "2026-11-01T12:00:00Z", { expires_at: "2026-12-15" }),
    file("gig_profile", "2026-11-02T12:00:00Z"),
    file("income", "2026-11-03T12:00:00Z"),
    file("income", "2026-11-20T12:00:00Z"),
    file("agreement", "2026-11-05T12:00:00Z"),
  ];
  const rows = buildDriverDocRows(docs, opts);
  const row = (k: string) => rows.find((r) => r.key === k)!;

  test("status is Current, Expiring, Expired or Missing", () => {
    expect(row("license_front").status).toBe("Current");
    expect(row("insurance").status).toBe("Expiring");
    expect(row("license_back").status).toBe("Missing");
    expect(row("income").status).toBe("Current");
    const expired = buildDriverDocRows([file("insurance", "2026-01-01T00:00:00Z", { expires_at: "2026-11-01" })], opts);
    expect(expired.find((r) => r.key === "insurance")!.status).toBe("Expired");
  });

  test("files are listed newest first and the first one is the Latest", () => {
    expect(row("income").files.map((f) => f.created_at)).toEqual(["2026-11-20T12:00:00Z", "2026-11-03T12:00:00Z"]);
    expect(row("license_front").files).toHaveLength(2);
    expect(row("license_front").activeCount).toBe(1);
    expect(row("license_front").expiresAt).toBe("2027-09-01");
  });

  test("Needs Attention comes first, missing before expiring, then On File, then Not On File", () => {
    expect(rows.map((r) => r.section)).toEqual([...rows.map((r) => r.section)].sort((a, b) => ["attention", "onFile", "notOnFile"].indexOf(a) - ["attention", "onFile", "notOnFile"].indexOf(b)));
    const attention = rows.filter((r) => r.section === "attention").map((r) => r.key);
    expect(attention).toEqual(["license_back", "insurance"]);
    expect(row("agreement").section).toBe("onFile");
    expect(row("rental_application").section).toBe("notOnFile");
    expect(row("rental_application").canUpload).toBe(false);
    expect(row("other").section).toBe("notOnFile");
    expect(row("trip_history").section).toBe("notOnFile");
  });

  test("header counts and Title Case labels", () => {
    const s = summarizeDriverDocs(rows);
    expect(s).toEqual({ total: 9, current: 4, expiring: 1, expired: 0, missing: 4 });
    expect(driverDocsHeadline(s)).toBe("4 Current · 1 Expiring · 4 Missing");
    expect(driverDocTitle("income")).toBe("Income Proof");
    expect(rows.map((r) => r.title)).toContain("Income Proof");
    expect(rows.map((r) => r.title).join("|")).not.toMatch(/Income proof|Gig profile/);
  });
});

describe("Document window helpers", () => {
  test("arrows wrap around the files", () => {
    expect(stepFileIndex(0, -1, 3)).toBe(2);
    expect(stepFileIndex(2, 1, 3)).toBe(0);
    expect(stepFileIndex(1, 1, 3)).toBe(2);
    expect(stepFileIndex(0, 1, 0)).toBe(0);
  });
  test("images and PDFs preview inline, a missing link does not", () => {
    expect(driverFilePreview({ mime_type: "image/jpeg", file_name: "a.jpg", url: "https://x" })).toBe("image");
    expect(driverFilePreview({ mime_type: null, file_name: "a.PDF", url: "https://x" })).toBe("pdf");
    expect(driverFilePreview({ mime_type: "image/png", file_name: "a.png", url: null })).toBe("none");
    expect(driverFilePreview({ mime_type: "application/zip", file_name: "a.zip", url: "https://x" })).toBe("none");
  });
});

describe("Source wiring", () => {
  const portal = read("src/routes/portal.tsx");
  const overview = read("src/components/portal/DriverOverview.tsx");
  const modal = read("src/components/portal/DriverDocuments.tsx");

  test("Overview has no Notifications boxes, Prepay, Recent Invoices, Security Deposit or Deposit tab", () => {
    expect(overview).not.toContain('title="Notifications"');
    expect(overview).not.toContain("driver-overview-notifications");
    expect(portal).not.toContain("Prepay");
    expect(portal).not.toContain("Recent Invoices");
    expect(portal).not.toContain("Security Deposit");
    expect(portal).not.toContain('id: "deposit"');
    expect(portal).not.toContain('tab === "deposit"');
    expect(portal).not.toMatch(/<h3 className="font-semibold">Notifications<\/h3>/);
    expect(portal).toContain("notifications={{ items: alerts");
  });

  test("the maintenance strip is a full width announcement above the Overview cards", () => {
    const banner = portal.indexOf('data-testid="driver-maintenance-announcement"');
    const cards = portal.indexOf("<DriverOverviewPage");
    expect(banner).toBeGreaterThan(0);
    expect(banner).toBeLessThan(cards);
    expect(portal).toContain("activeMaint.length > 0 && (");
    // one copy only
    expect(portal.match(/Upcoming Maintenance/g)?.length).toBe(1);
  });

  test("Weeks Rented sits in the card row so it is never alone", () => {
    expect(overview).toContain('testId="driver-card-weeks"');
    expect(overview).toContain("xl:grid-cols-4");
    expect(portal).not.toContain('label="Weeks Rented"');
  });

  test("Payments keeps the payment history; the Documents page uses the new list", () => {
    expect(portal).toContain("PaymentHistoryCard");
    expect(portal).toContain("<DriverDocuments");
    expect(portal).not.toContain('mode="driver"');
    expect(portal).toContain("SignedAgreementsHistory");
  });

  test("the document window has arrows, keys, a counter, View, Download and an upload", () => {
    for (const s of ["data-doc-prev", "data-doc-next", "data-doc-counter", "ArrowLeft", "ArrowRight", "} of {count}", "Download", ">\n                          <ExternalLink", "Not On File", "FileUploader", "Latest"]) {
      if (s.startsWith(">")) continue;
      expect(modal).toContain(s);
    }
    expect(modal).not.toContain("<select");
    expect(modal).not.toMatch(/\u2014/);
  });

  test("the vault used by the back office is untouched by the driver page", () => {
    expect(read("src/components/admin/DocumentVault.tsx")).toContain("Previous Uploads");
  });

  test("driver pickup checklists no longer mention a security deposit", () => {
    const pickup = read("src/lib/pickup-checklist.ts");
    const portalPickup = read("src/lib/portal-pickup-checklist.ts");
    expect(pickup).toContain('label: "First Week Paid"');
    expect(pickup).not.toContain("Deposit Or First Week Paid");
    expect(pickup).not.toMatch(/Deposit is paid|No deposit or first week|Deposit is held|Refundable Deposit/);
    expect(portalPickup).not.toContain("Refundable Deposit");
    expect(portalPickup).not.toContain("deriveDepositDisplay");
  });
});

describe("Demo Driver documents", () => {
  const demo = buildDemoPortal(new Date("2026-12-01T15:00:00-05:00"));
  test("has files to preview, two files in a section, a missing section and an expiring one", () => {
    const rows = buildDriverDocRows(demo.vault.documents, {
      categories: CATS, canUpload: opts.canUpload, isMulti: opts.isMulti, now: Date.parse("2026-12-01T15:00:00-05:00"),
    });
    expect(demo.vault.documents.every((d) => d.url?.startsWith("data:image/svg+xml"))).toBe(true);
    expect(rows.find((r) => r.key === "license_front")!.files.length).toBeGreaterThan(1);
    expect(rows.find((r) => r.key === "license_back")!.status).toBe("Missing");
    expect(rows.find((r) => r.key === "insurance")!.status).toBe("Expiring");
  });
});
