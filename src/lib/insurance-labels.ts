// Display names only. Stored providers, labels and amounts are never changed.
export const RENTERS_INSURANCE = "Renters Insurance";
export const FLEET_INSURANCE = "Fleet Insurance";

export type InsuranceLabelInput = {
  provider?: string | null;
  scope?: string | null;
  label?: string | null;
};

const FLEET_PROVIDER = /\b(roamly|mobilitas)\b/i;
const KNOWN_INSURERS = "bristol[\\s_-]*west|bristol|roamly|mobilitas(?:[\\s_-]+general[\\s_-]+insurance(?:[\\s_-]+company)?)?|allcom";
const OTHER_INSURERS = "progressive|geico|geicko|allstate|state[\\s_-]+farm|direct[\\s_-]+auto|first[\\s_-]+acceptance(?:[\\s_-]+insurance)?|nationwide|travelers|liberty[\\s_-]+mutual|farmers[\\s_-]+insurance";

/** Generic name for any insurance provider, known or not. */
export function insuranceDisplayName(input: InsuranceLabelInput = {}): typeof RENTERS_INSURANCE | typeof FLEET_INSURANCE {
  const scope = String(input.scope ?? "").trim().toLowerCase();
  if (scope === "rental" || scope === "renter" || scope === "renters") return RENTERS_INSURANCE;
  if (scope === "fleet" || scope === "vehicle" || scope === "commercial") return FLEET_INSURANCE;
  const label = String(input.label ?? "");
  if (/\brenters?\b|\brental\b/i.test(label)) return RENTERS_INSURANCE;
  if (/\bfleet\b|\bcommercial\b/i.test(label)) return FLEET_INSURANCE;
  if (FLEET_PROVIDER.test(String(input.provider ?? ""))) return FLEET_INSURANCE;
  return RENTERS_INSURANCE;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&");
}

/** Replace insurer and broker names in read-only text. The stored text stays as it was. */
export function hideInsuranceNames<T extends string | null | undefined>(
  text: T,
  input: InsuranceLabelInput & { insuranceContext?: boolean } = {},
): T {
  if (!text) return text;
  const known = input.insuranceContext ? KNOWN_INSURERS + "|" + OTHER_INSURERS : KNOWN_INSURERS;
  const provider = input.insuranceContext ? String(input.provider ?? "").trim() : "";
  const extra = provider && provider.toLowerCase() !== "renters insurance" && provider.toLowerCase() !== "fleet insurance"
    ? "|" + escapeRegExp(provider) : "";
  const re = new RegExp("(?<![A-Za-z])(?:" + known + extra + ")(?![A-Za-z])", "gi");
  const explicit = input.scope != null && input.scope !== "";
  return String(text).replace(re, (match: string) => {
    if (explicit) return insuranceDisplayName(input);
    if (FLEET_PROVIDER.test(match)) return FLEET_INSURANCE;
    return insuranceDisplayName({ provider: match, label: input.label });
  }) as T;
}

export type FixedCostLabelInput = {
  kind: string;
  label?: string | null;
  provider?: string | null;
  scope?: string | null;
  sourceScope?: string | null;
  target?: { scope?: string | null } | null;
};

export const ACTIVE_GPS_TRACKERS = "Active GPS Trackers";
export const SPARE_GPS_TRACKERS = "Spare GPS Trackers";
export const ALL_GPS_TRACKERS = ACTIVE_GPS_TRACKERS + " And " + SPARE_GPS_TRACKERS;

/** Display name for the two standard GPS bills. Custom GPS labels stay as entered. */
export function gpsDisplayLabel(label: string | null | undefined): string | null {
  const value = String(label ?? "").trim();
  if (/^(?:(?:One Step(?: GPS)?|GPS)\s+)?Default GPS$/i.test(value)) return ACTIVE_GPS_TRACKERS;
  const spare = /^(?:(?:One Step(?: GPS)?|GPS)\s+)?Spare Trackers(?:\s*\((\d+)\))?$/i.exec(value);
  if (spare) return SPARE_GPS_TRACKERS + (spare[1] ? " (" + spare[1] + ")" : "");
  return null;
}

export function fixedCostDisplayLabel(row: FixedCostLabelInput, fallback = ""): string {
  if (row.kind === "gps") return gpsDisplayLabel(row.label) ?? (row.label || fallback);
  if (row.kind === "insurance") {
    return insuranceDisplayName({
      provider: row.provider,
      label: row.label,
      scope: row.sourceScope ?? row.scope ?? row.target?.scope ?? null,
    });
  }
  return row.label || fallback;
}

export type InsuranceExpenseInput = {
  category?: string | null;
  description?: string | null;
  vendor_name?: string | null;
  rental_id?: string | null;
};

function expenseContext(row: InsuranceExpenseInput) {
  const description = row.description ?? "";
  const provider = row.vendor_name ?? null;
  const both = description + " " + (provider ?? "");
  let scope: string | undefined;
  if (row.rental_id || /\brenters?\b/i.test(description)) scope = "rental";
  else if (/\bfleet\b|\bcommercial\b/i.test(description)) scope = "fleet";
  else if (FLEET_PROVIDER.test(both)) scope = "fleet";
  return { provider, scope, insuranceContext: isInsuranceExpense(row) };
}

export function isInsuranceExpense(row: { category?: string | null }): boolean {
  return String(row.category ?? "").trim().toLowerCase() === "insurance";
}

/** Display text for an expense description. Never use this to fill an edit form. */
export function expenseDescriptionDisplay(row: InsuranceExpenseInput): string {
  const description = row.description ?? "";
  if (String(row.category ?? "").trim().toLowerCase() === "gps") {
    const gps = gpsDisplayLabel(description);
    if (gps) return gps;
  }
  const ctx = expenseContext(row);
  if (!ctx.insuranceContext) return hideInsuranceNames(description);
  const name = insuranceDisplayName({ provider: ctx.provider, scope: ctx.scope, label: description });
  const hidden = hideInsuranceNames(description, ctx);
  const provider = String(row.vendor_name ?? "").trim();
  const downPayment = /\bdown[\s-]*payment\b/i.test(description);
  if (downPayment && (hidden !== description || description.toLowerCase() === name.toLowerCase())) {
    return name + " Down Payment";
  }
  const trimmed = description.trim();
  if ((trimmed && provider && trimmed.toLowerCase() === provider.toLowerCase()) ||
      (trimmed && hidden !== description && /^(?:renters|fleet) insurance(?: insurance)?$/i.test(hidden.trim()))) {
    return name;
  }
  return hidden.replace(/\b(Renters Insurance|Fleet Insurance)[\s_-]+insurance\b/gi, "$1");
}

/** Display text for read-only notes, references and receipt names on an expense. */
export function expenseInsuranceText<T extends string | null | undefined>(row: InsuranceExpenseInput, text: T): T {
  return hideInsuranceNames(text, expenseContext(row));
}

/** Display name for an expense vendor. */
export function expenseVendorDisplay<T extends string | null | undefined>(row: InsuranceExpenseInput, vendor: T): T {
  if (!vendor) return vendor;
  if (isInsuranceExpense(row)) {
    const ctx = expenseContext({ ...row, vendor_name: vendor });
    return insuranceDisplayName({ provider: vendor, scope: ctx.scope, label: row.description }) as T;
  }
  return hideInsuranceNames(vendor) as T;
}

/** A carrier recorded on a vehicle, renter or claim. An empty carrier stays empty. */
export function insuranceCarrierDisplay(carrier: unknown, scope?: string | null): string | null {
  const value = carrier == null ? "" : String(carrier).trim();
  if (!value) return null;
  return insuranceDisplayName({ provider: value, scope });
}

/** Display value for a vehicle field read from a document. Only the displayed text changes. */
export function vehicleFieldDisplay<T extends string | null | undefined>(field: string | null | undefined, value: T, label?: string | null): T | string {
  if (value == null || value === "") return value;
  if (field === "insurance_carrier" || (!field && /insurance[ _]?carrier|^carrier$/i.test(String(label ?? "")))) {
    return insuranceCarrierDisplay(value, "fleet") ?? value;
  }
  return hideInsuranceNames(value);
}
