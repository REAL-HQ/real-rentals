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
import { LOAN_DEFAULTS, WIRE_PLACEHOLDER, WIRE_PLACEHOLDER_ROW, dollarWords, loanProblems, loanTerms, renderLoanBody } from "../src/lib/loan-agreement";
import { WIRE_NOT_SET, applyWireDetails, readWireDetails } from "../src/lib/loan-wire.server";

// Obviously fake bank details so a sent Loan Agreement can render in tests.
const FAKE_WIRE = { bank: "Test Bank", routing: "123456780", account: "9876543210" };
process.env.LOAN_WIRE_DETAILS = JSON.stringify(FAKE_WIRE);

const SAMPLES: Record<TemplateDocId, TemplateValues> = {
  pickup_date_change: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", originalDate: "2026-12-10", newDate: "2026-12-14", newTime: "10:00 AM", reason: "Work schedule", changeFee: "0", reservationFee: "50" },
  return_agreement: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", plate: "ABC1234", returnDate: "2026-12-24", returnTime: "2:30 PM", mileageOut: "41000", mileageIn: "43250", fuelOut: "Full", fuelIn: "1/2", condition: "Clean, no new damage", charges: "Refuel | 45.50\nCleaning | 75", securityDeposit: "0", depositHandling: "None Held", balancePayment: "Card On File" },
  damage_acknowledgment: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", plate: "ABC1234", dateFound: "2026-12-02", description: "Dent, rear bumper", photos: "6 photos at return, on file", estimate: "850", amountOwed: "500", paymentMethod: "Payment Plan", comments: "" },
  payment_plan: { renterName: "Pat Example", balance: "1000", reason: "Past-due rent", downPayment: "100", installment: "100", frequency: "Weekly", startDate: "2026-12-08", payments: "9", autopay: "Card On File", graceDays: "3" },
  additional_driver: { signerRole: "Additional Driver", primaryRenter: "Pat Example", driverName: "Sam Second", licenseNumber: "S123-456-78-901-0", licenseState: "FL", dob: "1995-04-02", vehicle: "2021 Toyota Camry", effectiveDate: "2026-12-05", weeklyFee: "100" },
  toll_fee_authorization: { renterName: "Pat Example", vehicle: "2021 Toyota Camry", plate: "ABC1234", startDate: "2026-12-05", cardLast4: "4242", citationFee: "25", tollFee: "0" },
  vehicle_intake: { ownerName: "Olivia Owner", intakeDate: "2026-12-03", year: "2022", make: "Honda", model: "Accord", trim: "EX", color: "Gray", vin: "1HGCV1F30NA000001", plate: "XYZ987", plateState: "FL", mileage: "18000", condition: "Good", keys: "2", existingDamage: "Small scratch, front bumper", photos: "24 photos, on file", items: "Registration", lienholder: "None" },
  loan_agreement: { lenderName: "Lena Lender", lenderAddress: "1 Example St, Tampa, FL 33601", signerName: "", signerTitle: "", loanAmount: "48000", payments: "15", monthlyPayment: "5600", firstPayment: "2026-11-05", lateFee: "250", graceDays: "5" },
  owner_termination: { ownerName: "Olivia Owner", noticeFrom: "Owner", agreementDate: "2026-08-01", vehicles: "2022 Honda Accord, VIN 1HGCV1F30NA000001, Plate XYZ987", firstRental: "2026-08-10", minTermDays: "90", noticeDays: "30", noticeDate: "2026-12-02", endDate: "2027-01-01", pickup: "Real Rentals' location", returnNotes: "" },
};
const signerOf = (id: TemplateDocId) => (id === "additional_driver" ? "Sam Second" : id === "vehicle_intake" || id === "owner_termination" ? "Olivia Owner" : id === "loan_agreement" ? "Lena Lender" : "Pat Example");

describe("registry", () => {
  test("all nine templates are in Documents with Title Case labels and version 1.0", () => {
    expect(TEMPLATE_DOC_IDS.length).toBe(9);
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
      else if (t.audience === "lender") expect(t.links).toEqual(["none"]);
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
      if (id === "loan_agreement") continue;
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

describe("Loan Agreement", () => {
  const gigi = SAMPLES.loan_agreement;
  const trust: TemplateValues = { ...gigi, lenderName: "Example Family Trust", signerName: "Tom Trustee", signerTitle: "Trustee", loanAmount: "96000", monthlyPayment: "11200" };
  const doc = TEMPLATE_DOCS.find((t) => t.id === "loan_agreement")!;

  test("one template, role Lender, no link, fields and defaults", () => {
    expect(doc.label).toBe("Loan Agreement");
    expect(doc.title).toBe("Loan Agreement");
    expect(doc.audience).toBe("lender");
    expect(doc.links).toEqual(["none"]);
    expect(DOCUMENT_TEMPLATES.find((t) => t.id === "loan_agreement")?.requires).toBe("none");
    expect(SENT_TYPES as readonly string[]).toContain("Loan Agreement");
    expect(doc.fields.map((f) => f.label)).toEqual(["Lender Name", "Lender Address", "Signer Name", "Signer Title", "Loan Amount", "Payments", "Monthly Payment", "First Payment", "Late Fee", "Grace Days"]);
    const v = initialValues(doc);
    expect(v.payments).toBe(LOAN_DEFAULTS.payments);
    expect(v.payments).toBe("15");
    expect(v.lateFee).toBe("250");
    expect(v.graceDays).toBe("5");
    expect(v.loanAmount).toBe("");
    expect(v.monthlyPayment).toBe("");
    expect(documentTypeLabel({ source: "standalone", metadata: { documents: { template: "loan_agreement" } } })).toBe("Loan Agreement");
  });

  test("terms are computed from the fields", () => {
    const t = loanTerms(gigi)!;
    expect(t.total).toBe(84000);
    expect(t.interest).toBe(36000);
    expect(t.pct).toBe(75);
    expect(t.final).toBe("2028-01-05");
    expect(t.dueDay).toBe(5);
    expect(t.rows.length).toBe(15);
    expect(t.rows[0]).toEqual({ n: 1, date: "2026-11-05", amount: 5600, remaining: 78400 });
    expect(t.rows[14]).toEqual({ n: 15, date: "2028-01-05", amount: 5600, remaining: 0 });
    const big = loanTerms(trust)!;
    expect([big.total, big.interest, big.pct]).toEqual([168000, 72000, 75]);
    expect(loanTerms({ ...gigi, loanAmount: "50000", monthlyPayment: "5000", payments: "12" })!.pct).toBe(20);
    expect(loanTerms({ ...gigi, loanAmount: "" })).toBeNull();
  });

  test("amounts in words", () => {
    expect(dollarWords(48000)).toBe("Forty-Eight Thousand and 00/100 Dollars");
    expect(dollarWords(5600)).toBe("Five Thousand Six Hundred and 00/100 Dollars");
    expect(dollarWords(84000)).toBe("Eighty-Four Thousand and 00/100 Dollars");
    expect(dollarWords(168000)).toBe("One Hundred Sixty-Eight Thousand and 00/100 Dollars");
    expect(dollarWords(11200)).toBe("Eleven Thousand Two Hundred and 00/100 Dollars");
    expect(dollarWords(250)).toBe("Two Hundred Fifty and 00/100 Dollars");
    expect(dollarWords(1250.5)).toBe("One Thousand Two Hundred Fifty and 50/100 Dollars");
  });

  test("the agreement text matches the September wording, with the three decided changes", () => {
    const b = renderLoanBody(gigi, TEMPLATE_DOC_VERSION);
    expect(b).toContain("Forty-Eight Thousand and 00/100 Dollars ($48,000.00) (the \"Principal\")");
    expect(b).toContain("fifteen (15) consecutive monthly payments of Five Thousand Six Hundred and 00/100 Dollars ($5,600.00)");
    expect(b).toContain("total payments of Eighty-Four Thousand and 00/100 Dollars ($84,000.00)");
    expect(b).toContain("first Monthly Payment shall be due on Nov 5, 2026");
    expect(b).toContain("due on the fifth (5th) day of each calendar month thereafter, with the final Monthly Payment due on Jan 5, 2028");
    expect(b).toContain("within five (5) business days after its due date");
    expect(b).toContain("late fee of Two Hundred Fifty and 00/100 Dollars ($250.00)");
    expect(b).toContain("Total interest on this loan: $36,000.00 (75% of Principal)");
    expect(b).toContain("| Total Interest | $36,000.00 (75% of Principal)");
    expect(b).toContain("| Payment 15 | Jan 5, 2028, $5,600.00, remaining $0.00");
    expect(b).toContain("| Memo | Lena Lender - Loan");
    expect(b).toContain("**LENDER.** Lena Lender, with a principal address of 1 Example St, Tampa, FL 33601");
    // decided changes
    expect(b).toContain("Real Rentals LLC, a Florida limited liability company, with a principal business address of 19046 Bruce B Downs Blvd, STE B6 #890, Tampa, FL 33647");
    expect(b).toContain("has full limited liability company power and authority");
    expect(b).not.toMatch(/corporate/i);
    expect(b).toContain("| Total | $84,000.00\n");
    expect(b).not.toMatch(/[\u2014\u2013]/);
    expect(b.indexOf("%%SIGNATURES%%")).toBe(b.lastIndexOf("%%SIGNATURES%%"));
    expect(b.indexOf("%%SIGNATURES%%")).toBeLessThan(b.indexOf("## Exhibit A"));
    expect(b.indexOf("## Exhibit A")).toBeLessThan(b.indexOf("## Exhibit B"));
  });

  test("a trust lender: signer name and title print, amounts follow the fields", () => {
    const b = renderLoanBody(trust, TEMPLATE_DOC_VERSION);
    expect(b).toContain("| Lender | Example Family Trust, signed by Tom Trustee, Trustee");
    expect(b).toContain("One Hundred Sixty-Eight Thousand and 00/100 Dollars ($168,000.00)");
    expect(b).toContain("$72,000.00 (75% of Principal)");
    expect(b).toContain("principal sum of Ninety-Six Thousand and 00/100 Dollars ($96,000.00)");
  });

  test("the signer is the Signer Name when set, else the Lender Name", () => {
    expect(signerProblems("loan_agreement", gigi, "Lena Lender")).toEqual([]);
    expect(signerProblems("loan_agreement", gigi, "Tom Trustee")[0]).toContain("Lender Name");
    expect(signerProblems("loan_agreement", trust, "Tom Trustee")).toEqual([]);
    expect(signerProblems("loan_agreement", trust, "Example Family Trust")[0]).toContain("Signer Name");
  });

  test("rules", () => {
    expect(templateProblems("loan_agreement", gigi)).toEqual([]);
    expect(templateProblems("loan_agreement", { ...gigi, loanAmount: "" })).toContain("Enter Loan Amount");
    expect(templateProblems("loan_agreement", { ...gigi, monthlyPayment: "3000" })).toContain("Payments add up to less than the Loan Amount");
    expect(templateProblems("loan_agreement", { ...gigi, firstPayment: "2026-11-31" })[0]).toContain("valid date");
    expect(loanProblems({ ...gigi, firstPayment: "2026-10-30" })[0]).toContain("1st through the 28th");
    expect(loanProblems({ ...gigi, signerTitle: "Trustee" })).toContain("Enter Signer Name or clear Signer Title");
    expect(loanProblems({ ...gigi, payments: "0" })).toContain("Payments must be from 1 to 120");
    expect(templateProblems("loan_agreement", { ...gigi, lateFee: "abc" })).toContain("Late Fee must be a dollar amount");
  });

  test("the blank template view prints field names and no made-up amounts", () => {
    const blank: TemplateValues = { ...initialValues(doc) };
    for (const f of doc.fields) if (!blank[f.key] && ["text", "textarea", "date", "select"].includes(f.kind)) blank[f.key] = "[" + f.label + "]";
    const b = renderLoanBody(blank, TEMPLATE_DOC_VERSION);
    expect(b).toContain("[Loan Amount]");
    expect(b).toContain("[Monthly Payment]");
    expect(b).toContain("[First Payment]");
    expect(b).toContain("[Lender Name]");
    expect(b).not.toMatch(/NaN|undefined|\$0\b/);
    expect(b).toContain(WIRE_PLACEHOLDER_ROW);
  });

  test("bank details: placeholder in the template and preview, real rows only on the sent copy, never in client code", async () => {
    const b = renderLoanBody(gigi, TEMPLATE_DOC_VERSION);
    expect(b).toContain(WIRE_PLACEHOLDER);
    expect(b).not.toContain(FAKE_WIRE.routing);
    expect(b).not.toContain(FAKE_WIRE.account);
    const filled = applyWireDetails(b, readWireDetails(JSON.stringify(FAKE_WIRE)));
    expect(filled).toContain("| Bank Name | Test Bank");
    expect(filled).toContain("| Wire Routing Number | " + FAKE_WIRE.routing);
    expect(filled).toContain("| Account Number | " + FAKE_WIRE.account);
    expect(filled).not.toContain(WIRE_PLACEHOLDER);
    expect(() => applyWireDetails(b, null)).toThrow(WIRE_NOT_SET);
    expect(readWireDetails("not json")).toBeNull();
    expect(readWireDetails(JSON.stringify({ bank: "B", routing: "123", account: "1234" }))).toBeNull();
    // Preview and blank views never carry the numbers; the sent copy needs them set.
    const prep = await prepareTemplate("loan_agreement", gigi, "Lena Lender");
    expect(prep.body).not.toContain(FAKE_WIRE.account);
    const co = { name: "Keisha Cross", title: "Authorized Representative" };
    const at = "2026-12-02T12:00:00.000Z";
    const preview = await renderTemplatePdf(prep, co, { preview: true, generatedAt: at });
    const blank = await renderTemplatePdf(prep, co, { preview: true, blank: true, generatedAt: at });
    const sent = await renderTemplatePdf(prep, co, { preview: false, generatedAt: at });
    expect(sent.pages).toBe(preview.pages);
    expect(blank.pages).toBe(preview.pages);
    expect(sent.fields.map((f) => f.type).sort()).toEqual(["date", "name", "signature"]);
    expect(Buffer.from(sent.bytes).equals(Buffer.from(preview.bytes))).toBe(false);
    const was = process.env.LOAN_WIRE_DETAILS;
    delete process.env.LOAN_WIRE_DETAILS;
    try {
      await expect(renderTemplatePdf(prep, co, { preview: false, generatedAt: at })).rejects.toThrow(WIRE_NOT_SET);
      await expect(renderTemplatePdf(prep, co, { preview: true, generatedAt: at })).resolves.toBeTruthy();
    } finally {
      process.env.LOAN_WIRE_DETAILS = was;
    }
    // Client-safe files never read the server value or import the server module.
    for (const f of ["src/lib/loan-agreement.ts", "src/lib/template-docs.ts", "src/lib/document-templates.ts", "src/components/admin/TemplateDocComposer.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/LOAN_WIRE_DETAILS|process\.env|loan-wire/);
      expect(src, f).not.toMatch(/\b\d{9,}\b/);
    }
    expect(readFileSync("src/lib/loan-wire.server.ts", "utf8")).not.toMatch(/\b\d{9,}\b/);
  });
});
