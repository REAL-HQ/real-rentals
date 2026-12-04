/**
 * Owner portal Payments tab: labels and amounts for a recorded payout.
 *
 * A payout stores gross rent, the owner's revenue share, the owner's share of
 * expenses, and the payout amount (net_amount). The usual program rule is
 * 50/50 after expenses:
 *
 *   ownerShare  = grossRent * sharePct / 100
 *   ownerExpenses = totalExpenses * sharePct / 100
 *   payout      = ownerShare - ownerExpenses
 *              = (grossRent - totalExpenses) * sharePct / 100
 *
 * sharePct is the owner's share (partners.revenue_split_pct). Fee is our
 * management percentage: 100 minus the owner's share.
 *
 * The table shows that second view (Gross, Expenses, Net, Fee, Payout) when
 * the stored numbers agree with it. Fee is the management percentage. We never
 * invent a gross or a payout; if staff overrode a figure, we show the stored
 * amounts instead of forcing the formula.
 */
import { collectedOn } from "@/lib/money-rules";
import { round2, type PartnerExpenseView } from "@/lib/partner-portal";

export type PayoutVehicleEarning = {
  vehicleId: string;
  label: string;
  plate: string | null;
  vin: string | null;
  grossRent: number;
  ownerShare: number;
};

export type PayoutExpenseItem = PartnerExpenseView & { vehicleLabel: string };

/** Fields the Payments helpers need from a recorded payout. */
export type PayoutRecord = {
  periodStart: string;
  periodEnd: string;
  grossRent: number;
  partnerShare: number;
  expenses: number;
  net: number;
  vehicleEarnings?: PayoutVehicleEarning[];
  expenseItems?: PayoutExpenseItem[];
};

export type PayoutRowAmounts = {
  /** Total rent collected for the period (payout.grossRent). */
  gross: number;
  /** Total expenses for the period when the after-expenses model applies; otherwise the stored owner share. */
  expenses: number;
  /** Gross minus total expenses when the after-expenses model applies; otherwise the stored owner revenue share. */
  net: number;
  /** Our management percentage: 100 minus the owner's share. */
  feePct: number | null;
  /** The owner's share percent (revenue_split_pct, or inferred from owner share / gross). */
  ownerSharePct: number | null;
  /** Amount paid to the owner (payout.net). */
  payout: number;
  /** Stored owner share of gross (partnerShare). */
  ownerShare: number;
  /** Stored owner share of expenses (payout.expenses). */
  ownerExpenses: number;
  model: "after_expenses" | "recorded";
};

const METHOD_LABELS: Record<string, string> = {
  ach: "ACH",
  stripe_transfer: "Stripe Transfer",
  zelle: "Zelle",
  check: "Check",
  other: "Other",
};

function almostEqual(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

/** The owner's share percent: the stored split, else owner share / gross. Null when unknown. */
export function feePercent(splitPct: number | null | undefined, gross: number, ownerShare: number): number | null {
  if (Number.isFinite(splitPct) && (splitPct as number) > 0 && (splitPct as number) < 100) return Number(splitPct);
  if (gross > 0 && ownerShare >= 0) {
    const inferred = round2((ownerShare / gross) * 100);
    if (inferred > 0 && inferred < 100) return inferred;
  }
  return null;
}

export function payoutRowAmounts(
  p: Pick<PayoutRecord, "grossRent" | "partnerShare" | "expenses" | "net">,
  /** The owner's share percent (financials.splitPct), not our fee. */
  splitPct: number | null | undefined,
): PayoutRowAmounts {
  const gross = round2(Number(p.grossRent ?? 0));
  const ownerShare = round2(Number(p.partnerShare ?? 0));
  const ownerExpenses = round2(Number(p.expenses ?? 0));
  const payout = round2(Number(p.net ?? 0));
  const sharePct = feePercent(splitPct ?? null, gross, ownerShare);
  const feePct = sharePct == null ? null : round2(100 - sharePct);
  const recorded: PayoutRowAmounts = {
    gross,
    expenses: ownerExpenses,
    net: ownerShare,
    feePct,
    ownerSharePct: sharePct,
    payout,
    ownerShare,
    ownerExpenses,
    model: "recorded",
  };
  if (sharePct == null) return recorded;
  const shareFromGross = round2(gross * (sharePct / 100));
  const payoutFromShare = round2(ownerShare - ownerExpenses);
  if (!almostEqual(ownerShare, shareFromGross) || !almostEqual(payout, payoutFromShare)) return recorded;
  const totalExpenses = round2(ownerExpenses / (sharePct / 100));
  const net = round2(gross - totalExpenses);
  if (!almostEqual(payout, round2(net * (sharePct / 100)))) return recorded;
  return {
    gross,
    expenses: totalExpenses,
    net,
    feePct,
    ownerSharePct: sharePct,
    payout,
    ownerShare,
    ownerExpenses,
    model: "after_expenses",
  };
}

/** "Nov 2026" from a period start date (YYYY-MM-DD or YYYY-MM). */
export function payoutMonthLabel(periodStart: string | null | undefined): string {
  const raw = String(periodStart ?? "").slice(0, 10);
  const m = raw.match(/^(\d{4})-(\d{2})/);
  if (!m) return raw || "Unknown";
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!year || month < 1 || month > 12) return raw;
  return new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Dec 5, 2026" from a date or timestamp. */
export function payoutDateLabel(d: string | null | undefined): string {
  if (!d) return "Not Set";
  const dt = new Date(`${String(d).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
}

export function payoutMethodLabel(method: string | null | undefined): string | null {
  const key = String(method ?? "").trim().toLowerCase();
  if (!key) return null;
  return METHOD_LABELS[key] ?? key.split(/[_\s]+/).map((w) => w.slice(0, 1).toUpperCase() + w.slice(1)).join(" ");
}

export function payoutStatusLabel(status: string | null | undefined): "Paid" | "Pending" | string {
  const s = String(status ?? "").trim().toLowerCase();
  if (s === "paid") return "Paid";
  if (!s || s === "pending") return "Pending";
  return s.slice(0, 1).toUpperCase() + s.slice(1);
}

export function payoutMoney(n: number | null | undefined): string {
  return `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function feeLabel(feePct: number | null | undefined): string {
  if (feePct == null || !Number.isFinite(feePct)) return "Not Set";
  const n = Number(feePct);
  const text = Number.isInteger(n) ? String(n) : String(round2(n));
  return `${text}%`;
}

export function inPayoutPeriod(isoDate: string | null | undefined, periodStart: string, periodEnd: string): boolean {
  const day = String(isoDate ?? "").slice(0, 10);
  const start = String(periodStart ?? "").slice(0, 10);
  const end = String(periodEnd ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
  return day >= start && day <= end;
}

export function expensesInPeriod<T extends { date: string }>(expenses: T[], periodStart: string, periodEnd: string): T[] {
  return expenses.filter((e) => inPayoutPeriod(e.date, periodStart, periodEnd));
}

export function vehicleEarningsInPeriod(
  payments: Array<{ vehicle_id?: unknown; vehicleId?: unknown; net_collected?: unknown; type?: unknown; status?: unknown; paid_date?: unknown }>,
  vehicles: Array<{ id: string; label: string; plate?: string | null; vin?: string | null }>,
  periodStart: string,
  periodEnd: string,
  splitPct: number | null | undefined,
): PayoutVehicleEarning[] {
  const byId = new Map<string, { gross: number }>();
  for (const p of payments) {
    if (String(p.type ?? "").trim().toLowerCase() !== "rent") continue;
    const got = collectedOn(p);
    if (!got || !inPayoutPeriod(got.day, periodStart, periodEnd)) continue;
    const id = String(p.vehicle_id ?? p.vehicleId ?? "");
    if (!id) continue;
    const cur = byId.get(id) ?? { gross: 0 };
    cur.gross = round2(cur.gross + got.net);
    byId.set(id, cur);
  }
  const info = new Map(vehicles.map((v) => [v.id, v]));
  const pct = Number.isFinite(splitPct) && (splitPct as number) > 0 && (splitPct as number) < 100 ? (splitPct as number) / 100 : 0.5;
  return [...byId.entries()]
    .filter(([, v]) => v.gross !== 0)
    .sort((a, b) => (info.get(a[0])?.label ?? "").localeCompare(info.get(b[0])?.label ?? "") || a[0].localeCompare(b[0]))
    .map(([vehicleId, v]) => {
      const meta = info.get(vehicleId);
      return {
        vehicleId,
        label: meta?.label || "Vehicle",
        plate: meta?.plate ?? null,
        vin: meta?.vin ?? null,
        grossRent: v.gross,
        ownerShare: round2(v.gross * pct),
      };
    });
}

export function attachPayoutDetails<T extends Pick<PayoutRecord, "periodStart" | "periodEnd">>(
  payouts: T[],
  input: {
    payments: Array<{ vehicle_id?: unknown; vehicleId?: unknown; net_collected?: unknown; type?: unknown; status?: unknown; paid_date?: unknown }>;
    expenses: PayoutExpenseItem[];
    vehicles: Array<{ id: string; label: string; plate?: string | null; vin?: string | null }>;
    splitPct: number | null | undefined;
  },
): Array<T & { vehicleEarnings: PayoutVehicleEarning[]; expenseItems: PayoutExpenseItem[] }> {
  return payouts.map((p) => ({
    ...p,
    vehicleEarnings: vehicleEarningsInPeriod(input.payments, input.vehicles, p.periodStart, p.periodEnd, input.splitPct),
    expenseItems: expensesInPeriod(input.expenses, p.periodStart, p.periodEnd),
  }));
}
