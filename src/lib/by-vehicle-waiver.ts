/**
 * Earnings > By Vehicle > Weekly Rate: the Damage Waiver part of a renter's weekly charge (Dolmar t1430u,
 * Dec 26 2026). The rate stays the full weekly charge ($385.00) and the cell adds "Incl. $35 Waiver" under
 * it, so the team sees the waiver is already inside the rate. Read from the signed agreement only:
 * merge_data.damage_waiver ("Accepted" / "Declined") and merge_data._billing.waiverWeekly. No new column.
 * Pure.
 */
import { billingSnapshotFromMerge } from "@/lib/agreement-prep";
import type { AgreementWaiverLink } from "@/lib/owner-pnl";

/** A signed agreement row's waiver choice, from the two merge_data keys. */
export function waiverFromAgreement(row: {
  rental_id?: string | null;
  application_id?: string | null;
  signed_at?: string | null;
  damage_waiver?: unknown;
  billing?: unknown;
}): AgreementWaiverLink {
  const choice = String(row.damage_waiver ?? "").trim().toLowerCase();
  const snapshot = billingSnapshotFromMerge({ _billing: row.billing ?? null });
  const fee = snapshot?.waiverWeekly;
  return {
    rentalId: row.rental_id ?? null,
    applicationId: row.application_id ?? null,
    accepted: choice === "accepted",
    weeklyFee: fee != null && Number.isFinite(fee) && fee > 0 ? Math.round(fee * 100) / 100 : null,
    signedAt: row.signed_at ?? null,
  };
}

/**
 * The weekly Damage Waiver fee (dollars) inside a rental's rate, or null. The newest signed agreement for
 * the rental wins (a swap or updated agreement replaces the first one); without one, the newest signed
 * agreement for the same application. Null when that agreement declined the waiver or stored no fee.
 */
export function waiverWeeklyFor(
  waivers: readonly AgreementWaiverLink[] | null | undefined,
  rental: { id: string; applicationId?: string | null } | null | undefined,
): number | null {
  if (!rental || !waivers?.length) return null;
  const newest = (rows: AgreementWaiverLink[]) => rows.slice().sort((a, b) => String(b.signedAt ?? "").localeCompare(String(a.signedAt ?? "")))[0] ?? null;
  const own = waivers.filter((row) => row.rentalId === rental.id);
  const pick = own.length
    ? newest(own)
    : rental.applicationId
      ? newest(waivers.filter((row) => row.applicationId === rental.applicationId && (!row.rentalId || row.rentalId === rental.id)))
      : null;
  return pick && pick.accepted && pick.weeklyFee != null ? pick.weeklyFee : null;
}
