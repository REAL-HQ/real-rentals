// Owner Agreement (eSign) rules. Client and server safe.
//
// Staff fill these fields before sending an owner agreement (Dolmar t956u).
// Every per-deal term defaults to the Owner Agreement v1 template value; the
// management fee is editable (default 50%) and the owner share is always
// 100 minus the fee. The rendered body is frozen at send (its SHA-256 is the
// fingerprint staff review), so the owner signs exactly what staff previewed.
import { z } from "zod";
import { layoutSafeValue } from "@/lib/agreement-layout";
import { OWNER_AGREEMENT_V1_SOURCE, OWNER_AGREEMENT_V1_VERSION } from "@/lib/owner-agreement-v1";

export const OWNER_AGREEMENT_TITLE = "Vehicle Management Agreement";
export const OWNER_AGREEMENT_SOURCE = "owner" as const;
export const OWNER_AGREEMENT_VERSION = OWNER_AGREEMENT_V1_VERSION;
export const OWNER_COMPANY_SIGNER = { name: "Keisha Cross", title: "Authorized Representative" } as const;
export const OWNER_LINK_TTL_DAYS = 30;
export const AGREEMENT_NUMBER_PLACEHOLDER = "{{agreement_number}}";

/** Defaults are the template values (Google Doc template, Dec 1 2026). */
export const OWNER_TERM_DEFAULTS = {
  feePct: 50,
  gpsInstall: 150,
  gpsRemoval: 150,
  repairThreshold: 750,
  repairApprovalDays: 2,
  minTermDays: 90,
  noticeDays: 30,
  payoutDay: 15,
} as const;

export type OwnerTermKey = keyof typeof OWNER_TERM_DEFAULTS;

/** Editable fields, in form order, with Title Case labels. */
export const OWNER_TERM_FIELDS: { key: OwnerTermKey; label: string; unit: "pct" | "usd" | "days" | "day" }[] = [
  { key: "feePct", label: "Management Fee", unit: "pct" },
  { key: "gpsInstall", label: "GPS Install", unit: "usd" },
  { key: "gpsRemoval", label: "GPS Removal", unit: "usd" },
  { key: "repairThreshold", label: "Repair Approval", unit: "usd" },
  { key: "repairApprovalDays", label: "Approval Days", unit: "days" },
  { key: "minTermDays", label: "Minimum Term", unit: "days" },
  { key: "noticeDays", label: "Notice Days", unit: "days" },
  { key: "payoutDay", label: "Payout Day", unit: "day" },
];

const money = z.number().finite().min(0).max(100000);
const days = z.number().int().min(0).max(365);

export const OwnerVehicleSchema = z.object({
  vehicleId: z.string().uuid().nullable().optional(),
  yearMakeModel: z.string().trim().min(1, "Enter the vehicle year, make and model").max(120),
  color: z.string().trim().max(40).optional().default(""),
  vin: z.string().trim().toUpperCase().regex(/^[A-HJ-NPR-Z0-9]{17}$/, "Enter the 17 character VIN"),
  plate: z.string().trim().max(30).optional().default(""),
});
export type OwnerVehicle = z.infer<typeof OwnerVehicleSchema>;

export const OwnerTermsSchema = z.object({
  feePct: z.number().finite().min(1, "Management fee must be at least 1%").max(99, "Management fee must be under 100%")
    .refine((n) => Math.round(n * 100) === n * 100, "Use at most two decimals"),
  gpsInstall: money,
  gpsRemoval: money,
  repairThreshold: money,
  repairApprovalDays: days.min(1),
  minTermDays: days,
  noticeDays: days.min(1),
  payoutDay: z.number().int().min(1).max(28),
});
export type OwnerTerms = z.infer<typeof OwnerTermsSchema>;

export const OwnerAgreementFormSchema = z.object({
  // Optional (t957u): a potential owner with no owner record yet can still be sent the agreement.
  partnerId: z.union([z.string().uuid(), z.literal("")]).nullable().optional().transform((v) => v || null),
  ownerName: z.string().trim().min(2, "Enter the owner name").max(160),
  ownerTitle: z.string().trim().max(80).optional().default(""),
  address: z.string().trim().min(5, "Enter the owner address").max(240),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
  phone: z.string().trim().min(7, "Enter the owner phone").max(40),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the effective date"),
  vehicles: z.array(OwnerVehicleSchema).min(1, "Add at least one vehicle").max(20),
  terms: OwnerTermsSchema,
});
export type OwnerAgreementForm = z.infer<typeof OwnerAgreementFormSchema>;

export function ownerSharePct(feePct: number): number {
  return Math.round((100 - feePct) * 100) / 100;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** English words for 0..999 (the agreement writes "ninety (90) days"). */
export function numberWords(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
  const rest = n % 100;
  return `${ONES[Math.floor(n / 100)]} hundred${rest ? ` ${numberWords(rest)}` : ""}`;
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

function pctText(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "");
}

export function usd(n: number): string {
  return Number.isInteger(n) ? `$${n.toLocaleString("en-US")}` : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function daysPhrase(n: number, unit = "days"): string {
  const u = n === 1 ? unit.replace(/s$/, "") : unit;
  return `${numberWords(n)} (${n}) ${u}`;
}

/** "Dec 24, 2026" from a YYYY-MM-DD date (no time zone shift). */
export function ownerDateLabel(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!y || !m || !d || m > 12) return ymd;
  return `${months[m - 1]} ${d}, ${y}`;
}

export function defaultOwnerTerms(): OwnerTerms {
  return { ...OWNER_TERM_DEFAULTS };
}

export function scheduleABlock(vehicles: OwnerVehicle[]): string {
  const intake = [
    "Registration Expiration", "Title Status (Clean / Other: explain)", "Lienholder (name and address, or \"None\")",
    "Lender Consent Received (Y/N, date)", "Odometer at Intake", "Open Recalls (Y/N, details)",
    "Known Mechanical Issues / Prior Accidents", "Pre-Onboarding Inspection (shop, date, result)",
    "Exterior Condition (dents, scratches, glass)", "Interior Condition", "Tires (tread depth / condition)",
    "Keys / Fobs Delivered (number)", "Other Items Delivered", "Intake Photos Taken (date)", "GPS Device Installed (date)",
  ];
  const out: string[] = [];
  vehicles.forEach((v, i) => {
    out.push(`### Vehicle ${i + 1}`);
    out.push("|#40 Item | Details");
    out.push(`| Year / Make / Model / Trim | ${layoutSafeValue(v.yearMakeModel)}`);
    out.push(`| Color | ${layoutSafeValue(v.color || "Completed At Intake")}`);
    out.push(`| VIN (17 characters) | ${layoutSafeValue(v.vin)}`);
    out.push(`| License Plate / State | ${layoutSafeValue(v.plate || "Completed At Intake")}`);
    for (const label of intake) out.push(`| ${label} | Completed At Intake`);
    out.push("");
  });
  return out.join("\n").trimEnd();
}

export function ownerMergeData(f: OwnerAgreementForm): Record<string, string> {
  const t = f.terms;
  return {
    effective_date: ownerDateLabel(f.effectiveDate),
    owner_name: f.ownerName,
    owner_title: f.ownerTitle || "Not An Entity",
    owner_address: f.address,
    owner_email: f.email,
    owner_phone: f.phone,
    fee_pct: pctText(t.feePct),
    owner_pct: pctText(ownerSharePct(t.feePct)),
    fee_phrase: Number.isInteger(t.feePct) ? `${numberWords(t.feePct)} percent (${t.feePct}%)` : `${pctText(t.feePct)} percent (${pctText(t.feePct)}%)`,
    gps_install: usd(t.gpsInstall),
    gps_removal: usd(t.gpsRemoval),
    repair_threshold: usd(t.repairThreshold),
    repair_days: String(t.repairApprovalDays),
    repair_days_phrase: daysPhrase(t.repairApprovalDays, "business days"),
    min_term_days: String(t.minTermDays),
    min_term_phrase: daysPhrase(t.minTermDays),
    notice_days: String(t.noticeDays),
    notice_phrase: daysPhrase(t.noticeDays),
    payout_day: ordinal(t.payoutDay),
  };
}

/** The agreement body for these fields. The agreement number stays a placeholder until send. */
export function renderOwnerAgreement(f: OwnerAgreementForm): { body: string; merge: Record<string, string> } {
  const merge = ownerMergeData(f);
  let body = OWNER_AGREEMENT_V1_SOURCE.replace("{{schedule_a}}", scheduleABlock(f.vehicles));
  body = body.replace(/\{\{([a-z_]+)\}\}/g, (whole, key: string) => {
    if (key === "agreement_number") return whole;
    const v = merge[key];
    if (v === undefined) throw new Error(`Owner agreement field ${key} has no value`);
    return layoutSafeValue(v);
  });
  return { body, merge };
}

/** Problems that block preview and send, in plain words. */
export function ownerFormProblems(input: unknown): string[] {
  const r = OwnerAgreementFormSchema.safeParse(input);
  if (r.success) return [];
  return [...new Set(r.error.issues.map((i) => i.message))];
}

export function ownerAgreementNumber(id: string, now = new Date()): string {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now).replace(/-/g, "");
  return `RRO-${ymd}-${id.slice(0, 6).toUpperCase()}`;
}

/** Owner share (partners.revenue_split_pct) a signed agreement sets. */
export function signedOwnerSplit(metadata: unknown): number | null {
  const fee = Number((metadata as { owner_agreement?: { terms?: { feePct?: unknown } } } | null)?.owner_agreement?.terms?.feePct);
  if (!Number.isFinite(fee) || fee < 1 || fee > 99) return null;
  return ownerSharePct(fee);
}

export type OwnerAgreementStatus = "sent" | "viewed" | "signed" | "voided" | "draft" | "signing";
export function ownerStatusLabel(status: string, archiveStatus?: string | null): string {
  if (status === "signed") return archiveStatus === "failed" ? "Signed, PDF Retry" : "Signed";
  if (status === "viewed" || status === "signing") return "Viewed";
  if (status === "voided") return "Voided";
  if (status === "sent") return "Sent";
  return "Draft";
}
