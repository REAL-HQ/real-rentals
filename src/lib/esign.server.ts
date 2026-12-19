// The one eSign engine. Rental agreements (and later standalone documents)
// consume these helpers; nothing else signs, voids or archives.
import { preserveCompletedPdfV1 } from "@/lib/esign-immutable-archive-v1.server";
import { SIGNED_ARCHIVE_V1_ENABLED } from "@/lib/record-rental-live-path";
import { assertSignedArchiveBytes } from "@/lib/signed-archive-protection.server";
import { logAudit } from "@/lib/audit.server";
import type { Actor } from "@/lib/roles.server";
import { renderCompletedPdf, sha256Hex } from "@/lib/esign-pdf.server";
import { signingClosesDocument } from "@/lib/additional-drivers";
import { voidReleasesReservation } from "@/lib/standalone-doc";

export type ClaimResult = "won" | "partial" | "already_signed" | "in_progress" | "voided" | "expired" | "invalid";

export function randomToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
export const hashToken = (t: string) => sha256Hex(t);

const DOC_COLS =
  "id,application_id,vehicle_id,source,title,body,status,company_signer_name,company_signer_title,signer_email,signer_name,signed_at,sent_at,viewed_at,created_at,signer_ip,signer_user_agent,auth_method,merge_data,metadata,archive_attempts,document_id";

type SigningArgs = {
  id: string;
  tokenHash: string | null; // null = portal (ownership already verified) or the last additional driver after their own token was checked
  signerName: string;
  ip: string | null;
  userAgent: string | null;
  authMethod: "email_link" | "portal";
  adoption?: import("@/lib/signature-adoption").SigningAdoption | null;
  recipientId?: string | null;
};

type SignerRow = { id: string; status: string; email: string | null; name: string | null; signing_order: number; token_hash: string | null };

async function signatureEvidence(args: SigningArgs, signedAt: string) {
  if (!args.adoption) return null;
  const evidence = JSON.stringify(args.adoption);
  return { adoption: args.adoption, sha256: await sha256Hex(evidence), adopted_at: signedAt, name: args.signerName };
}

async function metadataWithSigner(admin: any, id: string, acting: SignerRow, evidence: Record<string, unknown> | null, writeSignature: boolean) {
  const { data: cur } = await admin.from("agreements").select("metadata").eq("id", id).maybeSingle();
  const prev = ((cur?.metadata as Record<string, unknown> | null) ?? {});
  const prior = Array.isArray(prev.signers) ? prev.signers : [];
  return {
    ...prev,
    signers: [...prior.filter((s) => (s as { recipient_id?: string })?.recipient_id !== acting.id), { recipient_id: acting.id, email: acting.email, ...(evidence ?? {}) }],
    ...(writeSignature && evidence ? { signature: evidence } : {}),
  };
}

async function stampRecipient(admin: any, args: SigningArgs, recipientId: string, signedAt: string) {
  await admin.from("esign_recipients").update({
    status: "signed", signed_at: signedAt, ip: args.ip, user_agent: args.userAgent, auth_method: args.authMethod, token_revoked_at: signedAt,
  }).eq("id", recipientId);
}

async function stampAdditionalDriverSigned(admin: any, applicationId: string | null, email: string | null, signedAt: string) {
  if (!applicationId || !email) return;
  await admin.from("rental_additional_drivers").update({ signed_at: signedAt })
    .eq("application_id", applicationId).eq("email", email.trim().toLowerCase()).is("signed_at", null);
}

/** Atomic claim + signature commit. Exactly one concurrent caller wins the final signature. */
export async function completeSigning(
  admin: any,
  args: SigningArgs,
): Promise<{ result: ClaimResult; archived?: boolean }> {
  const { data: signerRows } = await admin
    .from("esign_recipients")
    .select("id,status,email,name,signing_order,token_hash,role")
    .eq("document_id", args.id)
    .eq("role", "signer");
  const signers = (signerRows ?? []) as SignerRow[];
  const acting = args.recipientId
    ? signers.find((s) => s.id === args.recipientId) ?? null
    : args.tokenHash
      ? signers.find((s) => s.token_hash === args.tokenHash) ?? null
      : signers.find((s) => s.signing_order === 1) ?? signers[0] ?? null;
  if (signers.length > 1 && !acting) throw new Error("This signing link is no longer valid");
  if (acting && args.tokenHash && acting.token_hash !== args.tokenHash) throw new Error("This signing link is no longer valid");
  const closes = signingClosesDocument(signers, acting?.id ?? null);
  const { data: agToken } = await admin.from("agreements").select("token_hash,application_id").eq("id", args.id).maybeSingle();
  const tokenIsAgreement = args.tokenHash != null && agToken?.token_hash === args.tokenHash;
  // An additional driver's link is not agreements.token_hash. Recording it
  // before they are the last signer must not claim the document.
  if (!closes && acting && args.tokenHash && !tokenIsAgreement) {
    const signedAt = new Date().toISOString();
    const evidence = await signatureEvidence(args, signedAt);
    const metadata = await metadataWithSigner(admin, args.id, acting, evidence, false);
    await admin.from("agreements").update({ metadata }).eq("id", args.id);
    await stampRecipient(admin, args, acting.id, signedAt);
    await stampAdditionalDriverSigned(admin, agToken?.application_id ?? null, acting.email, signedAt);
    await logAudit(null, { action: "document.signer_signed", summary: "Additional driver signed; other signatures are still open", entityType: "esign_document", entityId: args.id });
    return { result: "partial" };
  }

  // The last additional driver has already matched their recipient token.
  // esign_claim only knows the agreement token, so this verified recipient
  // uses the same null token the portal uses after its ownership check.
  const claimToken = !closes || tokenIsAgreement || args.tokenHash == null ? args.tokenHash : null;
  const { data: claim, error } = await admin.rpc("esign_claim", { _id: args.id, _token_hash: claimToken });
  if (error) throw new Error("Could not record your signature. Please try again.");
  const result = claim as ClaimResult;
  if (result !== "won") return { result };

  const signedAt = new Date().toISOString();
  const evidence = await signatureEvidence(args, signedAt);
  const primary = signers.find((s) => s.signing_order === 1) ?? null;
  const actingIsPrimary = !acting || acting.signing_order === 1 || signers.length <= 1;
  let metadata: any = acting ? await metadataWithSigner(admin, args.id, acting, evidence, actingIsPrimary) : undefined;
  if (!metadata && evidence) {
    const { data: cur } = await admin.from("agreements").select("metadata").eq("id", args.id).maybeSingle();
    metadata = { ...((cur?.metadata as Record<string, unknown> | null) ?? {}), signature: evidence };
  }
  if (!closes && acting) {
    const { error: upErr } = await admin.from("agreements").update({
      ...(metadata ? { metadata } : {}),
      status: "viewed",
      token_hash: null,
    }).eq("id", args.id).eq("status", "signing");
    if (upErr) {
      await admin.from("agreements").update({ status: "viewed" }).eq("id", args.id).eq("status", "signing");
      throw new Error("Could not record your signature. Please try again.");
    }
    await stampRecipient(admin, args, acting.id, signedAt);
    await stampAdditionalDriverSigned(admin, agToken?.application_id ?? null, acting.email, signedAt);
    await logAudit(null, { action: "document.signer_signed", summary: "Primary signer signed; other signatures are still open", entityType: "esign_document", entityId: args.id });
    return { result: "partial" };
  }
  const signerName = actingIsPrimary ? args.signerName : (primary?.name || args.signerName);
  const { data: ag, error: upErr } = await admin
    .from("agreements")
    .update({
      ...(metadata ? { metadata } : {}),
      status: "signed",
      signed_at: signedAt,
      completed_at: signedAt,
      signer_name: signerName,
      signer_ip: args.ip,
      signer_user_agent: args.userAgent,
      auth_method: args.authMethod,
      token_hash: null,
      archive_status: "pending",
      archive_last_attempt_at: signedAt,
    })
    .eq("id", args.id)
    .eq("status", "signing")
    .select(DOC_COLS)
    .single();
  if (upErr || !ag) {
    // Release the lock so the signer can retry rather than leaving it stuck.
    await admin.from("agreements").update({ status: "viewed" }).eq("id", args.id).eq("status", "signing");
    throw new Error("Could not record your signature. Please try again.");
  }
  if (acting) await stampRecipient(admin, args, acting.id, signedAt);
  else {
    await admin
      .from("esign_recipients")
      .update({ status: "signed", signed_at: signedAt, ip: args.ip, user_agent: args.userAgent, auth_method: args.authMethod, token_revoked_at: signedAt })
      .eq("document_id", args.id)
      .eq("role", "signer");
  }
  if (acting) await stampAdditionalDriverSigned(admin, ag.application_id ?? null, acting.email, signedAt);

  await logAudit(null, {
    action: "document.signed",
    summary: `eSign document signed (${args.authMethod})`,
    entityType: "esign_document",
    entityId: args.id,
    ...(args.adoption ? { metadata: {
      signature: args.adoption.signature.method === "typed" ? `typed:${args.adoption.signature.style}` : "drawn",
      initials: !args.adoption.initials ? "not_required" : args.adoption.initials.method === "typed" ? `typed:${args.adoption.initials.style}` : "drawn",
      acknowledgments: `${args.adoption.acks.filter(Boolean).length}/${args.adoption.acks.length}`,
      evidence_sha256: evidence?.sha256 ?? (metadata as { signature?: { sha256?: string } } | undefined)?.signature?.sha256,
    } } : {}),
  });

  // An updated agreement for an active rental (metadata.amendment) is not a
  // first signing: FLEET gets agreement_amendment_signed instead of the
  // first-signing event, and the reservation check below is skipped.
  const isAmendment = Boolean((ag as any)?.metadata?.amendment);
  const archived = await archiveDocument(admin, ag, null);
  // A third-party PDF is not a rental agreement: no FLEET event, no reservation
  // confirmation, and no reservation fee. The insurer email is sent by the
  // signing handlers after this returns.
  if (ag.source === "standalone") return { result: "won", archived };
  // An owner agreement: no FLEET renter event, no reservation. The signed
  // terms set the owner's payout split (audited). Never fails the signature.
  if (ag.source === "owner") {
    try {
      const { onOwnerAgreementSigned } = await import("@/lib/owner-agreement.server");
      await onOwnerAgreementSigned(admin, args.id);
    } catch (e) {
      console.error("[esign] owner agreement signed hook failed", e);
    }
    return { result: "won", archived };
  }
  // FLEET: renter signed. Never blocks or fails the signature.
  try {
    const { notifyFleetAgreementSigned } = await import("@/lib/fleet-webhook.server");
    if (!isAmendment) await notifyFleetAgreementSigned(admin, args.id);
  } catch (e) {
    console.error("[esign] FLEET notify failed", e);
  }
  if (isAmendment) {
    const kind = (ag as any)?.metadata?.amendment?.kind;
    if (kind === "vehicle_swap") {
      // A vehicle swap agreement: mark the swap signed so staff can complete
      // the handover. The vehicle change itself is a separate staff step.
      // Never fails the signature.
      try {
        const { onSwapSigned } = await import("@/lib/vehicle-swap.server");
        await onSwapSigned(admin, args.id);
      } catch (e) {
        console.error("[esign] vehicle swap signed hook failed", e);
      }
      return { result: "won", archived };
    }
    // Fix the date the new rate starts (never before this signature), apply
    // it when due, and tell FLEET. Never fails the signature.
    try {
      const { onAmendmentSigned } = await import("@/lib/rental-amendment.server");
      await onAmendmentSigned(admin, args.id);
    } catch (e) {
      console.error("[esign] amendment apply failed", e);
    }
    return { result: "won", archived };
  }
  // A signed agreement may complete a reservation (reservation_confirmed).
  try {
    if (ag?.application_id) {
      const { maybeConfirmReservation } = await import("@/lib/reservation-confirmation.server");
      await maybeConfirmReservation(admin, { applicationId: ag.application_id });
    }
  } catch (e) {
    console.error("[esign] reservation confirmation check failed", e);
  }
  // Competing unsigned rental agreements on this car expire once this renter signs.
  try {
    const vehicleId = (ag as any)?.vehicle_id ?? null;
    if (vehicleId && ag?.application_id) {
      const { expireCompetingUnsignedAgreements } = await import("@/lib/rented-vehicle-agreements.server");
      await expireCompetingUnsignedAgreements(admin, {
        vehicleId: String(vehicleId),
        keepApplicationId: String(ag.application_id),
        reason: "another renter signed the rental agreement",
      });
    }
  } catch (e) {
    console.error("[esign] competing agreement expiry failed", e);
  }
  return { result: "won", archived };
}

/**
 * PDF -> hash -> upload -> documents row -> finalize. Storage and DB are not
 * one transaction, so failure is recorded as archive_status='failed' (visible
 * to staff, retried by cron) instead of a silent null.
 */
async function archiveCompletedV1(admin: any, ag: any, actor: Actor | null): Promise<boolean> {
  // Verification of an already finalized PDF stays outside the failure writer.
  // A mismatch throws and does not mark the archived row failed. retryArchive
  // re-enters this check instead of treating archived as success.
  if (ag.archive_status === "archived") {
    const { data: doc, error } = await admin.from("documents").select("id,storage_bucket,storage_path,content_sha256").eq("id", ag.document_id).maybeSingle();
    if (error || !doc) throw new Error("Signed PDF record missing");
    const file = await admin.storage.from(doc.storage_bucket).download(doc.storage_path);
    if (file.error || !file.data) throw new Error("Signed PDF unavailable");
    await assertSignedArchiveBytes(doc, ag, new Uint8Array(await file.data.arrayBuffer()));
    return true;
  }
  const wasFailed = ag.archive_status === "failed";
  try {
    const bodySha = await sha256Hex(ag.body as string);
    const pdf = await renderCompletedPdf({
      id: ag.id,
      title: ag.title,
      body: ag.body,
      bodySha256: bodySha,
      signerName: ag.signer_name,
      signerEmail: ag.signer_email,
      signedAt: ag.signed_at,
      createdAt: ag.created_at,
      sentAt: ag.sent_at,
      viewedAt: ag.viewed_at,
      ip: ag.signer_ip,
      userAgent: ag.signer_user_agent,
      authMethod: ag.auth_method ?? "email_link",
      companySignerName: ag.company_signer_name || "REAL RENTALS",
      companySignerTitle: ag.company_signer_title ?? null,
      adoption: (ag.metadata as any)?.signature?.adoption ?? null,
      adoptionSha256: (ag.metadata as any)?.signature?.sha256 ?? null,
      ...archiveRole(ag),
    });
    const fileSha = await sha256Hex(pdf);
    const identity = await sha256Hex(`completed-v1:${ag.id}:${fileSha}`);
    let documentId: string = ag.document_id ?? `${identity.slice(0, 8)}-${identity.slice(8, 12)}-5${identity.slice(13, 16)}-a${identity.slice(17, 20)}-${identity.slice(20, 32)}`;
    const path = `completed-v1/${documentId}/${fileSha}.pdf`;
    const bucket = admin.storage.from("rental-agreements");
    await preserveCompletedPdfV1({
      upload: (key, bytes, options) => bucket.upload(key, new Blob([bytes as BlobPart], { type: "application/pdf" }), options),
      download: async (key) => {
        const r = await bucket.download(key);
        return { error: r.error, data: r.data ? new Uint8Array(await r.data.arrayBuffer()) : null };
      },
    }, documentId, pdf, fileSha, "completed-v1");
    if (ag.document_id) {
      const { data: current, error } = await admin.from("documents").select("id,storage_path,content_sha256").eq("id", documentId).maybeSingle();
      if (error || !current || current.storage_path !== path || current.content_sha256 !== fileSha) throw new Error("Existing archive identity mismatch");
    }
    if (!ag.document_id) {
      const { data: doc, error: docErr } = await admin
        .from("documents")
        .insert({
          id: documentId,
          content_sha256: fileSha,
          driver_id: ag.application_id,
          kind: "rental_agreement",
          category: "agreement",
          label: signedDocumentLabel(ag),
          storage_bucket: "rental-agreements",
          storage_path: path,
          visibility: ["driver", "admin"],
          file_name: `signed-agreement-${String(ag.id).slice(0, 8)}.pdf`,
          ...ownerDocumentFields(ag),
          mime_type: "application/pdf",
          uploaded_by_role: "system",
        })
        .select("id")
        .single();
      if (docErr || !doc) {
        if (docErr?.code !== "23505") throw new Error(`documents: ${docErr?.message ?? "no row"}`);
        const existing = await admin.from("documents").select("id,driver_id,storage_bucket,storage_path,content_sha256").eq("id", documentId).maybeSingle();
        if (existing.error || !existing.data || existing.data.driver_id !== ag.application_id || existing.data.storage_bucket !== "rental-agreements" || existing.data.storage_path !== path || existing.data.content_sha256 !== fileSha)
          throw new Error("ARCHIVE_CONFLICT: document identity");
      } else if (doc.id !== documentId) throw new Error("ARCHIVE_CONFLICT: inserted document identity");
    }

    const { data: finalized, error: finErr } = await admin
      .from("agreements")
      .update({
        archive_status: "archived",
        archive_error: null,
        archive_attempts: (ag.archive_attempts ?? 0) + 1,
        archive_last_attempt_at: new Date().toISOString(),
        document_id: documentId,
        completed_document_id: documentId,
        sha256: fileSha,
        body_sha256: bodySha,
      })
      .eq("id", ag.id)
      .neq("archive_status", "archived")
      .select(`${DOC_COLS},archive_status,completed_document_id,sha256,body_sha256`)
      .maybeSingle();
    const recovered = finalized ? { data: finalized, error: null } : await admin.from("agreements")
      .select(`${DOC_COLS},archive_status,completed_document_id,sha256,body_sha256`).eq("id", ag.id).maybeSingle();
    const canonical = recovered.data;
    if (recovered.error || !canonical || canonical.archive_status !== "archived")
      throw new Error(`ARCHIVE_INCOMPLETE: ${finErr ? "finalization response failed" : "finalization not confirmed"}`);
    const fields = ["id", "application_id", "vehicle_id", "body", "signed_at", "signer_name", "signer_email", "auth_method"];
    if (fields.some((key) => (canonical[key] ?? null) !== (ag[key] ?? null)) || canonical.document_id !== documentId || canonical.completed_document_id !== documentId || canonical.sha256 !== fileSha || canonical.body_sha256 !== bodySha)
      throw new Error("ARCHIVE_CONFLICT: finalized evidence differs");
    const committedDoc = await admin.from("documents").select("id,driver_id,storage_bucket,storage_path,content_sha256").eq("id", documentId).maybeSingle();
    const d = committedDoc.data;
    if (committedDoc.error || !d || d.driver_id !== ag.application_id || d.storage_bucket !== "rental-agreements" || d.storage_path !== path || d.content_sha256 !== fileSha)
      throw new Error("ARCHIVE_CONFLICT: finalized document version differs");
    const downloaded = await bucket.download(path);
    if (downloaded.error || !downloaded.data) throw new Error("ARCHIVE_INCOMPLETE: finalized bytes unavailable");
    await assertSignedArchiveBytes(d, canonical, new Uint8Array(await downloaded.data.arrayBuffer()));
    if (wasFailed)
      await logAudit(actor, { action: "document.archive_recovered", summary: "Signed document archived after retry", entityType: "esign_document", entityId: ag.id });
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[esign] archive failed", ag.id, msg);
    await admin
      .from("agreements")
      .update({ archive_status: "failed", archive_error: JSON.stringify({ code: msg.startsWith("ARCHIVE_CONFLICT:") ? "ARCHIVE_CONFLICT" : "ARCHIVE_INCOMPLETE", message: msg.slice(0, 350) }), archive_attempts: (ag.archive_attempts ?? 0) + 1, archive_last_attempt_at: new Date().toISOString() })
      .eq("id", ag.id).neq("archive_status", "archived");
    await logAudit(actor, { action: "document.archive_failed", summary: "Signed document could not be archived", entityType: "esign_document", entityId: ag.id, metadata: { error: msg.slice(0, 200) } });
    return false;
  }
}

/**
 * Label of the archived signed PDF. A vehicle swap agreement is filed the way
 * Agreement Filing files a paper swap: "Rental Agreement — Swap (follows …)"
 * (metadata.amendment.document_label, set at send by vehicle-swap.server.ts).
 */
/** The owner (partners.id) an owner agreement is for, from its metadata. */
function ownerPartnerId(ag: any): string | null {
  if (ag?.source !== "owner") return null;
  const id = (ag?.metadata as any)?.owner_agreement?.partner_id;
  return typeof id === "string" && id ? id : null;
}

/** Owner agreements archive to the owner's documents; rentals are unchanged (empty object). */
function ownerDocumentFields(ag: any): Record<string, unknown> {
  if (ag?.source !== "owner") return {};
  const partnerId = ownerPartnerId(ag);
  return {
    ...(partnerId ? { partner_id: partnerId } : {}),
    kind: "owner_agreement",
    label: "Signed Owner Agreement",
    visibility: partnerId ? ["partner", "admin"] : ["admin"],
    file_name: `signed-owner-agreement-${String(ag.id).slice(0, 8)}.pdf`,
  };
}

/** Signature block role for the PDF; rentals pass nothing so their bytes are unchanged. */
function archiveRole(ag: any): { signerRole?: "Owner" } {
  return ag?.source === "owner" ? { signerRole: "Owner" } : {};
}

function signedDocumentLabel(ag: any): string {
  const swapLabel = (ag?.metadata as any)?.amendment?.kind === "vehicle_swap" ? (ag.metadata as any).amendment.document_label : null;
  if (typeof swapLabel === "string" && /^Rental Agreement — Swap/.test(swapLabel)) return swapLabel;
  return ag.source === "rental" ? "Signed rental agreement" : ag.title;
}

export async function archiveDocument(admin: any, ag: any, actor: Actor | null): Promise<boolean> {
  if (ag?.source === "standalone") {
    const { archiveStandaloneDocument } = await import("@/lib/standalone-doc.server");
    return archiveStandaloneDocument(admin, ag, actor);
  }
  // completed-v1 layout is off until Dolmar turns the flag on. Today's archives
  // stay at {applicationId}/agreement-{id}.pdf on the existing bucket.
  if (SIGNED_ARCHIVE_V1_ENABLED) return archiveCompletedV1(admin, ag, actor);
  const wasFailed = ag.archive_status === "failed";
  try {
    const bodySha = await sha256Hex(ag.body as string);
    const pdf = await renderCompletedPdf({
      id: ag.id,
      title: ag.title,
      body: ag.body,
      bodySha256: bodySha,
      signerName: ag.signer_name,
      signerEmail: ag.signer_email,
      signedAt: ag.signed_at,
      createdAt: ag.created_at,
      sentAt: ag.sent_at,
      viewedAt: ag.viewed_at,
      ip: ag.signer_ip,
      userAgent: ag.signer_user_agent,
      authMethod: ag.auth_method ?? "email_link",
      companySignerName: ag.company_signer_name || "REAL RENTALS",
      companySignerTitle: ag.company_signer_title ?? null,
      adoption: (ag.metadata as any)?.signature?.adoption ?? null,
      adoptionSha256: (ag.metadata as any)?.signature?.sha256 ?? null,
      ...archiveRole(ag),
    });
    const fileSha = await sha256Hex(pdf);
    const folder = ag.application_id ?? (ownerPartnerId(ag) ? `owners/${ownerPartnerId(ag)}` : `standalone`);
    const path = `${folder}/agreement-${ag.id}.pdf`;
    const up = await admin.storage
      .from("rental-agreements")
      .upload(path, new Blob([pdf as BlobPart], { type: "application/pdf" }), { contentType: "application/pdf", upsert: true });
    if (up.error) throw new Error(`upload: ${up.error.message}`);

    let documentId: string | null = ag.document_id ?? null;
    if (!documentId) {
      const { data: existing } = await admin
        .from("documents").select("id").eq("storage_bucket", "rental-agreements").eq("storage_path", path).maybeSingle();
      documentId = existing?.id ?? null;
    }
    if (!documentId) {
      const { data: doc, error: docErr } = await admin
        .from("documents")
        .insert({
          driver_id: ag.application_id,
          kind: "rental_agreement",
          category: "agreement",
          label: signedDocumentLabel(ag),
          storage_bucket: "rental-agreements",
          storage_path: path,
          visibility: ["driver", "admin"],
          file_name: `signed-agreement-${String(ag.id).slice(0, 8)}.pdf`,
          ...ownerDocumentFields(ag),
          mime_type: "application/pdf",
          uploaded_by_role: "system",
        })
        .select("id")
        .single();
      if (docErr || !doc) throw new Error(`documents: ${docErr?.message ?? "no row"}`);
      documentId = doc.id;
    }

    const { error: finErr } = await admin
      .from("agreements")
      .update({
        archive_status: "archived",
        archive_error: null,
        archive_attempts: (ag.archive_attempts ?? 0) + 1,
        archive_last_attempt_at: new Date().toISOString(),
        document_id: documentId,
        completed_document_id: documentId,
        sha256: fileSha,
        body_sha256: bodySha,
      })
      .eq("id", ag.id);
    if (finErr) throw new Error(`finalize: ${finErr.message}`);
    if (wasFailed)
      await logAudit(actor, { action: "document.archive_recovered", summary: "Signed document archived after retry", entityType: "esign_document", entityId: ag.id });
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[esign] archive failed", ag.id, msg);
    await admin
      .from("agreements")
      .update({ archive_status: "failed", archive_error: msg.slice(0, 500), archive_attempts: (ag.archive_attempts ?? 0) + 1, archive_last_attempt_at: new Date().toISOString() })
      .eq("id", ag.id);
    await logAudit(actor, { action: "document.archive_failed", summary: "Signed document could not be archived", entityType: "esign_document", entityId: ag.id, metadata: { error: msg.slice(0, 200) } });
    return false;
  }
}

/** An attempt younger than this is treated as still running. */
const ARCHIVE_LOCK_MS = 60_000;

/**
 * Idempotent retry. A conditional update claims the row first, so two
 * concurrent callers (cron + staff button, or a double click) cannot both
 * render, upload and insert — the loser sees the claim and backs off.
 */
export async function retryArchive(admin: any, id: string, actor: Actor | null): Promise<boolean> {
  const { data: cur } = await admin.from("agreements").select("id,status,archive_status").eq("id", id).maybeSingle();
  if (!cur || cur.status !== "signed") throw new Error("Only signed documents can be archived");
  if (cur.archive_status === "archived") {
    if (!SIGNED_ARCHIVE_V1_ENABLED) return true;
    // A post-commit hash failure leaves the row archived and returns false.
    // The next retry must verify the stored bytes instead of reporting success.
    const { data: full, error } = await admin.from("agreements").select(`${DOC_COLS},archive_status,completed_document_id,sha256`).eq("id", id).maybeSingle();
    if (error || !full) throw new Error("Signed PDF record missing");
    return archiveDocument(admin, full, actor);
  }
  const now = new Date();
  const staleBefore = new Date(now.getTime() - ARCHIVE_LOCK_MS).toISOString();
  // failed -> pending claims immediately; a pending row is only re-claimed
  // once its in-flight attempt is stale. Each claim is one conditional UPDATE
  // using plain filters only: PostgREST re-applies or()/and() filters to the
  // returned row (after the update), which made the old single-query claim
  // always return nothing — so every retry silently failed.
  const claim = (f: (b: any) => any) =>
    f(admin.from("agreements").update({ archive_status: "pending", archive_last_attempt_at: now.toISOString() }).eq("id", id).eq("status", "signed"))
      .select(DOC_COLS + ",archive_status")
      .maybeSingle()
      .then((r: any) => r.data);
  const claimed =
    (await claim((b) => b.eq("archive_status", "failed"))) ??
    (await claim((b) => b.eq("archive_status", "pending").is("archive_last_attempt_at", null))) ??
    (await claim((b) => b.eq("archive_status", "pending").lt("archive_last_attempt_at", staleBefore)));
  if (!claimed) {
    const { data: again } = await admin.from("agreements").select("archive_status").eq("id", id).maybeSingle();
    return again?.archive_status === "archived";
  }
  // archiveDocument logs recovery when it started from a failure.
  return archiveDocument(admin, { ...claimed, archive_status: cur.archive_status }, actor);
}

export type ChannelStatus = "sent" | "failed" | "not_attempted";

/**
 * Deliver a signing link over email and SMS and record each channel's real
 * outcome on the document. Delivery never changes the document lifecycle: a
 * failed channel leaves the link valid. The raw link is never logged.
 */
export async function deliverSigningLink(
  admin: any,
  args: {
    id: string;
    url: string;
    email: string | null;
    phone: string | null;
    name: string | null;
    vehicle: string | null;
    applicationId: string | null;
    actor: Actor | null;
    /** False sends no text at all, including extra numbers on the application. */
    allowSms?: boolean;
  },
): Promise<{ email: ChannelStatus; sms: ChannelStatus; delivered: boolean }> {
  const allowSms = args.allowSms !== false;
  const at = new Date().toISOString();
  let documentLink = false;
  try {
    const { data: kind } = await admin.from("agreements").select("source").eq("id", args.id).maybeSingle();
    documentLink = kind?.source === "standalone";
  } catch {
    documentLink = false;
  }
  const smsBody = documentLink
    ? `REAL RENTALS: Good news, your document is ready to sign: ${args.url} Reply STOP to opt out.`
    : `REAL RENTALS: Good news, your rental agreement is ready to sign: ${args.url} Reply STOP to opt out.`;
  let email: ChannelStatus = "not_attempted";
  let emailError: string | null = "No email on file";
  if (args.email) {
    try {
      const { sendAgreementEmail } = await import("@/lib/email.server");
      const r = await sendAgreementEmail({ to: args.email, firstName: args.name, url: args.url, vehicle: args.vehicle, document: documentLink });
      email = r.ok ? "sent" : "failed";
      emailError = r.ok ? null : (r.error ?? "Email send failed").slice(0, 300);
    } catch (e) {
      email = "failed";
      emailError = (e instanceof Error ? e.message : "Email send failed").slice(0, 300);
    }
  }

  const extraEmails: string[] = [];
  const extraPhones: string[] = [];
  if (args.applicationId) {
    try {
      const { renterEmailTargets, renterSmsTargets } = await import("@/lib/driver-contacts.server");
      const emails = await renterEmailTargets(admin, args.applicationId, { email: args.email });
      const primaryEmail = (args.email ?? "").trim().toLowerCase();
      for (const e of emails) if (e !== primaryEmail) extraEmails.push(e);
      if (allowSms) {
        const phones = await renterSmsTargets(admin, args.applicationId);
        const primaryPhone = args.phone;
        for (const p of phones) {
          if (!p.canText) continue;
          const same = primaryPhone && String(p.e164).replace(/\D/g, "").slice(-10) === String(primaryPhone).replace(/\D/g, "").slice(-10);
          if (!same) extraPhones.push(p.e164);
        }
      }
    } catch {
      // Table missing or unreadable: send only to the primary, as before.
    }
  }

  let sms: ChannelStatus = "not_attempted";
  let smsError: string | null = allowSms ? "No phone on file" : null;
  if (allowSms && args.phone) {
    try {
      const { sendSms } = await import("@/lib/sms.server");
      const r: any = await sendSms({
        to: args.phone,
        body: smsBody,
        kind: "agreement_sent",
        applicationId: args.applicationId ?? undefined,
      });
      if (r.ok) { sms = "sent"; smsError = null; }
      else if (r.skipped) { sms = "not_attempted"; smsError = String(r.reason ?? "skipped").replace(/_/g, " "); }
      else { sms = "failed"; smsError = String(r.error ?? "SMS send failed").slice(0, 300); }
    } catch (e) {
      sms = "failed";
      smsError = (e instanceof Error ? e.message : "SMS send failed").slice(0, 300);
    }
  }

  if (extraEmails.length) {
    try {
      const { sendAgreementEmail } = await import("@/lib/email.server");
      for (const to of extraEmails) {
        const r = await sendAgreementEmail({ to, firstName: args.name, url: args.url, vehicle: args.vehicle, document: documentLink });
        if (r.ok && email !== "sent") { email = "sent"; emailError = null; }
      }
    } catch (e) {
      if (email !== "sent") {
        email = "failed";
        emailError = (e instanceof Error ? e.message : "Email send failed").slice(0, 300);
      }
    }
  }
  if (allowSms && extraPhones.length) {
    try {
      const { sendSms } = await import("@/lib/sms.server");
      const body = smsBody;
      for (const to of extraPhones) {
        const r: any = await sendSms({ to, body, kind: "agreement_sent", applicationId: args.applicationId ?? undefined });
        if (r.ok && sms !== "sent") { sms = "sent"; smsError = null; }
      }
    } catch (e) {
      if (sms !== "sent") {
        sms = "failed";
        smsError = (e instanceof Error ? e.message : "SMS send failed").slice(0, 300);
      }
    }
  }

  await admin.from("agreements").update({
    email_status: email, email_error: emailError, email_attempted_at: email === "not_attempted" ? null : at,
    sms_status: sms, sms_error: smsError, sms_attempted_at: sms === "not_attempted" ? null : at,
  }).eq("id", args.id);

  const delivered = email === "sent" || sms === "sent";
  if (!delivered) {
    await logAudit(args.actor, {
      action: "document.delivery_failed",
      summary: "Signing link wasn't delivered",
      entityType: "esign_document",
      entityId: args.id,
      metadata: { email, sms },
    });
  }
  return { email, sms, delivered };
}

export async function voidDocument(admin: any, id: string, actor: Actor | null): Promise<string> {
  const { data, error } = await admin.rpc("esign_void", { _id: id });
  if (error) throw new Error(error.message);
  if (data === "voided") {
    await logAudit(actor, { action: "document.voided", summary: "eSign document voided", entityType: "esign_document", entityId: id });
    try {
      const { data: ag } = await admin.from("agreements").select("application_id,source").eq("id", id).maybeSingle();
      if (ag?.application_id && voidReleasesReservation(ag.source)) {
        const { releasePendingReservation } = await import("@/lib/pending-reservation.server");
        await releasePendingReservation(admin, { applicationId: ag.application_id, reason: "agreement_voided" });
      }
    } catch (err) {
      console.error("[esign] pending reservation release failed", err);
    }
  }
  return data as string;
}

export async function getCompanySigner(admin: any): Promise<{ name: string; title: string | null }> {
  const { data } = await admin.from("app_settings").select("value").eq("key", "esign_company_signer").maybeSingle();
  const v = (data?.value ?? {}) as { name?: string; title?: string };
  return { name: v.name?.trim() || "REAL RENTALS", title: v.title?.trim() || null };
}

export function requestMeta(req: Request | null | undefined) {
  return {
    ip: req?.headers.get("cf-connecting-ip") || req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
    userAgent: req?.headers.get("user-agent") ?? null,
  };
}
