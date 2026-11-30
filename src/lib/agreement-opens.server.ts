/**
 * Server side of agreement opens (t854u). Called only from the public signing
 * page's server function (getAgreementByToken) and the staff list reads.
 *
 * - Staff never count: a request carrying a staff sign-in is skipped, so an
 *   admin who opens a renter's link to check it does not inflate the number.
 * - Repeat refreshes from the same tab within two minutes count once
 *   (record_agreement_open debounces in the database).
 * - Everything is optional until migration 20261130004500 is applied: a
 *   missing table or function is swallowed and nothing is shown.
 */
import {
  AGREEMENT_OPEN_DEBOUNCE_SECONDS,
  SIGN_SESSION_RE,
  opensByAgreement,
  type AgreementOpens,
} from "@/lib/agreement-opens";

export type OpenOutcome = "counted" | "debounced" | "staff" | "skipped";

async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function bearer(request: Request | null | undefined): string | null {
  const h = request?.headers?.get("authorization") ?? "";
  if (!h.startsWith("Bearer ")) return null;
  const t = h.slice(7).trim();
  return t || null;
}

/**
 * True when the request is signed in as staff (Coordinator and up). A signed
 * in renter, or no sign-in at all, is not staff. Lookups that fail are
 * treated as not staff, so a real renter open is never lost to an outage.
 */
export async function isStaffRequest(
  admin: any,
  request: Request | null | undefined,
  getActor: (userId: string) => Promise<unknown | null> = async (id) =>
    (await import("@/lib/roles.server")).getActor(id),
): Promise<boolean> {
  const token = bearer(request);
  if (!token) return false;
  try {
    const { data, error } = await admin.auth.getUser(token);
    const userId = data?.user?.id as string | undefined;
    if (error || !userId) return false;
    return (await getActor(userId)) != null;
  } catch {
    return false;
  }
}

/**
 * Record one open of the public signing page. Never throws: tracking must
 * not stop anyone from reading or signing their agreement.
 */
export async function recordAgreementOpen(
  admin: any,
  input: {
    agreementId: string;
    recipientId?: string | null;
    sessionId?: string | null;
    request?: Request | null;
    getActor?: (userId: string) => Promise<unknown | null>;
  },
): Promise<OpenOutcome> {
  try {
    if (await isStaffRequest(admin, input.request, input.getActor)) return "staff";
    const userAgent = (input.request?.headers?.get("user-agent") ?? "").slice(0, 400) || null;
    // Without a tab id (an old cached page), fall back to the browser string
    // so a refresh loop still debounces.
    const session =
      input.sessionId && SIGN_SESSION_RE.test(input.sessionId)
        ? `s:${input.sessionId}`
        : `ua:${userAgent ?? "unknown"}`;
    const sessionHash = await sha256Hex(`${input.agreementId}:${session}`);
    const { data, error } = await admin.rpc("record_agreement_open", {
      _agreement_id: input.agreementId,
      _recipient_id: input.recipientId ?? null,
      _session_hash: sessionHash,
      _user_agent: userAgent,
      _debounce_seconds: AGREEMENT_OPEN_DEBOUNCE_SECONDS,
    });
    if (error) return "skipped";
    return data === true ? "counted" : "debounced";
  } catch {
    return "skipped";
  }
}

/**
 * Open counts for the given agreements, or null when tracking is not set up
 * yet (the UI then shows nothing rather than a false "Not Opened").
 */
export async function loadAgreementOpens(
  admin: any,
  agreementIds: string[],
): Promise<Map<string, AgreementOpens> | null> {
  const ids = [...new Set(agreementIds.filter(Boolean))];
  if (!ids.length) return new Map();
  try {
    const { data, error } = await admin.rpc("agreement_open_stats", { _agreement_ids: ids });
    if (error) return null;
    return opensByAgreement(data);
  } catch {
    return null;
  }
}
