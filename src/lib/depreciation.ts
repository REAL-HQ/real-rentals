// Depreciation estimate for taxes (Dolmar t1546u, Jan 2 2027: "does the company
// benefit from depreciations for taxes? these are things we also need to track").
//
// Estimates only. The CPA confirms the method. Pure helpers:
// - Cost basis = purchase + onboarding (the same capital rows as Earnings > ROI).
// - In service = vehicles.in_service_on, else the car's first rental start.
// - Method per car: MACRS 5-year half-year (default), Section 179, or Bonus.
// - Bonus % and the yearly caps (the Section 280F limits) are settings that start
//   empty. Nothing here assumes an IRS dollar limit or a bonus rate.

export const DEPRECIATION_METHODS = ["macrs_5_hy", "section_179", "bonus"] as const;
export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[number];
export const DEFAULT_METHOD: DepreciationMethod = "macrs_5_hy";

export const METHOD_LABELS: Record<DepreciationMethod, string> = {
  macrs_5_hy: "MACRS 5-Year",
  section_179: "Section 179",
  bonus: "Bonus",
};

/** IRS Pub. 946 Table A-1: 5-year property, half-year convention. */
export const MACRS_5_HALF_YEAR = [0.2, 0.32, 0.192, 0.1152, 0.1152, 0.0576] as const;

export const DEPRECIATION_SETTINGS_KEY = "depreciation_settings";

export type DepreciationSettings = {
  /** Bonus depreciation rate, 0 to 100. Null until set; Bonus cars show no figure without it. */
  bonusPct: number | null;
  /** Yearly caps on the deduction (dollars), e.g. the passenger-auto limits. Empty = no cap applied. */
  caps: { year1: number | null; year2: number | null; year3: number | null; later: number | null };
};

export const EMPTY_SETTINGS: DepreciationSettings = { bonusPct: null, caps: { year1: null, year2: null, year3: null, later: null } };

const money = (x: unknown): number | null => {
  if (x === null || x === undefined || x === "") return null;
  const n = Number(x);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

export function readDepreciationSettings(value: unknown): DepreciationSettings {
  const v = (value ?? {}) as Record<string, any>;
  const pct = money(v.bonusPct);
  return {
    bonusPct: pct == null ? null : Math.min(100, pct),
    caps: { year1: money(v.caps?.year1), year2: money(v.caps?.year2), year3: money(v.caps?.year3), later: money(v.caps?.later) },
  };
}

export function readMethod(raw: unknown): DepreciationMethod {
  return (DEPRECIATION_METHODS as readonly string[]).includes(String(raw)) ? (raw as DepreciationMethod) : DEFAULT_METHOD;
}

export type YearDeduction = { year: number; amount: number };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The deduction before any cap, by recovery year (index 0 = the in-service year). Null when it cannot be told. */
export function uncappedSchedule(basis: number, method: DepreciationMethod, bonusPct: number | null): number[] | null {
  if (!(basis > 0)) return [];
  if (method === "section_179") return [basis];
  if (method === "bonus") {
    if (bonusPct == null) return null;
    const bonus = (basis * bonusPct) / 100;
    const rest = basis - bonus;
    return MACRS_5_HALF_YEAR.map((rate, i) => (i === 0 ? bonus : 0) + rest * rate);
  }
  return MACRS_5_HALF_YEAR.map((rate) => basis * rate);
}

/**
 * Tax-year schedule with the yearly caps applied. A capped year's shortfall is
 * taken after the recovery period, up to the "later" cap each year, until the
 * basis is recovered (how the Section 280F limits carry unrecovered basis).
 */
export function depreciationSchedule(input: { basis: number; inServiceYear: number; method: DepreciationMethod; settings: DepreciationSettings }): YearDeduction[] | null {
  const base = uncappedSchedule(input.basis, input.method, input.settings.bonusPct);
  if (base == null) return null;
  const { year1, year2, year3, later } = input.settings.caps;
  const capFor = (i: number) => (i === 0 ? year1 : i === 1 ? year2 : i === 2 ? year3 : later);
  const out: YearDeduction[] = [];
  let taken = 0;
  let i = 0;
  for (; i < base.length; i++) {
    const cap = capFor(i);
    const amt = r2(Math.min(base[i], cap ?? Infinity, input.basis - taken));
    out.push({ year: input.inServiceYear + i, amount: Math.max(0, amt) });
    taken = r2(taken + Math.max(0, amt));
  }
  // MACRS with no cap needs at least the 6 recovery years; a 179 car is done in year 1.
  for (let guard = 0; taken < input.basis - 0.005 && guard < 40; guard++, i++) {
    const amt = r2(Math.min(input.basis - taken, later ?? Infinity));
    if (!(amt > 0)) break;
    out.push({ year: input.inServiceYear + i, amount: amt });
    taken = r2(taken + amt);
  }
  return out;
}

export type TaxCarInput = {
  vehicleId: string;
  label: string;
  plate: string | null;
  vin: string | null;
  purchase: number;
  onboarding: number;
  inServiceOn: string | null;
  inServiceSource: "set" | "first_rental" | null;
  method: DepreciationMethod;
  disposedOn?: string | null;
};

export type TaxCarRow = TaxCarInput & {
  basis: number;
  /** This tax year's deduction. Null when the method needs a setting that is empty, or no in-service date. */
  deduction: number | null;
  accumulated: number | null;
  remaining: number | null;
  schedule: YearDeduction[] | null;
  /** Why no figure: "In Service Date" or "Bonus %". */
  missing: string | null;
};

export function taxRow(car: TaxCarInput, taxYear: number, settings: DepreciationSettings): TaxCarRow {
  const basis = r2(car.purchase + car.onboarding);
  if (!car.inServiceOn) return { ...car, basis, deduction: null, accumulated: null, remaining: null, schedule: null, missing: "In Service Date" };
  const schedule = depreciationSchedule({ basis, inServiceYear: Number(car.inServiceOn.slice(0, 4)), method: car.method, settings });
  if (!schedule) return { ...car, basis, deduction: null, accumulated: null, remaining: null, schedule: null, missing: "Bonus %" };
  const deduction = schedule.find((y) => y.year === taxYear)?.amount ?? 0;
  const accumulated = r2(schedule.filter((y) => y.year <= taxYear).reduce((n, y) => n + y.amount, 0));
  return { ...car, basis, deduction, accumulated, remaining: r2(Math.max(0, basis - accumulated)), schedule, missing: null };
}

export type TaxTotals = { basis: number; deduction: number; accumulated: number; remaining: number; missing: number };

export function taxTotals(rows: readonly TaxCarRow[]): TaxTotals {
  const t: TaxTotals = { basis: 0, deduction: 0, accumulated: 0, remaining: 0, missing: 0 };
  for (const r of rows) {
    t.basis += r.basis;
    if (r.missing) { t.missing += 1; continue; }
    t.deduction += r.deduction ?? 0;
    t.accumulated += r.accumulated ?? 0;
    t.remaining += r.remaining ?? 0;
  }
  return { basis: r2(t.basis), deduction: r2(t.deduction), accumulated: r2(t.accumulated), remaining: r2(t.remaining), missing: t.missing };
}

/** Year-end CSV for the CPA. Every figure is an estimate. */
export function taxCsvRows(rows: readonly TaxCarRow[], taxYear: number, settings: DepreciationSettings): string[][] {
  const n = (v: number | null) => (v == null ? "" : v.toFixed(2));
  const out: string[][] = [
    ["Estimate", `Depreciation estimate for tax year ${taxYear}. Method and limits to be confirmed by the CPA.`],
    ["Bonus %", settings.bonusPct == null ? "Not Set" : String(settings.bonusPct)],
    ["Yearly Caps", [settings.caps.year1, settings.caps.year2, settings.caps.year3, settings.caps.later].map((c) => (c == null ? "Not Set" : c.toFixed(2))).join(" / ")],
    [],
    ["Vehicle", "Plate", "VIN", "In Service", "In Service Source", "Method", "Purchase", "Onboarding", "Cost Basis", `Depreciation ${taxYear}`, "Accumulated", "Remaining Basis", "Missing"],
  ];
  for (const r of rows) {
    out.push([r.label, r.plate ?? "", r.vin ?? "", r.inServiceOn ?? "", r.inServiceSource === "set" ? "Entered" : r.inServiceSource === "first_rental" ? "First Rental" : "", METHOD_LABELS[r.method], n(r.purchase), n(r.onboarding), n(r.basis), n(r.deduction), n(r.accumulated), n(r.remaining), r.missing ?? ""]);
  }
  const t = taxTotals(rows);
  out.push(["Total", "", "", "", "", "", "", "", n(t.basis), n(t.deduction), n(t.accumulated), n(t.remaining), t.missing ? String(t.missing) : ""]);
  return out;
}

/** Tax years offered: from the earliest in-service year through this year. */
export function taxYearsFor(rows: readonly { inServiceOn: string | null }[], thisYear: number): number[] {
  const first = Math.min(thisYear, ...rows.map((r) => (r.inServiceOn ? Number(r.inServiceOn.slice(0, 4)) : thisYear)));
  const out: number[] = [];
  for (let y = thisYear; y >= first; y--) out.push(y);
  return out;
}
