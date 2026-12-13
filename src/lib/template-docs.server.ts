// Admin Documents templates (Dolmar t959u): preview, staff send and record
// prefill. The PDF comes from the one canonical layout renderer
// (esign-pdf.server.ts layoutStructured) and is sent through the existing
// standalone eSign path (createStandaloneForRecipient), so signing, void,
// Resend, Download, Retry PDF and the Sent list are the engine's own.
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import type { Actor } from "@/lib/roles.server";
import { layoutStructured, sha256Hex, type DocSigBox } from "@/lib/esign-pdf.server";
import {
  TEMPLATE_DOC_VERSION,
  cleanValues,
  renderTemplateBody,
  signerProblems,
  signerRoleLabel,
  templateDoc,
  templateProblems,
  type TemplateDocId,
  type TemplatePrefill,
  type TemplateValues,
} from "@/lib/template-docs";

export const TEMPLATE_STALE_PREVIEW = "The document changed since your preview. Preview it again before sending.";

export type TemplatePrep = { id: TemplateDocId; title: string; label: string; values: TemplateValues; body: string; fingerprint: string; role: string };

/** Validate, fill and fingerprint. The fingerprint covers the version, the signer and the exact text. */
export async function prepareTemplate(id: TemplateDocId, input: Record<string, unknown>, recipientName: string): Promise<TemplatePrep> {
  const t = templateDoc(id);
  if (!t) throw new Error("Choose a template");
  const values = cleanValues(id, input);
  const problems = [...templateProblems(id, values), ...signerProblems(id, values, recipientName)];
  if (problems.length) throw new Error(problems.join(". "));
  const body = renderTemplateBody(id, values);
  const role = signerRoleLabel(id, values);
  const fingerprint = await sha256Hex(`${id}@${TEMPLATE_DOC_VERSION}\n${recipientName.trim()}\n${role}\n${body}`);
  return { id, title: t.title, label: t.label, values, body, fingerprint, role };
}

export type RenderedTemplate = { bytes: Uint8Array; fields: DocSigBox[]; pages: number };

/** Lay out the filled text. Preview adds a watermark; the sent copy carries the signer boxes. */
export async function renderTemplatePdf(p: TemplatePrep, company: { name: string; title: string | null }, opts: { preview: boolean; generatedAt: string; blank?: boolean }): Promise<RenderedTemplate> {
  const pdf = await PDFDocument.create();
  const fixed = new Date(opts.generatedAt);
  pdf.setTitle(opts.preview ? `PREVIEW - ${p.title}` : p.title);
  pdf.setAuthor("REAL RENTALS");
  pdf.setProducer("REAL RENTALS eSign");
  pdf.setCreator("REAL RENTALS eSign");
  pdf.setCreationDate(fixed);
  pdf.setModificationDate(fixed);
  const boxes: DocSigBox[] = [];
  // Loan Agreement: the bank rows go into the sent copy only, never the preview or the blank view.
  let body = p.body;
  if (p.id === "loan_agreement" && !opts.preview && !opts.blank) body = (await import("@/lib/loan-wire.server")).applyWireDetails(body);
  const footer = `${opts.blank ? "BLANK TEMPLATE - " : opts.preview ? "PREVIEW - NOT SENT - " : ""}REAL RENTALS - ${p.title} - Version ${TEMPLATE_DOC_VERSION} - Fingerprint ${p.fingerprint.slice(0, 16)}`;
  const pages = await layoutStructured(pdf, {
    title: p.title,
    body,
    footerText: footer,
    companySignerName: company.name,
    companySignerTitle: company.title,
    signed: null,
    docSig: { roleLabel: p.role, versionLabel: `Version ${TEMPLATE_DOC_VERSION}`, boxes },
  });
  if (opts.preview) {
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    for (const pg of pages) pg.drawText(opts.blank ? "TEMPLATE" : "PREVIEW - NOT SENT", { x: 120, y: 360, size: 46, font: bold, color: rgb(0.82, 0.19, 0.13), opacity: 0.12, rotate: degrees(35) });
  }
  if (!boxes.some((b) => b.type === "signature")) throw new Error("The signature line could not be placed");
  return { bytes: await pdf.save({ useObjectStreams: false }), fields: boxes, pages: pages.length };
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function templatePreview(admin: any, args: { id: TemplateDocId; values: Record<string, unknown>; recipientName: string }): Promise<{ pdfBase64: string; fingerprint: string }> {
  const prep = await prepareTemplate(args.id, args.values, args.recipientName);
  const { getCompanySigner } = await import("@/lib/esign.server");
  const company = await getCompanySigner(admin);
  const r = await renderTemplatePdf(prep, company, { preview: true, generatedAt: new Date().toISOString() });
  return { pdfBase64: toBase64(r.bytes), fingerprint: prep.fingerprint };
}

export type SendTemplateArgs = {
  id: TemplateDocId;
  values: Record<string, unknown>;
  fingerprint: string;
  recipient: { name: string; email: string; phone?: string | null; link: { kind: "none" | "driver" | "owner" | "rental"; id?: string | null } };
  signedCopyTo?: string | null;
  emailNow: boolean;
  actor: Actor;
};

/** Staff send: same text as the preview, then the standalone engine creates the link (and emails it only when asked). */
export async function sendTemplateDocument(admin: any, args: SendTemplateArgs) {
  const t = templateDoc(args.id);
  if (!t) throw new Error("Choose a template");
  if (!t.links.includes(args.recipient.link.kind)) throw new Error(`${t.label} can't be linked to that record`);
  const prep = await prepareTemplate(args.id, args.values, args.recipient.name);
  if (prep.fingerprint !== args.fingerprint) throw new Error(TEMPLATE_STALE_PREVIEW);
  const { resolveLink } = await import("@/lib/sent-documents.server");
  const resolved = await resolveLink(admin, args.recipient.link);
  const { getCompanySigner } = await import("@/lib/esign.server");
  const company = await getCompanySigner(admin);
  const r = await renderTemplatePdf(prep, company, { preview: false, generatedAt: new Date().toISOString() });
  const { createStandaloneForRecipient } = await import("@/lib/standalone-doc.server");
  return createStandaloneForRecipient(admin, {
    title: prep.title,
    pdfBase64: toBase64(r.bytes),
    fields: r.fields,
    recipient: { name: args.recipient.name, email: args.recipient.email, phone: args.recipient.phone ?? null },
    applicationId: resolved.applicationId,
    link: resolved.link,
    signedCopyTo: args.signedCopyTo || null,
    emailNow: args.emailNow,
    actor: args.actor,
    body: prep.body,
    template: { id: prep.id, version: TEMPLATE_DOC_VERSION, fingerprint: prep.fingerprint, values: prep.values },
  });
}

function ymd(v: unknown): string | undefined {
  const s = String(v ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined;
}

function vehicleFacts(v: any): TemplatePrefill {
  if (!v) return {};
  const desc = [v.year, v.make, v.model].filter(Boolean).join(" ");
  return {
    vehicle: desc || undefined,
    plate: v.license_plate ?? undefined,
    vin: v.vin ?? undefined,
    year: v.year ? String(v.year) : undefined,
    make: v.make ?? undefined,
    model: v.model ?? undefined,
    trim: v.trim ?? undefined,
    color: v.color ?? undefined,
    plateState: v.plate_state ?? undefined,
    mileage: v.current_odometer != null ? String(v.current_odometer) : undefined,
  };
}

const VEHICLE_COLS = "id,year,make,model,trim,color,vin,license_plate,plate_state,current_odometer";

/** Values a linked record can fill in (staff can still edit every field). */
export async function templatePrefill(admin: any, link: { kind: "driver" | "owner" | "rental"; id: string }): Promise<TemplatePrefill> {
  if (link.kind === "driver") {
    const { data: app } = await admin.from("applications").select("id,full_name").eq("id", link.id).maybeSingle();
    if (!app) return {};
    const { data: rental } = await admin.from("rentals").select("id,vehicle_id,start_date,status").eq("application_id", link.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const { data: car } = rental?.vehicle_id ? await admin.from("vehicles").select(VEHICLE_COLS).eq("id", rental.vehicle_id).maybeSingle() : { data: null };
    return { renterName: app.full_name ?? undefined, rentalStart: ymd(rental?.start_date), ...vehicleFacts(car) };
  }
  if (link.kind === "rental") {
    const { data: rental } = await admin.from("rentals").select("id,application_id,vehicle_id,start_date").eq("id", link.id).maybeSingle();
    if (!rental) return {};
    const [{ data: app }, { data: car }] = await Promise.all([
      rental.application_id ? admin.from("applications").select("full_name").eq("id", rental.application_id).maybeSingle() : Promise.resolve({ data: null }),
      rental.vehicle_id ? admin.from("vehicles").select(VEHICLE_COLS).eq("id", rental.vehicle_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    return { renterName: app?.full_name ?? undefined, rentalStart: ymd(rental.start_date), ...vehicleFacts(car) };
  }
  const { data: owner } = await admin.from("partners").select("id,name,business_name").eq("id", link.id).maybeSingle();
  if (!owner) return {};
  const { data: cars } = await admin.from("vehicles").select(VEHICLE_COLS).eq("partner_id", link.id).order("created_at", { ascending: true }).limit(50);
  const list = ((cars ?? []) as any[]);
  const lines = list.map((v) => [[v.year, v.make, v.model].filter(Boolean).join(" "), v.vin ? `VIN ${v.vin}` : null, v.license_plate ? `Plate ${v.license_plate}` : null].filter(Boolean).join(", "));
  return { ownerName: owner.business_name || owner.name || undefined, vehicles: lines.join("\n") || undefined, ...(list.length === 1 ? vehicleFacts(list[0]) : {}) };
}
