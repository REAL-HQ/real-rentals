/**
 * Earnings > Expenses: monthly cash needed for active Fixed Costs bills.
 * Totals match the Fixed Costs page (insurance + GPS, Spare Trackers included).
 * The Maintenance Reserve is a set-aside, not cash due, so it stays out.
 * Pure: no reads and no writes.
 */
import type { FixedCostRow, FixedCostsReport } from "@/lib/fixed-costs";
import { fixedCostDisplayLabel, gpsDisplayLabel } from "@/lib/insurance-labels";

export type MonthlyFixedBill = {
  key: string;
  label: string;
  monthlyCents: number;
  dueDays: number[];
};

export type MonthlyFixedCash = {
  totalCents: number;
  bills: MonthlyFixedBill[];
};

const cents = (dollars: number) => Math.round(dollars * 100);

function billLabel(row: FixedCostRow): string {
  const provider = row.provider?.trim();
  const label = row.label?.trim();
  // A label that already starts with its provider ("Roamly Fleet Policy") is shown as it is, not "Roamly Roamly Fleet Policy".
  if (provider && label && label.toLowerCase().startsWith(provider.toLowerCase()) && (label.length === provider.length || /\s/.test(label.charAt(provider.length)))) return label;
  if (provider && label && provider.toLowerCase() !== label.toLowerCase()) return `${provider} ${label}`;
  return provider || label || (row.kind === "gps" ? "GPS" : "Insurance");
}

function dueDay(ymd: string | null | undefined): number | null {
  const m = /^\d{4}-\d{2}-(\d{2})$/.exec(ymd ?? "");
  if (!m) return null;
  const day = Number(m[1]);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

/** Group active Fixed Costs rows into the bills Dolmar pays each month. */
export function monthlyFixedCash(report: Pick<FixedCostsReport, "rows" | "totals">): MonthlyFixedCash {
  const groups = new Map<string, MonthlyFixedBill>();
  for (const row of report.rows) {
    if (row.monthly == null || row.monthly === 0) continue;
    const original = billLabel(row);
    const label = row.kind === "insurance" ? fixedCostDisplayLabel(row)
      : row.kind === "gps" ? (gpsDisplayLabel(row.label) ?? gpsDisplayLabel(original) ?? original)
      : original;
    const key = `${row.kind}:${original.toLowerCase()}`;
    const current = groups.get(key) ?? { key, label, monthlyCents: 0, dueDays: [] };
    current.monthlyCents += cents(row.monthly);
    const day = dueDay(row.nextDueOn);
    if (day != null && !current.dueDays.includes(day)) current.dueDays.push(day);
    groups.set(key, current);
  }
  const bills = [...groups.values()]
    .map((bill) => ({ ...bill, dueDays: [...bill.dueDays].sort((a, b) => a - b) }))
    .sort((a, b) => b.monthlyCents - a.monthlyCents || a.label.localeCompare(b.label));
  const grouped = bills.reduce((sum, bill) => sum + bill.monthlyCents, 0);
  const totalCents = cents(report.totals.grandMonthly);
  return { totalCents: grouped === totalCents ? totalCents : grouped || totalCents, bills };
}

/** "Due The 1st" or "Due The 27th & 30th". */
export function monthlyFixedDueText(dueDays: readonly number[]): string {
  if (!dueDays.length) return "";
  const ordinal = (n: number) => {
    const v = n % 100;
    if (v >= 11 && v <= 13) return `${n}th`;
    if (n % 10 === 1) return `${n}st`;
    if (n % 10 === 2) return `${n}nd`;
    if (n % 10 === 3) return `${n}rd`;
    return `${n}th`;
  };
  if (dueDays.length === 1) return `Due The ${ordinal(dueDays[0]!)}`;
  if (dueDays.length === 2) return `Due The ${ordinal(dueDays[0]!)} & ${ordinal(dueDays[1]!)}`;
  return `Due The ${dueDays.slice(0, -1).map(ordinal).join(", ")} & ${ordinal(dueDays[dueDays.length - 1]!)}`;
}
