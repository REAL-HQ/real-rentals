// Deals: the one record of an agreement with a renter, and the one set of rules that turns it into
// money owed per date (design: /workspace/deal-design/DESIGN.md; Dolmar approved building it Dec 15 2026).
//
// A deal is stored once (rental_deals + rental_deal_lines, drizzle migration 0033). Every money view
// reads it through applyDeals below, so the calendar, Bookings, Payments and the rest cannot disagree:
// the ledger (rental-ledger.ts rentalLedger) and the calendar (week-calendar.ts) run their usual
// schedule, then hand their items here.
//
// Rules this file enforces:
//   - Credits lower what is owed. They are never payments rows and never count as collected.
//   - Tolls and tickets (pass_through) owe the full bill, but only our fee is revenue.
//   - A charge due today is never overdue until the Eastern day ends (overdue = date < today).
//   - No active deal line for a rental means its items come back untouched (no figure moves).
//
// Pure and client-safe: no database, no Stripe. Deal amounts are whole cents; items are dollars,
// like the ledger.
import type { ChargeKind } from "@/lib/rental-ledger";
import { paymentDealDue } from "@/lib/payment-deal";
import { feeTypeOfCharge, passThroughParts, waivedDollars, waiverMatchesCharge, type FeeWaiverLine } from "@/lib/fee-waiver";

export const DEAL_LINE_KINDS = [
  "waive_days",
  "prorate",
  "credit",
  "custom_charge",
  "move_due",
  "installment",
  "late_fee_add",
  "late_fee_set",
  "late_fee_cap",
  "late_fee_forgive",
  "rate_change",
  "pass_through",
  "fee_waiver",
] as const;
export type DealLineKind = (typeof DEAL_LINE_KINDS)[number];

export const DEAL_STATUSES = ["draft", "active", "settled", "cancelled", "superseded"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

/** Title Case, one or two words, for the Deal form and the Deals tab. */
export const DEAL_LINE_LABEL: Record<DealLineKind, string> = {
  waive_days: "Waive Days",
  prorate: "Prorate",
  credit: "Credit",
  custom_charge: "Custom Charge",
  move_due: "Move Date",
  installment: "Split Payment",
  late_fee_add: "Add Fee",
  late_fee_set: "Set Fees",
  late_fee_cap: "Cap Fees",
  late_fee_forgive: "Forgive Fees",
  rate_change: "Rate Change",
  pass_through: "Toll Fee",
  fee_waiver: "Waiver",
};

export type DealLine = {
  id: string;
  dealId: string;
  rentalId: string;
  kind: DealLineKind;
  chargeKind: ChargeKind | null;
  appliesFrom: string | null;
  appliesThrough: string | null;
  dueOn: string | null;
  targetDueDate: string | null;
  targetPaymentId: string | null;
  appliesToLineId: string | null;
  amountCents: number | null;
  dailyRateCents: number | null;
  days: number | null;
  capDays: number | null;
  newWeeklyRateCents: number | null;
  passThroughCents: number | null;
  ourFeeCents: number | null;
  creditReason: string | null;
  label: string | null;
  sort: number;
  feeTypes?: string[] | null;
  waiverScope?: "charge" | "range" | "standing" | null;
  waiverMode?: "full" | "amount" | "percent" | null;
  waiverPercent?: number | null;
};

/** A payments row that paid (part of) a deal line. */
export type DealAllocation = { lineId: string; paymentId: string; amountCents: number };

export type DealRecord = {
  id: string;
  rentalId: string;
  title: string;
  status: DealStatus;
  agreedOn: string;
  effectiveFrom: string | null;
  effectiveThrough: string | null;
  approvedBy: string;
  approvalRef: string | null;
  createdByActor: string;
  source: string;
  reason: string | null;
  renterNote: string | null;
  stripeSync: string;
  lines: DealLine[];
  allocations: DealAllocation[];
};

// ---------------------------------------------------------------------------
// Rows -> records

const s = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const day = (v: unknown): string | null => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;
const int = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));
const CHARGE_KIND_SET = new Set<string>(["rent", "fee", "toll", "other"]);

export function dealLineFromRow(r: Record<string, unknown>): DealLine | null {
  const kind = String(r.kind ?? "") as DealLineKind;
  if (!(DEAL_LINE_KINDS as readonly string[]).includes(kind)) return null;
  const ck = s(r.charge_kind);
  return {
    id: String(r.id),
    dealId: String(r.deal_id),
    rentalId: String(r.rental_id),
    kind,
    chargeKind: ck && CHARGE_KIND_SET.has(ck) ? (ck as ChargeKind) : null,
    appliesFrom: day(r.applies_from),
    appliesThrough: day(r.applies_through),
    dueOn: day(r.due_on),
    targetDueDate: day(r.target_due_date),
    targetPaymentId: s(r.target_payment_id),
    appliesToLineId: s(r.applies_to_line_id),
    amountCents: int(r.amount_cents),
    dailyRateCents: int(r.daily_rate_cents),
    days: int(r.days),
    capDays: int(r.cap_days),
    newWeeklyRateCents: int(r.new_weekly_rate_cents),
    passThroughCents: int(r.pass_through_cents),
    ourFeeCents: int(r.our_fee_cents),
    creditReason: s(r.credit_reason),
    label: s(r.label),
    sort: int(r.sort) ?? 0,
    feeTypes: Array.isArray(r.fee_types) ? (r.fee_types as unknown[]).map((x) => String(x)) : typeof r.fee_types === "string" ? String(r.fee_types).replace(/[{}]/g, "").split(",").map((x) => x.trim()).filter(Boolean) : null,
    waiverScope: r.waiver_scope === "charge" || r.waiver_scope === "range" || r.waiver_scope === "standing" ? r.waiver_scope : null,
    waiverMode: r.waiver_mode === "full" || r.waiver_mode === "amount" || r.waiver_mode === "percent" ? r.waiver_mode : null,
    waiverPercent: int(r.waiver_percent),
  };
}

/** Deals with their lines and allocations, from the three tables' raw rows. */
export function dealsFromRows(dealRows: readonly Record<string, unknown>[], lineRows: readonly Record<string, unknown>[], allocationRows: readonly Record<string, unknown>[]): DealRecord[] {
  const lines = lineRows.map(dealLineFromRow).filter((l): l is DealLine => !!l);
  const lineDeal = new Map(lines.map((l) => [l.id, l.dealId]));
  const allocs = allocationRows
    .map((a) => ({ lineId: String(a.line_id), paymentId: String(a.payment_id), amountCents: int(a.amount_cents) ?? 0 }))
    .filter((a) => a.amountCents > 0 && lineDeal.has(a.lineId));
  return dealRows.map((d) => {
    const id = String(d.id);
    const status = String(d.status ?? "active") as DealStatus;
    return {
      id,
      rentalId: String(d.rental_id),
      title: String(d.title ?? "Deal"),
      status: (DEAL_STATUSES as readonly string[]).includes(status) ? status : "draft",
      agreedOn: day(d.agreed_on) ?? day(d.created_at) ?? "",
      effectiveFrom: day(d.effective_from),
      effectiveThrough: day(d.effective_through),
      approvedBy: String(d.approved_by ?? ""),
      approvalRef: s(d.approval_ref),
      createdByActor: String(d.created_by_actor ?? "admin"),
      source: String(d.source ?? "admin_ui"),
      reason: s(d.reason),
      renterNote: s(d.renter_note),
      stripeSync: String(d.stripe_sync ?? "not_needed"),
      lines: lines.filter((l) => l.dealId === id).sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id)),
      allocations: allocs.filter((a) => lineDeal.get(a.lineId) === id),
    };
  });
}

/** Deals that change money: status active only. Draft, settled, cancelled and superseded deals are history. */
export function activeDeals(deals: readonly DealRecord[] | null | undefined, rentalId?: string): DealRecord[] {
  return (deals ?? []).filter((d) => d.status === "active" && (!rentalId || d.rentalId === rentalId) && d.lines.length > 0);
}

/** Group active deals by rental, for the loaders that build many rentals at once. */
export function dealsByRental(deals: readonly DealRecord[] | null | undefined): Map<string, DealRecord[]> {
  const out = new Map<string, DealRecord[]>();
  for (const d of activeDeals(deals)) (out.get(d.rentalId) ?? out.set(d.rentalId, []).get(d.rentalId)!).push(d);
  return out;
}

/** Payment ids a deal line claims. The ledger leaves these out of its own schedule so a payment is applied once. */
export function allocatedPaymentIds(deals: readonly DealRecord[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const d of activeDeals(deals)) for (const a of d.allocations) out.add(a.paymentId);
  return out;
}

// ---------------------------------------------------------------------------
// Items

/** One amount expected on one date, as the ledger and the calendar hold it, with what deals did to it. */
export type DealItem = {
  key: string;
  date: string;
  kind: ChargeKind;
  label: string;
  /** Dollars owed for it after deals (credits already taken off). */
  amount: number;
  /** Dollars paid toward it. */
  paid: number;
  /** Our revenue in it. Equal to amount except tolls and tickets, where only our fee counts. */
  revenue: number;
  /** Dollars of credit applied to it (already out of amount). */
  credit: number;
  paymentId: string | null;
  status: "paid" | "due" | "overdue";
  /** Set when a deal changed or created the item. */
  dealIds: string[];
  lineIds: string[];
  /** Days of a weekly rent item, for waive and prorate math. 7 for weekly rent, 1 for a daily plan day. */
  spanDays?: number;
  /** The item's amount before any deal, so each waived day is worth the same. Set on first change. */
  fullAmount?: number;
  /** True when a fee waiver already changed the payments row, so applyDeals does not take it off twice. */
  waiverApplied?: boolean;
  /** payments.reason / notes, used to tell a toll principal from our fee. */
  reason?: string | null;
  notes?: string | null;
  feeType?: string | null;
};

export type DealWarning = { dealId: string; lineId: string | null; message: string };

export type DealOverlay = {
  items: DealItem[];
  /** Items a deal took to $0 (fully waived or replaced), for the preview's Before / After. */
  removed: DealItem[];
  warnings: DealWarning[];
  /** True when at least one active deal line was applied. */
  applied: boolean;
};

export type DealContext = {
  /** Eastern calendar day. */
  today: string;
  /** rentals.weekly_rate, dollars. */
  weeklyRate: number;
  /** Late fees recorded on each open payments row (payments.late_fees), dollars. */
  lateFeesByPayment?: ReadonlyMap<string, number>;
  /** Due date of each payments row, for late fee lines that name a row. */
  dueDateByPayment?: ReadonlyMap<string, string>;
  /** Paid amount of each payments row (net collected), dollars, for allocations. */
  paidByPayment?: ReadonlyMap<string, number>;
  /** Dollars per late day (rent-reminders.ts LATE_FEE_PER_DAY). */
  lateFeePerDay?: number;
};

const money = (v: number) => Math.round(v * 100) / 100;
const dollars = (cents: number | null | undefined) => money((cents ?? 0) / 100);
const addDays = (d: string, n: number) => {
  const x = new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const between = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
/** Days in both [a1, a2] and [b1, b2], inclusive. */
const overlapDays = (a1: string, a2: string, b1: string, b2: string) => {
  const lo = a1 > b1 ? a1 : b1;
  const hi = a2 < b2 ? a2 : b2;
  return hi < lo ? 0 : between(lo, hi) + 1;
};

function settle(item: DealItem, today: string): DealItem {
  const open = money(item.amount - item.paid);
  const status = open <= 0.004 ? "paid" : item.date < today ? "overdue" : "due";
  return { ...item, status };
}

const isRentItem = (i: DealItem) => i.kind === "rent" && (i.label === "Rent" || i.label === "Daily Rent" || i.label === "Final Balance");
const touch = (i: DealItem, line: DealLine): DealItem => ({
  ...i,
  dealIds: i.dealIds.includes(line.dealId) ? i.dealIds : [...i.dealIds, line.dealId],
  lineIds: [...i.lineIds, line.id],
});

/** Items a line aimed at a row or a rent week points to. */
function targets(items: readonly DealItem[], line: DealLine, kinds?: ReadonlySet<ChargeKind>): number[] {
  const out: number[] = [];
  items.forEach((i, idx) => {
    if (kinds && !kinds.has(i.kind)) return;
    if (line.targetPaymentId && i.paymentId === line.targetPaymentId) out.push(idx);
    else if (!line.targetPaymentId && line.targetDueDate && i.kind === "rent" && Math.abs(between(i.date, line.targetDueDate)) <= 2) out.push(idx);
  });
  return out;
}

const ORDER: Record<DealLineKind, number> = {
  rate_change: 0,
  waive_days: 1,
  prorate: 2,
  move_due: 3,
  installment: 4,
  late_fee_set: 5,
  late_fee_cap: 6,
  late_fee_forgive: 7,
  late_fee_add: 8,
  custom_charge: 9,
  pass_through: 10,
  fee_waiver: 11,
  credit: 12,
};

/**
 * Apply every active deal line to one rental's items. Items untouched by any deal keep their status
 * as the caller computed it; items a deal changed or created get their status from the ET rule.
 */
export function applyDeals(input: readonly DealItem[], deals: readonly DealRecord[] | null | undefined, ctx: DealContext): DealOverlay {
  const live = activeDeals(deals);
  if (!live.length) return { items: input.map((i) => ({ ...i })), removed: [], warnings: [], applied: false };
  const today = ctx.today;
  const lines = live.flatMap((d) => d.lines).sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.sort - b.sort || a.id.localeCompare(b.id));
  const allocs = live.flatMap((d) => d.allocations);
  const warnings: DealWarning[] = [];
  const removed: DealItem[] = [];
  let items: DealItem[] = input.map((i) => ({ ...i }));
  const warn = (line: DealLine, message: string) => warnings.push({ dealId: line.dealId, lineId: line.id, message });
  const weekly = Math.max(0, ctx.weeklyRate || 0);
  const perDay = (i: DealItem) => money((i.fullAmount ?? i.amount + i.credit) / Math.max(1, i.spanDays ?? (i.label === "Daily Rent" ? 1 : 7)));
  const created = (line: DealLine, date: string, kind: ChargeKind, label: string, amount: number, revenue = amount): DealItem => ({
    key: "deal:" + line.id,
    date,
    kind,
    label,
    amount: money(amount),
    paid: 0,
    revenue: money(revenue),
    credit: 0,
    paymentId: null,
    status: "due",
    dealIds: [line.dealId],
    lineIds: [line.id],
  });
  /** Take days of rent off weekly items that overlap [from, through]. Paid items are never changed. */
  const takeDays = (line: DealLine, from: string, through: string) => {
    const next: DealItem[] = [];
    for (const i of items) {
      if (!isRentItem(i) || i.paymentId && i.status === "paid") { next.push(i); continue; }
      const span = i.spanDays ?? (i.label === "Daily Rent" ? 1 : 7);
      const days = overlapDays(i.date, addDays(i.date, span - 1), from, through);
      if (!days) { next.push(i); continue; }
      if (i.paymentId && i.paid > 0.004) warn(line, "Part of this week is already paid. Check the paid amount before waiving days.");
      const cut = days >= span ? i.amount : money(perDay(i) * days);
      const left = money(i.amount - cut);
      // A week the schedule only counts as paid (no row behind it) shrinks with its waived days.
      const paid = i.paymentId ? i.paid : Math.min(i.paid, left);
      const t = touch({ ...i, fullAmount: i.fullAmount ?? money(i.amount + i.credit), amount: left, paid, revenue: money(Math.max(0, i.revenue - cut)) }, line);
      if (left <= 0.004 && t.paid <= 0.004) removed.push(t);
      else next.push(t);
    }
    items = next;
  };

  for (const line of lines) {
    switch (line.kind) {
      case "rate_change": {
        const rate = dollars(line.newWeeklyRateCents);
        if (!(rate > 0) || !line.appliesFrom) break;
        items = items.map((i) => {
          if (!isRentItem(i) || i.label !== "Rent" || i.date < line.appliesFrom! || i.status === "paid" || i.paid > 0.004) return i;
          if (Math.abs(i.amount - weekly) > 0.004) return i; // a row billed at its own amount keeps it
          return touch({ ...i, amount: rate, revenue: rate }, line);
        });
        break;
      }
      case "waive_days": {
        if (line.appliesFrom && line.appliesThrough) takeDays(line, line.appliesFrom, line.appliesThrough);
        break;
      }
      case "prorate": {
        if (!line.appliesFrom || !line.appliesThrough || !line.dueOn) break;
        takeDays(line, line.appliesFrom, line.appliesThrough);
        const days = line.days ?? between(line.appliesFrom, line.appliesThrough) + 1;
        const amount = money(dollars(line.dailyRateCents) * days);
        if (amount > 0.004) items.push(created(line, line.dueOn, "rent", line.label ?? "Rent", amount));
        break;
      }
      case "move_due": {
        const hit = targets(items, line);
        if (!hit.length) { warn(line, "The charge this deal moves was not found."); break; }
        for (const idx of hit) items[idx] = touch({ ...items[idx]!, date: line.dueOn! }, line);
        break;
      }
      case "installment": {
        // Handled once per target below, after every line of the kind is known.
        break;
      }
      case "late_fee_set":
      case "late_fee_cap":
      case "late_fee_forgive":
      case "late_fee_add": {
        const rowId = line.targetPaymentId;
        const current = rowId ? ctx.lateFeesByPayment?.get(rowId) ?? 0 : 0;
        const feeIdx = items.findIndex((i) => i.kind === "fee" && i.label === "Late Fee" && !!rowId && i.paymentId === rowId);
        const before = feeIdx >= 0 ? items[feeIdx]!.amount + items[feeIdx]!.paid : current;
        let after = before;
        if (line.kind === "late_fee_set") after = dollars(line.amountCents);
        else if (line.kind === "late_fee_add") after = money(before + dollars(line.amountCents));
        else if (line.kind === "late_fee_forgive") after = 0;
        else after = Math.min(before, money((line.capDays ?? 0) * (ctx.lateFeePerDay ?? 50)));
        // Where the fee lives: on its own Late Fee item when there is one, else inside the row's rent item.
        if (feeIdx >= 0) {
          const f = items[feeIdx]!;
          const amount = money(Math.max(0, after - f.paid));
          items[feeIdx] = touch({ ...f, amount: money(amount + f.paid), revenue: money(amount + f.paid) }, line);
          if (after <= 0.004 && f.paid <= 0.004) { removed.push(items[feeIdx]!); items.splice(feeIdx, 1); }
          break;
        }
        const hostIdx = rowId ? items.findIndex((i) => i.paymentId === rowId && i.kind === "rent") : -1;
        const delta = money(after - before);
        if (hostIdx >= 0 && Math.abs(delta) > 0.004 && current > 0.004) {
          // The row's fees are inside its rent item (the ledger's charges): change them there.
          const h = items[hostIdx]!;
          items[hostIdx] = touch({ ...h, amount: money(Math.max(0, h.amount + delta)), revenue: money(Math.max(0, h.revenue + delta)) }, line);
        } else if (after > 0.004) {
          const date = (rowId && hostIdx >= 0 ? items[hostIdx]!.date : null) ?? line.dueOn ?? (rowId ? ctx.dueDateByPayment?.get(rowId) : null) ?? line.targetDueDate ?? today;
          const host = hostIdx >= 0 ? items[hostIdx]! : null;
          // A fee that was not shown yet: a Late Fee item at the deal amount, on the row's (possibly moved) date.
          items.push({ ...created(line, date, "fee", "Late Fee", host || current <= 0.004 ? after : delta), paymentId: rowId });
        }
        break;
      }
      case "custom_charge": {
        const kind = line.chargeKind ?? "other";
        const label = line.label ?? (kind === "rent" ? "Rent" : kind === "fee" ? "Fee" : kind === "toll" ? "Toll" : "Other");
        items.push(created(line, line.dueOn!, kind, label, dollars(line.amountCents)));
        break;
      }
      case "pass_through": {
        const bill = dollars(line.passThroughCents);
        const fee = dollars(line.ourFeeCents);
        items.push(created(line, line.dueOn!, "toll", line.label ?? "Toll", money(bill + fee), fee));
        break;
      }
      case "fee_waiver": {
        const waiver: FeeWaiverLine = {
          feeTypes: line.feeTypes ?? [],
          waiverScope: line.waiverScope ?? null,
          waiverMode: line.waiverMode ?? null,
          amountCents: line.amountCents,
          waiverPercent: line.waiverPercent ?? null,
          appliesFrom: line.appliesFrom,
          appliesThrough: line.appliesThrough,
          targetPaymentId: line.targetPaymentId,
          targetDueDate: line.targetDueDate,
        };
        const next: DealItem[] = [];
        for (const i of items) {
          if (i.waiverApplied || i.status === "paid" || i.kind === "rent") { next.push(i); continue; }
          const lateSlice = i.label === "Late Fee";
          const row = { id: i.paymentId, type: lateSlice ? "late_fee" : i.kind === "toll" ? "toll" : i.kind === "fee" ? "fee" : "other", reason: i.reason ?? i.label, notes: i.notes ?? i.label, dueDate: i.date };
          if (!waiverMatchesCharge(waiver, row, { today, lateFeeSlice: lateSlice })) { next.push(i); continue; }
          const feeType = feeTypeOfCharge(row, { lateFeeSlice: lateSlice });
          const parts = passThroughParts(row);
          let take = 0;
          if (parts && (feeType === "toll" || feeType === "citation")) {
            const principalOn = waiver.feeTypes.includes("all") || waiver.feeTypes.includes(feeType === "toll" ? "toll" : "citation");
            const feeOn = waiver.feeTypes.includes("all") || waiver.feeTypes.includes(feeType === "toll" ? "toll_fee" : "citation_fee") || waiver.feeTypes.includes("admin_fee");
            if (principalOn) take += waivedDollars(parts.principal, waiver);
            if (feeOn) take += waivedDollars(parts.fee, waiver);
            take = money(Math.min(take, Math.max(0, i.amount - i.paid)));
          } else {
            take = waivedDollars(Math.max(0, i.amount - i.paid), waiver);
          }
          if (take <= 0.004) { next.push(i); continue; }
          const left = money(i.amount - take);
          const t = touch({ ...i, fullAmount: i.fullAmount ?? money(i.amount + i.credit), amount: left, revenue: money(Math.max(0, i.revenue - take)) }, line);
          if (left <= 0.004 && t.paid <= 0.004) removed.push(t);
          else next.push(t);
        }
        items = next;
        break;
      }
      case "credit": {
        let left = dollars(line.amountCents);
        const from = line.dueOn ?? line.appliesFrom ?? "0000-00-00";
        const order = items
          .map((i, idx) => ({ i, idx }))
          .filter(({ i }) => money(i.amount - i.paid) > 0.004 && (line.appliesToLineId ? i.lineIds.includes(line.appliesToLineId) : i.date >= from))
          .sort((a, b) => a.i.date.localeCompare(b.i.date) || a.idx - b.idx);
        for (const { idx } of order) {
          if (left <= 0.004) break;
          const i = items[idx]!;
          const take = money(Math.min(left, i.amount - i.paid));
          items[idx] = touch({ ...i, amount: money(i.amount - take), revenue: money(Math.max(0, i.revenue - take)), credit: money(i.credit + take) }, line);
          left = money(left - take);
        }
        if (left > 0.004) warn(line, "Part of this credit has nothing to apply to yet.");
        break;
      }
    }
  }

  // Split payments: every installment line on the same target replaces it with dated parts.
  const splits = new Map<string, DealLine[]>();
  for (const l of lines) if (l.kind === "installment") {
    const k = l.targetPaymentId ?? "date:" + l.targetDueDate;
    (splits.get(k) ?? splits.set(k, []).get(k)!).push(l);
  }
  for (const group of splits.values()) {
    const first = group[0]!;
    const hit = targets(items, first);
    if (!hit.length) { warn(first, "The charge this split replaces was not found."); continue; }
    const total = money(hit.reduce((t, idx) => t + items[idx]!.amount - items[idx]!.paid, 0));
    const parts = money(group.reduce((t, l) => t + dollars(l.amountCents), 0));
    if (Math.abs(parts - total) > 0.004) warn(first, "Split amounts add up to $" + parts.toFixed(2) + ", not $" + total.toFixed(2) + ".");
    const kind = items[hit[0]!]!.kind;
    const label = items[hit[0]!]!.label;
    const paymentId = items[hit[0]!]!.paymentId;
    for (const idx of [...hit].sort((a, b) => b - a)) { removed.push(touch(items[idx]!, first)); items.splice(idx, 1); }
    for (const l of group) items.push({ ...created(l, l.dueOn!, kind, label, dollars(l.amountCents)), paymentId });
  }

  // Payments allocated to deal lines.
  for (const a of allocs) {
    const idx = items.findIndex((i) => i.lineIds.includes(a.lineId) && i.key === "deal:" + a.lineId) ;
    const at = idx >= 0 ? idx : items.findIndex((i) => i.lineIds.includes(a.lineId));
    if (at < 0) continue;
    const i = items[at]!;
    const cap = ctx.paidByPayment?.get(a.paymentId);
    const amount = dollars(a.amountCents);
    items[at] = { ...i, paid: money(i.paid + (cap == null ? amount : Math.min(amount, cap))) };
  }

  items = items.map((i) => (i.lineIds.length ? settle(i, today) : i));
  return { items, removed, warnings, applied: true };
}

/** "Owes $100 on Dec 16, 2026 under a deal." style dates. */
export function dealDate(d: string): string {
  const [y, m, dd] = d.split("-").map(Number);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return MONTHS[(m ?? 1) - 1] + " " + dd + ", " + y;
}

/** One sentence for a deal badge's hover. No em dashes, no Stripe or autopay words. */
export function dealBadgeHelp(next: { date: string; amount: number } | null): string {
  if (!next) return "A deal is on this booking.";
  return "Owes $" + next.amount.toFixed(2).replace(/\.00$/, "") + " on " + dealDate(next.date) + " under a deal.";
}

// ---------------------------------------------------------------------------
// Which rent week a payment covers (rental_payment_covers)

/** A payment that pays a rent week other than the one it is dated on (Damon: paid Dec 14 for the Dec 10 week). */
export type PaymentCover = { paymentId: string; rentalId: string; coversDueDate: string };

export function paymentCoversFromRows(rows: readonly Record<string, unknown>[]): PaymentCover[] {
  return rows
    .map((r) => ({ paymentId: String(r.payment_id ?? ""), rentalId: String(r.rental_id ?? ""), coversDueDate: day(r.covers_due_date) ?? "" }))
    .filter((c) => c.paymentId && c.rentalId && c.coversDueDate);
}

/** payment id -> the due date of the week it covers. */
export function coverDueByPayment(covers: readonly PaymentCover[] | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of covers ?? []) {
    const prev = out.get(c.paymentId);
    if (!prev || c.coversDueDate < prev) out.set(c.paymentId, c.coversDueDate);
  }
  return out;
}

/**
 * The due date a payment is judged against for On Time: the week it covers when one is recorded,
 * else its own due date. A payment paid after that date is late.
 */
export function judgedDueDate(payment: { id?: string | null; dueDate?: string | null }, covers: ReadonlyMap<string, string> | null | undefined): string | null {
  const c = payment.id ? covers?.get(payment.id) : undefined;
  return c ?? day(payment.dueDate);
}


// ---------------------------------------------------------------------------
// Payment rows under the deal record (go-live). Once a rental has an active deal, the deal's lines are
// the only thing that moves its money: the legacy note tags ([payment-deal], [late-fee-deal],
// [skip-week]) stay on the rows as history but stop moving dates or skipping weeks, so nothing counts twice.

const LEGACY_DEAL_TAGS = /\[(?:payment-deal|late-fee-deal|skip-week)\b[^\]]*\]/gi;
const HAS_LEGACY_DEAL_TAG = /\[(?:payment-deal|late-fee-deal|skip-week)\b/i;
const OPEN_ROW_STATUSES = new Set(["unpaid", "pending", "failed", "scheduled", "processing", "overdue", "due"]);

/** Notes with the legacy deal tags removed (the rest of the note is kept). */
export function withoutLegacyDealTags(notes: unknown): string | null {
  if (notes == null) return null;
  return String(notes).replace(LEGACY_DEAL_TAGS, "").replace(/\s{2,}/g, " ").trim();
}

/** Payment id to the date an active deal's Move Due line set for it. */
export function movedDueByPayment(deals: readonly DealRecord[] | null | undefined, rentalId?: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of activeDeals(deals, rentalId)) {
    for (const l of d.lines) {
      if (l.kind === "move_due" && l.targetPaymentId && l.dueOn) out.set(l.targetPaymentId, l.dueOn);
    }
  }
  return out;
}

type DealRowLike = {
  id?: string | null;
  rentalId?: string | null;
  notes?: unknown;
  status?: unknown;
  type?: unknown;
  dueDate?: string | null;
  amount?: unknown;
  netCollected?: unknown;
  paidDate?: unknown;
};

const day10 = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/**
 * An open rent row that an active deal's charge replaces: due inside a Waive Days or Prorate window, or on
 * the day a Prorate, Custom Charge or Installment line is due, with nothing collected and no line naming it.
 * With feeRows (the calendar), an open late fee row due on the day and for the amount of a late fee line
 * that names no row is that line's fee too (Damon's $200 on Dec 19 shows once). The ledger already reads it once.
 * The deal's charge carries it (Adam, Dec 16 2026: the open $100 row is the prorated week, not a second charge).
 */
export function dealCarriedRowIds<T extends DealRowLike>(rows: readonly T[], deals: readonly DealRecord[] | null | undefined, rentalId: string, opts: { feeRows?: boolean } = {}): Set<string> {
  const out = new Set<string>();
  const live = activeDeals(deals, rentalId);
  if (!live.length) return out;
  const targeted = new Set<string>();
  const claimed = allocatedPaymentIds(live);
  const windows: [string, string][] = [];
  const chargeDays = new Set<string>();
  // A late fee line due on a day with no row named: the open late fee row of that day and amount is that fee.
  const feeDays = new Map<string, number[]>();
  for (const d of live) {
    for (const l of d.lines) {
      if (l.targetPaymentId) targeted.add(l.targetPaymentId);
      if ((l.kind === "late_fee_set" || l.kind === "late_fee_add") && !l.targetPaymentId && l.dueOn && l.amountCents != null) {
        feeDays.set(l.dueOn, [...(feeDays.get(l.dueOn) ?? []), l.amountCents]);
      }
      if ((l.kind === "waive_days" || l.kind === "prorate") && l.appliesFrom && l.appliesThrough) windows.push([l.appliesFrom, l.appliesThrough]);
      if ((l.kind === "prorate" || l.kind === "custom_charge" || l.kind === "installment") && l.dueOn) chargeDays.add(l.dueOn);
    }
  }
  for (const p of rows) {
    if (!p.id || targeted.has(p.id) || claimed.has(p.id)) continue;
    if (p.rentalId && p.rentalId !== rentalId) continue;
    const type = String(p.type ?? "").trim().toLowerCase();
    if (type !== "rent" && !(type === "late_fee" && opts.feeRows)) continue;
    if (!OPEN_ROW_STATUSES.has(String(p.status ?? "").trim().toLowerCase())) continue;
    if (Number(p.netCollected ?? 0) > 0.004 || p.paidDate) continue;
    const due = day10(p.dueDate);
    if (!due) continue;
    if (type === "late_fee") {
      const cents = Math.round(Number(p.amount ?? 0) * 100);
      if ((feeDays.get(due) ?? []).includes(cents)) out.add(p.id);
      continue;
    }
    if (chargeDays.has(due) || windows.some(([a, b]) => due >= a && due <= b)) out.add(p.id);
  }
  return out;
}

/**
 * This rental's rows as its active deals read them: legacy tags stripped, and open rows a deal charge
 * carries left out (dealCarriedRowIds). With no active deal the rows come back unchanged.
 */
export function rowsUnderDeals<T extends DealRowLike>(rows: readonly T[], deals: readonly DealRecord[] | null | undefined, rentalId: string, opts: { feeRows?: boolean } = {}): T[] {
  if (!activeDeals(deals, rentalId).length) return rows as T[];
  const carried = dealCarriedRowIds(rows, deals, rentalId, opts);
  return rows
    .filter((p) => !p.id || !carried.has(p.id))
    .map((p) => (p.notes != null && HAS_LEGACY_DEAL_TAG.test(String(p.notes)) ? { ...p, notes: withoutLegacyDealTags(p.notes) } : p));
}

/**
 * Rows with each deal-moved row due on its deal date and the legacy tags stripped on rentals with an
 * active deal, for row-level checks that read a due date (Overdue Now). Other rows come back unchanged.
 */
export function withDealDueDates<T extends DealRowLike>(rows: readonly T[], deals: readonly DealRecord[] | null | undefined): T[] {
  const live = activeDeals(deals);
  if (!live.length) return rows as T[];
  const dealt = new Set(live.map((d) => d.rentalId));
  const moved = movedDueByPayment(live);
  const carried = new Set<string>();
  for (const id of dealt) for (const x of dealCarriedRowIds(rows.filter((p) => p.rentalId === id), live, id)) carried.add(x);
  return rows
    .filter((p) => !p.id || !carried.has(p.id))
    .map((p) => {
      if (!p.rentalId || !dealt.has(p.rentalId)) return p;
      const due = p.id ? moved.get(p.id) : undefined;
      return { ...p, notes: withoutLegacyDealTags(p.notes), ...(due ? { dueDate: due } : {}) };
    });
}

/** The date a row is due on: its active deal's Move Due date, else a legacy tag date (rows before deals), else its own. */
export function dealRowDue(row: { id?: string | null; notes?: unknown; status?: unknown; dueDate?: string | null; due_date?: string | null }, moved: ReadonlyMap<string, string>): string | null {
  const viaDeal = row.id ? moved.get(row.id) : undefined;
  if (viaDeal) return viaDeal;
  return paymentDealDue(row) ?? day10(row.dueDate ?? row.due_date);
}

/**
 * A PAID rent row that is the money for a deal's charge stays matched to it: same rental, due on the charge's
 * date, and paid exactly the charge's amount (after the deal's credits). The deal then shows that charge paid
 * (a virtual allocation), and the row is not counted a second time. No data is written for this; a recorded
 * allocation, when there is one, always wins (Adam, Dec 16 2026: his $100 row, once paid, is the Dec 16 charge).
 */
export function dealsWithMatchedPayments<T extends DealRowLike>(deals: readonly DealRecord[], rows: readonly T[], rentalId: string, today: string): DealRecord[] {
  const live = activeDeals(deals, rentalId);
  if (!live.length) return live;
  const claimed = allocatedPaymentIds(live);
  const targeted = new Set(live.flatMap((d) => d.lines.map((l) => l.targetPaymentId).filter(Boolean) as string[]));
  const paid = (p: T) => p.id && !claimed.has(p.id) && !targeted.has(p.id) && (!p.rentalId || p.rentalId === rentalId)
    && String(p.status ?? "").trim().toLowerCase() === "paid";
  const rentCandidates = rows.filter((p) => paid(p) && String(p.type ?? "").trim().toLowerCase() === "rent" && day10(p.dueDate));
  const feeCandidates = rows.filter((p) => paid(p) && String(p.type ?? "").trim().toLowerCase() === "late_fee");
  if (!rentCandidates.length && !feeCandidates.length) return live;
  const lineDeal = new Map<string, string>();
  for (const d of live) for (const l of d.lines) lineDeal.set(l.id, d.id);
  const overlay = applyDeals([], live, { today, weeklyRate: 0 }).items;
  const extra = new Map<string, DealAllocation[]>();
  const used = new Set<string>();
  const paidCents = (p: T) => Math.round(Number(p.netCollected ?? p.amount ?? 0) * 100);
  const push = (lineId: string, paymentId: string, amountCents: number) => {
    const dealId = lineDeal.get(lineId)!;
    extra.set(dealId, [...(extra.get(dealId) ?? []), { lineId, paymentId, amountCents }]);
  };
  for (const c of overlay.filter((i) => i.key.startsWith("deal:") && i.kind === "rent" && i.lineIds.length && i.amount > 0.004)) {
    const lineId = c.lineIds[0]!;
    const hit = rentCandidates.find((p) => !used.has(p.id!) && day10(p.dueDate) === c.date && paidCents(p) === Math.round(c.amount * 100));
    if (!hit) continue;
    used.add(hit.id!);
    push(lineId, hit.id!, Math.round(c.amount * 100));
  }
  // A paid late-fee row is the money for a late_fee_set / late_fee_add line
  // (Damon, Dec 19 2026: the $200 fee was paid with the $650 link, then the
  // deal re-added $200 because the line named no row). Nearby due dates match:
  // the fee row may be dated the day before the deal's due-on date.
  for (const c of overlay.filter((i) => i.key.startsWith("deal:") && i.kind === "fee" && i.label === "Late Fee" && i.lineIds.length && i.amount > 0.004)) {
    const lineId = c.lineIds[0]!;
    const want = Math.round(c.amount * 100);
    const hit = feeCandidates.find((p) => {
      if (used.has(p.id!) || paidCents(p) !== want) return false;
      const due = day10(p.dueDate);
      if (!due) return true;
      return Math.abs(between(due, c.date)) <= 2;
    });
    if (!hit) continue;
    used.add(hit.id!);
    push(lineId, hit.id!, want);
  }
  if (!extra.size) return live;
  return live.map((d) => (extra.has(d.id) ? { ...d, allocations: [...d.allocations, ...extra.get(d.id)!] } : d));
}

/**
 * The agreed payment an active deal states, for the Status column chip ("Deal $850"): the date its Move Due
 * line sets and the rent and late fees the ledger has due that day (a toll due the same day is not part of the
 * agreement). Null when no active deal moves a date, or nothing is left due that day.
 */
export function dealPaymentSummary(
  deals: readonly DealRecord[] | null | undefined,
  rentalId: string,
  charges: readonly { kind: string; amount: number; dueDate: string | null }[],
): { total: number; fees: number; due: string } | null {
  const dates = activeDeals(deals, rentalId).flatMap((d) => d.lines.filter((l) => l.kind === "move_due" && l.dueOn).map((l) => l.dueOn as string)).sort();
  if (!dates.length) return null;
  const due = dates[0]!;
  const on = charges.filter((c) => c.dueDate === due && (c.kind === "rent" || c.kind === "fee"));
  const total = Math.round(on.reduce((t, c) => t + c.amount, 0) * 100) / 100;
  if (total <= 0.004) return null;
  const fees = Math.round(on.filter((c) => c.kind === "fee").reduce((t, c) => t + c.amount, 0) * 100) / 100;
  return { total, fees, due };
}
