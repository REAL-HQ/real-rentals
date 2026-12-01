/**
 * Driver portal Overview and top bar data (Dec 1, 2026). Pure functions over
 * what the portal already loads for the signed-in driver: the dashboard, the
 * billing read (the same autopay and next charge rule as Payments, see
 * autopay-status.ts) and the driver's own documents. Nothing here reads or
 * writes anything, and no other renter's data can reach it.
 */
import { formatChargeDate } from "@/lib/autopay-status";
import { DOC_EXPIRY_WINDOW_DAYS, addCalendarDays, easternDate } from "@/lib/driver-doc-expiry";
import { REQUIRED_VAULT_CATEGORIES, requirementCategory } from "@/lib/required-docs";
import type { DriverDashboard } from "@/lib/portal.functions";
import type { RentalBilling } from "@/lib/rental-payments.functions";
import { portalDate, sortFeed, type PortalFeedItem, type PortalSearchItem } from "@/lib/portal-topbar";

export type DriverDocRow = {
  id: string;
  category: string;
  label: string | null;
  expires_at: string | null;
  is_current: boolean;
  review_status?: string | null;
};

export type DocAttention = { id: string; label: string; state: "expired" | "expiring" | "rejected" | "missing"; detail: string };

const REQUIRED_LABEL: Record<string, string> = {
  license_front: "Driver License",
  gig_profile: "Gig Profile",
  income: "Income Proof",
};

function docLabel(d: Pick<DriverDocRow, "category" | "label">): string {
  const base = REQUIRED_LABEL[requirementCategory(d.category)] ?? d.label ?? d.category.replace(/_/g, " ");
  return base.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Documents that need the driver: expired, expiring within 30 days, replaced
 * on review, or a required file not on file yet. Only current files count.
 * Receipt only: this never says a document is verified.
 */
export function driverDocAttention(docs: readonly DriverDocRow[] | null | undefined, now: Date = new Date()): DocAttention[] {
  if (!docs) return [];
  const today = easternDate(now);
  const soon = addCalendarDays(today, DOC_EXPIRY_WINDOW_DAYS);
  const out: DocAttention[] = [];
  const current = docs.filter((d) => d.is_current);
  for (const d of current) {
    const label = docLabel(d);
    if (d.review_status === "rejected") {
      out.push({ id: `rej:${d.id}`, label, state: "rejected", detail: "Needs A New File" });
      continue;
    }
    const exp = d.expires_at ? d.expires_at.slice(0, 10) : null;
    if (!exp) continue;
    if (exp < today) out.push({ id: `exp:${d.id}`, label, state: "expired", detail: `Expired ${portalDate(exp)}` });
    else if (exp <= soon) out.push({ id: `soon:${d.id}`, label, state: "expiring", detail: `Expires ${portalDate(exp)}` });
  }
  const have = new Set(current.filter((d) => d.review_status !== "rejected").map((d) => requirementCategory(d.category)));
  for (const cat of REQUIRED_VAULT_CATEGORIES) {
    if (!have.has(cat)) out.push({ id: `miss:${cat}`, label: REQUIRED_LABEL[cat] ?? cat, state: "missing", detail: "Not On File Yet" });
  }
  return out;
}

export type DriverBalanceStatus = "Paid Up" | "Due Now" | "Past Due" | "Processing";

export type DriverOverview = {
  hasRental: boolean;
  balance: { amount: number; status: DriverBalanceStatus; label: string };
  nextPayment: { amount: number | null; date: string | null; dateLabel: string };
  autopay: { on: boolean; nextCharge: string | null; nextChargeLabel: string; card: string | null };
  vehicle: { label: string; plate: string | null; last6: string | null; photo: string | null; photoFallback: string | null } | null;
  documents: DocAttention[];
};

export function driverOverview(
  dash: Pick<DriverDashboard, "rental" | "vehicle"> | null | undefined,
  billing: RentalBilling | null | undefined,
  docs: readonly DriverDocRow[] | null | undefined,
  now: Date = new Date(),
): DriverOverview {
  const rental = dash?.rental ?? null;
  const owedCents = billing && billing.rentalId ? billing.outstandingCents : Math.round(Number(rental?.owed_now ?? 0) * 100);
  let status: DriverBalanceStatus = "Paid Up";
  if (billing?.processing) status = "Processing";
  else if (billing?.paymentStatus === "past_due") status = "Past Due";
  else if (owedCents > 0) status = "Due Now";
  const nextDate = rental?.next_due?.date ?? rental?.next_payment_due ?? null;
  const nextAmount = rental ? rental.next_due?.amount ?? rental.weekly_rate : null;
  const v = dash?.vehicle ?? null;
  const car = v ? [v.year, v.make, v.model].filter(Boolean).join(" ") : "";
  return {
    hasRental: Boolean(rental),
    balance: { amount: owedCents / 100, status, label: owedCents > 0 ? "Amount Due" : "Balance" },
    nextPayment: { amount: nextAmount, date: nextDate, dateLabel: nextDate ? portalDate(nextDate) : "Set By Your Agreement" },
    autopay: {
      on: Boolean(billing?.autopayActive),
      nextCharge: billing?.autopayActive ? billing.nextChargeDate : null,
      nextChargeLabel: billing?.autopayActive && billing.nextChargeDate ? formatChargeDate(billing.nextChargeDate) : "",
      card: billing?.card?.last4 ? `${billing.card.brand ?? "Card"} ····${billing.card.last4}` : null,
    },
    vehicle: v ? { label: car || "Your Vehicle", plate: v.plate, last6: v.vin_last6, photo: v.photo, photoFallback: v.photo_fallback ?? null } : null,
    documents: driverDocAttention(docs, now),
  };
}

/** The driver's bell: payments due, documents that need them, and the portal's own notifications. */
export function driverAlerts(
  dash: Pick<DriverDashboard, "rental" | "notifications" | "maintenance"> | null | undefined,
  overview: DriverOverview | null,
): PortalFeedItem[] {
  const out: PortalFeedItem[] = [];
  if (overview) {
    if (overview.balance.status === "Past Due" || overview.balance.status === "Due Now") {
      out.push({ id: "pay:due", kind: "payment", title: overview.balance.status === "Past Due" ? "Payment Past Due" : "Payment Due", body: `$${overview.balance.amount.toFixed(2)} Due`, at: null, tab: "payments", action: true });
    }
    for (const d of overview.documents) {
      out.push({ id: `doc:${d.id}`, kind: "document", title: d.state === "missing" ? "Document Needed" : d.state === "rejected" ? "New File Needed" : d.state === "expired" ? "Document Expired" : "Document Expiring", body: `${d.label} · ${d.detail}`, at: null, tab: "documents", action: true });
    }
  }
  for (const m of dash?.maintenance ?? []) {
    if (m.status !== "completed" && m.due_date) out.push({ id: `maint:${m.id}`, kind: "service", title: "Maintenance Due", body: `${m.item} · ${portalDate(m.due_date)}`, at: null, tab: "maintenance", action: true });
  }
  for (const n of dash?.notifications ?? []) {
    out.push({ id: `note:${n.id}`, kind: n.kind, title: n.title, body: n.body, at: n.created_at, tab: "dashboard" });
  }
  return sortFeed(out).slice(0, 25);
}

/** Search scope: the driver's own tabs, payments and documents. */
export function driverSearchItems(
  tabs: ReadonlyArray<{ id: string; label: string }>,
  dash: Pick<DriverDashboard, "payments" | "vehicle"> | null | undefined,
  docs: readonly DriverDocRow[] | null | undefined,
): PortalSearchItem[] {
  const items: PortalSearchItem[] = tabs.map((t) => ({ id: `t:${t.id}`, label: t.label, detail: "Section", group: "Sections", tab: t.id }));
  const v = dash?.vehicle;
  if (v) items.push({ id: `v:${v.id}`, label: [v.year, v.make, v.model].filter(Boolean).join(" ") || "Your Vehicle", detail: [v.plate, v.vin_last6].filter(Boolean).join(" · "), group: "Vehicle", tab: "vehicle" });
  for (const p of dash?.payments ?? []) {
    items.push({ id: `p:${p.id}`, label: `${p.type.charAt(0).toUpperCase()}${p.type.slice(1)} Payment`, detail: `$${Number(p.amount).toFixed(2)} · ${p.paid_date ? portalDate(p.paid_date) : "Pending"}`, group: "Payments", tab: "payments" });
  }
  for (const d of docs ?? []) {
    if (d.is_current) items.push({ id: `d:${d.id}`, label: docLabel(d), detail: d.expires_at ? `Expires ${portalDate(d.expires_at)}` : "On File", group: "Documents", tab: "documents" });
  }
  return items;
}
