// Owner Agreement eSign (Dolmar t956u/t957u): fill rules, template body,
// engine wiring, and a byte-for-byte guard that rental PDFs did not change.
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  OWNER_TERM_DEFAULTS,
  OWNER_TERM_FIELDS,
  OwnerAgreementFormSchema,
  numberWords,
  ordinal,
  ownerDateLabel,
  ownerFormProblems,
  ownerSharePct,
  renderOwnerAgreement,
  signedOwnerSplit,
  defaultOwnerTerms,
  type OwnerAgreementForm,
} from "../src/lib/owner-agreement";
import { OWNER_AGREEMENT_V1_SOURCE } from "../src/lib/owner-agreement-v1";
import { parseLayout } from "../src/lib/agreement-layout";
import { renderCompletedPdf, renderPreviewPdf, sha256Hex } from "../src/lib/esign-pdf.server";
import { V114_SOURCE } from "../src/lib/agreement-v114";
import { SigningPanel } from "../src/components/esign/SigningPanel";
import { DOCUMENT_TEMPLATES } from "../src/lib/document-templates";

const form = (over: Partial<OwnerAgreementForm> = {}): OwnerAgreementForm => ({
  partnerId: "11111111-1111-4111-8111-111111111111",
  ownerName: "Sample Owner LLC",
  ownerTitle: "Manager",
  address: "100 Main St, Tampa, FL 33602",
  email: "owner@example.com",
  phone: "(555) 010-0000",
  effectiveDate: "2026-12-24",
  vehicles: [{ vehicleId: null, yearMakeModel: "2021 Toyota Camry SE", color: "White", vin: "4T1G11AK5MU000001", plate: "ABC1234 / FL" }],
  terms: defaultOwnerTerms(),
  ...over,
});

describe("owner agreement fill rules", () => {
  test("defaults are the template values", () => {
    expect(OWNER_TERM_DEFAULTS).toEqual({ feePct: 50, gpsInstall: 150, gpsRemoval: 150, repairThreshold: 750, repairApprovalDays: 2, minTermDays: 90, noticeDays: 30, payoutDay: 15 });
    expect(OWNER_TERM_FIELDS.map((f) => f.label)).toEqual(["Management Fee", "GPS Install", "GPS Removal", "Repair Approval", "Approval Days", "Minimum Term", "Notice Days", "Payout Day"]);
    for (const f of OWNER_TERM_FIELDS) expect(f.label.split(" ").length).toBeLessThanOrEqual(2);
  });

  test("default body reproduces the template wording", () => {
    const { body } = renderOwnerAgreement(form());
    expect(body).toContain("equal to fifty percent (50%) of Net Revenue");
    expect(body).toContain("which equals 50% of Net Revenue");
    expect(body).toContain("GPS tracker installation, a flat $150, and, at the end of the Term, GPS tracker removal, a flat $150;");
    expect(body).toContain("expected to cost more than $750,");
    expect(body).toContain("does not respond within two (2) business days");
    expect(body).toContain("for at least ninety (90) days from its first rental");
    expect(body).toContain("at least thirty (30) days' written notice");
    expect(body).toContain("on or before the 15th day of the following month");
    expect(body).toContain("is made on Dec 24, 2026 (the \"Effective Date\")");
    expect(body).toContain("Sample Owner LLC, an individual or entity, with an address at 100 Main St, Tampa, FL 33602");
    expect(body).toContain("| VIN (17 characters) | 4T1G11AK5MU000001");
    expect(body).toContain("Independent Contractor; Not a Partnership");
    expect(body).not.toMatch(/\{\{(?!agreement_number)/);
    expect(body).not.toContain("____");
    expect(body).not.toMatch(/\u2014/);
    expect(body).not.toMatch(/\bPartner\b(?!ship)/);
    expect(body).not.toMatch(/\bJV\b/);
  });

  test("a special deal changes the fee everywhere and owner share is 100 minus fee", () => {
    const { body, merge } = renderOwnerAgreement(form({ terms: { ...defaultOwnerTerms(), feePct: 40, gpsInstall: 99, repairThreshold: 1000, minTermDays: 60, noticeDays: 14, payoutDay: 10, repairApprovalDays: 3 } }));
    expect(merge.owner_pct).toBe("60");
    expect(body).toContain("equal to forty percent (40%) of Net Revenue");
    expect(body).toContain("| Management fee | 40% of Net Revenue");
    expect(body).toContain("which equals 60% of Net Revenue");
    expect(body).toContain("a flat $99,");
    expect(body).toContain("more than $1,000,");
    expect(body).toContain("within three (3) business days");
    expect(body).toContain("sixty (60) days from its first rental");
    expect(body).toContain("fourteen (14) days' written notice");
    expect(body).toContain("10th day of the following month");
    expect(ownerSharePct(42.5)).toBe(57.5);
  });

  test("layout has one signature block and parses", () => {
    const blocks = parseLayout(OWNER_AGREEMENT_V1_SOURCE);
    expect(blocks.filter((b) => b.k === "sig").length).toBe(1);
    expect(OWNER_AGREEMENT_V1_SOURCE.startsWith("%%LAYOUT 1%%")).toBe(true);
  });

  test("validation blocks bad input", () => {
    expect(ownerFormProblems(form())).toEqual([]);
    expect(ownerFormProblems(form({ terms: { ...defaultOwnerTerms(), feePct: 100 } }))).toContain("Management fee must be under 100%");
    expect(ownerFormProblems(form({ vehicles: [] }))).toContain("Add at least one vehicle");
    expect(ownerFormProblems({ ...form(), vehicles: [{ yearMakeModel: "Car", vin: "SHORT" }] })).toContain("Enter the 17 character VIN");
    expect(OwnerAgreementFormSchema.safeParse(form({ email: "nope" })).success).toBe(false);
  });

  test("helpers", () => {
    expect(numberWords(90)).toBe("ninety");
    expect(numberWords(21)).toBe("twenty-one");
    expect(ordinal(1)).toBe("1st");
    expect(ordinal(22)).toBe("22nd");
    expect(ordinal(13)).toBe("13th");
    expect(ownerDateLabel("2026-12-24")).toBe("Dec 24, 2026");
    expect(signedOwnerSplit({ owner_agreement: { terms: { feePct: 35 } } })).toBe(65);
    expect(signedOwnerSplit({})).toBeNull();
  });
});

describe("engine wiring (one signing path)", () => {
  const engine = readFileSync("src/lib/esign.server.ts", "utf8");
  const server = readFileSync("src/lib/owner-agreement.server.ts", "utf8");
  test("owner agreements use completeSigning and the signed hook", () => {
    expect(engine).toContain('if (ag.source === "owner")');
    expect(engine).toContain("onOwnerAgreementSigned");
    expect(server).toContain("completeSigning");
    expect(server).not.toMatch(/rpc\("esign_claim"/);
    expect(server).toContain('action: "partner.split.set_from_agreement"');
  });
  test("sending never emails or texts", () => {
    const issue = server.slice(server.indexOf("export async function issueOwnerAgreement"), server.indexOf("export async function ownerSigningLink"));
    expect(issue).not.toMatch(/sendEmail|sendSms|deliverSigningLink/);
  });
  test("migration is additive and in the PR", () => {
    const sql = readFileSync("supabase/migrations/20261202040000_owner_agreements_esign.sql", "utf8");
    expect(sql).toContain("'owner'::text");
    expect(sql).toContain("add column if not exists partner_id uuid references public.partners(id) on delete restrict");
  });
  test("Documents lists every template, Owner Agreement first", () => {
    expect(DOCUMENT_TEMPLATES.map((t) => t.id)).toEqual(["owner_agreement", "rental_agreement", "swap_addendum", "florida_addendum", "pickup_date_change", "return_agreement", "damage_acknowledgment", "payment_plan", "additional_driver", "toll_fee_authorization", "vehicle_intake", "owner_termination", "loan_agreement", "uploaded_pdf"]);
    expect(DOCUMENT_TEMPLATES.find((t) => t.id === "rental_agreement")?.requires).toBe("driver");
    expect(DOCUMENT_TEMPLATES.find((t) => t.id === "swap_addendum")?.requires).toBe("rental");
    expect(DOCUMENT_TEMPLATES.find((t) => t.id === "uploaded_pdf")?.links).toEqual(["none", "driver", "owner", "rental"]);
    for (const t of DOCUMENT_TEMPLATES) expect(t.label.split(" ").length).toBeLessThanOrEqual(2);
  });
  test("owner agreement can go to a potential owner with no owner record", () => {
    expect(ownerFormProblems(form({ partnerId: "" as any }))).toEqual([]);
    expect(OwnerAgreementFormSchema.parse(form({ partnerId: "" as any })).partnerId).toBeNull();
    expect(server).toContain('action: "partner.split.not_linked"');
    const sql = readFileSync("supabase/migrations/20261202040000_owner_agreements_esign.sql", "utf8");
    expect(sql).not.toMatch(/add constraint agreements_owner_partner_chk/);
  });
  test("/sign never opens or signs an owner agreement", () => {
    const fns = readFileSync("src/lib/agreements.functions.ts", "utf8");
    expect(fns).toContain('if ((ag as { source?: string }).source === "owner") return null;');
    expect(fns).toContain('if (!ag || (ag as { source?: string }).source === "owner") throw new Error("This signing link is no longer valid");');
  });
});

describe("rental output unchanged (byte for byte vs 0c66d048)", () => {
  const body = V114_SOURCE.replace(/\{\{[a-z_]+\}\}/g, "X").replace(/\[\[[a-z_]+\]\]/g, "Y");
  const adoption = { signature: { method: "typed", text: "Ada Lovelace", style: "script1" }, initials: { method: "typed", text: "AL", style: "script1" }, acks: Array((body.match(/^\|i /gm) ?? []).length).fill(true) } as any;
  const base = { id: "00000000-0000-4000-8000-000000000001", title: "Vehicle Rental Agreement", bodySha256: "a".repeat(64), signerName: "Ada Lovelace", signerEmail: "ada@example.com", signedAt: "2026-12-01T12:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z", sentAt: "2026-12-01T10:00:00.000Z", viewedAt: "2026-12-01T11:00:00.000Z", ip: "203.0.113.5", userAgent: "UA", companySignerName: "REAL RENTALS", companySignerTitle: null };
  const expected: Record<string, string> = {
    structured_portal: "bca6c5d8b16ef29b23913c10f6605ab905c8dbed558b079992cfe72cc00154f1",
    structured_adopt_portal: "b56171276572763f02a8d7d0132bc9bc351a2ac80c659e52a12ce0c721799196",
    plain_portal: "3af1e1d79966381e7c2646815327bfa800d9db7d092a86e279e9ebb007126dda",
    structured_email_link: "1a279fa73aa8180f2386fbb9530c21f51dc81f8e5b5140c95db800e794bb6a52",
    structured_adopt_email_link: "aae89a594c7e9180173e7d1ad16702ad262197471adf98bf06f4491aca99ac1c",
    plain_email_link: "e87002196415647b784545f863081c6ce5da593fb3954aebe26cd96b7f5cd391",
    preview: "c57f5302ca9c94c4a42f7285f93f054d7d1da36f89b3bec2b311eb46740b1d88",
  };
  test("signed and preview PDFs match the base hashes", async () => {
    for (const auth of ["portal", "email_link"]) {
      expect(await sha256Hex(await renderCompletedPdf({ ...base, body, authMethod: auth, adoption: null }))).toBe(expected[`structured_${auth}`]);
      expect(await sha256Hex(await renderCompletedPdf({ ...base, body, authMethod: auth, adoption, adoptionSha256: "b".repeat(64) }))).toBe(expected[`structured_adopt_${auth}`]);
      expect(await sha256Hex(await renderCompletedPdf({ ...base, body: "Plain agreement text", authMethod: auth, adoption: null }))).toBe(expected[`plain_${auth}`]);
    }
    expect(await sha256Hex(await renderPreviewPdf({ title: "Vehicle Rental Agreement", body, fingerprint: "c".repeat(64), templateLabel: "v1.14", companySignerName: "REAL RENTALS", companySignerTitle: null, generatedAt: "2026-12-01T12:00:00.000Z" }))).toBe(expected.preview);
  });
  test("owner PDF renders with the Owner block and differs from a renter render", async () => {
    const { body: ob } = renderOwnerAgreement(form());
    const filled = ob.replace("{{agreement_number}}", "RRO-20261224-ABCDEF");
    const asRenter = await renderCompletedPdf({ ...base, body: filled, authMethod: "portal", adoption: null, companySignerName: "Keisha Cross", companySignerTitle: "Authorized Representative" });
    const asOwner = await renderCompletedPdf({ ...base, body: filled, authMethod: "portal", adoption: null, companySignerName: "Keisha Cross", companySignerTitle: "Authorized Representative", signerRole: "Owner" });
    expect(asOwner.length).toBeGreaterThan(10000);
    expect(await sha256Hex(asOwner)).not.toBe(await sha256Hex(asRenter));
  });
  test("signing panel default wording is the rental wording", () => {
    const rental = renderToStaticMarkup(createElement(SigningPanel, { body: "Agreement body", defaultName: "Ada", busy: false, onSubmit: () => {} }));
    expect(rental).toContain("I have read and agree to this rental agreement.");
    const owner = renderToStaticMarkup(createElement(SigningPanel, { body: OWNER_AGREEMENT_V1_SOURCE, defaultName: "Ada", busy: false, onSubmit: () => {}, agreementNoun: "owner agreement" }));
    expect(owner).toContain("I have read and agree to this owner agreement.");
    expect(owner).not.toContain("Renter Acknowledgment");
  });
});
