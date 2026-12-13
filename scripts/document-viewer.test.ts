// Admin Documents full-screen viewer (Dolmar t1081u): the read-only rules,
// the PDF behind each row and each blank template, and that the viewer never
// sends anything. Synthetic names only.
//
// Run: bun test scripts/document-viewer.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { DOCUMENT_TEMPLATES } from "../src/lib/document-templates";
import {
  SHARE_DONE, VIEWER_ACTIONS, canNativeShare, docParam, isCloseKey, parseDocParam, pdfPlan, shareKind, staffLink, templateViewable, viewerFileName, viewerNote,
} from "../src/lib/document-viewer";
import { sentDocumentView, templateView } from "../src/lib/document-view.server";

const ID = "11111111-1111-4111-8111-111111111111";
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

describe("viewer address", () => {
  test("an agreement id and a template id both round trip", () => {
    expect(parseDocParam(docParam({ kind: "sent", id: ID }))).toEqual({ kind: "sent", id: ID });
    expect(parseDocParam(docParam({ kind: "template", id: "owner_agreement" }))).toEqual({ kind: "template", id: "owner_agreement" });
  });
  test("anything else is ignored", () => {
    for (const bad of [null, undefined, "", "abc", "template:", "template:../x", "template:A B", "11111111-1111-4111-8111-11111111111", `${ID}/x`]) expect(parseDocParam(bad as any)).toBeNull();
  });
  test("the staff link is an admin address, never a signing link", () => {
    const l = staffLink("https://drivereal.com/", { kind: "sent", id: ID });
    expect(l).toBe(`https://drivereal.com/admin?tab=documents&view=sent&doc=${ID}`);
    expect(l).not.toContain("/sign/");
    expect(staffLink("https://drivereal.com", { kind: "template", id: "payment_plan" })).toBe("https://drivereal.com/admin?tab=documents&view=templates&doc=template%3Apayment_plan");
  });
});

describe("share", () => {
  test("Share is always the staff-only link, never a signing link", () => {
    const sent = { kind: "sent", id: ID } as const;
    for (const st of ["Sent", "Viewed", "Signed", "Voided", "Expired", "Draft", null] as const) expect(shareKind(sent, st)).toBe("staff");
    expect(shareKind({ kind: "template", id: "owner_agreement" }, null)).toBe("staff");
  });
  test("native share is used only when the browser has it", () => {
    expect(canNativeShare({ share: () => {} })).toBe(true);
    expect(canNativeShare({})).toBe(false);
    expect(canNativeShare(null)).toBe(false);
    expect(SHARE_DONE.staff).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [A-Z][a-z]+$/);
  });
});

describe("which PDF shows", () => {
  const base = { status: "Sent" as const, source: "rental", body: "Terms" };
  test("signed and archived shows the signed PDF", () => {
    expect(pdfPlan({ ...base, status: "Signed", archive_status: "archived", document_id: "d1" })).toBe("archived");
  });
  test("signed but not archived falls back to the document as sent, with a note", () => {
    expect(pdfPlan({ ...base, status: "Signed", archive_status: "pending", document_id: null })).toBe("rendered");
    expect(viewerNote("Signed", "rendered", "pending")).toMatch(/still being saved/);
    expect(viewerNote("Signed", "rendered", "failed")).toMatch(/not been saved/);
    expect(viewerNote("Signed", "archived")).toBeNull();
  });
  test("an uploaded PDF shows its original file; text agreements are rendered", () => {
    expect(pdfPlan({ ...base, source: "standalone", source_pdf_path: "standalone-src/a.pdf", body: "x" })).toBe("source_pdf");
    expect(pdfPlan({ ...base, source: "standalone", source_pdf_path: "elsewhere/a.pdf", body: "x" })).toBe("rendered");
    expect(pdfPlan({ ...base, source: "owner" })).toBe("rendered");
    expect(pdfPlan({ status: "Sent", source: "rental", body: "  " })).toBeNull();
  });
  test("voided and expired say so", () => {
    expect(viewerNote("Voided", "rendered")).toMatch(/voided/);
    expect(viewerNote("Expired", "rendered")).toMatch(/Resend/);
    expect(viewerNote("Sent", "rendered")).toBeNull();
  });
});

describe("labels and keys", () => {
  test("header icons are one word, Title Case", () => {
    expect([...VIEWER_ACTIONS]).toEqual(["Download", "Share", "Print", "Close"]);
    for (const a of VIEWER_ACTIONS) expect(a).toMatch(/^[A-Z][a-z]+$/);
  });
  test("Escape closes, nothing else does", () => {
    expect(isCloseKey("Escape")).toBe(true);
    expect(isCloseKey("Enter")).toBe(false);
  });
  test("file names are safe", () => {
    expect(viewerFileName("Vehicle Rental Agreement / Draft", ID)).toBe("REAL-RENTALS-Vehicle-Rental-Agreement-Draft-11111111.pdf");
    expect(viewerFileName("", "x")).toBe("REAL-RENTALS-Document-x.pdf");
  });
  test("every template has wording to view except Uploaded PDF", () => {
    const viewable = DOCUMENT_TEMPLATES.filter((t) => templateViewable(t.id)).map((t) => t.id);
    expect(viewable.length).toBe(DOCUMENT_TEMPLATES.length - 1);
    expect(templateViewable("uploaded_pdf")).toBe(false);
  });
});

// A small stand-in for the database and storage. Every query chain returns the table's rows.
function fakeAdmin(tables: Record<string, any[]>, files: Record<string, Uint8Array> = {}) {
  const builder = (rows: any[]) => {
    const b: any = new Proxy({}, {
      get(_t, prop: string) {
        if (prop === "then") return (res: any) => res({ data: rows, error: null });
        if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve({ data: rows[0] ?? null, error: null });
        return () => b;
      },
    });
    return b;
  };
  return {
    from: (t: string) => ({ select: () => builder(tables[t] ?? []) }),
    storage: { from: (bucket: string) => ({ download: async (path: string) => (files[`${bucket}/${path}`] ? { data: new Blob([files[`${bucket}/${path}`] as BlobPart]), error: null } : { data: null, error: { message: "missing" } }) }) },
  };
}
const pagesOf = async (b64: string) => (await PDFDocument.load(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))).getPageCount();
const BODY = "VEHICLE RENTAL AGREEMENT\nThis agreement is between REAL RENTALS and Pat Example for the 2020 Example Sedan.";
const agRow = (over: Record<string, unknown>) => ({
  id: ID, source: "rental", title: "Vehicle Rental Agreement", status: "sent", signer_name: "Pat Example", signer_email: "pat@example.com", archive_status: null, document_id: null,
  created_at: "2026-12-01T15:00:00Z", sent_at: "2026-12-01T15:00:00Z", token_expires_at: "2099-01-01T00:00:00Z", body: BODY, company_signer_name: "REAL RENTALS", company_signer_title: null, metadata: {}, ...over,
});

describe("sentDocumentView", () => {
  test("a signed row shows the archived signed PDF", async () => {
    const pdf = await PDFDocument.create(); pdf.addPage(); pdf.addPage();
    const bytes = await pdf.save();
    const admin = fakeAdmin(
      { agreements: [agRow({ status: "signed", archive_status: "archived", document_id: "d1", signed_at: "2026-12-02T15:00:00Z" })], documents: [{ storage_bucket: "rental-agreements", storage_path: "completed-v1/x.pdf" }], esign_recipients: [{ name: "Pat Example", email: "pat@example.com" }] },
      { "rental-agreements/completed-v1/x.pdf": bytes },
    );
    const v = await sentDocumentView(admin, ID);
    expect(v).toMatchObject({ kind: "sent", status: "Signed", recipientName: "Pat Example", note: null, share: "staff", type: "Rental Agreement" });
    expect(await pagesOf(v.pdfBase64)).toBe(2);
    expect(v.fileName).toMatch(/^REAL-RENTALS-.*\.pdf$/);
  });
  test("a sent row is rendered as sent and still shares only the staff link", async () => {
    const v = await sentDocumentView(fakeAdmin({ agreements: [agRow({})], esign_recipients: [] }), ID);
    expect(v).toMatchObject({ status: "Sent", share: "staff", note: null });
    expect(await pagesOf(v.pdfBase64)).toBeGreaterThan(0);
  });
  test("a voided row says so and has no signing link", async () => {
    const v = await sentDocumentView(fakeAdmin({ agreements: [agRow({ status: "voided" })], esign_recipients: [] }), ID);
    expect(v).toMatchObject({ status: "Voided", share: "staff" });
    expect(v.note).toMatch(/voided/);
    expect(await pagesOf(v.pdfBase64)).toBeGreaterThan(0);
  });
  test("an uploaded PDF shows its original, even after it is voided", async () => {
    const pdf = await PDFDocument.create(); pdf.addPage(); pdf.addPage(); pdf.addPage();
    const row = agRow({ source: "standalone", status: "voided", title: "Insurance Cancellation Request", metadata: { source_pdf: { path: "standalone-src/a.pdf" } }, body: "x" });
    const v = await sentDocumentView(fakeAdmin({ agreements: [row], esign_recipients: [] }, { "rental-agreements/standalone-src/a.pdf": await pdf.save() }), ID);
    expect(v.type).toBe("Uploaded PDF");
    expect(await pagesOf(v.pdfBase64)).toBe(3);
  });
  test("a missing document is refused", async () => {
    await expect(sentDocumentView(fakeAdmin({ agreements: [] }), ID)).rejects.toThrow("Document not found");
  });
});

describe("templateView", () => {
  for (const t of DOCUMENT_TEMPLATES.filter((x) => templateViewable(x.id))) {
    test(`${t.label} opens blank, read-only, with no real renter data`, async () => {
      const v = await templateView(fakeAdmin({ app_settings: [], agreement_templates: [] }), t.id);
      expect(v).toMatchObject({ kind: "template", id: t.id, status: null, recipientName: null, share: "staff" });
      expect(await pagesOf(v.pdfBase64)).toBeGreaterThan(0);
      expect(v.fileName).toMatch(/Template/);
    });
  }
  test("the Florida addendum says it is not approved for renters", async () => {
    const v = await templateView(fakeAdmin({ app_settings: [] }), "florida_addendum");
    expect(v.note).toMatch(/Not approved for renters/);
  });
  test("Uploaded PDF has nothing to view", async () => {
    await expect(templateView(fakeAdmin({}), "uploaded_pdf")).rejects.toThrow();
  });
});

describe("read only wiring", () => {
  const viewer = read("components/admin/SentDocumentViewer.tsx");
  const server = read("lib/document-view.server.ts") + read("lib/document-view.functions.ts");
  test("the viewer and its server code never send, email, text, void or write", () => {
    for (const bad of [/sendEmail|sendSms|emailSentDocumentLink|resendSentDocument|voidSentDocument|emailFn|resendFn|voidFn/, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.upload\(|createSignedUrl/]) {
      expect(viewer).not.toMatch(bad);
      expect(server).not.toMatch(bad);
    }
  });
  test("Share copies the staff link or opens the share sheet, and never asks for a signing link", () => {
    expect(viewer).not.toContain("getDocumentLink");
    expect(viewer).not.toContain("/sign/");
    expect(viewer).toContain("staffLink(window.location.origin, source)");
    expect(viewer).toContain("navigator.share");
    expect(viewer).toContain("navigator.clipboard.writeText");
    expect(viewer).not.toMatch(/mailto:|sms:|fetch\(/);
  });
  test("the header has Download, Share, Print and Close with tooltips, and Esc closes", () => {
    for (const label of ["Download", "Share", "Print", "Close"]) expect(viewer).toContain(`label="${label}"`);
    expect(viewer).toContain("TooltipContent");
    expect(viewer).toContain("isCloseKey");
    expect(viewer).toContain('role="dialog"');
  });
  test("viewer functions need a Manager, same as Download", () => {
    expect(read("lib/document-view.functions.ts").match(/await requireManager\(/g)?.length).toBe(2);
  });
  test("Sent rows open on a click anywhere except their buttons; every action is still there", () => {
    const composers = read("components/admin/DocumentsComposers.tsx");
    expect(composers).toContain("rowOpenProps(() => onView(r))");
    for (const action of ["Copy Link", "Email Link", "Resend", "Void", "Download", "Retry PDF"]) expect(composers).toContain(`>${action}</button>`);
  });
  test("template cards open on a click and have a View button beside the main button", () => {
    const panel = read("components/admin/DocumentsPanel.tsx");
    expect(panel).toContain("rowOpenProps(openView)");
    expect(panel).toMatch(/>\{t\.action\}<\/button>\s*\{viewable && <button[^>]*>View<\/button>\}/);
  });
  test("no em dashes and no native selects in the new files", () => {
    for (const f of ["components/admin/SentDocumentViewer.tsx", "lib/document-viewer.ts", "lib/document-view.server.ts", "lib/document-view.functions.ts"]) {
      const src = read(f);
      expect(src).not.toContain("\u2014");
      expect(src).not.toMatch(/<select|<option|<datalist/);
    }
  });
});
