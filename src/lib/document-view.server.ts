// Admin Documents full-screen viewer (Dolmar t1081u): the PDF behind one Sent
// row or one blank template. Read-only: nothing here writes, sends, emails or
// texts, and it creates no agreement, document or storage row.
import { documentTypeLabel, documentTemplate } from "@/lib/document-templates";
import { SENT_COLS, toSentRow } from "@/lib/sent-documents.server";
import { pdfPlan, viewerFileName, viewerNote, shareKind, templateViewable, type ShareKind, type ViewerStatus } from "@/lib/document-viewer";
import { STANDALONE_BUCKET } from "@/lib/standalone-doc";

export type DocumentView = {
  id: string;
  kind: "sent" | "template";
  title: string;
  type: string;
  recipientName: string | null;
  status: ViewerStatus | null;
  note: string | null;
  fileName: string;
  pdfBase64: string;
  share: ShareKind;
};

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function download(admin: any, bucket: string, path: string, missing: string): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from(bucket).download(path);
  if (error || !data) throw new Error(missing);
  return new Uint8Array(await data.arrayBuffer());
}

/** The document as it was sent (or signed). Any agreement row, any status. */
export async function sentDocumentView(admin: any, id: string, tier: import("@/lib/roles").StaffTier = "manager"): Promise<DocumentView> {
  const { data: ag, error } = await admin
    .from("agreements")
    .select(`${SENT_COLS},body,company_signer_name,company_signer_title,metadata`)
    .eq("id", id)
    .neq("status", "draft")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!ag) throw new Error("Document not found");
  (await import("@/lib/owner-only-docs")).assertCanOpen(ag, tier);
  const { data: recs } = await admin.from("esign_recipients").select("name,email").eq("document_id", id).eq("role", "signer").order("signing_order", { ascending: true }).limit(1);
  const row = toSentRow(ag, (recs ?? [])[0]);
  const sourcePath = (ag.metadata as any)?.source_pdf?.path as string | undefined;
  const plan = pdfPlan({ status: row.status, archive_status: ag.archive_status, document_id: ag.document_id, source: ag.source, source_pdf_path: sourcePath, body: ag.body });
  if (!plan) throw new Error("This document has no saved copy to show");

  let bytes: Uint8Array;
  if (plan === "archived") {
    const { data: doc } = await admin.from("documents").select("storage_bucket,storage_path").eq("id", ag.document_id).maybeSingle();
    if (!doc) throw new Error("The signed PDF record is missing");
    bytes = await download(admin, doc.storage_bucket, doc.storage_path, "The signed PDF could not be loaded from storage");
  } else if (plan === "source_pdf") {
    bytes = await download(admin, STANDALONE_BUCKET, sourcePath as string, "The original PDF could not be loaded from storage");
  } else {
    const { renderPreviewPdf, sha256Hex } = await import("@/lib/esign-pdf.server");
    bytes = await renderPreviewPdf({
      title: ag.title || row.type,
      body: String(ag.body),
      fingerprint: await sha256Hex(String(ag.body)),
      templateLabel: row.type,
      companySignerName: ag.company_signer_name || "REAL RENTALS",
      companySignerTitle: ag.company_signer_title ?? null,
      generatedAt: ag.created_at ?? new Date().toISOString(),
      footerText: `Document ${ag.id}`,
      watermark: row.status === "Voided" ? "VOIDED" : null,
      ...(ag.source === "owner" ? { signerRole: "Owner" as const } : {}),
    });
  }
  const title = ag.title || row.type;
  return {
    id: ag.id,
    kind: "sent",
    title,
    type: documentTypeLabel({ source: ag.source, metadata: ag.metadata }),
    recipientName: row.recipientName,
    status: row.status,
    note: viewerNote(row.status, plan, ag.archive_status),
    fileName: viewerFileName(title, ag.id),
    pdfBase64: toBase64(bytes),
    share: shareKind({ kind: "sent", id: ag.id }, row.status),
  };
}

const NOT_APPROVED = "Not approved for renters. For review only.";

/** One blank template: the wording with its fields left open. Never fills a real renter's details. */
export async function templateView(admin: any, id: string): Promise<DocumentView> {
  const tpl = documentTemplate(id);
  if (!tpl || !templateViewable(id)) throw new Error("This template has no wording to view");
  const { getCompanySigner } = await import("@/lib/esign.server");
  const { renderPreviewPdf, sha256Hex } = await import("@/lib/esign-pdf.server");
  const signer = await getCompanySigner(admin);
  const generatedAt = new Date().toISOString();
  const footerText = `BLANK TEMPLATE - ${tpl.label}`;
  let bytes: Uint8Array;
  let title = tpl.label;
  let note: string | null = null;

  if (id === "owner_agreement") {
    const { renderOwnerAgreement, defaultOwnerTerms, OWNER_AGREEMENT_TITLE, OWNER_COMPANY_SIGNER, AGREEMENT_NUMBER_PLACEHOLDER } = await import("@/lib/owner-agreement");
    const { body } = renderOwnerAgreement({
      partnerId: "", ownerName: "[Owner Name]", ownerTitle: "", address: "[Owner Address]", email: "[Owner Email]", phone: "[Owner Phone]",
      effectiveDate: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()),
      vehicles: [{ vehicleId: null, yearMakeModel: "[Year Make Model]", color: "", vin: "[VIN]", plate: "" }],
      terms: defaultOwnerTerms(),
    } as any);
    title = OWNER_AGREEMENT_TITLE;
    note = "Fee and terms are set per deal when you send it.";
    bytes = await renderPreviewPdf({
      title, body: body.split(AGREEMENT_NUMBER_PLACEHOLDER).join("Assigned At Send"), fingerprint: await sha256Hex(body), templateLabel: tpl.label,
      companySignerName: OWNER_COMPANY_SIGNER.name, companySignerTitle: OWNER_COMPANY_SIGNER.title, generatedAt,
      signerRole: "Owner", footerText, watermark: "TEMPLATE",
    });
  } else if (id === "rental_agreement" || id === "swap_addendum") {
    const { activeTemplate } = await import("@/lib/agreements.functions");
    const { MERGE_FIELDS, COMPANY_DEFAULTS, renderTemplate } = await import("@/lib/agreement-merge");
    const { getCompanyIdentity } = await import("@/lib/company-identity.server");
    const active = await activeTemplate(admin);
    const sample = Object.fromEntries(MERGE_FIELDS.map((f) => [f.key, `[${f.label}]`]));
    const company = (await getCompanyIdentity(admin)).merge;
    title = id === "swap_addendum" ? "Vehicle Swap Addendum To Rental Agreement" : "Vehicle Rental Agreement";
    note = id === "swap_addendum" ? "Shows the current rental agreement wording. The replacement car is filled in when it is sent." : "Shows the current rental agreement wording with each field left open.";
    const body = renderTemplate(active.body, { ...sample, ...COMPANY_DEFAULTS, ...company } as any);
    bytes = await renderPreviewPdf({
      title, body, fingerprint: await sha256Hex(active.body), templateLabel: tpl.label,
      companySignerName: signer.name, companySignerTitle: signer.title, generatedAt, footerText, watermark: "TEMPLATE",
    });
  } else if (id === "florida_addendum") {
    const { renderFloridaAddendum, FL_ADDENDUM_TITLE, FL_ADDENDUM_OWNER_APPROVAL } = await import("@/lib/agreement-fl-addendum");
    const { COMPANY_DEFAULTS } = await import("@/lib/agreement-merge");
    const { getCompanyIdentity } = await import("@/lib/company-identity.server");
    const company = { ...COMPANY_DEFAULTS, ...(await getCompanyIdentity(admin)).merge } as Record<string, string>;
    const body = renderFloridaAddendum({
      agreement_number: null, driver_name: "[Renter Name]", driver_address: "[Home Address]", vehicle: "[Vehicle]", vehicle_vin: "[VIN]", license_plate: "[License Plate]",
      company_name: company.company_name, company_address: company.company_address, company_email: company.company_email, company_phone: company.company_phone,
    });
    title = FL_ADDENDUM_TITLE;
    note = FL_ADDENDUM_OWNER_APPROVAL ? null : NOT_APPROVED;
    bytes = await renderPreviewPdf({
      title, body, fingerprint: await sha256Hex(body), templateLabel: tpl.label,
      companySignerName: signer.name, companySignerTitle: signer.title, generatedAt, footerText, watermark: "TEMPLATE",
    });
  } else {
    const { templateDoc, initialValues, renderTemplateBody, signerRoleLabel } = await import("@/lib/template-docs");
    const t = templateDoc(id);
    if (!t) throw new Error("Choose a template");
    const values: Record<string, string> = { ...initialValues(t, {}, "") };
    // Text, date and choice fields show their name in brackets. Money and number fields stay empty, so nothing prints a made-up amount.
    for (const f of t.fields) if (!values[f.key] && ["text", "textarea", "date", "select"].includes(f.kind)) values[f.key] = `[${f.label}]`;
    const body = renderTemplateBody(t.id, values);
    const { renderTemplatePdf } = await import("@/lib/template-docs.server");
    const prep = { id: t.id, title: t.title, label: t.label, values, body, fingerprint: await sha256Hex(body), role: signerRoleLabel(t.id, values) };
    const r = await renderTemplatePdf(prep, signer, { preview: true, blank: true, generatedAt });
    title = t.title;
    bytes = r.bytes;
  }
  return {
    id,
    kind: "template",
    title,
    type: tpl.label,
    recipientName: null,
    status: null,
    note,
    fileName: viewerFileName(`${title} Template`, id),
    pdfBase64: toBase64(bytes),
    share: "staff",
  };
}
