// The New Deal form (DESIGN.md section 3): what each type asks for, the checks before Save, the deal it
// makes, the rows it writes and the Before / After preview. Pure: the server functions (deals.functions.ts)
// and the FLEET and VIBE deals API (phase 8) share it, so every path saves the same deal.
import type { RentalSchedule } from "@/lib/deal-resolver";
import { DEAL_LINE_LABEL, type DealLine, type DealLineKind, type DealRecord } from "@/lib/deal-schedule";
import type { ChargeKind } from "@/lib/rental-ledger";
import { FEE_WAIVER_TYPES, WAIVER_MODES, WAIVER_SCOPES, parseFeeTypes, type FeeWaiverType, type WaiverMode, type WaiverScope } from "@/lib/fee-waiver";

/** Type dropdown, Title Case. Late Fee opens a second dropdown. */
export const DEAL_FORM_TYPES = [
  { value: "waive_days", label: "Waive Days" },
  { value: "credit", label: "Credit" },
  { value: "prorate", label: "Prorate" },
  { value: "custom_charge", label: "Custom Charge" },
  { value: "move_due", label: "Move Date" },
  { value: "installment", label: "Split Payment" },
  { value: "late_fee", label: "Late Fee" },
  { value: "rate_change", label: "Rate Change" },
  { value: "pass_through", label: "Toll Fee" },
  { value: "waiver", label: "Waiver" },
] as const;
export type DealFormType = (typeof DEAL_FORM_TYPES)[number]["value"];

export const LATE_FEE_CHOICES = [
  { value: "late_fee_add", label: "Add" },
  { value: "late_fee_set", label: "Set Total" },
  { value: "late_fee_cap", label: "Cap Days" },
  { value: "late_fee_forgive", label: "Forgive" },
] as const;
export type LateFeeChoice = (typeof LATE_FEE_CHOICES)[number]["value"];

export type DealFormField = "from" | "through" | "due" | "amount" | "dailyRate" | "days" | "capDays" | "newRate" | "reason" | "target" | "chargeKind" | "ourFee" | "parts" | "label" | "fees" | "scope" | "mode" | "percent" | "note";

/** Field labels, Title Case, one or two words. */
export const DEAL_FIELD_LABEL: Record<DealFormField, string> = {
  from: "From", through: "Through", due: "Due", amount: "Amount", dailyRate: "Daily Rate", days: "Days", capDays: "Cap Days",
  newRate: "New Rate", reason: "Reason", target: "Charge", chargeKind: "Kind", ourFee: "Our Fee", parts: "Parts", label: "Item",
  fees: "Fees", scope: "Scope", mode: "Mode", percent: "Percent", note: "Note",
};

export { FEE_WAIVER_TYPES, WAIVER_MODES, WAIVER_SCOPES };

export type DealFormLine = {
  type: DealFormType;
  lateFee?: LateFeeChoice;
  from?: string; through?: string; due?: string;
  /** Dollars as typed ("350" or "350.00"). */
  amount?: string; dailyRate?: string; days?: string; capDays?: string; newRate?: string; ourFee?: string;
  reason?: string; label?: string;
  /** The charge a move, split or late fee line changes: "pay:<payment id>" or "date:<YYYY-MM-DD>". */
  target?: string;
  chargeKind?: ChargeKind;
  /** Split Payment: the dated parts that replace the charge. */
  parts?: { due: string; amount: string }[];
  feeTypes?: FeeWaiverType[];
  waiverScope?: WaiverScope;
  waiverMode?: WaiverMode;
  percent?: string;
  note?: string;
};

export type DealForm = {
  rentalId: string;
  title?: string;
  /** The day the renter agreed (YYYY-MM-DD). */
  agreedOn: string;
  approvedBy: string;
  approvalRef?: string;
  reason?: string;
  /** What we may tell the renter. */
  renterNote?: string;
  lines: DealFormLine[];
};

export function fieldsFor(line: Pick<DealFormLine, "type" | "lateFee" | "waiverScope" | "waiverMode">): DealFormField[] {
  switch (line.type) {
    case "waive_days": return ["from", "through"];
    case "credit": return ["amount", "reason", "due"];
    case "prorate": return ["from", "through", "dailyRate", "due"];
    case "custom_charge": return ["label", "chargeKind", "amount", "due"];
    case "move_due": return ["target", "due"];
    case "installment": return ["target", "parts"];
    case "rate_change": return ["newRate", "from"];
    case "pass_through": return ["label", "amount", "ourFee", "due"];
    case "waiver": {
      const scope = line.waiverScope ?? "standing";
      const mode = line.waiverMode ?? "full";
      const fields: DealFormField[] = ["fees", "scope"];
      if (scope === "charge") fields.push("target");
      if (scope === "range") fields.push("from", "through");
      if (scope === "standing") fields.push("from");
      fields.push("mode");
      if (mode === "amount") fields.push("amount");
      if (mode === "percent") fields.push("percent");
      fields.push("note");
      return fields;
    }
    case "late_fee":
      if (line.lateFee === "late_fee_cap") return ["target", "capDays"];
      if (line.lateFee === "late_fee_forgive") return ["target"];
      return ["target", "amount"];
  }
}

/** Words renter-facing text may not use. */
export const BLOCKED_RENTER_WORDS = /autopay|auto-pay|automatic|card on file|deposit/i;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export function cents(v: string | undefined | null): number | null {
  if (v == null || String(v).trim() === "") return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
const int = (v: string | undefined | null) => (v == null || String(v).trim() === "" ? null : Number.isInteger(Number(v)) ? Number(v) : null);
const usd = (c: number) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Plain-words problems that block Save. Empty = ready. */
export function validateDealForm(form: DealForm): string[] {
  const out: string[] = [];
  if (!YMD.test(form.agreedOn ?? "")) out.push("Pick the day the renter agreed.");
  if (!form.approvedBy?.trim()) out.push("Pick who approved this deal.");
  if (form.renterNote && BLOCKED_RENTER_WORDS.test(form.renterNote)) out.push("The renter note may not mention autopay, automatic charges, a card on file or a deposit. Say Reservation Fee.");
  if (!form.lines.length) out.push("Add at least one line.");
  form.lines.forEach((l, i) => {
    const n = form.lines.length > 1 ? "Line " + (i + 1) + ": " : "";
    const need = fieldsFor(l);
    const date = (k: "from" | "through" | "due", label: string) => { if (need.includes(k) && !YMD.test(l[k] ?? "")) out.push(n + "Pick the " + label + " date."); };
    date("from", "From"); date("through", "Through"); date("due", "Due");
    if (l.from && l.through && YMD.test(l.from) && YMD.test(l.through) && l.through < l.from) out.push(n + "Through must be on or after From.");
    if (need.includes("amount") && !(cents(l.amount) != null && (cents(l.amount)! > 0 || l.lateFee === "late_fee_set"))) out.push(n + "Enter the amount.");
    if (need.includes("dailyRate") && !(cents(l.dailyRate)! > 0)) out.push(n + "Enter the daily rate.");
    if (need.includes("newRate") && !(cents(l.newRate)! > 0)) out.push(n + "Enter the new weekly rate.");
    if (need.includes("ourFee") && cents(l.ourFee) == null) out.push(n + "Enter our fee.");
    if (need.includes("capDays")) { const d = int(l.capDays); if (d == null || d < 0 || d > 30) out.push(n + "Cap days must be 0 to 30."); }
    if (need.includes("reason") && !l.reason?.trim()) out.push(n + "A credit needs a reason.");
    if (need.includes("target") && !/^(pay:[0-9a-f-]{36}|date:\d{4}-\d{2}-\d{2})$/i.test(l.target ?? "")) out.push(n + "Pick the charge this changes.");
    if (l.type === "late_fee" && !l.lateFee) out.push(n + "Pick what to do with the late fee.");
    if (l.type === "waiver") {
      const types = parseFeeTypes(l.feeTypes);
      if (!types.length) out.push(n + "Pick the fees to waive.");
      if (!l.waiverScope) out.push(n + "Pick the waiver scope.");
      if (!l.waiverMode) out.push(n + "Pick Full, Amount or Percent.");
      if (l.waiverMode === "percent") { const p = int(l.percent); if (p == null || p < 1 || p > 100) out.push(n + "Percent must be 1 to 100."); }
      if (l.waiverScope === "standing" && !YMD.test(l.from ?? "")) out.push(n + "Pick the From date.");
      if (!l.note?.trim()) out.push(n + "A waiver needs a note.");
    }
    if (l.type === "installment") {
      const parts = l.parts ?? [];
      if (parts.length < 2) out.push(n + "A split needs at least two parts.");
      if (parts.some((p) => !YMD.test(p.due ?? "") || !(cents(p.amount)! > 0))) out.push(n + "Every part needs a date and an amount.");
    }
  });
  return out;
}

function target(t: string | undefined): { targetPaymentId: string | null; targetDueDate: string | null } {
  if (t?.startsWith("pay:")) return { targetPaymentId: t.slice(4), targetDueDate: null };
  if (t?.startsWith("date:")) return { targetPaymentId: null, targetDueDate: t.slice(5) };
  return { targetPaymentId: null, targetDueDate: null };
}

/** The deal a form makes. Line ids are given (real uuids on save, "new-1".. for a preview). */
export function dealFromForm(form: DealForm, ids: { dealId: string; lineId: (index: number) => string }): DealRecord {
  const lines: DealLine[] = [];
  const base = (kind: DealLineKind): DealLine => ({
    id: ids.lineId(lines.length), dealId: ids.dealId, rentalId: form.rentalId, kind, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null,
    targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null,
    newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: lines.length,
    feeTypes: null, waiverScope: null, waiverMode: null, waiverPercent: null,
  });
  for (const l of form.lines) {
    switch (l.type) {
      case "waive_days": lines.push({ ...base("waive_days"), appliesFrom: l.from!, appliesThrough: l.through! }); break;
      case "credit": lines.push({ ...base("credit"), amountCents: cents(l.amount), creditReason: l.reason?.trim() ?? null, dueOn: l.due ?? null }); break;
      case "prorate": lines.push({ ...base("prorate"), appliesFrom: l.from!, appliesThrough: l.through!, dueOn: l.due!, dailyRateCents: cents(l.dailyRate), days: int(l.days), label: l.label?.trim() || "Rent" }); break;
      case "custom_charge": lines.push({ ...base("custom_charge"), amountCents: cents(l.amount), dueOn: l.due!, chargeKind: l.chargeKind ?? "other", label: l.label?.trim() || null }); break;
      case "move_due": lines.push({ ...base("move_due"), ...target(l.target), dueOn: l.due! }); break;
      case "installment": for (const p of l.parts ?? []) lines.push({ ...base("installment"), ...target(l.target), dueOn: p.due, amountCents: cents(p.amount) }); break;
      case "rate_change": lines.push({ ...base("rate_change"), newWeeklyRateCents: cents(l.newRate), appliesFrom: l.from! }); break;
      case "pass_through": lines.push({ ...base("pass_through"), passThroughCents: cents(l.amount), ourFeeCents: cents(l.ourFee), dueOn: l.due!, label: l.label?.trim() || "Toll" }); break;
      case "late_fee": {
        const kind = l.lateFee ?? "late_fee_forgive";
        lines.push({ ...base(kind), ...target(l.target), amountCents: kind === "late_fee_add" || kind === "late_fee_set" ? cents(l.amount) : null, capDays: kind === "late_fee_cap" ? int(l.capDays) : null });
        break;
      }
      case "waiver": {
        const scope = l.waiverScope ?? "standing";
        const mode = l.waiverMode ?? "full";
        lines.push({
          ...base("fee_waiver"),
          feeTypes: parseFeeTypes(l.feeTypes),
          waiverScope: scope,
          waiverMode: mode,
          amountCents: mode === "amount" ? cents(l.amount) : null,
          waiverPercent: mode === "percent" ? int(l.percent) : mode === "full" ? 100 : null,
          appliesFrom: scope === "charge" ? null : l.from ?? null,
          appliesThrough: scope === "range" ? l.through ?? null : null,
          dueOn: scope === "charge" ? (l.due ?? (l.target?.startsWith("date:") ? l.target.slice(5) : null)) : null,
          creditReason: l.note?.trim() || null,
          label: l.note?.trim() || "Waiver",
          ...(scope === "charge" ? target(l.target) : { targetPaymentId: null, targetDueDate: null }),
        });
        break;
      }
    }
  }
  const standingFrom = lines.filter((l) => l.kind === "fee_waiver" && l.waiverScope === "standing").map((l) => l.appliesFrom).filter(Boolean).sort()[0] ?? null;
  const rangeFrom = lines.filter((l) => l.kind === "fee_waiver" && l.appliesFrom).map((l) => l.appliesFrom!).sort()[0] ?? null;
  const rangeThrough = lines.some((l) => l.kind === "fee_waiver" && l.waiverScope === "standing" && !l.appliesThrough)
    ? null
    : lines.filter((l) => l.kind === "fee_waiver" && l.appliesThrough).map((l) => l.appliesThrough!).sort().at(-1) ?? null;
  return {
    id: ids.dealId, rentalId: form.rentalId, title: form.title?.trim() || dealTitle(lines), status: "active", agreedOn: form.agreedOn,
    effectiveFrom: standingFrom ?? rangeFrom, effectiveThrough: rangeThrough, approvedBy: form.approvedBy.trim(), approvalRef: form.approvalRef?.trim() || null,
    createdByActor: "admin", source: "admin_ui", reason: form.reason?.trim() || null, renterNote: form.renterNote?.trim() || null,
    stripeSync: "not_needed", lines, allocations: [],
  };
}

/** "Waive Days, Credit" from the lines, at most 120 characters. */
export function dealTitle(lines: readonly DealLine[]): string {
  const names = [...new Set(lines.map((l) => DEAL_LINE_LABEL[l.kind]))];
  return (names.join(", ") || "Deal").slice(0, 120);
}

/** The rental_deals and rental_deal_lines rows for a deal (migration 0033). */
export function dealInsertRows(deal: DealRecord, extra: { createdByUser?: string | null; idempotencyKey?: string | null; applicationId?: string | null; supersedesDealId?: string | null } = {}) {
  return {
    deal: {
      id: deal.id, rental_id: deal.rentalId, application_id: extra.applicationId ?? null, title: deal.title, status: deal.status, agreed_on: deal.agreedOn,
      effective_from: deal.effectiveFrom, effective_through: deal.effectiveThrough, approved_by: deal.approvedBy, approval_ref: deal.approvalRef,
      created_by_user: extra.createdByUser ?? null, created_by_actor: deal.createdByActor, source: deal.source, reason: deal.reason,
      renter_note: deal.renterNote, supersedes_deal_id: extra.supersedesDealId ?? null, stripe_sync: deal.stripeSync, idempotency_key: extra.idempotencyKey ?? null,
    },
    lines: deal.lines.map((l) => ({
      id: l.id, deal_id: deal.id, rental_id: deal.rentalId, kind: l.kind, charge_kind: l.chargeKind, applies_from: l.appliesFrom, applies_through: l.appliesThrough,
      due_on: l.dueOn, target_due_date: l.targetDueDate, target_payment_id: l.targetPaymentId, applies_to_line_id: l.appliesToLineId, amount_cents: l.amountCents,
      daily_rate_cents: l.dailyRateCents, days: l.days, cap_days: l.capDays, new_weekly_rate_cents: l.newWeeklyRateCents, pass_through_cents: l.passThroughCents,
      our_fee_cents: l.ourFeeCents, credit_reason: l.creditReason, label: l.label, sort: l.sort,
      fee_types: l.feeTypes, waiver_scope: l.waiverScope, waiver_mode: l.waiverMode, waiver_percent: l.waiverPercent,
    })),
  };
}

export type PreviewRow = { date: string; item: string; before: string; after: string };
export type DealPreview = {
  rows: PreviewRow[];
  owesBefore: number; owesAfter: number;
  nextBefore: { date: string; amount: number } | null; nextAfter: { date: string; amount: number } | null;
  warnings: string[];
};

/** Before / After from the resolver with and without the new deal. */
export function dealPreview(before: RentalSchedule, after: RentalSchedule, deal: DealRecord): DealPreview {
  const b = new Map(before.items.map((i) => [i.key, i]));
  const a = new Map(after.items.map((i) => [i.key, i]));
  const rows: PreviewRow[] = [];
  const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const [key, i] of b) {
    const x = a.get(key);
    if (!x) rows.push({ date: i.date, item: i.label, before: money(i.amount), after: "Waived" });
    else if (Math.abs(x.amount - i.amount) > 0.004 || x.date !== i.date) rows.push({ date: x.date, item: x.label + (x.date !== i.date ? " (Moved)" : ""), before: money(i.amount), after: money(x.amount) });
  }
  for (const [key, x] of a) if (!b.has(key)) rows.push({ date: x.date, item: x.label, before: "None", after: money(x.amount) });
  for (const l of deal.lines) if (l.kind === "credit" && l.amountCents) rows.push({ date: l.dueOn ?? deal.agreedOn, item: "Credit" + (l.creditReason ? " (" + l.creditReason + ")" : ""), before: "None", after: "-" + usd(l.amountCents) });
  rows.sort((x, y) => x.date.localeCompare(y.date) || x.item.localeCompare(y.item));
  return {
    rows,
    owesBefore: before.ledger.owedNow, owesAfter: after.ledger.owedNow,
    nextBefore: before.ledger.nextDue ?? null, nextAfter: after.ledger.nextDue ?? null,
    warnings: after.warnings.map((w) => w.message),
  };
}

/** "Dec 16, 2026". */
export function dealDateLabel(ymd: string | null | undefined): string {
  if (!ymd || !YMD.test(ymd)) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m! - 1] + " " + d + ", " + y;
}
