/**
 * Owner portal Overview and top bar data (Dec 1, 2026). Pure functions over
 * what the portal already loads: getMyPartnerPortal and getMyPartnerFinancials.
 * No new tables, no new reads.
 *
 * Privacy: everything here comes from the whitelisted portal views, so it is
 * the owner's own vehicles, dates, amounts and our listing status. Never a
 * renter, a carrier or a broker. Costs are the owner's own vehicle costs.
 */
import { PARTNER_STRIPE_CONNECT_ENABLED, etYearMonth, round2, type PartnerMonth } from "@/lib/partner-portal";
import { payoutMonthLabel } from "@/lib/partner-payouts";
import { addDays, etToday } from "@/lib/money-rules";
import { isServiceExpense } from "@/lib/partner-portal-nav";
import type { PartnerFinancials, PartnerPortalData } from "@/lib/partner-portal.functions";
import { portalDate, sortFeed, type PortalFeedItem, type PortalSearchItem } from "@/lib/portal-topbar";

export type PartnerPeriodId = "this_month" | "last_month" | "last_3" | "last_6";

export const PARTNER_PERIODS: ReadonlyArray<{ id: PartnerPeriodId; label: string; months: number; offset: number }> = [
  { id: "this_month", label: "This Month", months: 1, offset: 0 },
  { id: "last_month", label: "Last Month", months: 1, offset: 1 },
  { id: "last_3", label: "Last 3 Months", months: 3, offset: 0 },
  { id: "last_6", label: "Last 6 Months", months: 6, offset: 0 },
];

export function isPartnerPeriod(v: unknown): v is PartnerPeriodId {
  return PARTNER_PERIODS.some((p) => p.id === v);
}

/** YYYY-MM, `back` months before the month of `now` (Eastern). */
export function monthKeyBack(now: Date, back: number): string {
  let [y, m] = etYearMonth(now).split("-").map(Number);
  m -= back;
  while (m <= 0) { m += 12; y -= 1; }
  return `${y}-${String(m).padStart(2, "0")}`;
}

export type PeriodTotals = {
  period: PartnerPeriodId;
  label: string;
  gross: number;
  share: number;
  expenseShare: number;
  net: number;
  /** Percent change in rent collected against the equally long period before it. Null when unknown. */
  deltaPct: number | null;
};

function sumMonths(months: readonly PartnerMonth[], keys: string[]) {
  const set = new Set(keys);
  return months.filter((m) => set.has(m.month)).reduce(
    (a, m) => ({ gross: a.gross + m.grossRent, share: a.share + m.partnerShare, expenseShare: a.expenseShare + m.partnerExpenseShare, net: a.net + m.net }),
    { gross: 0, share: 0, expenseShare: 0, net: 0 },
  );
}

export function partnerPeriodTotals(months: readonly PartnerMonth[], period: PartnerPeriodId, now: Date = new Date()): PeriodTotals {
  const def = PARTNER_PERIODS.find((p) => p.id === period) ?? PARTNER_PERIODS[0];
  const keys = Array.from({ length: def.months }, (_, i) => monthKeyBack(now, def.offset + i));
  const cur = sumMonths(months, keys);
  // The prior window only exists when the six months we load still cover it.
  const hasPrior = def.offset + def.months * 2 <= 6;
  let deltaPct: number | null = null;
  if (hasPrior) {
    const priorKeys = Array.from({ length: def.months }, (_, i) => monthKeyBack(now, def.offset + def.months + i));
    const prior = sumMonths(months, priorKeys);
    if (prior.gross > 0) deltaPct = Math.round(((cur.gross - prior.gross) / prior.gross) * 100);
  }
  return {
    period: def.id,
    label: def.label,
    gross: round2(cur.gross),
    share: round2(cur.share),
    expenseShare: round2(cur.expenseShare),
    net: round2(cur.net),
    deltaPct,
  };
}

/** "+12% vs prior", "-20% vs prior", or "" when there is nothing to compare. */
export function deltaLabel(deltaPct: number | null): string {
  if (deltaPct === null) return "";
  return `${deltaPct > 0 ? "+" : ""}${deltaPct}% vs prior`;
}

export type VehicleCounts = {
  total: number;
  rented: number;
  listed: number;
  preparing: number;
  inService: number;
  inactive: number;
  underReview: number;
};

export function partnerVehicleCounts(data: Pick<PartnerPortalData, "vehicles" | "submissions">): VehicleCounts {
  const c: VehicleCounts = { total: data.vehicles.length, rented: 0, listed: 0, preparing: 0, inService: 0, inactive: 0, underReview: 0 };
  for (const v of data.vehicles) {
    if (v.status === "rented") c.rented += 1;
    else if (v.status === "listed") c.listed += 1;
    else if (v.status === "preparing") c.preparing += 1;
    else if (v.status === "in_service") c.inService += 1;
    else c.inactive += 1;
  }
  c.underReview = data.submissions.filter((s) => s.status === "under_review").length;
  return c;
}

export type ServiceSummary = {
  inService: PartnerPortalData["vehicles"];
  /** Service costs on the owner's vehicles over the last 90 days. */
  costs: number;
  recent: Array<{ id: string; date: string; label: string; vehicleLabel: string; amount: number }>;
};

export function partnerServiceSummary(data: Pick<PartnerPortalData, "vehicles">, fin: Pick<PartnerFinancials, "expenses"> | null, now: Date = new Date()): ServiceSummary {
  const cutoff = addDays(etToday(now), -90);
  const rows = (fin?.expenses ?? []).filter((e) => isServiceExpense(e.category));
  const recent = rows
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 3)
    .map((e) => ({ id: e.id, date: e.date, label: e.label, vehicleLabel: e.vehicleLabel, amount: e.amount }));
  return {
    inService: data.vehicles.filter((v) => v.status === "in_service"),
    costs: round2(rows.filter((e) => e.date >= cutoff).reduce((a, e) => a + e.amount, 0)),
    recent,
  };
}

export type PayoutSummary = {
  next: { amount: number; periodEnd: string; status: string } | null;
  last: { amount: number; paidAt: string | null; periodEnd: string } | null;
  /** This month's estimated net while nothing is pending. */
  estimate: number | null;
};

export function partnerPayoutSummary(fin: Pick<PartnerFinancials, "payouts" | "months"> | null, now: Date = new Date()): PayoutSummary {
  const payouts = fin?.payouts ?? [];
  const pending = payouts.filter((p) => p.status !== "paid").sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  const paid = payouts.filter((p) => p.status === "paid").sort((a, b) => String(b.paidAt ?? b.periodEnd).localeCompare(String(a.paidAt ?? a.periodEnd)))[0];
  const month = (fin?.months ?? []).find((m) => m.month === monthKeyBack(now, 0));
  return {
    next: pending ? { amount: pending.net, periodEnd: pending.periodEnd, status: pending.status } : null,
    last: paid ? { amount: paid.net, paidAt: paid.paidAt, periodEnd: paid.periodEnd } : null,
    estimate: month && month.net > 0 ? month.net : null,
  };
}

/** Total net already paid out to the partner, from the payout rows already loaded. */
export function partnerPaidToDate(fin: Pick<PartnerFinancials, "payouts"> | null | undefined): number {
  return round2((fin?.payouts ?? []).filter((p) => p.status === "paid").reduce((a, p) => a + p.net, 0));
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export { usd as partnerUsd };

const DAY = 86_400_000;
const t = (d: string) => Date.parse(d.length === 10 ? `${d}T12:00:00Z` : d);

/**
 * The owner's bell and recent activity: payouts sent, vehicle status changes,
 * service events and documents needed. Built from portal data, newest first.
 */
export function partnerAlerts(
  data: Pick<PartnerPortalData, "partner" | "vehicles" | "submissions">,
  fin: Pick<PartnerFinancials, "payouts" | "expenses"> | null,
  now: Date = new Date(),
): PortalFeedItem[] {
  const out: PortalFeedItem[] = [];
  const since = (days: number) => now.getTime() - days * DAY;

  for (const p of fin?.payouts ?? []) {
    if (p.status === "paid" && p.paidAt && t(p.paidAt) >= since(60)) {
      out.push({ id: `payout:${p.id}`, kind: "payout", title: "Payout Sent", body: `${usd(p.net)} for ${portalDate(p.periodStart)} to ${portalDate(p.periodEnd)}`, at: p.paidAt, tab: "payouts" });
    }
  }
  for (const v of data.vehicles) {
    const active = v.rentals.find((r) => r.active && r.start);
    if (active?.start && t(active.start) >= since(14)) {
      out.push({ id: `rented:${v.id}`, kind: "vehicle", title: "Vehicle Rented", body: v.label, at: active.start, tab: "vehicles" });
    }
    if (v.status === "in_service") {
      out.push({ id: `service:${v.id}`, kind: "service", title: "Vehicle In Service", body: v.label, at: null, tab: "service", action: true });
    }
  }
  for (const s of data.submissions) {
    if (s.status === "under_review") {
      out.push({ id: `sub:${s.id}`, kind: "vehicle", title: "Vehicle Under Review", body: s.label, at: s.createdAt, tab: "vehicles" });
      if (!s.hasRegistration) {
        out.push({ id: `doc:${s.id}`, kind: "document", title: "Registration Needed", body: s.label, at: null, tab: "vehicles", action: true });
      }
    } else if (s.status === "approved" && t(s.createdAt) >= since(30)) {
      out.push({ id: `sub:${s.id}`, kind: "vehicle", title: "Vehicle Approved", body: s.label, at: s.createdAt, tab: "vehicles" });
    }
  }
  for (const e of fin?.expenses ?? []) {
    if (isServiceExpense(e.category) && t(e.date) >= since(30)) {
      out.push({ id: `exp:${e.id}`, kind: "service", title: "Service Recorded", body: `${e.vehicleLabel} · ${e.label} · ${usd(e.amount)}`, at: e.date, tab: "service" });
    }
  }
  // Only while owners can add bank details themselves. Today the account manager arranges payouts.
  if (PARTNER_STRIPE_CONNECT_ENABLED && data.partner.status === "active" && !data.partner.payoutsEnabled) {
    out.push({ id: "bank:setup", kind: "document", title: "Bank Details Needed", body: "Add your bank details to get paid", at: null, tab: "bank", action: true });
  }
  return sortFeed(out).slice(0, 25);
}

const SECTION_SEARCH: Array<{ tab: string; label: string; detail: string }> = [
  { tab: "overview", label: "Overview", detail: "Summary" },
  { tab: "vehicles", label: "Vehicles", detail: "Vehicles" },
  { tab: "add", label: "Add Vehicle", detail: "Submit a vehicle" },
  { tab: "earnings", label: "Earnings", detail: "Rent, share and expenses" },
  { tab: "service", label: "Service", detail: "Maintenance and repairs" },
  { tab: "payouts", label: "Payments", detail: "Payment history and receipts" },
  { tab: "inbox", label: "Inbox", detail: "Messages and alerts" },
  { tab: "bank", label: "Bank", detail: "Bank and payout setup" },
  { tab: "profile", label: "Profile", detail: "Contact details" },
  { tab: "alerts", label: "Alerts", detail: "Notification settings" },
];

/** Search scope: the owner's own vehicles, payouts, service records and sections. */
export function partnerSearchItems(
  data: Pick<PartnerPortalData, "vehicles" | "submissions">,
  fin: Pick<PartnerFinancials, "payouts" | "expenses"> | null,
): PortalSearchItem[] {
  const items: PortalSearchItem[] = [];
  for (const v of data.vehicles) {
    const last6 = v.vin ? v.vin.slice(-6) : "";
    items.push({ id: `v:${v.id}`, label: v.label, detail: [v.plate, last6].filter(Boolean).join(" · ") || v.statusLabel, group: "Vehicles", tab: "vehicles" });
  }
  for (const s of data.submissions) {
    items.push({ id: `s:${s.id}`, label: s.label, detail: "Submitted Vehicle", group: "Vehicles", tab: "vehicles" });
  }
  for (const p of fin?.payouts ?? []) {
    items.push({ id: `p:${p.id}`, label: `Payment ${payoutMonthLabel(p.periodStart)}`, detail: `${usd(p.net)} · ${p.status === "paid" ? "Paid" : "Pending"}`, group: "Payments", tab: "payouts" });
  }
  for (const e of (fin?.expenses ?? []).slice(0, 30)) {
    if (isServiceExpense(e.category)) items.push({ id: `e:${e.id}`, label: `${e.label} ${e.vehicleLabel}`, detail: portalDate(e.date), group: "Service", tab: "service" });
  }
  for (const s of SECTION_SEARCH) items.push({ id: `t:${s.tab}`, label: s.label, detail: s.detail, group: "Sections", tab: s.tab });
  return items;
}
