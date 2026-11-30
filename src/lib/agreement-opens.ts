/**
 * Agreement opens (t854u): how many times the applicant or renter opened
 * their public signing link. Shared by the signing page (session id) and the
 * admin displays (label and tooltip). No server or browser-only imports here.
 *
 * Written only by record_agreement_open (migration 20261130004500) through
 * the signing page's server function; staff opens and repeat refreshes from
 * the same tab within two minutes are not counted.
 */

export type AgreementOpens = {
  count: number;
  firstAt: string | null;
  lastAt: string | null;
};

/** Same-session repeats inside this window are one open. */
export const AGREEMENT_OPEN_DEBOUNCE_SECONDS = 120;

/** The per-tab id the signing page sends. Random, not personal data. */
export const SIGN_SESSION_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const SIGN_SESSION_STORAGE_KEY = "rr_sign_session";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function randomId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * One id per browser tab (sessionStorage), reused on refresh so the server
 * can debounce. Falls back to a fresh id when storage is blocked.
 */
export function signSessionId(storage: StorageLike | null | undefined): string {
  try {
    const existing = storage?.getItem(SIGN_SESSION_STORAGE_KEY) ?? null;
    if (existing && SIGN_SESSION_RE.test(existing)) return existing;
    const id = randomId();
    storage?.setItem(SIGN_SESSION_STORAGE_KEY, id);
    return id;
  } catch {
    return randomId();
  }
}

/** Rows from agreement_open_stats into a lookup by agreement id. */
export function opensByAgreement(rows: unknown): Map<string, AgreementOpens> {
  const out = new Map<string, AgreementOpens>();
  if (!Array.isArray(rows)) return out;
  for (const r of rows as Array<Record<string, unknown>>) {
    const id = typeof r?.agreement_id === "string" ? r.agreement_id : null;
    const count = Number(r?.open_count ?? 0);
    if (!id || !Number.isFinite(count)) continue;
    out.set(id, {
      count: Math.max(0, Math.trunc(count)),
      firstAt: typeof r.first_opened_at === "string" ? r.first_opened_at : null,
      lastAt: typeof r.last_opened_at === "string" ? r.last_opened_at : null,
    });
  }
  return out;
}

/** Opens for one agreement: zero when tracking is on but nothing is logged. */
export function opensFor(
  map: Map<string, AgreementOpens> | null | undefined,
  id: string,
): AgreementOpens | null {
  if (!map) return null;
  return map.get(id) ?? { count: 0, firstAt: null, lastAt: null };
}

/** "Opened 3x", "Opened 1x" or "Not Opened". */
export function opensLabel(o: AgreementOpens): string {
  return o.count > 0 ? `Opened ${o.count}x` : "Not Opened";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 24, 2026 7:40 PM" in the given zone (default: the browser's). */
export function formatOpenedAt(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${MONTHS[Number(get("month")) - 1]} ${Number(get("day"))}, ${get("year")} ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

/** Tooltip text: last open, and the first one when there were several. */
export function opensTooltip(o: AgreementOpens, timeZone?: string): string {
  if (o.count <= 0 || !o.lastAt) return "The renter has not opened the signing link yet.";
  const last = `Last Opened ${formatOpenedAt(o.lastAt, timeZone)}`;
  if (o.count > 1 && o.firstAt)
    return `${last}\nFirst Opened ${formatOpenedAt(o.firstAt, timeZone)}`;
  return last;
}
