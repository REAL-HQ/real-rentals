// Admin Documents templates (Dolmar t959u): fields, rules, wording, the PDF
// signer boxes, the Sent list types, default amounts from their sources, and
// that the one standalone engine is reused.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import {
  TEMPLATE_DOCS,
  TEMPLATE_DOC_IDS,
  TEMPLATE_DEFAULT_AMOUNTS,
  TEMPLATE_DOC_VERSION,
  earliestOwnerEnd,
  initialValues,
  paymentSchedule,
  renderTemplateBody,
  signerProblems,
  templateProblems,
  type TemplateDocId,
  type TemplateValues,
} from "../src/lib/template-docs";
import { prepareTemplate, renderTemplatePdf } from "../src/lib/template-docs.server";
import { DOCUMENT_TEMPLATES, SENT_TYPES, documentTypeLabel, sentActions } from "../src/lib/document-templates";
import { toSentRow } from "../src/lib/sent-documents.server";
import { standaloneOwnerFields } from "../src/lib/standalone-doc.server";
import { validateFields } from "../src/lib/standalone-doc";
import { RESERVATION_FEE_DEFAULT_AMOUNT } from "../src/lib/reservation-fee";
import { DEFAULT_RESERVATION_FEE } from "../src/lib/agreement-prep";
import { ADDITIONAL_DRIVER_WEEKLY_CENTS } from "../src/lib/additional-driver-copy";
import { V120_TERM_DEFAULTS } from "../src/lib/agreement-v120";
import { OWNER_TERM_DEFAULTS } from "../src/lib/owner-agreement";

const SAMPLES: Record<TemplateDocId, TemplateValues> = {
  pickup_date_change: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", originalDate: "2026-12-10", newDate: "2026-12-14", newTime: "10:00 AM", reason: "Work schedule", changeFee: "0", reservationFee: "50" },
  return_agreement: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", plate: "ABC1234", returnDate: "2026-12-24", returnTime: "2:30 PM", mileageOut: "41000", mileageIn: "43250", fuelOut: "Full", fuelIn: "1/2", condition: "Clean, no new damage", charges: "Refuel | 45.50\nCleaning | 75", securityDeposit: "0", depositHandling: "None Held", balancePayment: "Card On File" },
  damage_acknowledgment: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", plate: "ABC1234", dateFound: "2026-12-02", description: "Dent, rear bumper", photos: "6 photos at return, on file", estimate: "850", amountOwed: "500", paymentMethod: "Payment Plan", comments: "" },
  payment_plan: { renterName: "Pat Example", balance: "1000", reason: "Past-due rent", downPayment: "100", installment: "100", frequency: "Weekly", startDate: "2026-12-08", payments: "9", autopay: "Card On File", graceDays: "3" },
  additional_driver: { signerRole: "Additional Driver", primaryRenter: "Pat Example", driverName: "Sam Second", licenseNumber: "S123-456-78-901-0", licenseState: "FL", dob: "1995-04-02", vehicle: "2021 Toyota Camry", effectiveDate: "2026-12-05", weeklyFee: "100" },
  toll_fee_authorization: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", plate: "ABC1234", startDate: "2026-12-05", cardLast4: "4242", citationFee: "25", tollFee: "0" },
  vehicle_intake: { ownerName: "Olivia Owner", intakeDate: "2026-12-03", year: "2022", make: "Honda", model: "Accord", trim: "EX", color: "Gray", vin: "1HGCV1F30NA000001", plate: "XYZ987", plateState: "FL", mileage: "18000", condition: "Good", keys: "2", existingDamage: "Small scratch, front bumper", photos: "24 photos, on file", items: "Registration", lienholder: "None" },
  owner_termination: { ownerName: "Olivia Owner", noticeFrom: "Owner", agreementDate: "2026-08-01", vehicles: "2022 Honda Accord, VIN 1HGCV1F30NA000001, Plate XYZ987", firstRental: "2026-08-10", minTermDays: "90", noticeDays: "30", noticeDate: "2026-12-02", endDate: "2027-01-01", pickup: "Real Rentals' location", returnNotes: "" },
};
const signerOf = (id: TemplateDocId) => (id === "additional_driver" ? "Sam Second" : id === "vehicle_intake" || id === "owner_termination" ? "Olivia Owner" : "Pat Example");

describe("registry", () => {
  test("all eight templates are in Documents with Title Case labels and version 1.0", () => {
    expect(TEMPLATE_DOC_IDS.length).toBe(8);
    expect(TEMPLATE_DOC_VERSION).toBe("1.0");
    const ids = DOCUMENT_TEMPLATES.map((t) => t.id);
    for (const id of TEMPLATE_DOC_IDS) expect(ids).toContain(id);
    for (const keep of ["owner_agreement", "rental_agreement", "swap_addendum", "florida_addendum", "uploaded_pdf"]) expect(ids).toContain(keep);
    for (const t of TEMPLATE_DOCS) {
      expect(SENT_TYPES as readonly string[]).toContain(t.title);
      for (const f of t.fields) {
        expect(f.label.split(" ").filter((w) => w !== "And" && w !== "Of").length).toBeLessThanOrEqual(2);
        for (const w of f.label.split(" ")) expect(w[0]).toBe(w[0].toUpperCase());
      }
    }
  });
  test("owner templates link to owners, renter templates to rentals or drivers", () => {
    for (const t of TEMPLATE_DOCS) {
      if (t.audience === "owner") expect(t.links).toEqual(["owner", "none"]);
      else expect(t.links).not.toContain("owner");
    }
  });
});

describe("default amounts come from their sources", () => {
  test("Reservation Fee, Citation Fee, Additional Driver weekly fee, Toll Fee, owner terms", () => {
    expect(Number(TEMPLATE_DEFAULT_AMOUNTS.reservationFee)).toBe(RESERVATION_FEE_DEFAULT_AMOUNT);
    expect(Number(TEMPLATE_DEFAULT_AMOUNTS.reservationFee)).toBe(DEFAULT_RESERVATION_FEE);
    expect(`$${TEMPLATE_DEFAULT_AMOUNTS.citationFee}`).toBe(V120_TERM_DEFAULTS.fee_citation_admin);
    expect(Number(TEMPLATE_DEFAULT_AMOUNTS.additionalDriverWeekly) * 100).toBe(ADDITIONAL_DRIVER_WEEKLY_CENTS);
    expect(V120_TERM_DEFAULTS.fee_additional_driver).toContain(`$${TEMPLATE_DEFAULT_AMOUNTS.additionalDriverWeekly} per week`);
    const v = initialValues(TEMPLATE_DOCS.find((t) => t.id === "owner_termination")!);
    expect(v.minTermDays).toBe(String(OWNER_TERM_DEFAULTS.minTermDays));
    expect(v.noticeDays).toBe(String(OWNER_TERM_DEFAULTS.noticeDays));
  });
  test("amounts with no source start blank and are required", () => {
    const f = (id: string, key: string) => TEMPLATE_DOCS.find((t) => t.id === id)!.fields.find((x) => x.key === key)!;
    for (const [id, key] of [["pickup_date_change", "changeFee"], ["payment_plan", "graceDays"], ["vehicle_intake", "keys"]]) {
      expect(f(id, key).default).toBeUndefined();
      expect(f(id, key).required).toBe(true);
    }
  });
});

describe("rules", () => {
  test("every sample is valid", () => {
    for (const id of TEMPLATE_DOC_IDS) {
      expect(templateProblems(id, SAMPLES[id])).toEqual([]);
      expect(signerProblems(id, SAMPLES[id], signerOf(id))).toEqual([]);
    }
  });
  test("required fields and formats", () => {
    expect(templateProblems("pickup_date_change", { ...SAMPLES.pickup_date_change, newDate: "" })).toContain("Enter New Pickup");
    expect(templateProblems("pickup_date_change", { ...SAMPLES.pickup_date_change, newDate: "2026-12-10" })).toContain("New Pickup must differ from Original Pickup");
    expect(templateProblems("return_agreement", { ...SAMPLES.return_agreement, mileageIn: "40000" })).toContain("Mileage In can't be less than Mileage Out");
    expect(templateProblems("return_agreement", { ...SAMPLES.return_agreement, charges: "Cleaning seventy" })[0]).toContain("description and an amount");
    expect(templateProblems("vehicle_intake", { ...SAMPLES.vehicle_intake, vin: "SHORT" })).toContain("VIN must be 17 letters and numbers");
    expect(templateProblems("toll_fee_authorization", { ...SAMPLES.toll_fee_authorization, cardLast4: "42" })).toContain("Card Ending must be 4 digits");
  });
  test("payment plan must add up", () => {
    expect(paymentSchedule(SAMPLES.payment_plan).map((r) => r.amount)).toEqual([100, 100, 100, 100, 100, 100, 100, 100, 100]);
    expect(paymentSchedule({ ...SAMPLES.payment_plan, payments: "4", installment: "250", downPayment: "50" }).map((r) => r.amount)).toEqual([250, 250, 250, 200]);
    expect(templateProblems("payment_plan", { ...SAMPLES.payment_plan, payments: "5" })[0]).toContain("don't cover");
    expect(templateProblems("payment_plan", { ...SAMPLES.payment_plan, payments: "12" })[0]).toContain("Fewer payments");
    expect(paymentSchedule({ ...SAMPLES.payment_plan, frequency: "Monthly", startDate: "2027-01-31", payments: "9" })[1].date).toBe("2027-02-28");
  });
  test("owner termination respects notice and the Minimum Term", () => {
    expect(earliestOwnerEnd(SAMPLES.owner_termination)).toEqual({ date: "2027-01-01", why: "the notice period" });
    expect(templateProblems("owner_termination", { ...SAMPLES.owner_termination, endDate: "2026-12-20" })[0]).toContain("Jan 1, 2027");
    const early = { ...SAMPLES.owner_termination, firstRental: "2026-11-20", endDate: "2027-01-05" };
    expect(earliestOwnerEnd(early)).toEqual({ date: "2027-02-18", why: "the Minimum Term" });
    expect(templateProblems("owner_termination", early)[0]).toContain("Feb 18, 2027");
  });
  test("the recipient is the signer", () => {
    expect(signerProblems("additional_driver", SAMPLES.additional_driver, "Pat Example")[0]).toContain("Driver Name");
    expect(signerProblems("additional_driver", { ...SAMPLES.additional_driver, signerRole: "Primary Renter" }, "Pat Example")).toEqual([]);
  });
});

describe("wording", () => {
  const bodies = TEMPLATE_DOC_IDS.map((id) => [id, renderTemplateBody(id, SAMPLES[id])] as const);
  test("copy rules hold in every body", () => {
    for (const [id, b] of bodies) {
      expect(b.startsWith("%%LAYOUT 1%%")).toBe(true);
      expect(b).toContain(`Version ${TEMPLATE_DOC_VERSION}`);
      expect(b, id).not.toMatch(/[\u2014\u2013]/);
      expect(b.replace(/Security Deposit/g, ""), id).not.toMatch(/deposit/i);
      expect(b, id).not.toMatch(/\bpartners?\b|\bJV\b|joint venture/i);
      expect(b, id).not.toMatch(/kill switch|starter interrupt|immobiliz/i);
      expect(b, id).not.toMatch(/minimum rental|must rent for/i);
      expect(b, id).not.toMatch(/\b(19|20)\d\d-\d\d-\d\d\b/);
    }
  });
  test("dates print like Dec 24, 2026 and key terms appear", () => {
    const get = (id: TemplateDocId) => bodies.find((x) => x[0] === id)![1];
    expect(get("pickup_date_change")).toContain("Dec 14, 2026");
    expect(get("pickup_date_change")).toContain("Reservation Fee of $50 stays applied");
    expect(get("return_agreement")).toContain("| Total | $120.50");
    expect(get("return_agreement")).toContain("No Security Deposit was held");
    expect(get("damage_acknowledgment")).toContain("Payment Plan Agreement");
    expect(get("payment_plan")).toContain("| Payment 9 | Feb 2, 2027, $100.00");
    expect(get("additional_driver")).toContain("Primary Renter Stays Responsible");
    expect(get("additional_driver")).toContain("$100 per week");
    expect(get("toll_fee_authorization")).toContain("$25 admin fee per citation");
    expect(get("vehicle_intake")).toContain("1HGCV1F30NA000001");
    expect(get("owner_termination")).toContain("Section 14.2");
  });
});

describe("PDF", () => {
  test("each template renders with signer boxes on the page; preview and sent share the text", async () => {
    for (const id of TEMPLATE_DOC_IDS) {
      const prep = await prepareTemplate(id, SAMPLES[id], signerOf(id));
      expect(prep.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      const sent = await renderTemplatePdf(prep, { name: "Keisha Cross", title: "Authorized Representative" }, { preview: false, generatedAt: "2026-12-02T12:00:00.000Z" });
      const doc = await PDFDocument.load(sent.bytes);
      const sizes = doc.getPages().map((p) => p.getSize());
      expect(sizes.length).toBe(sent.pages);
      expect(sent.fields.map((f) => f.type).sort()).toEqual(["date", "name", "signature"]);
      expect(validateFields(sent.fields, sizes, false)).toBeNull();
      const preview = await renderTemplatePdf(prep, { name: "Keisha Cross", title: "Authorized Representative" }, { preview: true, generatedAt: "2026-12-02T12:00:00.000Z" });
      expect(preview.pages).toBe(sent.pages);
      const again = await renderTemplatePdf(prep, { name: "Keisha Cross", title: "Authorized Representative" }, { preview: false, generatedAt: "2026-12-02T12:00:00.000Z" });
      expect(Buffer.from(again.bytes).equals(Buffer.from(sent.bytes))).toBe(true);
    }
  });
  test("an edit changes the fingerprint", async () => {
    const a = await prepareTemplate("payment_plan", SAMPLES.payment_plan, "Pat Example");
    const b = await prepareTemplate("payment_plan", { ...SAMPLES.payment_plan, graceDays: "5" }, "Pat Example");
    expect(a.fingerprint).not.toBe(b.fingerprint);
    await expect(prepareTemplate("payment_plan", { ...SAMPLES.payment_plan, balance: "" }, "Pat Example")).rejects.toThrow("Enter Balance Owed");
  });
});

describe("Sent list and filing", () => {
  test("type comes from metadata.documents.template; uploaded PDFs unchanged", () => {
    expect(documentTypeLabel({ source: "standalone", metadata: { documents: { template: "payment_plan" } } })).toBe("Payment Plan Agreement");
    expect(documentTypeLabel({ source: "standalone", metadata: { documents: { template: "uploaded_pdf" } } })).toBe("Uploaded PDF");
    expect(documentTypeLabel({ source: "standalone" })).toBe("Uploaded PDF");
    const row = toSentRow({ id: "a", source: "standalone", status: "sent", token_expires_at: "2099-01-01T00:00:00Z", doc_template: "vehicle_intake", title: "Vehicle Intake Form" }, undefined);
    expect(row.type).toBe("Vehicle Intake Form");
    expect(row.actions.void && row.actions.resend && row.actions.copyLink).toBe(true);
    expect(sentActions({ source: "standalone", metadata: { documents: { template: "owner_termination" } }, status: "signed", archive_status: "archived" }).download).toBe(true);
  });
  test("owner-linked signed copies file with the owner; driver documents unchanged", () => {
    const owner = "11111111-1111-4111-8111-111111111111";
    expect(standaloneOwnerFields({ application_id: null, metadata: { documents: { link: { kind: "owner", id: owner } } } })).toEqual({ partner_id: owner, kind: "owner_document", visibility: ["partner", "admin"] });
    expect(standaloneOwnerFields({ application_id: "x", metadata: { documents: { link: { kind: "driver", id: "x" } } } })).toEqual({});
    expect(standaloneOwnerFields({ application_id: null, metadata: {} })).toEqual({});
  });
  test("sends go through the one standalone engine; no text is sent", () => {
    const server = readFileSync("src/lib/template-docs.server.ts", "utf8");
    expect(server).toContain("createStandaloneForRecipient");
    expect(server).not.toMatch(/sendSms|quo/i);
    const ui = readFileSync("src/components/admin/TemplateDocComposer.tsx", "utf8");
    expect(ui).not.toMatch(/<select/);
    expect(ui).toContain("useState(false)");
  });
});
