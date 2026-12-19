// Which eSign rows count as unsigned rental agreements.
//
// Insurance Cancellation, Lease Termination, Return notices and other
// standalone / owner documents live on the same agreements table. They are
// not rental agreements, so they must never inflate unsigned-agreement
// counts, dashboard alerts, reminder jobs, or the Fleet API queue.

export const OPEN_UNSIGNED_STATUSES = ["sent", "viewed", "signing"] as const;

const NOTICE_TITLE =
  /\b(insurance\s+cancellation|lease\s+termination|termination\s+notice|return\s+notice|vehicle\s+return(?:\s+agreement)?|owner\s+termination)\b/i;

const NOTICE_TEMPLATES = new Set(["owner_termination", "return_agreement"]);

export type UnsignedAgreementFacts = {
  source?: string | null;
  title?: string | null;
  status?: string | null;
  signed_at?: string | null;
  voided_at?: string | null;
  sent_at?: string | null;
  token_expires_at?: string | null;
  metadata?: unknown;
};

function metaOf(row: UnsignedAgreementFacts): Record<string, unknown> {
  const m = row.metadata;
  return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
}

/** Standalone PDFs, owner agreements, and named cancellation / termination notices. */
export function isNoticeDocument(row: UnsignedAgreementFacts): boolean {
  const source = String(row.source ?? "").trim().toLowerCase();
  if (source === "standalone" || source === "owner") return true;
  const meta = metaOf(row);
  const docs = meta.documents && typeof meta.documents === "object" ? (meta.documents as { template?: unknown }) : null;
  const template = String(docs?.template ?? "").trim();
  if (template && NOTICE_TEMPLATES.has(template)) return true;
  if (NOTICE_TITLE.test(String(row.title ?? ""))) return true;
  return false;
}

/** A rental agreement or addendum (swap / rate change). Notices are excluded. */
export function isRentalAgreementOrAddendum(row: UnsignedAgreementFacts): boolean {
  if (isNoticeDocument(row)) return false;
  const source = String(row.source ?? "rental").trim().toLowerCase();
  return source === "" || source === "rental";
}

export function isExpiredUnsigned(row: UnsignedAgreementFacts, now: Date = new Date()): boolean {
  const raw = row.token_expires_at;
  if (typeof raw !== "string" || !raw.trim()) return false;
  const t = new Date(raw).getTime();
  return !Number.isNaN(t) && t <= now.getTime();
}

/**
 * A genuine rental agreement or addendum still waiting for a signature.
 * Expired, voided, signed, Car Taken, and notice documents are out.
 */
export function isUnsignedRentalAgreement(row: UnsignedAgreementFacts, now: Date = new Date()): boolean {
  if (!isRentalAgreementOrAddendum(row)) return false;
  if (row.voided_at) return false;
  if (row.signed_at) return false;
  const meta = metaOf(row);
  if (meta.car_taken) return false;
  const status = String(row.status ?? "").trim().toLowerCase();
  if (!(OPEN_UNSIGNED_STATUSES as readonly string[]).includes(status)) return false;
  if (typeof row.sent_at === "string" && !row.sent_at.trim()) return false;
  if (isExpiredUnsigned(row, now)) return false;
  return true;
}
