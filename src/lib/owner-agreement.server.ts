// Owner agreements on the one eSign engine (esign.server.ts). Server only.
//
// Staff fill the form, preview (fingerprint = SHA-256 of the rendered body),
// then Send creates a public.agreements row (source 'owner', partner_id set)
// with a single-use 30-day signing link and Keisha Cross's pre-applied
// countersignature. Nothing is emailed or texted unless staff click Email
// Link. The owner signs at /owner-sign/<token> or in the owner portal; both
// call completeSigning, which archives the PDF to the owner's documents and
// calls onOwnerAgreementSigned (payout split from the signed terms, audited).
import type { Actor } from "@/lib/roles.server";
import {
  AGREEMENT_NUMBER_PLACEHOLDER,
  OWNER_AGREEMENT_SOURCE,
  OWNER_AGREEMENT_TITLE,
  OWNER_AGREEMENT_VERSION,
  OWNER_COMPANY_SIGNER,
  OWNER_LINK_TTL_DAYS,
  ownerAgreementNumber,
  ownerSharePct,
  renderOwnerAgreement,
  signedOwnerSplit,
  type OwnerAgreementForm,
} from "@/lib/owner-agreement";

export const OWNER_MIGRATION_PENDING =
  "Owner agreements need the database update (migration 20261202040000_owner_agreements_esign) before they can be sent.";
export const OWNER_STALE_PREVIEW = "The agreement changed since your preview. Preview it again before sending.";

export async function ownerPreview(form: OwnerAgreementForm) {
  const { sha256Hex } = await import("@/lib/esign-pdf.server");
  const { body, merge } = renderOwnerAgreement(form);
  const fingerprint = await sha256Hex(`${OWNER_AGREEMENT_VERSION}\n${body}`);
  return { body, merge, fingerprint };
}

export async function ownerPreviewPdf(form: OwnerAgreementForm): Promise<{ bytes: Uint8Array; fingerprint: string }> {
  const { renderPreviewPdf } = await import("@/lib/esign-pdf.server");
  const p = await ownerPreview(form);
  const bytes = await renderPreviewPdf({
    title: OWNER_AGREEMENT_TITLE,
    body: p.body.split(AGREEMENT_NUMBER_PLACEHOLDER).join("Assigned At Send"),
    fingerprint: p.fingerprint,
    templateLabel: "Owner Agreement v1",
    companySignerName: OWNER_COMPANY_SIGNER.name,
    companySignerTitle: OWNER_COMPANY_SIGNER.title,
    generatedAt: new Date().toISOString(),
    signerRole: "Owner",
  });
  return { bytes, fingerprint: p.fingerprint };
}

function isSourceCheckError(err: { message?: string; code?: string } | null | undefined): boolean {
  const m = String(err?.message ?? "");
  return err?.code === "23514" || err?.code === "42703" || /agreements_source_chk|partner_id/.test(m);
}

/** Create the agreement and its signing link. Sends nothing. */
export async function issueOwnerAgreement(
  admin: any,
  args: { form: OwnerAgreementForm; fingerprint: string; actor: Actor | null; createdBy: string | null; siteUrl: string },
): Promise<{ id: string; url: string; agreementNumber: string }> {
  // No owner record is allowed (a potential owner). The split is set on signing only when one is linked.
  let partner: { id: string } | null = null;
  if (args.form.partnerId) {
    const { data, error: pErr } = await admin.from("partners").select("id,name").eq("id", args.form.partnerId).maybeSingle();
    if (pErr) throw new Error(pErr.message);
    if (!data) throw new Error("Owner not found");
    partner = data as { id: string };
  }
  const prep = await ownerPreview(args.form);
  if (prep.fingerprint !== args.fingerprint) throw new Error(OWNER_STALE_PREVIEW);

  const { randomToken, hashToken } = await import("@/lib/esign.server");
  const token = randomToken();
  const tokenHash = await hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + OWNER_LINK_TTL_DAYS * 24 * 3600 * 1000).toISOString();
  const id = crypto.randomUUID();
  const agreementNumber = ownerAgreementNumber(id, now);
  const body = prep.body.split(AGREEMENT_NUMBER_PLACEHOLDER).join(agreementNumber);
  const terms = { ...args.form.terms, ownerSharePct: ownerSharePct(args.form.terms.feePct) };
  const { error } = await admin.from("agreements").insert({
    id,
    source: OWNER_AGREEMENT_SOURCE,
    partner_id: partner?.id ?? null,
    title: OWNER_AGREEMENT_TITLE,
    company_signer_name: OWNER_COMPANY_SIGNER.name,
    company_signer_title: OWNER_COMPANY_SIGNER.title,
    body,
    merge_data: { ...prep.merge, agreement_number: agreementNumber },
    metadata: {
      template: { key: OWNER_AGREEMENT_VERSION, fingerprint: prep.fingerprint },
      owner_agreement: {
        partner_id: partner?.id ?? null,
        agreement_number: agreementNumber,
        effective_date: args.form.effectiveDate,
        owner: { name: args.form.ownerName, title: args.form.ownerTitle || null, address: args.form.address, email: args.form.email, phone: args.form.phone },
        vehicles: args.form.vehicles,
        terms,
      },
    },
    status: "sent",
    token_hash: tokenHash,
    token_expires_at: expires,
    sent_at: now.toISOString(),
    signer_email: args.form.email,
    signer_name: null,
    created_by: args.createdBy,
  });
  if (error) {
    if (isSourceCheckError(error)) throw new Error(OWNER_MIGRATION_PENDING);
    throw new Error(error.message);
  }
  const { data: rec, error: rErr } = await admin.from("esign_recipients").insert({
    document_id: id,
    name: args.form.ownerName,
    email: args.form.email,
    phone: args.form.phone,
    role: "signer",
    signing_order: 1,
    status: "sent",
    sent_at: now.toISOString(),
    token_hash: tokenHash,
    token_expires_at: expires,
  }).select("id").single();
  if (rErr) throw new Error(rErr.message);
  const { rememberSigningToken } = await import("@/lib/agreement-resend.server");
  await rememberSigningToken(admin, rec?.id as string | undefined, token);
  const { logAudit } = await import("@/lib/audit.server");
  await logAudit(args.actor, {
    action: "document.created",
    summary: `Owner agreement ${agreementNumber} created (fee ${args.form.terms.feePct}%)`,
    entityType: "esign_document",
    entityId: id,
    metadata: { partner_id: partner?.id ?? null, terms },
  });
  return { id, url: `${args.siteUrl}/owner-sign/${token}`, agreementNumber };
}

/** The current signing link for an unsigned owner agreement (staff Copy Link / Email Link). */
export async function ownerSigningLink(admin: any, id: string, siteUrl: string): Promise<{ url: string; email: string | null; name: string | null }> {
  const { data: ag } = await admin.from("agreements").select("id,source,status,token_expires_at").eq("id", id).maybeSingle();
  if (!ag || ag.source !== "owner") throw new Error("Owner agreement not found");
  if (!["sent", "viewed"].includes(String(ag.status))) throw new Error("This agreement is not waiting for a signature");
  if (ag.token_expires_at && new Date(ag.token_expires_at).getTime() < Date.now()) throw new Error("This signing link has expired. Void it and send a new agreement.");
  const { data: rec } = await admin.from("esign_recipients").select("link_token,email,name").eq("document_id", id).eq("role", "signer").maybeSingle();
  if (!rec?.link_token) throw new Error("The signing link is not available. Void it and send a new agreement.");
  return { url: `${siteUrl}/owner-sign/${rec.link_token}`, email: rec.email ?? null, name: rec.name ?? null };
}

/**
 * Documents Resend (t957u): a new link for an unsigned owner agreement. The
 * old link stops working (its token hash is replaced). Emails nothing.
 */
export async function rotateOwnerLink(admin: any, id: string, siteUrl: string, actor: Actor | null): Promise<{ url: string; email: string | null; name: string | null }> {
  const { data: ag } = await admin.from("agreements").select("id,source,status").eq("id", id).maybeSingle();
  if (!ag || ag.source !== "owner") throw new Error("Owner agreement not found");
  if (!["sent", "viewed"].includes(String(ag.status))) throw new Error("This agreement is not waiting for a signature");
  const { randomToken, hashToken } = await import("@/lib/esign.server");
  const token = randomToken();
  const tokenHash = await hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + OWNER_LINK_TTL_DAYS * 24 * 3600 * 1000).toISOString();
  const { data: upd, error } = await admin.from("agreements")
    .update({ token_hash: tokenHash, token_expires_at: expires, sent_at: now.toISOString() })
    .eq("id", id).in("status", ["sent", "viewed"]).select("id");
  if (error || !(upd ?? []).length) throw new Error("This agreement changed. Refresh and try again.");
  const { data: rec } = await admin.from("esign_recipients")
    .update({ token_hash: tokenHash, token_expires_at: expires, token_revoked_at: null, sent_at: now.toISOString(), link_token: token })
    .eq("document_id", id).eq("role", "signer").neq("status", "signed").select("email,name").maybeSingle();
  const { logAudit } = await import("@/lib/audit.server");
  await logAudit(actor, { action: "document.link_reissued", summary: "Owner agreement link replaced; the old link no longer works", entityType: "esign_document", entityId: id });
  return { url: `${siteUrl}/owner-sign/${token}`, email: rec?.email ?? null, name: rec?.name ?? null };
}

export function ownerLinkEmail(args: { name: string | null; url: string }): { subject: string; html: string } {
  const first = (args.name ?? "").trim().split(/\s+/)[0] || "there";
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
  return {
    subject: "Your Owner Agreement Is Ready To Sign",
    html: `<p>Hi ${esc(first)},</p><p>Your REAL RENTALS vehicle management agreement is ready. Please review it and sign online:</p><p><a href="${esc(args.url)}">Review And Sign</a></p><p>This link is for you only and expires in ${OWNER_LINK_TTL_DAYS} days. Questions? Reply to this email.</p><p>REAL RENTALS · (888) 833-8280 · team@drivereal.com</p>`,
  };
}

export type OwnerSigningView = {
  id: string;
  title: string;
  body: string;
  status: string;
  signerName: string | null;
  companySigner: string;
  expired: boolean;
} | null;

async function viewFromRow(admin: any, ag: any, tokenHash: string | null): Promise<OwnerSigningView> {
  if (!ag || ag.source !== "owner") return null;
  if (!["sent", "viewed", "signing", "signed"].includes(String(ag.status))) return null;
  const expired = Boolean(ag.token_expires_at && new Date(ag.token_expires_at).getTime() < Date.now());
  if (!expired && ag.status === "sent") {
    const now = new Date().toISOString();
    await admin.from("agreements").update({ status: "viewed", viewed_at: now }).eq("id", ag.id).eq("status", "sent");
    if (tokenHash) await admin.from("esign_recipients").update({ status: "viewed", viewed_at: now }).eq("document_id", ag.id).eq("token_hash", tokenHash).eq("role", "signer");
  }
  const owner = (ag.metadata as any)?.owner_agreement?.owner;
  return {
    id: ag.id,
    title: ag.title,
    body: ag.body,
    status: ag.status === "sent" ? "viewed" : ag.status,
    signerName: owner?.name ?? null,
    companySigner: ag.company_signer_name,
    expired,
  };
}

const VIEW_COLS = "id,source,title,body,status,company_signer_name,token_expires_at,metadata,partner_id";

export async function ownerAgreementByToken(admin: any, token: string): Promise<OwnerSigningView> {
  const { hashToken } = await import("@/lib/esign.server");
  const hash = await hashToken(token);
  const { data: ag } = await admin.from("agreements").select(VIEW_COLS).eq("token_hash", hash).maybeSingle();
  return viewFromRow(admin, ag, hash);
}

export async function signOwnerByToken(
  admin: any,
  args: { token: string; signerName: string; adoption: import("@/lib/signature-adoption").SigningAdoption; ip: string | null; userAgent: string | null },
) {
  const { hashToken, completeSigning } = await import("@/lib/esign.server");
  const hash = await hashToken(args.token);
  const { data: ag } = await admin.from("agreements").select("id,source,body,status,token_expires_at").eq("token_hash", hash).maybeSingle();
  if (!ag || ag.source !== "owner") throw new Error("This signing link is no longer valid");
  if (ag.token_expires_at && new Date(ag.token_expires_at).getTime() < Date.now()) throw new Error("This signing link has expired. Please ask us to send a new one.");
  return finishOwnerSigning(admin, completeSigning, { id: ag.id, body: ag.body, tokenHash: hash, authMethod: "email_link", ...args });
}

/** Owner portal signing: the caller's own owner record must be on the agreement. */
export async function signOwnerInPortal(
  admin: any,
  args: { partnerId: string; agreementId: string; signerName: string; adoption: import("@/lib/signature-adoption").SigningAdoption; ip: string | null; userAgent: string | null },
) {
  const { completeSigning } = await import("@/lib/esign.server");
  const { data: ag } = await admin.from("agreements").select("id,source,body,status,partner_id,metadata").eq("id", args.agreementId).maybeSingle();
  const owns = ag && ag.source === "owner" && (ag.partner_id === args.partnerId || (ag.metadata as any)?.owner_agreement?.partner_id === args.partnerId);
  if (!owns) throw new Error("Agreement not found");
  return finishOwnerSigning(admin, completeSigning, { id: ag.id, body: ag.body, tokenHash: null, authMethod: "portal", ...args });
}

async function finishOwnerSigning(
  admin: any,
  completeSigning: typeof import("@/lib/esign.server").completeSigning,
  a: { id: string; body: string; tokenHash: string | null; authMethod: "email_link" | "portal"; signerName: string; adoption: import("@/lib/signature-adoption").SigningAdoption; ip: string | null; userAgent: string | null },
) {
  const { adoptionProblems } = await import("@/lib/signature-adoption");
  const name = a.signerName.trim();
  if (name.length < 2) throw new Error("Enter your full legal name.");
  if (!a.adoption?.initials) throw new Error("Adopt your initials.");
  const problems = adoptionProblems(a.body, a.adoption as any, name);
  if (problems.length) throw new Error(problems[0]);
  const r = await completeSigning(admin, { id: a.id, tokenHash: a.tokenHash, signerName: name, ip: a.ip, userAgent: a.userAgent, authMethod: a.authMethod, adoption: a.adoption });
  if (r.result === "won" || r.result === "already_signed") return { ok: true as const, archived: r.archived ?? null };
  if (r.result === "in_progress") throw new Error("Your signature is being recorded. Please wait a moment and refresh.");
  if (r.result === "voided") throw new Error("This agreement was cancelled. Please contact our team.");
  if (r.result === "expired") throw new Error("This signing link has expired. Please ask us to send a new one.");
  throw new Error("This signing link is no longer valid");
}

/**
 * After signing: the owner's payout split becomes the signed owner share
 * (100 minus the management fee), with an audit_log entry. Dolmar decision
 * (relayed Dec 1 2026): automatic, logged.
 */
export async function onOwnerAgreementSigned(admin: any, id: string): Promise<void> {
  const { data: ag } = await admin.from("agreements").select("id,source,status,metadata,partner_id").eq("id", id).maybeSingle();
  if (!ag || ag.source !== "owner" || ag.status !== "signed") return;
  const partnerId = ag.partner_id ?? (ag.metadata as any)?.owner_agreement?.partner_id;
  const split = signedOwnerSplit(ag.metadata);
  if (split === null) return;
  const { logAudit: audit } = await import("@/lib/audit.server");
  if (!partnerId) {
    await audit(null, {
      action: "partner.split.not_linked",
      summary: `Owner agreement signed with no owner record linked; set the ${split}% owner share when the owner is added`,
      entityType: "esign_document",
      entityId: id,
      metadata: { owner_share_pct: split },
    });
    return;
  }
  const { data: before } = await admin.from("partners").select("revenue_split_pct").eq("id", partnerId).maybeSingle();
  const { error } = await admin.from("partners").update({ revenue_split_pct: split }).eq("id", partnerId);
  const { logAudit } = await import("@/lib/audit.server");
  await logAudit(null, {
    action: "partner.split.set_from_agreement",
    summary: error ? "Owner agreement signed, but the payout split could not be updated" : `Owner payout split set to ${split}% from the signed owner agreement`,
    entityType: "partner",
    entityId: partnerId,
    metadata: { agreement_id: id, previous: before?.revenue_split_pct ?? null, owner_share_pct: split, error: error?.message ?? null },
  });
}

export type OwnerAgreementRow = {
  id: string;
  partnerId: string | null;
  agreementNumber: string | null;
  ownerName: string | null;
  email: string | null;
  feePct: number | null;
  status: string;
  archiveStatus: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
  expiresAt: string | null;
};

export function toOwnerAgreementRow(r: any): OwnerAgreementRow {
  const oa = (r.metadata as any)?.owner_agreement ?? {};
  return {
    id: r.id,
    partnerId: r.partner_id ?? oa.partner_id ?? null,
    agreementNumber: oa.agreement_number ?? null,
    ownerName: oa.owner?.name ?? null,
    email: r.signer_email ?? oa.owner?.email ?? null,
    feePct: Number.isFinite(Number(oa.terms?.feePct)) ? Number(oa.terms.feePct) : null,
    status: r.status,
    archiveStatus: r.archive_status ?? null,
    sentAt: r.sent_at ?? null,
    viewedAt: r.viewed_at ?? null,
    signedAt: r.signed_at ?? null,
    expiresAt: r.token_expires_at ?? null,
  };
}

const LIST_COLS = "id,status,archive_status,sent_at,viewed_at,signed_at,token_expires_at,signer_email,metadata,created_at";

/** Owner agreements, newest first. Reads by source so it works before partner_id exists. */
export async function listOwnerAgreements(admin: any, partnerId?: string | null): Promise<OwnerAgreementRow[]> {
  let q = admin.from("agreements").select(LIST_COLS).eq("source", "owner").order("created_at", { ascending: false }).limit(200);
  if (partnerId) q = q.contains("metadata", { owner_agreement: { partner_id: partnerId } });
  const { data, error } = await q;
  if (error) return [];
  return (data ?? []).map(toOwnerAgreementRow);
}

export async function ownerAgreementPdf(admin: any, id: string, partnerId: string | null): Promise<{ base64: string; fileName: string }> {
  const { data: ag } = await admin.from("agreements").select("id,source,status,document_id,archive_status,metadata").eq("id", id).maybeSingle();
  if (!ag || ag.source !== "owner") throw new Error("Agreement not found");
  if (partnerId && (ag.metadata as any)?.owner_agreement?.partner_id !== partnerId) throw new Error("Agreement not found");
  if (ag.status !== "signed") throw new Error("This agreement hasn't been signed yet");
  if (!ag.document_id || ag.archive_status !== "archived") throw new Error("The signed PDF hasn't been saved yet. Use Retry to save it.");
  const { data: doc } = await admin.from("documents").select("storage_bucket,storage_path").eq("id", ag.document_id).maybeSingle();
  if (!doc) throw new Error("The signed PDF record is missing");
  const { data: file, error } = await admin.storage.from(doc.storage_bucket).download(doc.storage_path);
  if (error || !file) throw new Error("The signed PDF could not be loaded");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin), fileName: `REAL-RENTALS-Owner-Agreement-${String(ag.id).slice(0, 8)}.pdf` };
}
