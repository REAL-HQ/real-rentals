/**
 * Owner management fee.
 *
 * "Our fee" is the percent Real Rentals keeps. The owner keeps the rest
 * (partners.revenue_split_pct). A vehicle override wins over the account fee.
 * Nothing set means 50%.
 *
 * The fee columns are optional until their migration is applied. Callers that
 * cannot read them pass null/undefined and this falls back to the owner share
 * already stored, then to 50%.
 */

export const DEFAULT_MANAGEMENT_FEE_PCT = 50;

/** A fee staff can store: greater than 0 and less than 100. Otherwise null. */
export function parseFeePct(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0 || n >= 100) return null;
  return Math.round(n * 100) / 100;
}

export function formatFeePct(fee: number): string {
  const n = Math.round(fee * 100) / 100;
  return Number.isInteger(n) ? String(n) : String(n);
}

/** "Fee (50%)", or "Fee" when the cars on the account do not share one percent. */
export function earningsFeeLabel(feePct: number | null | undefined): string {
  const n = parseFeePct(feePct);
  if (n == null) return "Fee";
  return `Fee (${formatFeePct(n)}%)`;
}

/** Owner share is what remains after our fee. */
export function ownerSharePctFromFee(feePct: number): number {
  const fee = parseFeePct(feePct) ?? DEFAULT_MANAGEMENT_FEE_PCT;
  return Math.round((100 - fee) * 100) / 100;
}

/**
 * Account fee. An explicit management fee wins. Otherwise the fee is the
 * complement of the stored owner share. Otherwise 50.
 */
export function accountFeePct(row: {
  managementFeePct?: unknown;
  management_fee_pct?: unknown;
  revenueSplitPct?: unknown;
  revenue_split_pct?: unknown;
  splitPct?: unknown;
} | null | undefined): number {
  const explicit = parseFeePct(row?.managementFeePct ?? row?.management_fee_pct);
  if (explicit != null) return explicit;
  const owner = parseFeePct(row?.revenueSplitPct ?? row?.revenue_split_pct ?? row?.splitPct);
  if (owner != null) {
    const fee = parseFeePct(Math.round((100 - owner) * 100) / 100);
    if (fee != null) return fee;
  }
  return DEFAULT_MANAGEMENT_FEE_PCT;
}

/** Vehicle override wins. A blank override uses the account fee. */
export function effectiveFeePct(accountFee: number, vehicleFee: unknown): number {
  return parseFeePct(vehicleFee) ?? (parseFeePct(accountFee) ?? DEFAULT_MANAGEMENT_FEE_PCT);
}

/** The one percent every vehicle uses, or null when they differ. */
export function singleFeePct(fees: number[]): number | null {
  const parsed = fees.map((f) => parseFeePct(f)).filter((f): f is number => f != null);
  if (!parsed.length) return null;
  const first = parsed[0]!;
  return parsed.every((f) => f === first) ? first : null;
}

/**
 * Receipt objects live in the private receipts bucket as
 * `<vehicle id>/<epoch>-<random>.<ext>`. Anything else is refused, so a
 * partner cannot be handed a signed URL for another car or a collections file.
 */
export function isExpenseReceiptPathFor(vehicleId: string, path: string | null | undefined): boolean {
  if (!path || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vehicleId)) return false;
  const prefix = `${vehicleId}/`;
  if (!path.startsWith(prefix)) return false;
  const name = path.slice(prefix.length);
  return /^[0-9]+-[a-z0-9]+\.[a-z0-9]{1,5}$/i.test(name);
}
