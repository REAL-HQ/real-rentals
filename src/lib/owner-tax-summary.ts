/**
 * Owner Tax Summary (plan upgrade 11, Dolmar t985u, Dec 4 2026). Pure. One
 * calendar year of an Owner's money on the same rules as the portal Earnings
 * tab (earningsLine: rent only, our fee per vehicle, the Owner's share of
 * expenses), plus the payouts actually sent that year. Real data only: a year
 * with no rent, expenses or payouts is empty, never an example.
 */
import { earningsLine, type PartnerMonth } from "@/lib/partner-portal";
import { etDay } from "@/lib/money-rules";

export const OWNER_TAX_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const OWNER_TAX_NOTE = "For your records. This is not tax advice. Share it with your tax preparer.";

/** This year and the two before it. */
export function ownerTaxYears(today: string): number[] {
  const y = Number(today.slice(0, 4));
  return [y, y - 1, y - 2];
}

/** Months to read back from today so January of `year` is included (portal reads count back from now). */
export function monthsBackFor(year: number, today: string): number {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return Math.max(1, (y - year) * 12 + m);
}

type Payout = { status: string; paidAt: string | null; net: number };
export type OwnerTaxLine = { month: string; label: string; revenue: number; fee: number; earnings: number; expenses: number; net: number };
export type OwnerTaxSummary = {
  year: number;
  lines: OwnerTaxLine[];
  total: Omit<OwnerTaxLine, "month" | "label">;
  paidOut: number;
  payoutCount: number;
  hasData: boolean;
};

const r2 = (v: number) => Math.round(v * 100) / 100;

export function buildOwnerTaxSummary(input: { year: number; months: readonly PartnerMonth[]; payouts: readonly Payout[]; feePct: number | null }): OwnerTaxSummary {
  const byMonth = new Map(input.months.map((m) => [m.month, m]));
  const lines = OWNER_TAX_MONTHS.map((label, i) => {
    const month = `${input.year}-${String(i + 1).padStart(2, "0")}`;
    const m = byMonth.get(month);
    const l = m ? earningsLine(m, input.feePct) : { revenue: 0, fee: 0, earnings: 0, expenses: 0, net: 0 };
    return { month, label, ...l };
  });
  const total = lines.reduce((a, l) => ({ revenue: a.revenue + l.revenue, fee: a.fee + l.fee, earnings: a.earnings + l.earnings, expenses: a.expenses + l.expenses, net: a.net + l.net }), { revenue: 0, fee: 0, earnings: 0, expenses: 0, net: 0 });
  const paid = input.payouts.filter((p) => String(p.status).toLowerCase() === "paid" && (etDay(p.paidAt) ?? "").startsWith(`${input.year}-`));
  const paidOut = r2(paid.reduce((a, p) => a + Number(p.net || 0), 0));
  const rounded = { revenue: r2(total.revenue), fee: r2(total.fee), earnings: r2(total.earnings), expenses: r2(total.expenses), net: r2(total.net) };
  const hasData = lines.some((l) => l.revenue || l.expenses) || paid.length > 0;
  return { year: input.year, lines, total: rounded, paidOut, payoutCount: paid.length, hasData };
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const amt = (v: number) => v.toFixed(2);

/** CSV for the download. Labels match the Earnings tab. */
export function ownerTaxSummaryCsv(s: OwnerTaxSummary, feeLabel: string): string {
  const rows: (string | number)[][] = [
    [`Tax Summary ${s.year}`],
    ["Rent Only. Amounts in USD."],
    [OWNER_TAX_NOTE],
    [],
    ["Month", "Revenue", feeLabel, "Earnings", "Your Expenses", "Net"],
    ...s.lines.map((l) => [`${l.label} ${s.year}`, amt(l.revenue), amt(l.fee), amt(l.earnings), amt(l.expenses), amt(l.net)]),
    ["Total", amt(s.total.revenue), amt(s.total.fee), amt(s.total.earnings), amt(s.total.expenses), amt(s.total.net)],
    [],
    ["Paid Out", amt(s.paidOut)],
    ["Payouts", s.payoutCount],
  ];
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
