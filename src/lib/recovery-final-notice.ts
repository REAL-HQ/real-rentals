// Final Notice <-> Recovery sync. Pure helpers shared by Earnings > Payments (Recovery card),
// the Recovery panel, Payments > Collections and tests. No database or Stripe access here.
//
// Recovery = open collection_items (amount - amount_paid), the same rule the Recovery KPI card uses
// (collectionsTotal). A Final Notice freezes that balance when it is recorded, so comparing the
// frozen notice_amount with today's Recovery balance shows any drift to the penny.
import { addDays, collectionBalance, collectionReasonLabel, collectionsTotal, isOpenCollectionStatus } from "@/lib/collections";

const r2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);

export const FINAL_NOTICE_DEFAULT_DAYS = 10;
export const VEHICLE_RECOVERY_FEE_DEFAULT = 250;

export type RecoveryItemLike = {
  id?: string | null;
  application_id?: string | null;
  rental_id?: string | null;
  vehicle_id?: string | null;
  reason?: string | null;
  description?: string | null;
  amount: number | string | null;
  amount_paid?: number | string | null;
  status: string | null;
  week_start?: string | null;
  incurred_on?: string | null;
};

export type FinalNoticeStatus = "draft" | "sent" | "sent_to_collections" | "paid" | "void";

export type FinalNoticeLine = {
  item_id?: string | null;
  reason: string;
  label: string;
  amount: number;
  missing_from_recovery?: boolean;
};

export type FinalNoticeRow = {
  id: string;
  rental_id: string | null;
  application_id: string;
  revision: number;
  status: string;
  notice_amount: number;
  line_items_snapshot: FinalNoticeLine[];
  sent_at: string | null;
  due_date: string | null;
  recipient_email: string | null;
  stripe_payment_url: string | null;
  sent_to_collections_at: string | null;
  notes: string | null;
  created_at: string;
};

/** Open Recovery balance of one line (0 when closed). */
export function recoveryItemBalance(item: RecoveryItemLike): number {
  return collectionBalance(item);
}

/** Recovery total across lines: identical to the Recovery KPI card (collectionsTotal). */
export function recoveryTotal(items: readonly RecoveryItemLike[]): number {
  return collectionsTotal(items);
}

export type RecoveryGroup<T extends RecoveryItemLike = RecoveryItemLike> = {
  key: string;
  applicationId: string;
  rentalId: string | null;
  vehicleId: string | null;
  items: T[];
  openItems: T[];
  total: number;
};

export function recoveryGroupKey(applicationId: string | null | undefined, rentalId: string | null | undefined): string {
  return `${applicationId ?? ""}:${rentalId ?? "none"}`;
}

/** One group per renter + rental, keeping only groups that still owe something. Largest balance first. */
export function groupRecovery<T extends RecoveryItemLike>(items: readonly T[]): RecoveryGroup<T>[] {
  const map = new Map<string, RecoveryGroup<T>>();
  for (const it of items) {
    const key = recoveryGroupKey(it.application_id, it.rental_id);
    const g = map.get(key) ?? { key, applicationId: String(it.application_id ?? ""), rentalId: it.rental_id ?? null, vehicleId: it.vehicle_id ?? null, items: [], openItems: [], total: 0 };
    g.vehicleId = g.vehicleId ?? it.vehicle_id ?? null;
    g.items.push(it);
    if (isOpenCollectionStatus(it.status) && collectionBalance(it) > 0) g.openItems.push(it);
    map.set(key, g);
  }
  const out: RecoveryGroup<T>[] = [];
  for (const g of map.values()) {
    g.total = collectionsTotal(g.items);
    if (g.total > 0) out.push(g);
  }
  return out.sort((a, b) => b.total - a.total);
}

/** Renters (distinct applications) that still owe a Recovery balance. */
export function recoveryRenterCount(items: readonly RecoveryItemLike[]): number {
  return new Set(items.filter((i) => collectionsTotal([i]) > 0).map((i) => i.application_id ?? "")).size;
}

/** Freeze the open lines of a group for a notice snapshot. */
export function snapshotRecoveryLines(items: readonly RecoveryItemLike[]): FinalNoticeLine[] {
  return items
    .filter((it) => isOpenCollectionStatus(it.status) && collectionBalance(it) > 0)
    .map((it) => ({
      item_id: it.id ?? null,
      reason: String(it.reason ?? "other"),
      label: noticeLineLabel(it),
      amount: collectionBalance(it),
    }));
}

export function noticeLineLabel(it: RecoveryItemLike): string {
  const reason = String(it.reason ?? "other");
  const desc = String(it.description ?? "").trim();
  if (reason === "unpaid_rent") {
    const wk = it.week_start ?? it.incurred_on;
    return wk ? `Weekly Rent Due ${longDate(wk)}` : "Unpaid Rent";
  }
  if (reason === "towing_repo" || /recovery fee/i.test(desc)) return "Vehicle Recovery Fee";
  if (desc && desc.toLowerCase() !== "rent") return sentenceCase(desc);
  return collectionReasonLabel(reason);
}

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "December 9, 2026" */
export function longDate(ymd: string): string {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  return `${MONTHS_LONG[(m ?? 1) - 1]} ${d}, ${y}`;
}
/** "Tuesday, December 29, 2026" */
export function longDateWithWeekday(ymd: string): string {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y!, (m ?? 1) - 1, d!)).getUTCDay()];
  return `${wd}, ${longDate(ymd)}`;
}
function sentenceCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type NoticeSync =
  | { state: "no_notice" }
  | { state: "in_sync"; delta: 0 }
  | { state: "out_of_sync"; delta: number; label: string };

/** Compare the latest notice amount with the current Recovery balance. delta = current - notice. */
export function noticeSync(noticeAmount: number | null | undefined, currentRecoveryTotal: number): NoticeSync {
  if (noticeAmount == null) return { state: "no_notice" };
  const delta = r2(currentRecoveryTotal - Number(noticeAmount));
  if (Math.abs(delta) < 0.005) return { state: "in_sync", delta: 0 };
  return { state: "out_of_sync", delta, label: `${delta > 0 ? "+" : "-"}${usd(Math.abs(delta))}` };
}

export type NoticeDisplayStatus =
  | "no_notice"
  | "draft"
  | "notice_sent"
  | "due_today"
  | "ready_for_collections"
  | "sent_to_collections"
  | "paid";

export const NOTICE_STATUS_LABEL: Record<NoticeDisplayStatus, string> = {
  no_notice: "No Notice",
  draft: "Draft",
  notice_sent: "Notice Sent",
  due_today: "Due Today",
  ready_for_collections: "Ready For Collections",
  sent_to_collections: "Sent To Collections",
  paid: "Paid",
};

export const NOTICE_STATUS_TONE: Record<NoticeDisplayStatus, "neutral" | "blue" | "amber" | "red" | "green"> = {
  no_notice: "neutral",
  draft: "neutral",
  notice_sent: "blue",
  due_today: "amber",
  ready_for_collections: "red",
  sent_to_collections: "red",
  paid: "green",
};

/**
 * Display status for a renter's latest notice.
 * - Paid when the notice is marked paid, or the Recovery balance is now $0 after a notice went out.
 * - Due Today on the due date itself (a balance due today is never past due until the ET day ends).
 * - Ready For Collections once due_date < today (ET) and still unpaid.
 */
export function noticeDisplayStatus(input: {
  notice: Pick<FinalNoticeRow, "status" | "due_date"> | null | undefined;
  currentRecoveryTotal: number;
  todayEt: string;
}): NoticeDisplayStatus {
  const n = input.notice;
  if (!n || n.status === "void") return "no_notice";
  if (n.status === "paid") return "paid";
  if (n.status === "draft") return "draft";
  if (input.currentRecoveryTotal <= 0.004) return "paid";
  if (n.status === "sent_to_collections") return "sent_to_collections";
  const due = n.due_date ? n.due_date.slice(0, 10) : null;
  if (due && due === input.todayEt) return "due_today";
  if (due && due < input.todayEt) return "ready_for_collections";
  return "notice_sent";
}

/** Latest notice for a group: highest revision, then newest created. Void notices are ignored. */
export function latestNotice<T extends Pick<FinalNoticeRow, "rental_id" | "application_id" | "revision" | "status" | "created_at">>(
  notices: readonly T[],
  applicationId: string,
  rentalId: string | null,
): T | null {
  const mine = notices.filter((n) => n.status !== "void" && n.application_id === applicationId && (n.rental_id ?? null) === (rentalId ?? null));
  if (!mine.length) return null;
  return [...mine].sort((a, b) => (b.revision - a.revision) || String(b.created_at).localeCompare(String(a.created_at)))[0] ?? null;
}

export function defaultNoticeDueDate(sentOnEt: string, days = FINAL_NOTICE_DEFAULT_DAYS): string {
  return addDays(sentOnEt, days);
}

export type RecoveryNoticeSummary = {
  renters: number;
  noticesSent: number;
  noNotice: number;
  outOfSync: number;
  readyForCollections: number;
};

/** Counts for the Recovery KPI card hint. */
export function summarizeRecoveryNotices(
  groups: readonly Pick<RecoveryGroup, "applicationId" | "rentalId" | "total">[],
  notices: readonly FinalNoticeRow[],
  todayEt: string,
): RecoveryNoticeSummary {
  const s: RecoveryNoticeSummary = { renters: new Set(groups.map((g) => g.applicationId)).size, noticesSent: 0, noNotice: 0, outOfSync: 0, readyForCollections: 0 };
  for (const g of groups) {
    const n = latestNotice(notices, g.applicationId, g.rentalId);
    const st = noticeDisplayStatus({ notice: n, currentRecoveryTotal: g.total, todayEt });
    if (!n || st === "no_notice" || st === "draft") { s.noNotice++; continue; }
    s.noticesSent++;
    if (noticeSync(n.notice_amount, g.total).state === "out_of_sync") s.outOfSync++;
    if (st === "ready_for_collections") s.readyForCollections++;
  }
  return s;
}

/** Short Recovery card hint, e.g. "2 Renters · 2 Notices Sent". */
export function recoveryCardHint(s: RecoveryNoticeSummary, installed: boolean): string {
  const renters = `${s.renters} ${s.renters === 1 ? "Renter" : "Renters"}`;
  if (!installed) return `${renters} · Past Balance`;
  if (s.outOfSync > 0) return `${renters} · ${s.outOfSync} Out Of Sync`;
  if (s.readyForCollections > 0) return `${renters} · ${s.readyForCollections} Ready For Collections`;
  if (s.noticesSent > 0 && s.noNotice === 0) return `${renters} · ${s.noticesSent} ${s.noticesSent === 1 ? "Notice" : "Notices"} Sent`;
  if (s.noNotice > 0) return `${renters} · ${s.noNotice} No Notice`;
  return `${renters} · Past Balance`;
}

export type FinalNoticeTextInput = {
  renterName: string;
  agreementSignedOn?: string | null;
  plate?: string | null;
  vehicleLabel?: string | null;
  recoveredOn?: string | null;
  repossessed?: boolean;
  lines: readonly FinalNoticeLine[];
  total: number;
  dueDate: string;
  paymentUrl?: string | null;
};

/** Copy-ready Final Notice, matching the Dec 19, 2026 notices sent to Schrita Thomas and Heather Bell. */
export function buildFinalNoticeText(i: FinalNoticeTextInput): { subject: string; body: string } {
  const due = longDateWithWeekday(i.dueDate);
  const subject = `Final Notice: Itemized Balance Due of ${usd(i.total)} by ${due}`;
  const vehicle = i.plate ? `the vehicle with plate ${i.plate}` : i.vehicleLabel ? `the ${i.vehicleLabel}` : "the vehicle";
  const signed = i.agreementSignedOn ? ` on ${longDate(i.agreementSignedOn)}` : "";
  const recovered = i.recoveredOn ? ` The vehicle was ${i.repossessed === false ? "returned" : "recovered"} on ${longDate(i.recoveredOn)}.` : "";
  const lines = i.lines.map((l) => `- ${l.label}: ${usd(l.amount)}`).join("\n");
  const pay = i.paymentUrl?.trim() ? i.paymentUrl.trim() : "[Stripe Payment Link]";
  const body = [
    `Dear ${i.renterName},`,
    "",
    `This is a final notice regarding the unpaid balance on your rental with Real Rentals LLC. You signed our Rental Agreement${signed}, for ${vehicle} (a copy of your signed agreement is attached for your records).${recovered}`,
    "",
    "Itemized balance:",
    lines,
    `Total Due: ${usd(i.total)}`,
    "",
    `Please pay the full balance of ${usd(i.total)} by ${due}, using this secure payment link:`,
    pay,
    "",
    `If the balance is not paid in full by ${longDate(i.dueDate)}, Real Rentals LLC will refer your account to a third-party collection agency for collection and credit bureau reporting to Equifax, Experian, and TransUnion.`,
    "",
    "If you believe any item above is incorrect, please reply to this email before the deadline so we can review it.",
    "",
    "Sincerely,",
    "Real Rentals LLC",
    "drivereal.com | (888) 833-8280 | team@drivereal.com",
  ].join("\n");
  return { subject, body };
}

// ---------------------------------------------------------------- repo fee guard

export type RepoFeeCandidate = {
  rentalId: string;
  closeReason?: string | null;
  repossessedOn?: string | null;
  returnLocation?: string | null;
  recoveryFeePaymentId?: string | null;
  /** True when a non-void Vehicle Recovery Fee payments row already exists for the rental. */
  hasRecoveryFeeRow?: boolean;
  /** Open Recovery balance for the rental. */
  recoveryTotal: number;
};

/** A repo (or off-site recovery) that still owes money but has no Vehicle Recovery Fee recorded. */
export function isMissingRepoRecoveryFee(c: RepoFeeCandidate): boolean {
  const repo = String(c.closeReason ?? "").toLowerCase() === "repossessed" || !!c.repossessedOn;
  const offSite = ["off_site", "offsite", "away"].includes(String(c.returnLocation ?? "").toLowerCase());
  if (!repo && !offSite) return false;
  if (c.recoveryFeePaymentId || c.hasRecoveryFeeRow) return false;
  return c.recoveryTotal > 0.004;
}

/** Sum helper kept for callers that only have amounts. */
export function sumAmounts(values: readonly (number | string | null | undefined)[]): number {
  return r2(values.reduce<number>((s, v) => s + num(v), 0));
}
