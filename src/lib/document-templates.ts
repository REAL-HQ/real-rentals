// Admin Documents (Dolmar t956u / t957u): every template staff can fill and
// send from one place, and the rules for the one Sent list. Client-safe.
//
// Each template keeps its existing engine path:
//   owner_agreement  owner-agreement.server.ts (source owner)
//   rental_agreement PrepareAgreementDialog -> previewAgreement/sendAgreement (source rental, needs a driver)
//   swap_addendum    SwapVehiclePanel -> vehicle-swap (source rental amendment, needs an active rental)
//   florida_addendum FloridaAddendumPanel (preview only until the wording is Owner approved)
//   uploaded_pdf     standalone-doc.server.ts (source standalone, anyone)
//   template docs    template-docs.server.ts -> standalone-doc.server.ts (source standalone,
//                    metadata.documents.template = the template id; t959u)
import { z } from "zod";
import { TEMPLATE_DOCS, isTemplateDocId, templateDoc, type TemplateDocId } from "@/lib/template-docs";

export type LinkKind = "none" | "driver" | "owner" | "rental";

export type DocumentTemplate = {
  id: "owner_agreement" | "rental_agreement" | "swap_addendum" | "florida_addendum" | "uploaded_pdf" | TemplateDocId;
  label: string;
  description: string;
  /** Record the template must be linked to; "none" means anyone. */
  requires: LinkKind;
  /** Record kinds staff may link to (always includes the required one). */
  links: LinkKind[];
  action: "Fill And Send" | "Preview";
};

export const DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = [
  { id: "owner_agreement", label: "Owner Agreement", description: "Vehicle management agreement for a vehicle owner. Set the fee and terms per deal.", requires: "none", links: ["none", "owner"], action: "Fill And Send" },
  { id: "rental_agreement", label: "Rental Agreement", description: "The renter's rental agreement, filled from their application and car.", requires: "driver", links: ["driver"], action: "Fill And Send" },
  { id: "swap_addendum", label: "Swap Addendum", description: "Vehicle swap addendum for an active rental.", requires: "rental", links: ["rental"], action: "Fill And Send" },
  { id: "florida_addendum", label: "Florida Addendum", description: "Florida 812.155 addendum for a renter on an older agreement. Preview only until approved.", requires: "driver", links: ["driver"], action: "Preview" },
  ...TEMPLATE_DOCS.map((t): DocumentTemplate => ({ id: t.id, label: t.label, description: t.description, requires: "none", links: t.links, action: "Fill And Send" })),
  { id: "uploaded_pdf", label: "Uploaded PDF", description: "Any PDF, such as an insurer form or a release, signed by anyone.", requires: "none", links: ["none", "driver", "owner", "rental"], action: "Fill And Send" },
];

/** A template written in the site (template-docs.ts), sent through the standalone engine. */
export function isGeneratedTemplate(id: string | null | undefined): id is TemplateDocId {
  return isTemplateDocId(id);
}

export const LINK_LABEL: Record<LinkKind, string> = { none: "No Record", driver: "Driver", owner: "Owner", rental: "Rental" };

export function documentTemplate(id: string | null | undefined): DocumentTemplate | null {
  return DOCUMENT_TEMPLATES.find((t) => t.id === id) ?? null;
}

export const DocumentRecipientSchema = z.object({
  name: z.string().trim().min(2, "Enter the recipient name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid recipient email").max(254),
  phone: z.string().trim().max(40).optional().default(""),
  link: z.object({ kind: z.enum(["none", "driver", "owner", "rental"]), id: z.string().uuid().nullable().optional() }).default({ kind: "none", id: null }),
}).superRefine((r, ctx) => {
  if (r.link.kind !== "none" && !r.link.id) ctx.addIssue({ code: "custom", message: `Pick the ${LINK_LABEL[r.link.kind].toLowerCase()} record or choose No Record`, path: ["link"] });
});
export type DocumentRecipient = z.infer<typeof DocumentRecipientSchema>;

export function recipientProblems(input: unknown): string[] {
  const r = DocumentRecipientSchema.safeParse(input);
  return r.success ? [] : [...new Set(r.error.issues.map((i) => i.message))];
}

/** Sent list Type column, from the stored row. */
export type SentRowFacts = { source?: string | null; metadata?: unknown };
export function documentTypeLabel(row: SentRowFacts): string {
  const m = (row.metadata ?? {}) as { amendment?: { kind?: string }; documents?: { template?: string } };
  if (row.source === "owner") return "Owner Agreement";
  if (row.source === "standalone") return templateDoc(m.documents?.template)?.title ?? "Uploaded PDF";
  if (m.amendment?.kind === "vehicle_swap") return "Swap Addendum";
  if (m.amendment) return "Updated Agreement";
  return "Rental Agreement";
}

export const SENT_TYPES = ["Owner Agreement", "Rental Agreement", "Swap Addendum", "Updated Agreement", ...TEMPLATE_DOCS.map((t) => t.title), "Uploaded PDF"] as const;

/** Documents page: Sent is the default. Anything else, including a missing value, is Sent. */
export type DocumentsView = "sent" | "templates";
export function parseDocumentsView(view: string | null | undefined): DocumentsView {
  return view === "templates" ? "templates" : "sent";
}

/** Sent list Status badge: Sent, Viewed, Signed, Voided, plus Expired for an unsigned link past its date. */
export function documentStatusLabel(row: { status?: string | null; token_expires_at?: string | null }, now = Date.now()): "Sent" | "Viewed" | "Signed" | "Voided" | "Expired" | "Draft" {
  const s = String(row.status ?? "");
  if (s === "signed") return "Signed";
  if (s === "voided") return "Voided";
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() < now && s !== "signing") return "Expired";
  if (s === "viewed" || s === "signing") return "Viewed";
  if (s === "sent") return "Sent";
  return "Draft";
}

export type SentActions = { copyLink: boolean; emailLink: boolean; resend: boolean; void: boolean; download: boolean; retryPdf: boolean; note: string | null };

/**
 * Which row actions apply. A swap addendum is voided by cancelling the swap on
 * the rental (that also closes the swap), so Void is not offered for it here.
 */
export function sentActions(row: SentRowFacts & { status?: string | null; token_expires_at?: string | null; archive_status?: string | null }, now = Date.now()): SentActions {
  const label = documentStatusLabel(row, now);
  const type = documentTypeLabel(row);
  const open = label === "Sent" || label === "Viewed";
  const expired = label === "Expired";
  const swap = type === "Swap Addendum";
  return {
    copyLink: open,
    emailLink: open,
    resend: open || expired,
    void: (open || expired) && !swap,
    download: label === "Signed" && row.archive_status === "archived",
    retryPdf: label === "Signed" && row.archive_status !== "archived",
    note: swap && (open || expired) ? "Cancel the swap on the rental to void it" : null,
  };
}
