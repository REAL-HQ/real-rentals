// Fee waivers: which agreement charges a deal can forgive, and how much of one
// charge a waiver takes. Pure and client-safe.
//
// The rental agreement (v1.14 through v1.23, Section 4 Fee Schedule plus the
// named charges in later sections) is the catalog. v1.21 added the toll
// processing fee, v1.22 added GPS tampering and transponder replacement, and
// v1.23 replaced the per-toll fee with a daily toll fee. Mileage is listed
// because the Owner named it; v1.14 through v1.23 print Unlimited Miles and
// no per-mile charge. After Hours is listed the same way: the agreement does
// not name an after-hours return fee, but a charge typed that way is still
// waivable.
import { paymentCategory, type CategorizableRow } from "@/lib/payment-category";
import { TOLL_PROCESSING_FEE_CHARGE_TYPE } from "@/lib/toll-processing-fee";

export const FEE_WAIVER_TYPES = [
  { value: "all", label: "All Fees" },
  { value: "late_fee", label: "Late Fee" },
  { value: "late_return", label: "Late Return" },
  { value: "nsf", label: "NSF" },
  { value: "toll", label: "Toll" },
  { value: "toll_fee", label: "Toll Fee" },
  { value: "citation", label: "Citation" },
  { value: "citation_fee", label: "Ticket Fee" },
  { value: "cleaning", label: "Cleaning" },
  { value: "pest", label: "Pest" },
  { value: "smoking", label: "Smoking" },
  { value: "pet", label: "Pet" },
  { value: "key", label: "Key" },
  { value: "fuel", label: "Fuel" },
  { value: "mileage", label: "Mileage" },
  { value: "recovery", label: "Recovery" },
  { value: "towing", label: "Towing" },
  { value: "damage", label: "Damage" },
  { value: "deductible", label: "Deductible" },
  { value: "admin_fee", label: "Admin Fee" },
  { value: "after_hours", label: "After Hours" },
  { value: "lockout", label: "Lockout" },
  { value: "tire", label: "Tire" },
  { value: "extra_driver", label: "Extra Driver" },
  { value: "unauthorized", label: "Unauthorized" },
  { value: "damage_waiver", label: "Damage Waiver" },
  { value: "loss_use", label: "Loss Use" },
  { value: "diminished", label: "Diminished" },
  { value: "gps_tamper", label: "GPS Tamper" },
  { value: "transponder", label: "Transponder" },
  { value: "insurance", label: "Insurance" },
  { value: "chargeback", label: "Chargeback" },
  { value: "collection", label: "Collection" },
] as const;
export type FeeWaiverType = (typeof FEE_WAIVER_TYPES)[number]["value"];
export const FEE_WAIVER_TYPE_SET: ReadonlySet<string> = new Set(FEE_WAIVER_TYPES.map((t) => t.value));
export const FEE_WAIVER_LABEL: Record<FeeWaiverType, string> = Object.fromEntries(FEE_WAIVER_TYPES.map((t) => [t.value, t.label])) as Record<FeeWaiverType, string>;

export const WAIVER_SCOPES = [
  { value: "charge", label: "Charge" },
  { value: "range", label: "Range" },
  { value: "standing", label: "Standing" },
] as const;
export type WaiverScope = (typeof WAIVER_SCOPES)[number]["value"];

export const WAIVER_MODES = [
  { value: "full", label: "Full" },
  { value: "amount", label: "Amount" },
  { value: "percent", label: "Percent" },
] as const;
export type WaiverMode = (typeof WAIVER_MODES)[number]["value"];

/** Marker written on a payments row after a waiver has already changed it. */
export const FEE_WAIVER_NOTE = "[fee-waiver]";

export type FeeWaiverLine = {
  feeTypes: readonly string[];
  waiverScope: WaiverScope | null;
  waiverMode: WaiverMode | null;
  amountCents: number | null;
  waiverPercent: number | null;
  appliesFrom: string | null;
  appliesThrough: string | null;
  targetPaymentId: string | null;
  targetDueDate: string | null;
};

export type WaiverCharge = CategorizableRow & {
  id?: string | null;
  type?: unknown;
  reason?: unknown;
  notes?: unknown;
  dueDate?: string | null;
  due_date?: string | null;
  amount?: unknown;
  lateFees?: unknown;
  late_fees?: unknown;
  status?: unknown;
  chargeType?: string | null;
  charge_type?: string | null;
};

const money = (n: number) => Math.round(n * 100) / 100;
const text = (...parts: unknown[]) => parts.map((v) => (v == null ? "" : String(v))).join(" ").toLowerCase();
const day = (v: unknown) => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;

export function isFeeWaiverType(v: unknown): v is FeeWaiverType {
  return typeof v === "string" && FEE_WAIVER_TYPE_SET.has(v);
}

export function parseFeeTypes(raw: unknown): FeeWaiverType[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
  const out: FeeWaiverType[] = [];
  for (const x of list) {
    const v = String(x ?? "").trim();
    if (isFeeWaiverType(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

/** True when this waiver covers the named fee type (All Fees covers every fee, never rent). */
export function waiverCoversType(feeTypes: readonly string[], feeType: FeeWaiverType | null): boolean {
  if (!feeType || feeType === "all") return false;
  if (feeTypes.includes("all")) return true;
  return feeTypes.includes(feeType);
}

/**
 * The agreement fee a payments row (or a late-fee slice of a rent row) is.
 * Rent itself is not a fee. A rent row's late_fees are Late Fee.
 */
export function feeTypeOfCharge(row: WaiverCharge, opts: { lateFeeSlice?: boolean } = {}): FeeWaiverType | null {
  if (opts.lateFeeSlice) return "late_fee";
  const cat = paymentCategory(row);
  if (cat === "rent" || cat === "deposit" || cat === "reservation") return null;
  const blob = text(row.type, row.reason, row.notes, row.chargeType, row.charge_type);
  const chargeType = String(row.chargeType ?? row.charge_type ?? "").toLowerCase();

  if (cat === "late_fee" || /\blate[_\s-]?fee/.test(blob) || /\blate payment/.test(blob)) return "late_fee";
  if (/\blate return|\blate vehicle return/.test(blob)) return "late_return";
  if (/\bnsf\b|returned payment|declined payment|failed payment|returned_payment/.test(blob)) return "nsf";
  if (chargeType === TOLL_PROCESSING_FEE_CHARGE_TYPE || /\btoll[_\s-]?processing|\btoll fee|\bdaily toll/.test(blob)) return "toll_fee";
  if (/\bcitation_admin|ticket fee|citation fee|admin(?:istrative)? fee per citation/.test(blob) && /\bcitation|ticket|violation/.test(blob)) return "citation_fee";
  if (chargeType === "admin_fee" || (/\badmin(?:istrative)? fee\b/.test(blob) && !/\bcitation|ticket/.test(blob))) return "admin_fee";
  if (cat === "ticket" || /\bcitation|ticket|violation|parking|red[_\s-]?light|speeding/.test(blob) || ["citation", "parking", "red_light", "speeding"].includes(chargeType)) {
    return /\bfee\b/.test(blob) && !/\bprincipal|pass-through|actual/.test(blob) && /fee \$/.test(blob) ? "citation_fee" : "citation";
  }
  if (cat === "toll" || chargeType === "toll" || /\btoll\b/.test(blob)) return "toll";
  if (/\bpest|insect|biohazard|infestation/.test(blob)) return "pest";
  if (/\bclean/.test(blob)) return "cleaning";
  if (/\bsmok|vape|odor/.test(blob)) return "smoking";
  if (/\bpet\b|pet hair/.test(blob)) return "pet";
  if (/\bkey\b|fob|rekey/.test(blob)) return "key";
  if (/\bfuel|refuel/.test(blob)) return "fuel";
  if (/\bmileage|per[-\s]?mile/.test(blob)) return "mileage";
  if (/\brecovery|repo\b|vehicle_recovery/.test(blob)) return "recovery";
  if (/\btow|impound|storage/.test(blob) || chargeType === "impound") return "towing";
  if (/\bdeductible/.test(blob)) return "deductible";
  if (cat === "damage" || /\bdamage/.test(blob)) return "damage";
  if (/\bafter[-\s]?hours/.test(blob)) return "after_hours";
  if (/\blockout|locksmith/.test(blob)) return "lockout";
  if (/\btire|wheel|rim/.test(blob)) return "tire";
  if (/\badditional driver|extra driver|fee_additional_driver/.test(blob)) return "extra_driver";
  if (/\bunauthorized/.test(blob)) return "unauthorized";
  if (/\bdamage waiver/.test(blob)) return "damage_waiver";
  if (/\bloss of use|loss use/.test(blob)) return "loss_use";
  if (/\bdiminished/.test(blob)) return "diminished";
  if (/\bgps|telematics|starter[-\s]?interrupt/.test(blob)) return "gps_tamper";
  if (/\btransponder/.test(blob)) return "transponder";
  if (/\binsurance|renter policy/.test(blob)) return "insurance";
  if (/\bchargeback|dispute/.test(blob)) return "chargeback";
  if (/\bcollection|attorney/.test(blob)) return "collection";
  if (cat === "fee" || cat === "other" || cat === "damage") return "admin_fee";
  return null;
}

/** True when a standing or range waiver is in force on this Eastern day. */
export function waiverActiveOn(line: Pick<FeeWaiverLine, "waiverScope" | "appliesFrom" | "appliesThrough">, dayYmd: string): boolean {
  const from = line.appliesFrom;
  const through = line.appliesThrough;
  if (line.waiverScope === "charge") return true;
  if (from && dayYmd < from) return false;
  if (through && dayYmd > through) return false;
  if (line.waiverScope === "standing") return !through || dayYmd <= through;
  if (line.waiverScope === "range") return !!from && !!through && dayYmd >= from && dayYmd <= through;
  return false;
}

export function waiverMatchesCharge(line: FeeWaiverLine, row: WaiverCharge, opts: { today: string; lateFeeSlice?: boolean }): boolean {
  const feeType = feeTypeOfCharge(row, { lateFeeSlice: opts.lateFeeSlice });
  const covers = waiverCoversType(line.feeTypes, feeType)
    || (feeType === "toll" && (line.feeTypes.includes("all") || line.feeTypes.includes("toll_fee")))
    || (feeType === "citation" && (line.feeTypes.includes("all") || line.feeTypes.includes("citation_fee") || line.feeTypes.includes("admin_fee")));
  if (!covers) return false;
  const due = day(row.dueDate ?? row.due_date) ?? opts.today;
  if (line.waiverScope === "charge") {
    if (line.targetPaymentId) return String(row.id ?? "") === line.targetPaymentId;
    if (line.targetDueDate) return due === line.targetDueDate;
    return false;
  }
  return waiverActiveOn(line, due);
}

/** Dollars a waiver takes off `owed`. Never more than owed, never negative. */
export function waivedDollars(owed: number, line: Pick<FeeWaiverLine, "waiverMode" | "amountCents" | "waiverPercent">): number {
  const due = Math.max(0, money(owed));
  if (due <= 0) return 0;
  const mode = line.waiverMode ?? "full";
  if (mode === "full") return due;
  if (mode === "percent") {
    const pct = Math.max(0, Math.min(100, Number(line.waiverPercent ?? 0)));
    return money(due * (pct / 100));
  }
  const cap = Math.max(0, (line.amountCents ?? 0) / 100);
  return money(Math.min(due, cap));
}

export function waiverAlreadyApplied(notes: unknown): boolean {
  return String(notes ?? "").includes(FEE_WAIVER_NOTE);
}

export function withWaiverNote(notes: unknown, detail: string): string {
  const base = String(notes ?? "").trim();
  const bit = `${FEE_WAIVER_NOTE} ${detail}`.trim();
  return (base ? `${base} ${bit}` : bit).slice(0, 2000);
}

/** Pass-through principal and our fee from a toll/ticket payment note, when present. */
export function passThroughParts(row: WaiverCharge): { principal: number; fee: number } | null {
  const m = /Pass-through \$([0-9]+(?:\.[0-9]{1,2})?) \+ fee \$([0-9]+(?:\.[0-9]{1,2})?)/i.exec(String(row.notes ?? ""));
  if (!m) return null;
  return { principal: money(Number(m[1])), fee: money(Number(m[2])) };
}

export function standingWaiverOpen(line: Pick<FeeWaiverLine, "waiverScope" | "appliesThrough">, today: string): boolean {
  return line.waiverScope === "standing" && (!line.appliesThrough || line.appliesThrough >= today);
}
