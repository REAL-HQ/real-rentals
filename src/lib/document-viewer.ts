// Admin Documents full-screen viewer (Dolmar t1081u): the read-only rules in
// one client-safe place. The viewer only reads: it never signs, sends, emails
// or texts, and Share only copies a link or opens the device share sheet.

export type ViewerSource = { kind: "sent"; id: string } | { kind: "template"; id: string };

/** Which statuses a Sent row can have (documentStatusLabel). */
export type ViewerStatus = "Sent" | "Viewed" | "Signed" | "Voided" | "Expired" | "Draft";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMPLATE_PREFIX = "template:";

/** ?doc= value for a viewer source, so a staff link reopens the same document. */
export function docParam(source: ViewerSource): string {
  return source.kind === "template" ? `${TEMPLATE_PREFIX}${source.id}` : source.id;
}

/** Reads ?doc=. Anything that is not an agreement id or a template id is ignored. */
export function parseDocParam(value: string | null | undefined): ViewerSource | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (v.startsWith(TEMPLATE_PREFIX)) {
    const id = v.slice(TEMPLATE_PREFIX.length);
    return /^[a-z0-9_]{3,40}$/.test(id) ? { kind: "template", id } : null;
  }
  return UUID.test(v) ? { kind: "sent", id: v.toLowerCase() } : null;
}

/** Staff-only address of a viewer source. It needs a staff sign-in, so it is safe to paste into staff chat. */
export function staffLink(origin: string, source: ViewerSource): string {
  const view = source.kind === "template" ? "templates" : "sent";
  return `${origin.replace(/\/$/, "")}/admin?tab=documents&view=${view}&doc=${encodeURIComponent(docParam(source))}`;
}

/**
 * What Share copies: always the staff-only link (Dolmar's call, Dec 13 2026).
 * Share never hands out a signing link, even while a document waits for a
 * signature. Copy Link on the Sent list stays the only way to get one.
 */
export type ShareKind = "staff";
export function shareKind(_source: ViewerSource, _status?: ViewerStatus | null): ShareKind {
  return "staff";
}

export const SHARE_DONE: Record<ShareKind, string> = {
  staff: "Staff Link Copied",
};

/** Which PDF the viewer shows for a Sent row. */
export type PdfPlan = "archived" | "source_pdf" | "rendered";
export function pdfPlan(row: { status: ViewerStatus; archive_status?: string | null; document_id?: string | null; source?: string | null; source_pdf_path?: string | null; body?: string | null }): PdfPlan | null {
  if (row.status === "Signed" && row.archive_status === "archived" && row.document_id) return "archived";
  if (row.source === "standalone" && row.source_pdf_path && row.source_pdf_path.startsWith("standalone-src/")) return "source_pdf";
  if (row.body && row.body.trim()) return "rendered";
  return null;
}

/** Header note under the title for the states that need one. */
export function viewerNote(status: ViewerStatus | null, plan: PdfPlan | null, archiveStatus?: string | null): string | null {
  if (status === "Voided") return "This document was voided. The link no longer works.";
  if (status === "Expired") return "The signing link expired. Use Resend on the Sent list for a new link.";
  if (status === "Signed" && plan !== "archived") return archiveStatus === "failed" ? "The signed PDF has not been saved yet. This is the document as sent." : "The signed PDF is still being saved. This is the document as sent.";
  return null;
}

export function viewerFileName(title: string, id: string): string {
  const base = String(title || "Document").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "Document";
  return `REAL-RENTALS-${base}-${String(id).replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}.pdf`;
}

/** Uploaded PDF has no wording of its own, so it has nothing to view until a file is chosen. */
export function templateViewable(id: string): boolean {
  return id !== "uploaded_pdf";
}

export function isCloseKey(key: string): boolean {
  return key === "Escape" || key === "Esc";
}

/** True when the browser can open the device share sheet. */
export function canNativeShare(nav: { share?: unknown } | null | undefined): boolean {
  return !!nav && typeof nav.share === "function";
}

/** Title Case labels for the header icons (tooltips and screen readers). */
export const VIEWER_ACTIONS = ["Download", "Share", "Print", "Close"] as const;
