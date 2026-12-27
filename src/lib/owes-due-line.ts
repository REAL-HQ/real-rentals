import type { ChargeKind } from "@/lib/rental-ledger";

const EPS = 0.005;
const amount = (v: number | null | undefined) => (v != null && Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Bookings > Active > Due column "Owes" line (Dolmar, Dec 26 2026).
 *
 * The breakdown line under "Owes" repeated the same toll amount ("Owes $403.02"
 * then "Tolls $403.02"), which made the row taller. When tolls are part of what
 * is owed, the kind goes on the Owes line itself and the second line is dropped:
 *   - tolls only:            "Owes $403.02 (Tolls)"
 *   - tolls + other balance: "Owes $553.02 ($403.02 tolls)"
 *   - tolls + fees/other:    "Owes $578.02 ($25.00 fees · $403.02 tolls)"
 * With no tolls owed, the existing Owes line and breakdown line are unchanged.
 */
export function owesDueLine(
  owed: number,
  byKind: Partial<Record<ChargeKind, number>> | null | undefined,
  format: (n: number | null) => string,
): { text: string; showBreakdown: boolean } {
  const base = `Owes ${format(owed)}`;
  const toll = amount(byKind?.toll);
  const fee = amount(byKind?.fee);
  const other = amount(byKind?.other);
  if (!byKind || toll <= EPS) {
    return { text: base, showBreakdown: !!byKind && fee + other > EPS };
  }
  if (Math.abs(owed - toll) <= EPS && fee <= EPS && other <= EPS) {
    return { text: `${base} (Tolls)`, showBreakdown: false };
  }
  const parts: string[] = [];
  if (fee > EPS) parts.push(`${format(fee)} fees`);
  parts.push(`${format(toll)} tolls`);
  if (other > EPS) parts.push(`${format(other)} other`);
  return { text: `${base} (${parts.join(" · ")})`, showBreakdown: false };
}
