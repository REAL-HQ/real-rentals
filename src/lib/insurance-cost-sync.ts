// Insurance cost sync (Dolmar t904u, t905u, Dec 1 2026; auto-sync Dec 24 2026). Pure, no I/O.
//
// A renter's insurance cost lives on a fixed_cost_items row tied to the
// rental. When a rental starts, a car is switched or swapped, or a rate is
// saved, the row is created or updated from a known amount. When no rate
// exists yet, Fixed Costs keeps the No Policy indicator. This module decides:
//   - Check Policy: the rental's car or policy changed after its cost row was
//     last saved (or a Skip left an open reminder).
//   - Reminders: kept in app_settings (no migration). Skip opens one; adding
//     the cost resolves it; Dismiss closes it; No Insurance stops tracking
//     insurance for that rental completely.
//   - Auto-sync: keep the rental-linked row on the current car, copy a known
//     rate onto it, and never invent an amount.
// Nothing here marks anyone insured or verified.

export const INSURANCE_REMINDERS_SETTING = "fixed_costs_insurance_reminders";
export const INSURANCE_PROMPT_EVENT = "insurance-cost-prompt";

export type InsuranceChangeReason = "vehicle_swap" | "vehicle_switch" | "insurance_upload";
export type InsuranceReminderStatus = "open" | "resolved" | "dismissed" | "no_insurance";

export type InsuranceReminder = {
  status: InsuranceReminderStatus;
  reason: InsuranceChangeReason;
  openedAt: string;
  openedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
};

export type InsuranceReminders = Record<string, InsuranceReminder>;

export type InsuranceReminderAction =
  | { type: "skip"; reason: InsuranceChangeReason }
  | { type: "resolve" }
  | { type: "dismiss" }
  | { type: "no_insurance" }
  | { type: "track" };

export const INSURANCE_COPY = {
  promptTitle: "Insurance Cost",
  skip: "Skip",
  save: "Save",
  addCost: "Add Cost",
  dismiss: "Dismiss",
  noInsurance: "No Insurance",
  track: "Track Again",
  checkPolicy: "Check Policy",
  reminder: "Reminder",
  reminders: "Reminders",
  noPolicy: "No Policy",
  notTracked: "Not Tracked",
  reminderAdded: "Reminder Added",
  costSaved: "Cost Saved",
  amount: "Amount",
  billed: "Billed",
  dueDate: "Due Date",
  notes: "Notes",
} as const;

export const REASON_LABELS: Record<InsuranceChangeReason, string> = {
  vehicle_swap: "Vehicle Swap",
  vehicle_switch: "Car Switched",
  insurance_upload: "Insurance File",
};

const REASONS: readonly InsuranceChangeReason[] = [
  "vehicle_swap",
  "vehicle_switch",
  "insurance_upload",
];
const STATUSES: readonly InsuranceReminderStatus[] = [
  "open",
  "resolved",
  "dismissed",
  "no_insurance",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isoOrNull = (v: unknown): string | null =>
  typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;

/** Read the stored reminders, dropping anything malformed. */
export function cleanReminders(value: unknown): InsuranceReminders {
  const out: InsuranceReminders = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [rentalId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!UUID.test(rentalId) || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const status = STATUSES.includes(r.status as InsuranceReminderStatus)
      ? (r.status as InsuranceReminderStatus)
      : null;
    const reason = REASONS.includes(r.reason as InsuranceChangeReason)
      ? (r.reason as InsuranceChangeReason)
      : null;
    const openedAt = isoOrNull(r.openedAt);
    if (!status || !reason || !openedAt) continue;
    out[rentalId] = {
      status,
      reason,
      openedAt,
      openedBy: typeof r.openedBy === "string" ? r.openedBy : null,
      closedAt: isoOrNull(r.closedAt),
      closedBy: typeof r.closedBy === "string" ? r.closedBy : null,
    };
  }
  return out;
}

/**
 * One reminder change. Returns a new map; never mutates the input.
 * - skip: opens a reminder, unless the rental is No Insurance (stays closed).
 * - resolve: the cost was saved. Closes an open or dismissed reminder. A No
 *   Insurance rental that gets a cost is tracked again (resolved).
 * - dismiss: closes an open reminder without a cost.
 * - no_insurance: stop tracking insurance for this rental.
 * - track: undo No Insurance (the entry is removed).
 */
export function applyReminderAction(
  all: InsuranceReminders,
  rentalId: string,
  action: InsuranceReminderAction,
  now: string,
  userId: string | null,
): InsuranceReminders {
  const next: InsuranceReminders = { ...all };
  const cur = all[rentalId];
  switch (action.type) {
    case "skip":
      if (cur?.status === "no_insurance") return next;
      next[rentalId] = {
        status: "open",
        reason: action.reason,
        openedAt: now,
        openedBy: userId,
        closedAt: null,
        closedBy: null,
      };
      return next;
    case "resolve":
      if (!cur) return next;
      next[rentalId] = { ...cur, status: "resolved", closedAt: now, closedBy: userId };
      return next;
    case "dismiss":
      next[rentalId] = cur
        ? {
            ...cur,
            status: cur.status === "no_insurance" ? "no_insurance" : "dismissed",
            closedAt: now,
            closedBy: userId,
          }
        : {
            status: "dismissed",
            reason: "insurance_upload",
            openedAt: now,
            openedBy: userId,
            closedAt: now,
            closedBy: userId,
          };
      return next;
    case "no_insurance":
      next[rentalId] = {
        status: "no_insurance",
        reason: cur?.reason ?? "insurance_upload",
        openedAt: cur?.openedAt ?? now,
        openedBy: cur?.openedBy ?? userId,
        closedAt: now,
        closedBy: userId,
      };
      return next;
    case "track":
      delete next[rentalId];
      return next;
  }
}

export type InsuranceFollowUpRental = {
  id: string;
  renter: string | null;
  vehicleId: string | null;
};
export type InsuranceFollowUpItem = {
  id: string;
  rental_id: string | null;
  updated_at?: string | null;
};
/** Latest change per rental: a completed swap, a car switch, or a new insurance card or quote. */
export type InsuranceChangeSignal = { at: string; reason: InsuranceChangeReason };

export type InsuranceFollowUp = {
  rentalId: string;
  renter: string | null;
  vehicleId: string | null;
  /** The rental's cost row, when it has one. */
  itemId: string | null;
  /** True when the cost should be checked: a change after the last save, or an open reminder. */
  checkPolicy: boolean;
  /** Why: the reminder's reason, else the latest change. */
  reason: InsuranceChangeReason | null;
  /** When the change happened, for display. */
  since: string | null;
  /** An open reminder (Skip) exists. */
  reminderOpen: boolean;
  /** No Insurance: not tracked, never counted as missing. */
  notTracked: boolean;
};

const ms = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/**
 * Follow-ups for every insured rental. A change counts only when it is newer
 * than both the cost row's last save and the last time a reminder was closed,
 * so saving the cost or Dismiss clears Check Policy until the next change.
 */
export function insuranceFollowUps(input: {
  rentals: InsuranceFollowUpRental[];
  items: InsuranceFollowUpItem[];
  reminders: InsuranceReminders;
  signals: Record<string, InsuranceChangeSignal | undefined>;
}): InsuranceFollowUp[] {
  return input.rentals.map((r) => {
    const item = input.items.find((i) => i.rental_id === r.id) ?? null;
    const rem = input.reminders[r.id];
    const notTracked = rem?.status === "no_insurance";
    const sig = input.signals[r.id];
    const floor = Math.max(
      item ? ms(item.updated_at) || 0 : 0,
      rem && rem.status !== "open" && rem.closedAt ? ms(rem.closedAt) || 0 : 0,
    );
    // A rental with no cost row is already listed as No Policy; a change only flags a row we track.
    const stale = !!item && !!sig && ms(sig.at) > floor;
    const reminderOpen =
      !notTracked && rem?.status === "open" && !(item && ms(item.updated_at) > ms(rem.openedAt));
    const checkPolicy = !notTracked && (stale || reminderOpen);
    return {
      rentalId: r.id,
      renter: r.renter,
      vehicleId: r.vehicleId,
      itemId: item?.id ?? null,
      checkPolicy,
      reason: reminderOpen ? rem!.reason : stale ? sig!.reason : null,
      since: reminderOpen ? rem!.openedAt : stale ? sig!.at : null,
      reminderOpen,
      notTracked,
    };
  });
}

/** Latest signal per rental from the raw change lists. */
export function latestSignals(
  changes: { rentalId: string; at: string | null | undefined; reason: InsuranceChangeReason }[],
): Record<string, InsuranceChangeSignal> {
  const out: Record<string, InsuranceChangeSignal> = {};
  for (const c of changes) {
    if (!c.at || Number.isNaN(Date.parse(c.at))) continue;
    const cur = out[c.rentalId];
    if (!cur || Date.parse(c.at) > Date.parse(cur.at))
      out[c.rentalId] = { at: new Date(c.at).toISOString(), reason: c.reason };
  }
  return out;
}

/** "4 No Policy" for the Renter Insurance tile; renters marked No Insurance are left out. */
export function missingPolicyLabel(count: number): string | null {
  return count > 0 ? `${count} ${INSURANCE_COPY.noPolicy}` : null;
}

/** Ask the page to show the insurance cost prompt. Fire and forget: it never blocks the caller. */
export type InsurancePromptDetail = {
  rentalId?: string | null;
  applicationId?: string | null;
  reason: InsuranceChangeReason;
};
export function requestInsurancePrompt(detail: InsurancePromptDetail): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent<InsurancePromptDetail>(INSURANCE_PROMPT_EVENT, { detail }),
    );
  } catch {
    // A prompt is a nicety; the change it follows is already saved.
  }
}

/** Tells Fixed Costs and the renter profile to reload their reminders. */
export const INSURANCE_REMINDER_CHANGED_EVENT = "insurance-reminder-changed";
export function announceReminderChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(INSURANCE_REMINDER_CHANGED_EVENT));
  } catch {
    // Pages reload on focus anyway.
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An ISO time as its Eastern Time date, like "Dec 24, 2026". */
export function easternDateLabel(iso: string | null | undefined): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return "";
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
  const [y, m, d] = ymd.split("-");
  return `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`;
}

/** One line for a follow-up: "Check Policy: Car Switched, Nov 30, 2026". */
export function followUpLine(
  f: Pick<InsuranceFollowUp, "reason" | "since" | "reminderOpen">,
): string {
  const why = f.reason ? REASON_LABELS[f.reason] : null;
  const when = easternDateLabel(f.since);
  const head = f.reminderOpen ? INSURANCE_COPY.reminder : INSURANCE_COPY.checkPolicy;
  return [head, [why, when].filter(Boolean).join(", ")].filter(Boolean).join(": ");
}

/** Fixed Costs, Renter Insurance section. */
export const RENTER_INSURANCE_HREF = "/admin?tab=accounting&view=expenses&sub=fixed&section=renter";

export const INSURANCE_QUOTE_AUDIT_ACTIONS = [
  "application.fleet_vehicle_assigned",
  "application.fleet_rate_insurance_adjusted",
] as const;

export type InsuranceCostFrequency = "weekly" | "monthly" | "quarterly" | "semiannual" | "annual";

export type KnownInsuranceRate = {
  amount: number;
  frequency: InsuranceCostFrequency;
  provider: string | null;
  nextDueOn: string | null;
  source: "input" | "existing" | "quote";
};

export type ExistingInsuranceCost = {
  id: string;
  vehicle_id: string | null;
  amount: number | string | null;
  frequency?: string | null;
  provider?: string | null;
  next_due_on?: string | null;
};

export type InsuranceSyncPlan =
  | { action: "skip"; reason: "not_tracked" | "no_rental" }
  | { action: "needs_rate"; rentalId: string; vehicleId: string | null }
  | { action: "keep"; itemId: string; rentalId: string; vehicleId: string | null }
  | {
      action: "create";
      rentalId: string;
      vehicleId: string | null;
      amount: number;
      frequency: InsuranceCostFrequency;
      provider: string | null;
      nextDueOn: string | null;
    }
  | {
      action: "update";
      itemId: string;
      rentalId: string;
      vehicleId: string | null;
      amount: number;
      frequency: InsuranceCostFrequency;
      provider: string | null;
      nextDueOn: string | null;
    };

const FREQUENCIES: readonly InsuranceCostFrequency[] = [
  "weekly",
  "monthly",
  "quarterly",
  "semiannual",
  "annual",
];

const moneyAmount = (value: unknown): number | null => {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100000) return null;
  return Math.round(n * 100) / 100;
};

const asFrequency = (value: unknown): InsuranceCostFrequency =>
  FREQUENCIES.includes(value as InsuranceCostFrequency)
    ? (value as InsuranceCostFrequency)
    : "monthly";

const blankToNull = (value: string | null | undefined): string | null =>
  value && value.trim() ? value.trim() : null;

/** A monthly quote recorded on a FLEET assign or rate audit row. */
export function quoteAmountFromAudit(metadata: unknown): number | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  return moneyAmount((metadata as Record<string, unknown>).insurance_quote_monthly);
}

/** Newest recorded quote from audit rows, else null. */
export function latestQuoteAmount(
  rows: readonly { metadata?: unknown; created_at?: string | null }[],
): number | null {
  const ordered = [...rows].sort((a, b) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
  );
  for (const row of ordered) {
    const amount = quoteAmountFromAudit(row.metadata);
    if (amount != null) return amount;
  }
  return null;
}

/**
 * The rate to write: an explicit save, else the existing rental row, else a
 * recorded quote. Never a guessed default.
 */
export function knownInsuranceRate(input: {
  amount?: number | null;
  frequency?: string | null;
  provider?: string | null;
  nextDueOn?: string | null;
  existing?: ExistingInsuranceCost | null;
  quoteAmount?: number | null;
}): KnownInsuranceRate | null {
  const explicit = moneyAmount(input.amount);
  if (explicit != null) {
    return {
      amount: explicit,
      frequency: asFrequency(input.frequency ?? input.existing?.frequency),
      provider: blankToNull(input.provider) ?? blankToNull(input.existing?.provider ?? null),
      nextDueOn: blankToNull(input.nextDueOn) ?? blankToNull(input.existing?.next_due_on ?? null),
      source: "input",
    };
  }
  const existingAmount = moneyAmount(input.existing?.amount);
  if (input.existing && existingAmount != null) {
    return {
      amount: existingAmount,
      frequency: asFrequency(input.existing.frequency),
      provider: blankToNull(input.existing.provider ?? null),
      nextDueOn: blankToNull(input.existing.next_due_on ?? null),
      source: "existing",
    };
  }
  const quote = moneyAmount(input.quoteAmount);
  if (quote != null) {
    return {
      amount: quote,
      frequency: "monthly",
      provider: null,
      nextDueOn: null,
      source: "quote",
    };
  }
  return null;
}

/**
 * What to write for one rental. A swap or switch keeps the existing policy and
 * moves vehicle_id. A new rental creates a row only when a rate is known.
 */
export function planInsuranceCostSync(input: {
  rentalId: string | null | undefined;
  vehicleId: string | null | undefined;
  notTracked?: boolean;
  existing?: ExistingInsuranceCost | null;
  rate?: KnownInsuranceRate | null;
}): InsuranceSyncPlan {
  if (!input.rentalId) return { action: "skip", reason: "no_rental" };
  if (input.notTracked) return { action: "skip", reason: "not_tracked" };
  const vehicleId = input.vehicleId ?? null;
  const existing = input.existing ?? null;
  const rate = input.rate ?? null;
  if (!rate) {
    if (existing)
      return { action: "keep", itemId: existing.id, rentalId: input.rentalId, vehicleId };
    return { action: "needs_rate", rentalId: input.rentalId, vehicleId };
  }
  if (!existing) {
    return {
      action: "create",
      rentalId: input.rentalId,
      vehicleId,
      amount: rate.amount,
      frequency: rate.frequency,
      provider: rate.provider,
      nextDueOn: rate.nextDueOn,
    };
  }
  const sameVehicle = (existing.vehicle_id ?? null) === vehicleId;
  const sameAmount = moneyAmount(existing.amount) === rate.amount;
  const sameFrequency = asFrequency(existing.frequency) === rate.frequency;
  const sameProvider = blankToNull(existing.provider ?? null) === rate.provider;
  const sameDue = blankToNull(existing.next_due_on ?? null) === rate.nextDueOn;
  if (sameVehicle && sameAmount && sameFrequency && sameProvider && sameDue) {
    return { action: "keep", itemId: existing.id, rentalId: input.rentalId, vehicleId };
  }
  return {
    action: "update",
    itemId: existing.id,
    rentalId: input.rentalId,
    vehicleId,
    amount: rate.amount,
    frequency: rate.frequency,
    provider: rate.provider,
    nextDueOn: rate.nextDueOn,
  };
}
