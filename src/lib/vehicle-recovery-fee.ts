/**
 * Vehicle Recovery Fee: configurable amount (default $250) added once when a
 * car is repossessed or recovered / returned away from a Real Rentals location.
 *
 * Pure rules. The amount lives in app_settings.vehicle_recovery_fee.
 */

export const VEHICLE_RECOVERY_FEE_KEY = "vehicle_recovery_fee";
export const DEFAULT_VEHICLE_RECOVERY_FEE = 250;
export const RECOVERY_FEE_REASON = "vehicle_recovery_fee";
export const RECOVERY_FEE_TYPE = "fee";
export const RECOVERY_FEE_LABEL = "Vehicle Recovery Fee";

export type RecoveryFeeConfig = { amount: number };

export function normalizeRecoveryFee(raw: unknown): RecoveryFeeConfig {
  const v = (raw ?? {}) as Record<string, unknown>;
  const n = Number(v.amount ?? v.vehicle_recovery_fee ?? raw);
  const amount = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : DEFAULT_VEHICLE_RECOVERY_FEE;
  return { amount };
}

export function isRecoveryFeeRow(row: { type?: unknown; reason?: unknown; notes?: unknown } | null | undefined): boolean {
  if (!row) return false;
  const reason = String(row.reason ?? "").trim().toLowerCase();
  const notes = String(row.notes ?? "").toLowerCase();
  return reason === RECOVERY_FEE_REASON || notes.includes(RECOVERY_FEE_REASON);
}

/** Office/Shop is a Real Rentals location. Anything else is off-site. */
export function isOffSiteReturn(location: unknown): boolean {
  const v = String(location ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return v === "off_site" || v === "offsite" || v === "away";
}

export function recoveryFeeNote(kind: "repo" | "off_site", amount: number): string {
  const where = kind === "repo" ? "Repo" : "Off-Site Return";
  return `${RECOVERY_FEE_LABEL} $${amount.toFixed(2)} (${where}). ${RECOVERY_FEE_REASON}`;
}
