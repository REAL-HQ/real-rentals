// Admin Documents (Dolmar t957u): templates, recipient rules, the one Sent
// list, row actions, and that existing send paths are reused, not copied.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DOCUMENT_TEMPLATES,
  documentStatusLabel,
  documentTypeLabel,
  parseDocumentsView,
  recipientProblems,
  sentActions,
} from "../src/lib/document-templates";
import { fmtTimeEt } from "../src/lib/date-format";
import { toSentRow } from "../src/lib/sent-documents.server";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const FUTURE = "2026-12-30T00:00:00Z";
const PAST = "2026-11-01T00:00:00Z";

describe("recipient step", () => {
  test("name and email required, phone optional, link optional", () => {
    expect(recipientProblems({ name: "Pat Example", email: "pat@example.com" })).toEqual([]);
    expect(recipientProblems({ name: "Pat Example", email: "pat@example.com", phone: "", link: { kind: "none", id: null } })).toEqual([]);
    expect(recipientProblems({ name: "P", email: "nope" })).toEqual(["Enter the recipient name", "Enter a valid recipient email"]);
    expect(recipientProblems({ name: "Pat Example", email: "pat@example.com", link: { kind: "owner", id: null } })).toEqual(["Pick the owner record or choose No Record"]);
    expect(recipientProblems({ name: "Pat Example", email: "pat@example.com", link: { kind: "driver", id: "11111111-1111-4111-8111-111111111111" } })).toEqual([]);
  });
});

describe("sent list", () => {
  test("type comes from the stored row", () => {
    expect(documentTypeLabel({ source: "owner" })).toBe("Owner Agreement");
    expect(documentTypeLabel({ source: "standalone" })).toBe("Uploaded PDF");
    expect(documentTypeLabel({ source: "rental", metadata: { amendment: { kind: "vehicle_swap" } } })).toBe("Swap Addendum");
    expect(documentTypeLabel({ source: "rental", metadata: { amendment: { kind: "rate" } } })).toBe("Updated Agreement");
    expect(documentTypeLabel({ source: "rental", metadata: {} })).toBe("Rental Agreement");
  });
  test("status is Sent, Viewed, Signed, Voided (and Expired past the link date)", () => {
    expect(documentStatusLabel({ status: "sent", token_expires_at: FUTURE }, NOW)).toBe("Sent");
    expect(documentStatusLabel({ status: "viewed", token_expires_at: FUTURE }, NOW)).toBe("Viewed");
    expect(documentStatusLabel({ status: "signed", token_expires_at: PAST }, NOW)).toBe("Signed");
    expect(documentStatusLabel({ status: "voided" }, NOW)).toBe("Voided");
    expect(documentStatusLabel({ status: "sent", token_expires_at: PAST }, NOW)).toBe("Expired");
  });
  test("row actions follow the status; swaps are voided from the rental", () => {
    const open = sentActions({ source: "standalone", status: "viewed", token_expires_at: FUTURE }, NOW);
    expect(open).toMatchObject({ copyLink: true, emailLink: true, resend: true, void: true, download: false });
    const expired = sentActions({ source: "rental", status: "sent", token_expires_at: PAST }, NOW);
    expect(expired).toMatchObject({ copyLink: false, emailLink: false, resend: true, void: true });
    const signed = sentActions({ source: "owner", status: "signed", archive_status: "archived" }, NOW);
    expect(signed).toMatchObject({ copyLink: false, resend: false, void: false, download: true, retryPdf: false });
    expect(sentActions({ source: "owner", status: "signed", archive_status: "failed" }, NOW).retryPdf).toBe(true);
    const swap = sentActions({ source: "rental", metadata: { amendment: { kind: "vehicle_swap" } }, status: "sent", token_expires_at: FUTURE }, NOW);
    expect(swap.void).toBe(false);
    expect(swap.note).toBe("Cancel the swap on the rental to void it");
    expect(sentActions({ source: "rental", status: "voided" }, NOW)).toMatchObject({ copyLink: false, resend: false, void: false, download: false });
  });
  test("a row maps recipient, type and owner fee", () => {
    const r = toSentRow({ id: "a", source: "owner", title: "Vehicle Management Agreement", status: "sent", token_expires_at: FUTURE, owner_number: "RRO-20261202-ABCDEF", owner_fee: "40", owner_name: "Sample Owner LLC", signer_email: "o@example.com", sent_at: "2026-12-02T10:00:00Z" }, undefined, NOW);
    expect(r).toMatchObject({ type: "Owner Agreement", number: "RRO-20261202-ABCDEF", feePct: 40, recipientName: "Sample Owner LLC", recipientEmail: "o@example.com", status: "Sent" });
    const s = toSentRow({ id: "b", source: "rental", has_amendment: { kind: "vehicle_swap" }, amendment_kind: "vehicle_swap", status: "viewed", token_expires_at: FUTURE, driver_name: "Ada" }, { name: "Ada Lovelace", email: "ada@example.com" }, NOW);
    expect(s).toMatchObject({ type: "Swap Addendum", recipientName: "Ada Lovelace", feePct: null, status: "Viewed" });
  });
});

describe("wiring", () => {
  const ui = readFileSync("src/components/admin/DocumentsComposers.tsx", "utf8");
  const panel = readFileSync("src/components/admin/DocumentsPanel.tsx", "utf8");
  const server = readFileSync("src/lib/sent-documents.server.ts", "utf8");
  const standalone = readFileSync("src/lib/standalone-doc.server.ts", "utf8");
  const resend = readFileSync("src/lib/agreement-resend.server.ts", "utf8");
  test("rental, swap and Florida addendum reuse the existing dialogs", () => {
    expect(ui).toContain("<PrepareAgreementDialog applicationId={picked.applicationId}");
    expect(ui).toContain("<SwapVehiclePanel rentalId={picked.id}");
    expect(ui).toContain("<FloridaAddendumPanel applicationId={picked.applicationId}");
    expect(panel).toContain("<SentDocuments reloadKey={reloadKey} type={sentType} previewRows={preview?.rows}");
    expect(DOCUMENT_TEMPLATES.length).toBe(14); // 5 existing + 9 templates written in the site (t959u, Loan Agreement t1090u)
    expect(ui).toContain('activeOnly={template.id === "swap_addendum"}');
    expect(server).toContain('if (opts.activeOnly) query = query.eq("status", "active");');
  });
  test("no native selects and no em dashes in the Documents UI", () => {
    for (const src of [ui, panel]) {
      expect(src).not.toMatch(/<select\b/);
      expect(src).not.toContain("\u2014");
    }
  });
  test("uploaded PDF to anyone: email only on staff tick, never a text, only the named recipient", () => {
    const fn = standalone.slice(standalone.indexOf("export async function createStandaloneForRecipient"));
    expect(fn).toContain("if (args.emailNow) {");
    expect(fn).toContain("applicationId: null, actor: args.actor, allowSms: false");
    expect(fn).not.toMatch(/sendSms/);
    expect(fn).toContain('source: "standalone"');
  });
  test("Resend replaces the link; existing resend callers are unchanged", () => {
    expect(resend).toContain("if (!args.forceNewLink && tokenReusable(signer, now) && signer.linkToken) {");
    expect(server).toContain("forceNewLink, ...(deliverSigning ? { deliverSigning } : {})");
    expect(server).toContain('channels: "email"');
    expect(server).not.toMatch(/email_and_sms/);
    const callers = readFileSync("src/lib/agreements.functions.ts", "utf8");
    expect(callers).not.toContain("forceNewLink");
  });
  test("Sent is the default tab; Templates is the other; the choice is ?view=", () => {
    expect(parseDocumentsView(undefined)).toBe("sent");
    expect(parseDocumentsView("")).toBe("sent");
    expect(parseDocumentsView("sent")).toBe("sent");
    expect(parseDocumentsView("list")).toBe("sent");
    expect(parseDocumentsView("templates")).toBe("templates");
    expect(panel.indexOf(">Sent</TabsTrigger>")).toBeLessThan(panel.indexOf(">Templates</TabsTrigger>"));
    expect(panel).toContain('data-testid="documents-view-tabs"');
    expect(panel).toContain('view: "templates"');
    expect(panel).toContain('view === "sent"');
    const admin = readFileSync("src/routes/admin.tsx", "utf8");
    expect(admin).toMatch(/view: \["vehicles", "bookings", "accounting", "documents"[^\]]*\]/);
    expect(admin).toContain('id="documents-header-actions"');
    expect(admin).toContain("description={workspace.description ? (workspace.description) : undefined}");
  });
  test("All Types sits on the title row and only on Sent; sent time is a muted ET line", () => {
    expect(panel).toContain(">All Types</SelectItem>");
    expect(panel).toContain('data-testid="documents-sent-type"');
    expect(panel).toContain('view === "sent" &&');
    expect(ui).not.toContain(">All Types</SelectItem>");
    expect(ui).toContain('whitespace-nowrap text-[11px] text-muted-foreground">{fmtTimeEt(r.sentAt)}</div>');
    expect(ui).toContain('<td className="p-3">{fmtDay(r.signedAt)}</td>');
    expect(fmtTimeEt("2026-12-02T19:35:00Z")).toBe("2:35 PM ET");
    expect(fmtTimeEt("2026-07-02T18:35:00Z")).toBe("2:35 PM ET");
    expect(fmtTimeEt("2026-12-02T14:05:00Z")).toBe("9:05 AM ET");
    expect(fmtTimeEt(null)).toBe("");
    expect(fmtTimeEt("2026-12-02")).toBe("");
  });
  test("void goes through the engine; swap addendum is refused", () => {
    expect(server).toContain("voidDocument(admin, id, actor)");
    expect(server).toContain('throw new Error("Cancel the swap on the rental to void a swap addendum")');
  });
});
