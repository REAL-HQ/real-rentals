/**
 * ROI earning potential from a car's weekly rate (Dolmar, Dec 23 2026).
 * Monthly is weekly x 52 / 12. Annual is weekly x 52. Pure.
 */

export type VehicleEarningPotential = {
  weeklyCents: number;
  monthlyCents: number;
  annualCents: number;
};

export function vehicleEarningPotential(weeklyRate: number | null | undefined, fixedMonthlyCents = 0): VehicleEarningPotential | null {
  if (weeklyRate == null || !Number.isFinite(weeklyRate) || weeklyRate <= 0) return null;
  const grossMonthly = Math.round((weeklyRate * 52) / 12 * 100);
  const netMonthly = Math.max(0, grossMonthly - Math.max(0, Math.round(fixedMonthlyCents)));
  return {
    weeklyCents: Math.round(weeklyRate * 100),
    monthlyCents: netMonthly,
    annualCents: Math.max(0, Math.round(weeklyRate * 52 * 100) - Math.max(0, Math.round(fixedMonthlyCents)) * 12),
  };
}

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** "$350/wk · $1,517/mo · $18,200/yr" */
export function potentialLabel(potential: VehicleEarningPotential | null | undefined): string {
  if (!potential) return "-";
  return `${money(potential.weeklyCents)}/wk · ${money(potential.monthlyCents)}/mo · ${money(potential.annualCents)}/yr`;
}

/** Estimated months to earn back Invested from monthly potential. */
export function estPaybackLabel(investedCents: number, monthlyCents: number | null | undefined): string {
  if (!investedCents || monthlyCents == null || monthlyCents <= 0) return "-";
  const months = Math.round((investedCents / monthlyCents) * 10) / 10;
  return `~${months.toFixed(1)} Mos`;
}
