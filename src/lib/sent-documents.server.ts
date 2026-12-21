// Admin Documents (Dolmar t957u): record search, the one Sent list across
// every document type, and its row actions. Every action goes through the
// existing engine pieces (esign.server.ts voidDocument, agreement-resend
// resendAgreementSigners, owner-agreement.server.ts); nothing here signs.
import type { Actor } from "@/lib/roles.server";
import { documentStatusLabel, documentTypeLabel, sentActions, type LinkKind, type SentActions } from "@/lib/document-templates";
import { assertCanOpen, isOwnerOnly, visibleDocuments } from "@/lib/owner-only-docs";
import type { StaffTier } from "@/lib/roles";

export type RecordOption = { id: string; label: string; sub: string; name: string; email: string | null; phone: string | null; applicationId: string | null };

function like(q: string): string {
  return `%${q.replace(/[%_,().:"'\\]/g, " ").trim()}%`;
}

/** Staff search for the Recipient step's record link. Up to 20 rows. */
export async function searchRecords(admin: any, kind: Exclude<LinkKind, "none">, q: string, opts: { activeOnly?: boolean } = {}): Promise<RecordOption[]> {
  const term = q.trim();
  if (kind === "driver") {
    let query = admin.from("applications").select("id,full_name,email,phone,status").is("deleted_at", null).order("created_at", { ascending: false }).limit(20);
    if (term) query = query.or(`full_name.ilike.${like(term)},email.ilike.${like(term)}`);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return ((data ?? []) as any[]).map((a) => ({ id: a.id, label: a.full_name || a.email || "Driver", sub: [a.email, a.status].filter(Boolean).join(" · "), name: a.full_name ?? "", email: a.email ?? null, phone: a.phone ?? null, applicationId: a.id }));
  }
  if (kind === "owner") {
    let query = admin.from("partners").select("id,name,business_name,email,phone,status").order("name").limit(20);
    if (term) query = query.or(`name.ilike.${like(term)},email.ilike.${like(term)},business_name.ilike.${like(term)}`);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return ((data ?? []) as any[]).map((p) => ({ id: p.id, label: p.business_name || p.name || "Owner", sub: [p.email, p.status].filter(Boolean).join(" · "), name: p.name ?? "", email: p.email ?? null, phone: p.phone ?? null, applicationId: null }));
  }
  // Rentals: newest first, searched by the renter's name or email.
  let appIds: string[] | null = null;
  if (term) {
    const { data } = await admin.from("applications").select("id").is("deleted_at", null).or(`full_name.ilike.${like(term)},email.ilike.${like(term)}`).limit(50);
    appIds = ((data ?? []) as any[]).map((a) => a.id);
    if (!appIds.length) return [];
  }
  let query = admin.from("rentals").select("id,application_id,vehicle_id,status,start_date").order("created_at", { ascending: false }).limit(20);
  if (appIds) query = query.in("application_id", appIds);
  // Swap Addendum: only active rentals can be swapped.
  if (opts.activeOnly) query = query.eq("status", "active");
  const { data: rentals, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (rentals ?? []) as any[];
  const ids = [...new Set(rows.map((r) => r.application_id).filter(Boolean))];
  const vids = [...new Set(rows.map((r) => r.vehicle_id).filter(Boolean))];
  const [{ data: apps }, { data: cars }] = await Promise.all([
    ids.length ? admin.from("applications").select("id,full_name,email,phone").in("id", ids) : Promise.resolve({ data: [] }),
    vids.length ? admin.from("vehicles").select("id,license_plate,vin").in("id", vids) : Promise.resolve({ data: [] }),
  ]);
  const appBy = new Map(((apps ?? []) as any[]).map((a) => [a.id, a]));
  const carBy = new Map(((cars ?? []) as any[]).map((v) => [v.id, v]));
  return rows.map((r) => {
    const a = appBy.get(r.application_id) ?? {};
    const v = carBy.get(r.vehicle_id);
    const car = v ? [v.license_plate, v.vin ? `VIN ${String(v.vin).slice(-6)}` : null].filter(Boolean).join(" · ") : "";
    return { id: r.id, label: a.full_name || "Rental", sub: [car, r.status].filter(Boolean).join(" · "), name: a.full_name ?? "", email: a.email ?? null, phone: a.phone ?? null, applicationId: r.application_id ?? null };
  });
}

/** Resolves a Recipient link to the driver application it belongs to (checked server-side). */
export async function resolveLink(admin: any, link: { kind: LinkKind; id?: string | null }): Promise<{ applicationId: string | null; link: { kind: LinkKind; id: string | null } }> {
  if (link.kind === "none" || !link.id) return { applicationId: null, link: { kind: "none", id: null } };
  if (link.kind === "driver") {
    const { data } = await admin.from("applications").select("id,deleted_at").eq("id", link.id).maybeSingle();
    if (!data || data.deleted_at) throw new Error("Driver not found");
    return { applicationId: data.id, link: { kind: "driver", id: data.id } };
  }
  if (link.kind === "rental") {
    const { data } = await admin.from("rentals").select("id,application_id").eq("id", link.id).maybeSingle();
    if (!data) throw new Error("Rental not found");
    return { applicationId: data.application_id ?? null, link: { kind: "rental", id: data.id } };
  }
  const { data } = await admin.from("partners").select("id").eq("id", link.id).maybeSingle();
  if (!data) throw new Error("Owner not found");
  return { applicationId: null, link: { kind: "owner", id: data.id } };
}

export type SentDocumentRow = {
  id: string;
  type: string;
  title: string;
  number: string | null;
  recipientName: string | null;
  recipientEmail: string | null;
  status: ReturnType<typeof documentStatusLabel>;
  sentAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
  feePct: number | null;
  applicationId: string | null;
  actions: SentActions;
  /** Owner Only: listed for the Owner tier only (owner-only-docs.ts). */
  ownerOnly: boolean;
};

export const SENT_COLS = [
  "id", "source", "title", "status", "signer_name", "signer_email", "application_id", "archive_status", "document_id",
  "created_at", "sent_at", "viewed_at", "signed_at", "token_expires_at",
  "driver_name:merge_data->>driver_name",
  "amendment_kind:metadata->amendment->>kind",
  "has_amendment:metadata->amendment",
  "owner_number:metadata->owner_agreement->>agreement_number",
  "owner_name:metadata->owner_agreement->owner->>name",
  "owner_fee:metadata->owner_agreement->terms->>feePct",
  "doc_recipient_name:metadata->documents->recipient->>name",
  "doc_template:metadata->documents->>template",
  "owner_only_flag:metadata->>owner_only",
].join(",");

export function toSentRow(r: any, signer: { name?: string | null; email?: string | null } | undefined, now = Date.now()): SentDocumentRow {
  const metadata = {
    ...(r.has_amendment ? { amendment: { kind: r.amendment_kind ?? undefined } } : {}),
    ...(r.doc_template ? { documents: { template: r.doc_template } } : {}),
  };
  const facts = { source: r.source, metadata, status: r.status, token_expires_at: r.token_expires_at, archive_status: r.archive_status };
  const fee = Number(r.owner_fee);
  return {
    id: r.id,
    type: documentTypeLabel(facts),
    title: r.title ?? "",
    number: r.owner_number ?? null,
    recipientName: signer?.name || r.signer_name || r.doc_recipient_name || r.owner_name || r.driver_name || null,
    recipientEmail: signer?.email || r.signer_email || null,
    status: documentStatusLabel(facts, now),
    sentAt: r.sent_at ?? r.created_at ?? null,
    viewedAt: r.viewed_at ?? null,
    signedAt: r.signed_at ?? null,
    feePct: r.source === "owner" && Number.isFinite(fee) ? fee : null,
    applicationId: r.application_id ?? null,
    actions: sentActions(facts, now),
    ownerOnly: isOwnerOnly(r),
  };
}

/**
 * Opening or acting on one document from Documents. Owner Only documents are
 * refused for every tier but the Owner with the same error as a missing one.
 */
export async function assertDocumentAccess(admin: any, id: string, tier: StaffTier): Promise<void> {
  const { data } = await admin.from("agreements").select("id,metadata").eq("id", id).maybeSingle();
  if (!data) throw new Error("Document not found");
  assertCanOpen(data, tier);
}

/** The one Sent list: every agreement and document, newest first. Owner Only rows only for the Owner. */
export async function listSent(admin: any, limit = 200, tier: StaffTier = "manager"): Promise<SentDocumentRow[]> {
  const { data, error } = await admin.from("agreements").select(SENT_COLS).neq("status", "draft").order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  const rows = visibleDocuments((data ?? []) as any[], tier);
  const ids = rows.map((r) => r.id);
  const signers = new Map<string, { name: string | null; email: string | null }>();
  if (ids.length) {
    const { data: recs } = await admin.from("esign_recipients").select("document_id,name,email,signing_order").in("document_id", ids).eq("role", "signer").order("signing_order", { ascending: true });
    for (const s of (recs ?? []) as any[]) if (!signers.has(s.document_id)) signers.set(s.document_id, { name: s.name ?? null, email: s.email ?? null });
  }
  return rows.map((r) => toSentRow(r, signers.get(r.id)));
}

async function rowFor(admin: any, id: string): Promise<any> {
  const { data } = await admin.from("agreements").select("id,source,status,token_expires_at,archive_status,document_id,metadata").eq("id", id).maybeSingle();
  if (!data) throw new Error("Document not found");
  return data;
}

/** Copy Link: the current link for the first signer. */
export async function documentLink(admin: any, id: string, siteUrl: string): Promise<{ url: string }> {
  const ag = await rowFor(admin, id);
  if (!sentActions(ag).copyLink) throw new Error("This document is not waiting for a signature. Use Resend for a new link.");
  if (ag.source === "owner") {
    const { ownerSigningLink } = await import("@/lib/owner-agreement.server");
    return { url: (await ownerSigningLink(admin, id, siteUrl)).url };
  }
  const { data: recs } = await admin.from("esign_recipients").select("link_token,signing_order,status").eq("document_id", id).eq("role", "signer").order("signing_order", { ascending: true });
  const rec = ((recs ?? []) as any[]).find((r) => r.status !== "signed" && r.link_token);
  if (!rec) throw new Error("This link is not on file. Use Resend for a new link.");
  return { url: `${siteUrl.replace(/\/$/, "")}/sign/${rec.link_token}` };
}

async function emailOwnerLink(admin: any, id: string, l: { url: string; email: string | null; name: string | null }, actor: Actor | null): Promise<void> {
  if (!l.email) throw new Error("This agreement has no email");
  const { ownerLinkEmail } = await import("@/lib/owner-agreement.server");
  const { sendEmail } = await import("@/lib/email.server");
  const copy = ownerLinkEmail({ name: l.name, url: l.url });
  const r: any = await sendEmail({ to: l.email, subject: copy.subject, html: copy.html, replyTo: "team@drivereal.com" });
  const ok = Boolean(r?.ok);
  await admin.from("agreements").update({ email_status: ok ? "sent" : "failed", email_error: ok ? null : String(r?.error ?? "Email send failed").slice(0, 300), email_attempted_at: new Date().toISOString() }).eq("id", id);
  const { logAudit } = await import("@/lib/audit.server");
  await logAudit(actor, { action: ok ? "document.sent" : "document.delivery_failed", summary: ok ? "Owner agreement link emailed by staff" : "Owner agreement link email failed", entityType: "esign_document", entityId: id });
  if (!ok) throw new Error(String(r?.error ?? "The email could not be sent"));
}

async function emailViaResend(admin: any, ag: any, actor: Actor | null, siteUrl: string, forceNewLink: boolean): Promise<{ url: string | null; email: string }> {
  const { resendAgreementSigners, SignerResendError } = await import("@/lib/agreement-resend.server");
  // A document sent from Documents to a named recipient emails only that person.
  const fromDocuments = ag.source === "standalone" && (ag.metadata as any)?.documents;
  const deliverSigning = fromDocuments
    ? async (a: any, x: any) => (await import("@/lib/esign.server")).deliverSigningLink(a, { ...x, applicationId: null, phone: null, allowSms: false })
    : undefined;
  try {
    const r = await resendAgreementSigners(admin, { agreementId: ag.id, channels: "email", actor, source: "staff", siteUrl, setStatusSent: false, forceNewLink, ...(deliverSigning ? { deliverSigning } : {}) });
    if (r.delivery.email !== "sent") throw new Error("The link was saved, but the email did not send. Use Copy Link.");
    return { url: r.url, email: r.delivery.email };
  } catch (e) {
    if (e instanceof SignerResendError) throw new Error(e.message);
    throw e;
  }
}

/** Email Link: emails the current link (no text, no new link). */
export async function emailDocumentLink(admin: any, id: string, actor: Actor | null, siteUrl: string): Promise<{ ok: true }> {
  const ag = await rowFor(admin, id);
  if (!sentActions(ag).emailLink) throw new Error("This document is not waiting for a signature. Use Resend for a new link.");
  if (ag.source === "owner") {
    const { ownerSigningLink } = await import("@/lib/owner-agreement.server");
    await emailOwnerLink(admin, id, await ownerSigningLink(admin, id, siteUrl), actor);
    return { ok: true };
  }
  await emailViaResend(admin, ag, actor, siteUrl, false);
  return { ok: true };
}

/**
 * Resend: the old link stops working and a new one is emailed (staff click).
 * The document itself is kept, so the signed terms and any rental or swap
 * tied to it are unchanged.
 */
export async function resendDocument(admin: any, id: string, actor: Actor | null, siteUrl: string): Promise<{ url: string | null }> {
  const ag = await rowFor(admin, id);
  if (!sentActions(ag).resend) throw new Error("This document can no longer be resent");
  if (ag.source === "owner") {
    const { rotateOwnerLink } = await import("@/lib/owner-agreement.server");
    const l = await rotateOwnerLink(admin, id, siteUrl, actor);
    await emailOwnerLink(admin, id, l, actor);
    return { url: l.url };
  }
  const r = await emailViaResend(admin, ag, actor, siteUrl, true);
  return { url: r.url };
}

/** Void through the engine. A swap addendum is voided by cancelling its swap on the rental. */
export async function voidSentDocument(admin: any, id: string, actor: Actor): Promise<{ ok: true }> {
  const ag = await rowFor(admin, id);
  if (documentTypeLabel(ag) === "Swap Addendum") throw new Error("Cancel the swap on the rental to void a swap addendum");
  if (!sentActions(ag).void) throw new Error("This document cannot be voided");
  const { voidDocument } = await import("@/lib/esign.server");
  const res = await voidDocument(admin, id, actor);
  if (res === "signed" || res === "signing") throw new Error("This document has already been signed and cannot be voided");
  if (res === "invalid") throw new Error("Document not found");
  return { ok: true };
}

/** Download: the archived signed PDF for any document type. */
export async function signedDocumentPdf(admin: any, id: string): Promise<{ base64: string; fileName: string }> {
  const ag = await rowFor(admin, id);
  if (ag.status !== "signed") throw new Error("This document hasn't been signed yet");
  if (!ag.document_id || ag.archive_status !== "archived") throw new Error("The signed PDF hasn't been saved yet. Use Retry PDF.");
  const { data: doc } = await admin.from("documents").select("storage_bucket,storage_path,file_name").eq("id", ag.document_id).maybeSingle();
  if (!doc) throw new Error("The signed PDF record is missing");
  const { data: file, error } = await admin.storage.from(doc.storage_bucket).download(doc.storage_path);
  if (error || !file) throw new Error("The signed PDF could not be loaded from storage");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const type = documentTypeLabel(ag).replace(/\s+/g, "-");
  return { base64: btoa(bin), fileName: `REAL-RENTALS-${type}-${String(id).slice(0, 8)}.pdf` };
}
