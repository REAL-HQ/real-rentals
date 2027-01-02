// Accounting filters (Dolmar t873u + t874u). One Filters popover holds the
// period and every filter; the page shows only a muted summary line. Pure so the
// period list, which filters each section shows, the active count and the
// summary text are tested without React. Everything lives in the URL.
import { PNL_PRESETS, resolvePnlRange, type PnlPreset } from "./owner-pnl-range";
import { formatDateUs } from "./fixed-costs";
import type { AccountingState } from "./accounting-nav";

export const ACCOUNTING_PERIODS: { id: PnlPreset; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last_7", label: "Last 7 Days" },
  { id: "this_week", label: "This Week" },
  { id: "last_week", label: "Last Week" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "last_30", label: "Last 30 Days" },
  { id: "this_quarter", label: "This Quarter" },
  { id: "last_quarter", label: "Last Quarter" },
  { id: "last_90", label: "Last 90 Days" },
  { id: "ytd", label: "YTD" },
  { id: "last_year", label: "Last Year" },
  { id: "all_time", label: "All Time" },
  { id: "custom", label: "Custom" },
];
export const DEFAULT_PERIOD: PnlPreset = "this_month";

export type AccountingFilterKey = "period" | "vehicle" | "renter" | "source" | "category" | "vendor" | "status";

/** URL shape (AdminSearch keys). */
export type AccountingFilterSearch = {
  period?: string;
  from?: string;
  through?: string;
  car?: string;
  renter?: string;
  source?: string;
  cat?: string;
  vendor?: string;
  status?: string;
  q?: string;
};

export type AccountingFilters = {
  period: PnlPreset;
  from: string;
  through: string;
  vehicleId: string;
  renterId: string;
  source: string;
  category: string;
  vendor: string;
  status: string;
};

export const EMPTY_FILTERS: AccountingFilters = { period: DEFAULT_PERIOD, from: "", through: "", vehicleId: "", renterId: "", source: "", category: "", vendor: "", status: "" };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const isPeriod = (v: unknown): v is PnlPreset => (PNL_PRESETS as readonly string[]).includes(String(v));

export function readAccountingFilters(search: AccountingFilterSearch): AccountingFilters {
  const period = isPeriod(search.period) ? search.period : DEFAULT_PERIOD;
  const from = period === "custom" && YMD.test(search.from ?? "") ? search.from! : "";
  const through = period === "custom" && YMD.test(search.through ?? "") ? search.through! : "";
  return {
    period: period === "custom" && (!from || !through) ? DEFAULT_PERIOD : period,
    from,
    through,
    vehicleId: search.car ?? "",
    renterId: search.renter ?? "",
    source: search.source ?? "",
    category: search.cat ?? "",
    vendor: search.vendor ?? "",
    status: search.status ?? "",
  };
}

/** Search keys for a filter set. Defaults are left out of the address. */
export function accountingFilterSearch(f: AccountingFilters): Omit<AccountingFilterSearch, "q"> {
  return {
    period: f.period === DEFAULT_PERIOD ? undefined : f.period,
    from: f.period === "custom" ? f.from || undefined : undefined,
    through: f.period === "custom" ? f.through || undefined : undefined,
    car: f.vehicleId || undefined,
    renter: f.renterId || undefined,
    source: f.source || undefined,
    cat: f.category || undefined,
    vendor: f.vendor || undefined,
    status: f.status || undefined,
  };
}

/**
 * Which filters a section shows (t874u: only relevant ones). Owner Overview has
 * every P&L filter; a Manager's Overview is the vehicle P&L, which only takes a
 * period. Fixed is a projection from today's rates, so it has no period and no
 * filters at all.
 */
export function filtersFor(state: { view: AccountingState["view"]; sub: string | null }, source: "owner_pnl" | "vehicle_pl" | null): AccountingFilterKey[] {
  if (state.view === "overview") return source === "owner_pnl" ? ["period", "vehicle", "renter", "source", "category"] : ["period"];
  if (state.view === "payments") return state.sub === "collected" ? ["period", "vehicle", "renter", "source", "status"] : [];
  if (state.view === "performance" || state.view === "pricing" || state.view === "vehicle_roi" || state.view === "tax") return [];
  if (state.sub === "fixed") return [];
  if (state.sub === "reimbursements") return ["period", "vehicle", "renter", "source"];
  return ["period", "vehicle", "category", "source", "vendor", "status"];
}

/**
 * Filters that change the KPI cards (the P&L scope). Anything else, plus
 * search, narrows only the list on screen and the summary line says so.
 */
export function kpiFilterKeys(state: Pick<AccountingState, "view" | "sub">, source: "owner_pnl" | "vehicle_pl" | null): AccountingFilterKey[] {
  if (source !== "owner_pnl") return ["period"];
  // On Reimbursements, Source is the payout method, not an income source.
  if (state.view === "expenses" && state.sub === "reimbursements") return ["period", "vehicle", "renter"];
  // On the Expenses ledger, Source is Manual / Toll Charge / Ticket / Stripe.
  // It is not an income source, so it narrows the list and not Owner P&L.
  if (state.view === "expenses") return ["period", "vehicle", "category"];
  return ["period", "vehicle", "renter", "source", "category"];
}

/** Status means different things per list (revenue status, receipt status), so it never carries across sections. */
export const SECTION_ONLY_FILTERS: readonly (keyof AccountingFilterSearch)[] = ["status"];

const FIELD: Record<Exclude<AccountingFilterKey, "period">, keyof AccountingFilters> = {
  vehicle: "vehicleId",
  renter: "renterId",
  source: "source",
  category: "category",
  vendor: "vendor",
  status: "status",
};

export function isActive(f: AccountingFilters, key: AccountingFilterKey): boolean {
  if (key === "period") return f.period !== DEFAULT_PERIOD;
  return !!f[FIELD[key]];
}

/** Badge on the Filters button: non-default filters this section shows. */
export function activeFilterCount(f: AccountingFilters, keys: readonly AccountingFilterKey[]): number {
  return keys.filter((key) => isActive(f, key)).length;
}

/** Reset keeps nothing: back to This Month with every filter cleared. */
export function resetFilters(): AccountingFilters {
  return { ...EMPTY_FILTERS };
}

export function periodLabel(f: Pick<AccountingFilters, "period" | "from" | "through">): string {
  if (f.period === "custom" && f.from && f.through) return `${formatDateUs(f.from)} – ${formatDateUs(f.through)}`;
  return ACCOUNTING_PERIODS.find((p) => p.id === f.period)?.label ?? "This Month";
}

/**
 * The Eastern Time days a period covers, for the Ledger and Reimbursements
 * reads. The same resolver the P&L server uses, so a list and the cards can
 * never cover different days. All Time is open ended (null, null).
 */
export function periodDays(f: Pick<AccountingFilters, "period" | "from" | "through">, now = new Date()): { from: string | null; through: string | null } | null {
  if (f.period === "all_time") return { from: null, through: null };
  const range = resolvePnlRange({ preset: f.period, now, from: f.from || null, through: f.through || null });
  if (!range) return null;
  return { from: range.current.from, through: range.current.through };
}

/** Calendar periods that can still be running today. Rolling windows (Last 7 Days, Last 30 Days) always end today, so they need no label. */
const OPEN_CALENDAR_PERIODS: readonly PnlPreset[] = ["this_week", "this_month", "this_quarter", "ytd"];

/**
 * "Actuals Through Nov 30, 2026" while a calendar period is still open (This
 * Week, This Month, This Quarter, YTD), its last day included: today is not
 * over, so totals hold only what has happened so far: income and expenses to
 * date, and Fixed prorated through today (Dolmar D7, Nov 30 2026). Null when
 * the period is over or is not a calendar period.
 */
export function actualsThrough(f: Pick<AccountingFilters, "period" | "from" | "through">, now = new Date()): string | null {
  if (!OPEN_CALENDAR_PERIODS.includes(f.period)) return null;
  const range = resolvePnlRange({ preset: f.period, now, from: null, through: null });
  if (!range) return null;
  const today = resolvePnlRange({ preset: "today", now, from: null, through: null })?.current.from;
  if (!today || today < range.current.from || today > range.current.through) return null;
  return `Actuals Through ${formatDateUs(today)}`;
}

/** Period plus "Actuals Through ..." when it applies: what the cards and the summary line show. */
export function periodWithBasis(f: Pick<AccountingFilters, "period" | "from" | "through">, now = new Date()): string {
  const through = actualsThrough(f, now);
  return through ? `${periodLabel(f)} · ${through}` : periodLabel(f);
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * One short range line under the cards (Dolmar t918u, Dec 1 2026): "Dec 1 – Dec 31 vs Nov 1 – Nov 30".
 * Years show only when the dates span more than one year or are not in the current ET year.
 * A one-day range shows one date.
 */
export function compactRange(
  from: string | null | undefined,
  through: string | null | undefined,
  compareFrom?: string | null,
  compareThrough?: string | null,
  now = new Date(),
): string {
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  if (!from || !through || !ymd.test(from) || !ymd.test(through)) return "";
  const hasCompare = !!compareFrom && !!compareThrough && ymd.test(compareFrom) && ymd.test(compareThrough);
  const dates = hasCompare ? [from, through, compareFrom!, compareThrough!] : [from, through];
  const thisYear = resolvePnlRange({ preset: "today", now, from: null, through: null })?.current.from.slice(0, 4) ?? String(now.getFullYear());
  const withYear = dates.some((d) => d.slice(0, 4) !== thisYear);
  const day = (d: string) => {
    const label = `${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
    return withYear ? `${label}, ${d.slice(0, 4)}` : label;
  };
  const span = (a: string, b: string) => (a === b ? day(a) : `${day(a)} – ${day(b)}`);
  return hasCompare ? `${span(from, through)} vs ${span(compareFrom!, compareThrough!)}` : span(from, through);
}

/** Muted line under the toolbar: "This Month · Ford Fusion · Fuel". */
export function filterSummary(
  f: AccountingFilters,
  keys: readonly AccountingFilterKey[],
  labels: Partial<Record<AccountingFilterKey, string>>,
  now?: Date,
): string {
  const parts: string[] = [];
  if (keys.includes("period")) parts.push(now ? periodWithBasis(f, now) : periodLabel(f));
  for (const key of keys) {
    if (key === "period" || !isActive(f, key)) continue;
    parts.push(labels[key] || "Filtered");
  }
  return parts.join(" · ");
}

/** True when a list-only filter or a search is on, so the cards and the list cover different rows. */
export function listOnlyScope(f: AccountingFilters, keys: readonly AccountingFilterKey[], kpiKeys: readonly AccountingFilterKey[], q: string): boolean {
  if (q.trim()) return true;
  return keys.some((key) => key !== "period" && !kpiKeys.includes(key) && isActive(f, key));
}

/** "9 Expenses", "1 Reimbursement". */
export function recordCount(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}
