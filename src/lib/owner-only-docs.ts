// Owner Only documents (Dolmar, Dec 16 2026). Pure rules, client and server safe.
//
// An Owner Only document is an admin Documents send that only the Owner tier
// (role admin, private.is_owner()) can list, open, download or act on.
// Managers, Coordinators and FLEET never see it. The flag lives in
// agreements.metadata.owner_only; migration 20261216120000 mirrors it into the
// generated column agreements.owner_only that RLS and storage policies use.
//
// The signed copy goes only to the Owner and the signer (never
// team@drivereal.com), and the Owner may sign as the company signer for
// Real Rentals LLC.
import type { StaffTier } from "@/lib/roles";
import { TEAM_CC, normalizeEmail, type DeliverTo, type StandaloneField } from "@/lib/standalone-doc";

export const OWNER_ONLY_LABEL = "Owner Only";
export const OWNER_ONLY_HELP = "Only you can see this document and its files.";
export const COMPANY_ENTITY = "Real Rentals LLC";
export const OWNER_ONLY_SIGNED_SUBJECT = "Your Signed Document";

export const COMPANY_SIGNER_CHOICES = ["default", "owner"] as const;
export type CompanySignerChoice = (typeof COMPANY_SIGNER_CHOICES)[number];

/** Company boxes the Owner fills when signing as the company signer. */
export const COMPANY_FIELD_TYPES = ["company_signature", "company_date", "company_name"] as const;
export type CompanyFieldType = (typeof COMPANY_FIELD_TYPES)[number];

export function isCompanyField(f: { type: string }): boolean {
  return (COMPANY_FIELD_TYPES as readonly string[]).includes(f.type);
}

/** The signer's boxes only. The signing page never shows company boxes. */
export function signerFields<F extends { type: string }>(fields: F[]): F[] {
  return fields.filter((f) => !isCompanyField(f));
}

/** True when a row (agreements, documents, a Sent row or a select alias) is Owner Only. */
export function isOwnerOnly(row: unknown): boolean {
  if (!row || typeof row !== "object") return false;
  const r = row as Record<string, unknown>;
  if (r.owner_only === true || r.ownerOnly === true) return true;
  if (r.owner_only_flag === true || r.owner_only_flag === "true") return true;
  const m = r.metadata;
  return !!m && typeof m === "object" && (m as Record<string, unknown>).owner_only === true;
}

/** Only the Owner tier sees Owner Only documents. */
export function canSeeOwnerOnly(tier: StaffTier | null | undefined): boolean {
  return tier === "owner";
}

/** Drop Owner Only rows for anyone but the Owner. */
export function visibleDocuments<T>(rows: T[], tier: StaffTier | null | undefined): T[] {
  if (canSeeOwnerOnly(tier)) return rows;
  return rows.filter((r) => !isOwnerOnly(r));
}

/**
 * Opening, downloading or acting on one document. A non-Owner gets the same
 * error as a missing document, so the title or existence never leaks.
 */
export function assertCanOpen(row: unknown, tier: StaffTier | null | undefined): void {
  if (isOwnerOnly(row) && !canSeeOwnerOnly(tier)) throw new Error("Document not found");
}

/**
 * Who gets the signed copy of an Owner Only document: the Owner as To, no Cc,
 * the signer as a separate copy. Never team@drivereal.com or any staff address.
 */
export function ownerOnlySignedCopyPlan(ownerEmail: string | null | undefined): DeliverTo {
  const owner = normalizeEmail(ownerEmail);
  if (!owner) throw new Error("Your account has no email for the signed copy.");
  if (owner === TEAM_CC) throw new Error("The Owner copy cannot go to the team inbox.");
  return { insurer_email: owner, cc: [], copy_renter: true };
}

/**
 * The addresses a completed Owner Only document is emailed to, in send order.
 * Defensive: even a stored plan with a Cc or the team inbox is reduced to the
 * Owner and the signer.
 */
export function ownerOnlyDeliveryTargets(plan: Partial<DeliverTo> | null | undefined, signerEmail: string | null | undefined): { owner: string | null; signer: string | null } {
  const owner = normalizeEmail(plan?.insurer_email);
  const signer = normalizeEmail(signerEmail);
  return {
    owner: owner && owner !== TEAM_CC ? owner : null,
    signer: signer && signer !== TEAM_CC && signer !== owner ? signer : null,
  };
}

export type OwnerOnlyRequest = {
  ownerOnly: boolean;
  companySigner: CompanySignerChoice;
  tier: StaffTier;
  linkKind: string;
  fields: Pick<StandaloneField, "type">[] | { type: string }[];
  fallback: boolean;
  hasCompanySignature: boolean;
};

/** Every reason the server refuses an Owner Only or company-signer send. Empty = fine. */
export function ownerOnlyProblems(r: OwnerOnlyRequest): string[] {
  const p: string[] = [];
  const companyBoxes = r.fields.filter((f) => isCompanyField(f));
  if (!r.ownerOnly) {
    if (r.companySigner === "owner") p.push("Signing as the company is only for Owner Only documents.");
    if (companyBoxes.length) p.push("Company boxes are only for Owner Only documents signed by the Owner.");
    return p;
  }
  if (!canSeeOwnerOnly(r.tier)) p.push("Only the Owner can send an Owner Only document.");
  // A record link files the signed copy on a driver or owner profile that staff can open.
  if (r.linkKind !== "none") p.push("An Owner Only document cannot be linked to a record.");
  if (r.companySigner === "owner") {
    if (!r.hasCompanySignature) p.push("Sign as the company before sending.");
    if (!r.fallback && !companyBoxes.some((f) => f.type === "company_signature")) p.push("Place a Company Signature box on the document.");
  } else if (companyBoxes.length) {
    p.push("Remove the company boxes or choose to sign as the company.");
  }
  return p;
}

/** The title shown for an Owner Only company signer: "Owner, Real Rentals LLC". */
export function companySignerTitle(title: string | null | undefined): string {
  const t = String(title ?? "").trim() || "Owner";
  return t.toLowerCase().includes(COMPANY_ENTITY.toLowerCase()) ? t : t + ", " + COMPANY_ENTITY;
}

/** Audit text for an Owner Only document never carries its title or signer (staff read the audit log). */
export function ownerOnlyAuditSummary(action: "created" | "signed" | "delivered"): string {
  if (action === "created") return "Owner Only document created";
  if (action === "signed") return "Owner Only document signed";
  return "Owner Only signed copy emailed";
}
