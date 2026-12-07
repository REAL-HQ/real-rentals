/**
 * Owner portal Earnings (plan step 5, Dolmar t985u, Dec 4 2026). Pure. Turns
 * the owner's monthly rows (PartnerMonth, rent only, as today) into the year
 * headline, a 12 month chart and the legend, and the payouts into a Next
 * Payout timeline. Money math and formatting come from lib/earnings-hub.ts so
 * the owner and admin hubs read the same way. Real data only: an owner with no
 * months or payouts gets zeros and empty states, never example figures.
 */
import { MONTH_LABELS, formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { STATUS_COLORS } from "@/lib/status-colors";
import type { PartnerMonth } from "@/lib/partner-portal";

export type OwnerLegendId = "share" | "fee" | "expenses" | "paid";
export const OWNER_LEGEND: readonly { id: OwnerLegendId; label: string; color: string; help: string }[] = [
  { id: "share", label: "Rent Share", color: STATUS_COLORS.green, help: "Your share of rent collected, after our fee." },
  { id: "fee", label: "Fee", color: STATUS_COLORS.grayLight, help: "Our management fee on rent collected, per your agreement." },
  { id: "expenses", label: "Expenses", color: STATUS_COLORS.red, help: "Your share of costs on your vehicles, per your agreement." },
  { id: "paid", label: "Paid Out", color: "#111114", help: "Payouts already sent to your bank this year." },
];

const c = (dollars: number | null | undefined) => Math.round((Number(dollars) || 0) * 100);

export type OwnerMonth = { month: string; label: string; shareCents: number; feeCents: number; expensesCents: number; netCents: number };
export type OwnerYear = {
  year: number;
  months: OwnerMonth[];
  /** The headline: rent share after our fee, this year. */
  earnedCents: number;
  feeCents: number;
  expensesCents: number;
  netCents: number;
  paidCents: number;
};

export function ownerEarningsYear(input: {
  year: number;
  months: readonly PartnerMonth[];
  payouts?: readonly { status: string; net: number; paidAt: string | null; periodEnd: string }[];
}): OwnerYear {
  const months: OwnerMonth[] = MONTH_LABELS.map((label, i) => ({ month: `${input.year}-${String(i + 1).padStart(2, "0")}`, label, shareCents: 0, feeCents: 0, expensesCents: 0, netCents: 0 }));
  for (const m of input.months) {
    if (!m.month?.startsWith(`${input.year}-`)) continue;
    const row = months[Number(m.month.slice(5, 7)) - 1];
    if (!row) continue;
    row.shareCents += c(m.partnerShare);
    row.feeCents += c(m.feeAmount ?? Math.max(0, m.grossRent - m.partnerShare));
    row.expensesCents += c(m.partnerExpenseShare);
    row.netCents += c(m.net);
  }
  const sum = (k: keyof Omit<OwnerMonth, "month" | "label">) => months.reduce((s, m) => s + m[k], 0);
  const paidCents = (input.payouts ?? [])
    .filter((p) => p.status === "paid" && String(p.paidAt ?? p.periodEnd).startsWith(`${input.year}-`))
    .reduce((s, p) => s + c(p.net), 0);
  return { year: input.year, months, earnedCents: sum("shareCents"), feeCents: sum("feeCents"), expensesCents: sum("expensesCents"), netCents: sum("netCents"), paidCents };
}

export type TimelineStep = { label: "Pending" | "Sent" | "Paid"; done: boolean; current: boolean };
export type NextPayout = { amountText: string; periodText: string; steps: TimelineStep[] } | null;

/**
 * The newest payout that is not paid yet, as Pending, Sent, Paid. Sent means
 * the transfer left (status sent, processing or in_transit). Null when every
 * payout is paid or there are none, so the card shows its empty state.
 */
export function nextPayoutTimeline(payouts: readonly { status: string; net: number; periodStart: string; periodEnd: string }[] | null | undefined): NextPayout {
  const open = (payouts ?? []).filter((p) => String(p.status).toLowerCase() !== "paid").sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  if (!open) return null;
  const s = String(open.status).toLowerCase();
  const stage = ["sent", "processing", "in_transit"].includes(s) ? 1 : 0;
  const labels = ["Pending", "Sent", "Paid"] as const;
  return {
    amountText: formatEarnings(c(open.net), true),
    periodText: `${formatEarningsDate(open.periodStart)} to ${formatEarningsDate(open.periodEnd)}`,
    steps: labels.map((label, i) => ({ label, done: i < stage, current: i === stage })),
  };
}

/** The months to ask the server for so the Year dropdown covers this year and last. */
export const OWNER_EARNINGS_MONTHS = 24;
