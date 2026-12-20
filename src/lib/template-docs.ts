// Admin Documents templates written in the site (Dolmar t958u / t959u): the
// fields staff fill, the validation rules, and the v1.0 wording. Client-safe.
//
// Each template renders to layout markup (agreement-layout.ts). The server
// lays it out with the one canonical PDF renderer and sends it through the
// existing standalone eSign path (standalone-doc.server.ts, source
// "standalone"), so signing, voiding, Resend, Download and the Sent list are
// the engine's. No database change: the template id, version, fingerprint and
// the filled values are kept in agreements.metadata.documents.
//
// Wording rules: "Reservation Fee", never the bare word for a hold of money;
// "Security Deposit" is its own thing. "Owner", never a partnership word.
// Title Case labels, no long dashes, dates like "Dec 24, 2026". No insurer,
// broker or tracking vendor names; nothing about remote vehicle controls.
import { layoutSafeValue } from "@/lib/agreement-layout";
import { OWNER_TERM_DEFAULTS, ownerDateLabel, usd, numberWords } from "@/lib/owner-agreement";
import { LOAN_DEFAULTS, loanProblems, loanSigner, renderLoanBody } from "@/lib/loan-agreement";

// Default dollar amounts come from the live terms in the repo, never invented
// (scripts/template-docs.test.ts checks each against its source):
//   Reservation Fee $50   reservation-fee.ts RESERVATION_FEE_DEFAULT_AMOUNT (agreement-prep.ts DEFAULT_RESERVATION_FEE)
//   Citation Fee $25      rental agreement v1.16 to v1.20 fee_citation_admin (V120_TERM_DEFAULTS)
//   Additional Driver $100 per week  additional-driver-copy.ts ADDITIONAL_DRIVER_WEEKLY_CENTS (v1.16 to v1.20 fee_additional_driver)
//   Toll Fee $4.95        rental agreement v1.23 Section 4: $4.95 per day a toll road is used, capped at $35 per 30-day period, plus actual tolls
//   Security Deposit $0   rental agreement: "There is no security deposit" (deposit_clause)
//   Minimum Term 90, Notice Days 30  owner-agreement.ts OWNER_TERM_DEFAULTS
// Amounts with no source (Change Fee, Grace Days, Keys And Fobs) start blank and are required.
export const TEMPLATE_DEFAULT_AMOUNTS = { reservationFee: "50", citationFee: "25", additionalDriverWeekly: "100", tollFee: "4.95", securityDeposit: "0" } as const;

export const TEMPLATE_DOC_VERSION = "1.0";

export const TEMPLATE_DOC_IDS = [
  "pickup_date_change",
  "return_agreement",
  "damage_acknowledgment",
  "payment_plan",
  "additional_driver",
  "toll_fee_authorization",
  "vehicle_intake",
  "owner_termination",
  "loan_agreement",
] as const;
export type TemplateDocId = (typeof TEMPLATE_DOC_IDS)[number];

export type FieldKind = "text" | "textarea" | "date" | "money" | "number" | "select" | "items";
export type TemplateField = {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  options?: readonly string[];
  default?: string;
  placeholder?: string;
  help?: string;
  /** Prefill from the recipient name when empty. */
  fromRecipient?: boolean;
  /** Prefill key from the linked record (see TemplatePrefill). */
  prefill?: keyof TemplatePrefill;
};

/** Values the server can read from a linked driver, rental or owner record. */
export type TemplatePrefill = {
  renterName?: string;
  ownerName?: string;
  vehicle?: string;
  plate?: string;
  vin?: string;
  year?: string;
  make?: string;
  model?: string;
  trim?: string;
  color?: string;
  plateState?: string;
  mileage?: string;
  rentalStart?: string;
  vehicles?: string;
};

export type TemplateValues = Record<string, string>;

export type TemplateDoc = {
  id: TemplateDocId;
  label: string;
  title: string;
  description: string;
  audience: "renter" | "owner" | "lender";
  /** Record kinds staff may link it to. The first is the default. */
  links: ("rental" | "driver" | "owner" | "none")[];
  fields: TemplateField[];
};

const FUEL = ["Empty", "1/4", "1/2", "3/4", "Full"] as const;

export const TEMPLATE_DOCS: readonly TemplateDoc[] = [
  {
    id: "pickup_date_change",
    label: "Pickup Change",
    title: "Pickup Date Change Addendum",
    description: "Moves a renter's pickup date. The Reservation Fee stays applied.",
    audience: "renter",
    links: ["rental", "driver", "none"],
    fields: [
      { key: "renterName", label: "Renter Name", kind: "text", required: true, fromRecipient: true, prefill: "renterName" },
      { key: "vehicle", label: "Vehicle", kind: "text", placeholder: "2021 Toyota Camry", prefill: "vehicle" },
      { key: "originalDate", label: "Original Pickup", kind: "date", required: true, prefill: "rentalStart" },
      { key: "newDate", label: "New Pickup", kind: "date", required: true },
      { key: "newTime", label: "Pickup Time", kind: "text", placeholder: "10:00 AM" },
      { key: "reason", label: "Reason", kind: "textarea" },
      { key: "changeFee", label: "Change Fee", kind: "money", required: true, help: "Enter 0 for no fee" },
      { key: "reservationFee", label: "Reservation Fee", kind: "money", required: true, default: TEMPLATE_DEFAULT_AMOUNTS.reservationFee },
    ],
  },
  {
    id: "return_agreement",
    label: "Return Agreement",
    title: "Vehicle Return Agreement",
    description: "Return check: date, mileage, fuel, condition, itemized charges and Security Deposit.",
    audience: "renter",
    links: ["rental", "driver", "none"],
    fields: [
      { key: "renterName", label: "Renter Name", kind: "text", required: true, fromRecipient: true, prefill: "renterName" },
      { key: "vehicle", label: "Vehicle", kind: "text", required: true, prefill: "vehicle" },
      { key: "plate", label: "Plate", kind: "text", prefill: "plate" },
      { key: "returnDate", label: "Return Date", kind: "date", required: true },
      { key: "returnTime", label: "Return Time", kind: "text", placeholder: "2:30 PM" },
      { key: "mileageOut", label: "Mileage Out", kind: "number", required: true },
      { key: "mileageIn", label: "Mileage In", kind: "number", required: true },
      { key: "fuelOut", label: "Fuel Out", kind: "select", options: FUEL, default: "Full" },
      { key: "fuelIn", label: "Fuel In", kind: "select", options: FUEL, required: true, default: "Full" },
      { key: "condition", label: "Condition", kind: "textarea", required: true, placeholder: "Clean, no new damage" },
      { key: "charges", label: "Charges", kind: "items", help: "One line per charge. Leave empty for none." },
      { key: "securityDeposit", label: "Security Deposit", kind: "money", required: true, default: TEMPLATE_DEFAULT_AMOUNTS.securityDeposit, help: "0 means none was held" },
      { key: "depositHandling", label: "Handling", kind: "select", options: ["None Held", "Refund In Full", "Apply To Charges"], default: "None Held" },
      { key: "balancePayment", label: "Paid By", kind: "select", options: ["No Balance", "Card On File", "Payment Plan", "Paid At Return"], default: "No Balance" },
    ],
  },
  {
    id: "damage_acknowledgment",
    label: "Damage Acknowledgment",
    title: "Damage Acknowledgment",
    description: "Renter confirms damage found and the repair charge or payment plan.",
    audience: "renter",
    links: ["rental", "driver", "none"],
    fields: [
      { key: "renterName", label: "Renter Name", kind: "text", required: true, fromRecipient: true, prefill: "renterName" },
      { key: "vehicle", label: "Vehicle", kind: "text", required: true, prefill: "vehicle" },
      { key: "plate", label: "Plate", kind: "text", prefill: "plate" },
      { key: "dateFound", label: "Date Found", kind: "date", required: true },
      { key: "description", label: "Damage", kind: "textarea", required: true, placeholder: "Dent and scratches, rear bumper, driver side" },
      { key: "photos", label: "Photos", kind: "textarea", required: true, placeholder: "8 photos taken at return, on file" },
      { key: "estimate", label: "Repair Estimate", kind: "money", required: true },
      { key: "amountOwed", label: "Amount Owed", kind: "money", required: true },
      { key: "paymentMethod", label: "Payment", kind: "select", options: ["Card On File", "Payment Plan", "Paid Today"], required: true, default: "Card On File" },
      { key: "comments", label: "Renter Comments", kind: "textarea" },
    ],
  },
  {
    id: "payment_plan",
    label: "Payment Plan",
    title: "Payment Plan Agreement",
    description: "Past-due balance or collections, paid in installments by autopay.",
    audience: "renter",
    links: ["driver", "rental", "none"],
    fields: [
      { key: "renterName", label: "Renter Name", kind: "text", required: true, fromRecipient: true, prefill: "renterName" },
      { key: "balance", label: "Balance Owed", kind: "money", required: true },
      { key: "reason", label: "Reason", kind: "textarea", required: true, placeholder: "Past-due rent and damage repair" },
      { key: "downPayment", label: "Down Payment", kind: "money", default: "0" },
      { key: "installment", label: "Installment", kind: "money", required: true },
      { key: "frequency", label: "Frequency", kind: "select", options: ["Weekly", "Every 2 Weeks", "Monthly"], required: true, default: "Weekly" },
      { key: "startDate", label: "First Payment", kind: "date", required: true },
      { key: "payments", label: "Payments", kind: "number", required: true, help: "Number of installments" },
      { key: "autopay", label: "Autopay", kind: "select", options: ["Card On File", "Off"], required: true, default: "Card On File" },
      { key: "graceDays", label: "Grace Days", kind: "number", required: true, help: "Days to fix a missed payment" },
    ],
  },
  {
    id: "additional_driver",
    label: "Additional Driver",
    title: "Additional Driver Addendum",
    description: "Adds a second driver. The primary renter and the driver each sign.",
    audience: "renter",
    links: ["rental", "driver", "none"],
    fields: [
      { key: "signerRole", label: "Signer", kind: "select", options: ["Primary Renter", "Additional Driver"], required: true, default: "Primary Renter", help: "Send one to each. Both must sign." },
      { key: "primaryRenter", label: "Primary Renter", kind: "text", required: true, prefill: "renterName" },
      { key: "driverName", label: "Driver Name", kind: "text", required: true },
      { key: "licenseNumber", label: "License Number", kind: "text", required: true },
      { key: "licenseState", label: "License State", kind: "text", default: "FL" },
      { key: "dob", label: "Date Of Birth", kind: "date", required: true },
      { key: "vehicle", label: "Vehicle", kind: "text", prefill: "vehicle" },
      { key: "effectiveDate", label: "Start Date", kind: "date", required: true },
      { key: "weeklyFee", label: "Weekly Fee", kind: "money", required: true, default: TEMPLATE_DEFAULT_AMOUNTS.additionalDriverWeekly },
    ],
  },
  {
    id: "toll_fee_authorization",
    label: "Toll Authorization",
    title: "Toll And Fee Authorization",
    description: "Renter authorizes charging tolls, citations and their fees to the card on file.",
    audience: "renter",
    links: ["rental", "driver", "none"],
    fields: [
      { key: "renterName", label: "Renter Name", kind: "text", required: true, fromRecipient: true, prefill: "renterName" },
      { key: "vehicle", label: "Vehicle", kind: "text", prefill: "vehicle" },
      { key: "plate", label: "Plate", kind: "text", prefill: "plate" },
      { key: "startDate", label: "Rental Start", kind: "date", required: true, prefill: "rentalStart" },
      { key: "cardLast4", label: "Card Ending", kind: "text", placeholder: "1234" },
      { key: "citationFee", label: "Citation Fee", kind: "money", required: true, default: TEMPLATE_DEFAULT_AMOUNTS.citationFee, help: "Admin fee per citation" },
      { key: "tollFee", label: "Toll Fee", kind: "money", required: true, default: TEMPLATE_DEFAULT_AMOUNTS.tollFee, help: "Daily toll road fee. 0 means none" },
    ],
  },
  {
    id: "vehicle_intake",
    label: "Vehicle Intake",
    title: "Vehicle Intake Form",
    description: "Records an owner's car at intake: condition, mileage, keys and photos.",
    audience: "owner",
    links: ["owner", "none"],
    fields: [
      { key: "ownerName", label: "Owner Name", kind: "text", required: true, fromRecipient: true, prefill: "ownerName" },
      { key: "intakeDate", label: "Intake Date", kind: "date", required: true },
      { key: "year", label: "Year", kind: "text", required: true, prefill: "year" },
      { key: "make", label: "Make", kind: "text", required: true, prefill: "make" },
      { key: "model", label: "Model", kind: "text", required: true, prefill: "model" },
      { key: "trim", label: "Trim", kind: "text", prefill: "trim" },
      { key: "color", label: "Color", kind: "text", prefill: "color" },
      { key: "vin", label: "VIN", kind: "text", required: true, prefill: "vin" },
      { key: "plate", label: "Plate", kind: "text", required: true, prefill: "plate" },
      { key: "plateState", label: "Plate State", kind: "text", default: "FL", prefill: "plateState" },
      { key: "mileage", label: "Mileage", kind: "number", required: true, prefill: "mileage" },
      { key: "condition", label: "Condition", kind: "select", options: ["Excellent", "Good", "Fair", "Poor"], required: true, default: "Good" },
      { key: "keys", label: "Keys And Fobs", kind: "number", required: true },
      { key: "existingDamage", label: "Existing Damage", kind: "textarea", required: true, default: "None" },
      { key: "photos", label: "Photos", kind: "textarea", required: true, placeholder: "24 intake photos, on file" },
      { key: "items", label: "Items Included", kind: "textarea", placeholder: "Registration, owner's manual, spare tire" },
      { key: "lienholder", label: "Lienholder", kind: "text", default: "None" },
    ],
  },
  {
    id: "owner_termination",
    label: "Owner Termination",
    title: "Owner Termination Notice",
    description: "Ends an owner's agreement after the minimum term: end date, return and final accounting.",
    audience: "owner",
    links: ["owner", "none"],
    fields: [
      { key: "ownerName", label: "Owner Name", kind: "text", required: true, fromRecipient: true, prefill: "ownerName" },
      { key: "noticeFrom", label: "Notice From", kind: "select", options: ["Owner", "Real Rentals"], required: true, default: "Owner" },
      { key: "agreementDate", label: "Agreement Date", kind: "date", help: "Effective Date of the owner agreement" },
      { key: "vehicles", label: "Vehicles", kind: "textarea", required: true, prefill: "vehicles", help: "One per line: year, make, model, VIN, plate" },
      { key: "firstRental", label: "First Rental", kind: "date", help: "Starts the Minimum Term" },
      { key: "minTermDays", label: "Minimum Term", kind: "number", required: true, default: String(OWNER_TERM_DEFAULTS.minTermDays), help: "Days, per the owner agreement" },
      { key: "noticeDays", label: "Notice Days", kind: "number", required: true, default: String(OWNER_TERM_DEFAULTS.noticeDays), help: "Days, per the owner agreement" },
      { key: "noticeDate", label: "Notice Date", kind: "date", required: true },
      { key: "endDate", label: "End Date", kind: "date", required: true },
      { key: "pickup", label: "Pickup", kind: "text", default: "Real Rentals' location" },
      { key: "returnNotes", label: "Return Notes", kind: "textarea" },
    ],
  },
  {
    id: "loan_agreement",
    label: "Loan Agreement",
    title: "Loan Agreement",
    description: "Loan from a lender, repaid in fixed monthly payments. The lender signs.",
    audience: "lender",
    links: ["none"],
    fields: [
      { key: "lenderName", label: "Lender Name", kind: "text", required: true, help: "Person or trust that lends the money" },
      { key: "lenderAddress", label: "Lender Address", kind: "text", required: true },
      { key: "signerName", label: "Signer Name", kind: "text", help: "Leave blank when the Lender signs" },
      { key: "signerTitle", label: "Signer Title", kind: "text", placeholder: "Trustee" },
      { key: "loanAmount", label: "Loan Amount", kind: "money", required: true },
      { key: "payments", label: "Payments", kind: "number", required: true, default: LOAN_DEFAULTS.payments, help: "Monthly payments, also the term in months" },
      { key: "monthlyPayment", label: "Monthly Payment", kind: "money", required: true },
      { key: "firstPayment", label: "First Payment", kind: "date", required: true, help: "Due on the 1st through the 28th" },
      { key: "lateFee", label: "Late Fee", kind: "money", required: true, default: LOAN_DEFAULTS.lateFee },
      { key: "graceDays", label: "Grace Days", kind: "number", required: true, default: LOAN_DEFAULTS.graceDays, help: "Business days before a payment is late" },
    ],
  },
];

export function templateDoc(id: string | null | undefined): TemplateDoc | null {
  return TEMPLATE_DOCS.find((t) => t.id === id) ?? null;
}

export function isTemplateDocId(id: unknown): id is TemplateDocId {
  return typeof id === "string" && (TEMPLATE_DOC_IDS as readonly string[]).includes(id);
}

/** Starting values: defaults, then the linked record, then the recipient name. */
export function initialValues(t: TemplateDoc, prefill: TemplatePrefill = {}, recipientName = ""): TemplateValues {
  const v: TemplateValues = {};
  for (const f of t.fields) {
    const fromRecord = f.prefill ? prefill[f.prefill] : undefined;
    v[f.key] = (fromRecord && String(fromRecord).trim()) || (f.fromRecipient && recipientName.trim()) || f.default || "";
  }
  return v;
}

// ------------------------------------------------------------------ parsing

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function isYmd(s: string | undefined): boolean {
  if (!s || !YMD.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function money(s: string | undefined): number | null {
  const t = String(s ?? "").replace(/[$,\s]/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Number(t);
}

function int(s: string | undefined): number | null {
  const t = String(s ?? "").replace(/[,\s]/g, "");
  if (!t) return null;
  if (!/^\d+$/.test(t)) return Number.NaN;
  return Number(t);
}

/** "Description | 125.00" lines from an items field. */
export type ChargeItem = { label: string; amount: number };
export function parseItems(s: string | undefined): { items: ChargeItem[]; bad: string[] } {
  const items: ChargeItem[] = [];
  const bad: string[] = [];
  for (const raw of String(s ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(.*?)[|:]\s*\$?\s*([\d,]+(?:\.\d{1,2})?)\s*$/);
    if (!m || !m[1].trim()) { bad.push(line); continue; }
    items.push({ label: m[1].trim(), amount: Number(m[2].replace(/,/g, "")) });
  }
  return { items, bad };
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function addMonths(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const dt = new Date(Date.UTC(y, m - 1 + months, Math.min(d, last)));
  return dt.toISOString().slice(0, 10);
}

const cents = (n: number) => Math.round(n * 100);
const fromCents = (c: number) => c / 100;
export function money2(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type PlanRow = { n: number; date: string; amount: number };

/** The installment schedule: equal installments, the last one covers the remainder. */
export function paymentSchedule(v: TemplateValues): PlanRow[] {
  const balance = money(v.balance) ?? 0;
  const down = money(v.downPayment) ?? 0;
  const inst = money(v.installment) ?? 0;
  const count = int(v.payments) ?? 0;
  if (!isYmd(v.startDate) || !(inst > 0) || !(count > 0) || count > 104 || Number.isNaN(balance) || Number.isNaN(down)) return [];
  let left = cents(balance) - cents(down);
  const rows: PlanRow[] = [];
  for (let i = 0; i < count && left > 0; i++) {
    const amt = i === count - 1 ? left : Math.min(cents(inst), left);
    const date = v.frequency === "Monthly" ? addMonths(v.startDate, i) : addDays(v.startDate, i * (v.frequency === "Every 2 Weeks" ? 14 : 7));
    rows.push({ n: i + 1, date, amount: fromCents(amt) });
    left -= amt;
  }
  return rows;
}

// --------------------------------------------------------------- validation

/** Everything wrong with the filled values, as short sentences for staff. */
export function templateProblems(id: string, v: TemplateValues): string[] {
  const t = templateDoc(id);
  if (!t) return ["Choose a template"];
  const p: string[] = [];
  for (const f of t.fields) {
    const val = String(v[f.key] ?? "").trim();
    if (val.length > (f.kind === "textarea" || f.kind === "items" ? 2000 : 200)) p.push(`${f.label} is too long`);
    if (!val) {
      if (f.required) p.push(`Enter ${f.label}`);
      continue;
    }
    if (f.kind === "date" && !isYmd(val)) p.push(`${f.label} must be a valid date`);
    if (f.kind === "money" && Number.isNaN(money(val))) p.push(`${f.label} must be a dollar amount`);
    if (f.kind === "number" && Number.isNaN(int(val))) p.push(`${f.label} must be a whole number`);
    if (f.kind === "select" && f.options && !f.options.includes(val)) p.push(`Choose ${f.label}`);
    if (f.kind === "items") {
      const { bad } = parseItems(val);
      if (bad.length) p.push(`Each charge needs a description and an amount, like "Cleaning | 75"`);
    }
  }
  if (p.length) return [...new Set(p)];

  switch (t.id) {
    case "pickup_date_change":
      if (v.originalDate === v.newDate) p.push("New Pickup must differ from Original Pickup");
      break;
    case "return_agreement": {
      const out = int(v.mileageOut)!, inn = int(v.mileageIn)!;
      if (inn < out) p.push("Mileage In can't be less than Mileage Out");
      const dep = money(v.securityDeposit) ?? 0;
      if (dep === 0 && v.depositHandling !== "None Held") p.push("Handling must be None Held when no Security Deposit was held");
      if (dep > 0 && v.depositHandling === "None Held") p.push("Choose how the Security Deposit is handled");
      const total = parseItems(v.charges).items.reduce((s, i) => s + i.amount, 0);
      if (total === 0 && v.balancePayment !== "No Balance") p.push("Paid By must be No Balance when there are no charges");
      if (total > 0 && v.balancePayment === "No Balance" && !(v.depositHandling === "Apply To Charges" && dep >= total)) p.push("Choose how the balance is paid");
      break;
    }
    case "damage_acknowledgment":
      if ((money(v.amountOwed) ?? 0) <= 0) p.push("Amount Owed must be more than $0");
      break;
    case "payment_plan": {
      const balance = money(v.balance)!, down = money(v.downPayment) ?? 0, inst = money(v.installment)!, count = int(v.payments)!;
      if (!(balance > 0)) p.push("Balance Owed must be more than $0");
      if (down >= balance) p.push("Down Payment must be less than Balance Owed");
      if (!(inst > 0)) p.push("Installment must be more than $0");
      if (!(count > 0) || count > 104) p.push("Payments must be between 1 and 104");
      if (!p.length) {
        const rest = cents(balance) - cents(down);
        if (cents(inst) * count < rest) p.push(`${count} payments of ${money2(inst)} don't cover the ${money2(fromCents(rest))} owed`);
        else if (cents(inst) * (count - 1) >= rest && count > 1) p.push("Fewer payments would cover the balance. Lower Payments or Installment");
      }
      break;
    }
    case "additional_driver": {
      if (v.primaryRenter.trim().toLowerCase() === v.driverName.trim().toLowerCase()) p.push("Driver Name must differ from Primary Renter");
      const [y, m, d] = v.dob.split("-").map(Number);
      const [ey, em, ed] = v.effectiveDate.split("-").map(Number);
      const age = ey - y - (em < m || (em === m && ed < d) ? 1 : 0);
      if (age < 18 || age > 100) p.push("Check Date Of Birth");
      break;
    }
    case "toll_fee_authorization":
      if (v.cardLast4 && !/^\d{4}$/.test(v.cardLast4.trim())) p.push("Card Ending must be 4 digits");
      break;
    case "vehicle_intake":
      if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(v.vin.trim())) p.push("VIN must be 17 letters and numbers");
      if (!/^\d{4}$/.test(v.year.trim())) p.push("Year must be 4 digits");
      break;
    case "loan_agreement":
      p.push(...loanProblems(v));
      break;
    case "owner_termination": {
      if (v.endDate < v.noticeDate) p.push("End Date can't be before Notice Date");
      const e = earliestOwnerEnd(v);
      if (e && v.endDate < e.date) p.push(`End Date must be on or after ${ownerDateLabel(e.date)} (${e.why})`);
      break;
    }
  }
  return p;
}

/** Earliest allowed end date: notice date plus notice days, and not before the Minimum Term ends. */
export function earliestOwnerEnd(v: TemplateValues): { date: string; why: string } | null {
  if (!isYmd(v.noticeDate)) return null;
  const notice = int(v.noticeDays) ?? OWNER_TERM_DEFAULTS.noticeDays;
  const min = int(v.minTermDays) ?? OWNER_TERM_DEFAULTS.minTermDays;
  const byNotice = addDays(v.noticeDate, Number.isNaN(notice) ? OWNER_TERM_DEFAULTS.noticeDays : notice);
  const byTerm = isYmd(v.firstRental) ? addDays(v.firstRental, Number.isNaN(min) ? OWNER_TERM_DEFAULTS.minTermDays : min) : null;
  if (byTerm && byTerm > byNotice) return { date: byTerm, why: "the Minimum Term" };
  return { date: byNotice, why: "the notice period" };
}

// ------------------------------------------------------------------ wording

const RR = "REAL RENTALS LLC, a Florida limited liability company, 19046 Bruce B Downs Blvd, STE B6 #890, Tampa, Florida 33647";

function s(v: string | undefined): string {
  return layoutSafeValue(String(v ?? "").trim());
}
function dateL(v: string | undefined): string {
  return isYmd(v) ? ownerDateLabel(v!) : s(v);
}
function amt(v: string | undefined): string {
  const n = money(v);
  return n === null || Number.isNaN(n) ? "$0" : usd(n);
}
function daysWords(n: number): string {
  return `${numberWords(n)} (${n}) day${n === 1 ? "" : "s"}`;
}
function multi(v: string | undefined): string[] {
  return String(v ?? "").split("\n").map((l) => layoutSafeValue(l.trim())).filter(Boolean);
}

const ESIGN = "**Electronic Signature.** You agree to sign this document electronically, and that your electronic signature is as valid as a handwritten one under the federal ESIGN Act and Section 668.50, Florida Statutes. You can download and keep a copy.";

function renterClose(): string[] {
  return [
    "## Everything Else Stays The Same",
    "Except as stated in this document, every term of your Rental Agreement with REAL RENTALS stays in full effect. If this document and the Rental Agreement conflict, this document controls for the items it covers.",
    ESIGN,
  ];
}

function head(t: TemplateDoc, intro: string[]): string[] {
  return ["%%LAYOUT 1%%", `# ${t.title.toUpperCase()}`, `#- REAL RENTALS · Version ${TEMPLATE_DOC_VERSION}`, "", ...intro, ""];
}

/** The filled body (layout markup). The signer is the recipient. */
export function renderTemplateBody(id: TemplateDocId, v: TemplateValues): string {
  const t = templateDoc(id)!;
  if (id === "loan_agreement") return renderLoanBody(v, TEMPLATE_DOC_VERSION);
  const L: string[] = [];
  switch (id) {
    case "pickup_date_change": {
      const fee = money(v.changeFee) ?? 0;
      L.push(...head(t, [`This addendum is between ${RR} ("REAL RENTALS," "we," or "us") and ${s(v.renterName)} ("you"). It changes the pickup date for your rental.`]));
      L.push("## Pickup Details", "|#35 Item | Details",
        `| Renter | ${s(v.renterName)}`,
        ...(v.vehicle ? [`| Vehicle | ${s(v.vehicle)}`] : []),
        `| Original Pickup | ${dateL(v.originalDate)}`,
        `| New Pickup | ${dateL(v.newDate)}${v.newTime ? `, ${s(v.newTime)}` : ""}`,
        ...(v.reason ? [`| Reason | ${s(v.reason)}`] : []),
        `| Change Fee | ${fee > 0 ? amt(v.changeFee) : "None"}`,
        `| Reservation Fee | ${amt(v.reservationFee)}, stays applied`,
        "");
      L.push("## What Changes",
        `**1. New Pickup Date.** Your pickup date moves from ${dateL(v.originalDate)} to ${dateL(v.newDate)}. Your Rental Start Date, and the first rent payment that is due on it, move to the new pickup date. The rest of the rental schedule follows from the new date.`,
        fee > 0
          ? `**2. Change Fee.** A change fee of ${amt(v.changeFee)} applies. You authorize REAL RENTALS to charge it to your card on file, or you may pay it before pickup.`
          : "**2. No Change Fee.** There is no fee for this change.",
        `**3. Reservation Fee.** Your Reservation Fee of ${amt(v.reservationFee)} stays applied to your rental. Moving the pickup date does not refund or forfeit it, and it is applied the way your Rental Agreement says.`,
        "**4. Vehicle.** We will do our best to have the same vehicle ready on the new date. If it is not available, we may provide a comparable vehicle at the same rate.",
        "**5. Missing The New Date.** If you can't pick up on the new date, contact us as soon as you can. Any further change must be agreed in writing.",
        "");
      L.push(...renterClose());
      break;
    }
    case "return_agreement": {
      const out = int(v.mileageOut) ?? 0, inn = int(v.mileageIn) ?? 0;
      const { items } = parseItems(v.charges);
      const total = items.reduce((a, i) => a + cents(i.amount), 0) / 100;
      const dep = money(v.securityDeposit) ?? 0;
      L.push(...head(t, [`This agreement is between ${RR} ("REAL RENTALS," "we," or "us") and ${s(v.renterName)} ("you"). It records the return of the vehicle below and anything owed.`]));
      L.push("## Return Details", "|#35 Item | Details",
        `| Renter | ${s(v.renterName)}`,
        `| Vehicle | ${s(v.vehicle)}${v.plate ? `, Plate ${s(v.plate)}` : ""}`,
        `| Returned | ${dateL(v.returnDate)}${v.returnTime ? `, ${s(v.returnTime)}` : ""}`,
        `| Mileage Out | ${out.toLocaleString("en-US")}`,
        `| Mileage In | ${inn.toLocaleString("en-US")}`,
        `| Miles Driven | ${(inn - out).toLocaleString("en-US")}`,
        ...(v.fuelOut ? [`| Fuel Out | ${s(v.fuelOut)}`] : []),
        `| Fuel In | ${s(v.fuelIn)}`,
        `| Condition | ${s(v.condition)}`,
        "");
      L.push("## Charges");
      if (items.length) {
        L.push("|#70 Charge | Amount", ...items.map((i) => `| ${layoutSafeValue(i.label)} | ${money2(i.amount)}`), `| Total | ${money2(total)}`, "");
      } else L.push("There are no charges for this return.", "");
      L.push("## Security Deposit");
      if (dep <= 0) L.push("No Security Deposit was held for this rental.");
      else if (v.depositHandling === "Refund In Full") L.push(`Your Security Deposit of ${money2(dep)} will be refunded in full to the original payment method. Refunds usually take 5 to 10 business days to appear, depending on your bank.`);
      else {
        const applied = Math.min(dep, total);
        const refund = Math.round((dep - applied) * 100) / 100;
        L.push(`Your Security Deposit of ${money2(dep)} is applied to the charges above (${money2(applied)} applied).${refund > 0 ? ` The remaining ${money2(refund)} will be refunded to the original payment method.` : ""}`);
      }
      L.push("");
      const owed = Math.max(0, Math.round((total - (v.depositHandling === "Apply To Charges" ? dep : 0)) * 100) / 100);
      L.push("## Balance");
      if (owed <= 0) L.push("**Nothing Is Owed.** Based on this return check, you owe nothing more for the items above.");
      else if (v.balancePayment === "Card On File") L.push(`**Balance Due.** You owe ${money2(owed)}. You authorize REAL RENTALS to charge it to your card on file, with a receipt for the charge.`);
      else if (v.balancePayment === "Payment Plan") L.push(`**Balance Due.** You owe ${money2(owed)}, to be paid under a separate written Payment Plan Agreement.`);
      else L.push(`**Balance Paid.** The balance of ${money2(owed)} was paid at return.`);
      L.push("",
        "## What You Agree To",
        "**1. Accurate Record.** You confirm the details above are accurate as of the return. Tolls, citations, and fees that arrive after the return and relate to your rental period are still yours under the Rental Agreement and may be charged later, with a receipt for each charge.",
        "**2. Billing Ends.** Rent billing for this vehicle ends on the return date shown above.",
        "**3. Personal Items.** Please check the vehicle for personal items. REAL RENTALS is not responsible for items left behind.",
        "");
      L.push(...renterClose());
      break;
    }
    case "damage_acknowledgment": {
      const est = amt(v.estimate), owed = amt(v.amountOwed);
      L.push(...head(t, [`This acknowledgment is between ${RR} ("REAL RENTALS," "we," or "us") and ${s(v.renterName)} ("you"). It records damage to the vehicle below and how it will be paid.`]));
      L.push("## Damage Details", "|#35 Item | Details",
        `| Renter | ${s(v.renterName)}`,
        `| Vehicle | ${s(v.vehicle)}${v.plate ? `, Plate ${s(v.plate)}` : ""}`,
        `| Date Found | ${dateL(v.dateFound)}`,
        `| Damage | ${s(v.description)}`,
        `| Photos | ${s(v.photos)}`,
        `| Repair Estimate | ${est}`,
        `| Amount Owed | ${owed}`,
        `| Payment | ${s(v.paymentMethod)}`,
        "");
      L.push("## What You Agree To",
        `**1. Damage.** You acknowledge that the damage described above happened while the vehicle was in your care under your Rental Agreement, and that you have seen or been offered the photos listed above.`,
        `**2. Amount Owed.** You agree to pay ${owed} for this damage. The repair estimate is ${est}. If the final repair invoice is lower than the estimate, we will adjust the amount owed down to match it. We will not raise the amount owed above ${owed} for this same damage without a new written agreement.`,
        v.paymentMethod === "Card On File"
          ? `**3. Payment.** You authorize REAL RENTALS to charge ${owed} to your card on file, with a receipt for the charge.`
          : v.paymentMethod === "Payment Plan"
            ? "**3. Payment.** You will pay the amount owed under a separate written Payment Plan Agreement. Until it is paid in full, the amount owed remains due."
            : `**3. Payment.** You paid ${owed} today. A receipt will be provided.`,
        "**4. Proof.** We will give you a copy of the estimate or invoice and the photos on request.",
        "**5. Other Claims.** This acknowledgment covers only the damage described above. It does not release any other amount owed under your Rental Agreement.",
        "");
      if (v.comments) L.push("## Renter Comments", s(v.comments), "");
      L.push(...renterClose());
      break;
    }
    case "payment_plan": {
      const rows = paymentSchedule(v);
      const down = money(v.downPayment) ?? 0;
      const g = int(v.graceDays) ?? 0;
      const auto = v.autopay === "Card On File";
      L.push(...head(t, [`This agreement is between ${RR} ("REAL RENTALS," "we," or "us") and ${s(v.renterName)} ("you"). It sets up a plan to pay a balance you owe.`]));
      L.push("## Plan Details", "|#35 Item | Details",
        `| Renter | ${s(v.renterName)}`,
        `| Balance Owed | ${money2(money(v.balance) ?? 0)}`,
        `| Reason | ${s(v.reason)}`,
        ...(down > 0 ? [`| Down Payment | ${money2(down)}, due when you sign`] : []),
        `| Installment | ${money2(money(v.installment) ?? 0)}, ${s(v.frequency).toLowerCase()}`,
        `| Payments | ${rows.length}`,
        `| First Payment | ${dateL(v.startDate)}`,
        `| Autopay | ${auto ? "On, card on file" : "Off"}`,
        "");
      L.push("## Payment Schedule", "|#50 Payment | Date And Amount", ...rows.map((r) => `| Payment ${r.n} | ${ownerDateLabel(r.date)}, ${money2(r.amount)}`), "");
      L.push("## What You Agree To",
        `**1. Balance.** You agree that you owe the Balance Owed above for the reason stated, and you agree to pay it on the schedule above.`,
        auto
          ? "**2. Autopay.** You authorize REAL RENTALS to charge your card on file for each payment on its date, with a receipt for each charge. If a charge is declined, you authorize us to retry it. You may pay early at any time with no penalty. You can ask us to change the card used by contacting us before the payment date."
          : "**2. Payments.** You will make each payment on or before its date by a payment method REAL RENTALS accepts. You may pay early at any time with no penalty.",
        `**3. Missed Payment.** If a payment is not made within ${daysWords(g)} after its date, the plan is in default. On default, the full remaining balance becomes due right away, and REAL RENTALS may use the collection rights in your Rental Agreement.`,
        "**4. No Extra Interest.** REAL RENTALS will not add interest to the balance under this plan while it is not in default.",
        "**5. Not A Waiver.** Agreeing to this plan does not waive any other right REAL RENTALS has under the Rental Agreement. Any change to this plan must be in writing.",
        "**6. Credit.** Each payment is applied to the Balance Owed. When the last payment is made, the balance covered by this plan is paid in full.",
        "");
      L.push(...renterClose());
      break;
    }
    case "additional_driver": {
      const fee = money(v.weeklyFee) ?? 0;
      const signer = v.signerRole === "Additional Driver" ? s(v.driverName) : s(v.primaryRenter);
      L.push(...head(t, [`This addendum is between ${RR} ("REAL RENTALS," "we," or "us"), ${s(v.primaryRenter)} (the "Primary Renter"), and ${s(v.driverName)} (the "Additional Driver"). It adds the Additional Driver to the Primary Renter's rental.`]));
      L.push("## Driver Details", "|#35 Item | Details",
        `| Primary Renter | ${s(v.primaryRenter)}`,
        `| Additional Driver | ${s(v.driverName)}`,
        `| License Number | ${s(v.licenseNumber)}${v.licenseState ? ` (${s(v.licenseState)})` : ""}`,
        `| Date Of Birth | ${dateL(v.dob)}`,
        ...(v.vehicle ? [`| Vehicle | ${s(v.vehicle)}`] : []),
        `| Start Date | ${dateL(v.effectiveDate)}`,
        `| Weekly Fee | ${fee > 0 ? `${amt(v.weeklyFee)} per week` : "None"}`,
        `| Signed By | ${signer} (${s(v.signerRole)})`,
        "");
      L.push("## What Everyone Agrees To",
        "**1. Approval.** REAL RENTALS approves the Additional Driver to drive the vehicle, starting on the Start Date, only after the Additional Driver meets the driver requirements in the Rental Agreement and is added to any insurance the Rental Agreement requires. The Additional Driver must not drive before then.",
        "**2. Same Terms.** The Additional Driver agrees to follow every term of the Primary Renter's Rental Agreement that applies to a driver, including the rules on use of the vehicle, tolls and citations, accidents and reporting, and prohibited uses.",
        "**3. Primary Renter Stays Responsible.** The Primary Renter remains fully responsible for the vehicle, all rent and charges, and anything the Additional Driver does with the vehicle, as if the Primary Renter had done it.",
        fee > 0
          ? `**4. Weekly Fee.** An additional driver fee of ${amt(v.weeklyFee)} per week is added to the Primary Renter's rent, charged the same way as rent, starting on the Start Date.`
          : "**4. No Weekly Fee.** There is no additional driver fee.",
        "**5. Removal.** REAL RENTALS may remove the Additional Driver's approval at any time for a safety or insurance reason, or if the Additional Driver breaks the Rental Agreement. The Primary Renter may ask to remove the Additional Driver in writing.",
        "**6. Personal Information.** The Additional Driver authorizes REAL RENTALS to verify the license and driving record shown above, as the Rental Agreement describes.",
        "**7. Two Signatures.** The Primary Renter and the Additional Driver each sign their own copy of this addendum. It takes effect only when both have signed.",
        "");
      L.push(...renterClose());
      break;
    }
    case "toll_fee_authorization": {
      const cit = money(v.citationFee) ?? 0, toll = money(v.tollFee) ?? 0;
      L.push(...head(t, [`This authorization is between ${RR} ("REAL RENTALS," "we," or "us") and ${s(v.renterName)} ("you"). It covers tolls, citations, and related fees during your rental.`]));
      L.push("## Rental Details", "|#35 Item | Details",
        `| Renter | ${s(v.renterName)}`,
        ...(v.vehicle ? [`| Vehicle | ${s(v.vehicle)}${v.plate ? `, Plate ${s(v.plate)}` : ""}`] : v.plate ? [`| Plate | ${s(v.plate)}`] : []),
        `| Rental Start | ${dateL(v.startDate)}`,
        `| Card On File | ${v.cardLast4 ? `Ending in ${s(v.cardLast4)}` : "The card on file for your rental"}`,
        `| Tolls | Actual amount owed${toll > 0 ? ` + ${amt(v.tollFee)} per day a toll road is used, capped at $35 per 30-day period` : ", no added fee"}`,
        `| Citations | Actual amount owed${cit > 0 ? ` + ${amt(v.citationFee)} admin fee per citation` : ", no added fee"}`,
        "");
      L.push("## What You Authorize",
        `**1. Tolls.** You are responsible for all tolls charged to the vehicle from the Rental Start until the vehicle is returned. The vehicle may be billed by transponder or by plate. You authorize REAL RENTALS to charge each toll to your card on file when we are billed for it${toll > 0 ? `, plus a fee of ${amt(v.tollFee)} for each day a toll road is used, capped at $35 per 30-day period. You can avoid this fee by using your own SunPass or toll transponder` : ""}.`,
        `**2. Citations.** You are responsible for parking tickets, camera citations, and other violations during your rental. We may transfer a citation to you as Florida law allows, or pay it and charge your card on file for the amount owed${cit > 0 ? ` plus an administrative fee of ${amt(v.citationFee)} per citation` : ""}.`,
        "**3. Related Fees.** Late fees or penalties added by a toll or enforcement agency because of a toll or citation from your rental are also yours.",
        "**4. Receipts.** You will get a receipt for each charge. If you think a charge is wrong, tell us within 30 days and we will review it with you.",
        "**5. After Return.** Tolls and citations from your rental period often arrive weeks later. This authorization continues after the vehicle is returned until they are all paid.",
        "**6. Keep A Card On File.** You will keep a valid card on file until everything covered by this authorization is paid.",
        "");
      L.push(...renterClose());
      break;
    }
    case "vehicle_intake": {
      const desc = [v.year, v.make, v.model, v.trim].map((x) => s(x)).filter(Boolean).join(" ");
      L.push(...head(t, [`This intake form is between ${RR} ("Real Rentals") and ${s(v.ownerName)} (the "Owner"). It records the vehicle below as received by Real Rentals under the Owner's Vehicle Management Agreement.`]));
      L.push("## Vehicle", "|#35 Item | Details",
        `| Owner | ${s(v.ownerName)}`,
        `| Intake Date | ${dateL(v.intakeDate)}`,
        `| Vehicle | ${desc}`,
        ...(v.color ? [`| Color | ${s(v.color)}`] : []),
        `| VIN | ${s(v.vin).toUpperCase()}`,
        `| Plate | ${s(v.plate)}${v.plateState ? ` (${s(v.plateState)})` : ""}`,
        `| Mileage | ${(int(v.mileage) ?? 0).toLocaleString("en-US")}`,
        `| Lienholder | ${s(v.lienholder) || "None"}`,
        "");
      L.push("## Condition", "|#35 Item | Details",
        `| Overall | ${s(v.condition)}`,
        `| Keys And Fobs | ${int(v.keys) ?? 0}`,
        `| Existing Damage | ${s(v.existingDamage)}`,
        `| Photos | ${s(v.photos)}`,
        ...(v.items ? [`| Items Included | ${s(v.items)}`] : []),
        "");
      L.push("## What The Owner And Real Rentals Agree To",
        "**1. Baseline.** This form is the intake condition report for the vehicle under the Vehicle Management Agreement. It is the baseline used when the vehicle is returned. Normal wear and tear, mileage, and depreciation from rental use are expected and are not damage.",
        "**2. Accuracy.** The Owner confirms the vehicle details, lienholder, keys, and items above are accurate. The photos listed are kept by Real Rentals and are part of this record.",
        "**3. Disclosures.** The Owner confirms the vehicle has no open safety recalls, no undisclosed flood, frame, or major mechanical damage, and no salvage, rebuilt, or lemon-law title, except as written in Existing Damage above.",
        "**4. Equipment.** Real Rentals may install its tracking and telematics equipment as described in the Vehicle Management Agreement.",
        "**5. Agreement Controls.** This form does not change the Vehicle Management Agreement. If they conflict, the Vehicle Management Agreement controls.",
        ESIGN.replace("You agree", "The Owner agrees").replace("your electronic", "the Owner's electronic").replace("You can", "The Owner can"),
        "");
      break;
    }
    case "owner_termination": {
      const fromOwner = v.noticeFrom !== "Real Rentals";
      const vehicles = multi(v.vehicles);
      const nd = int(v.noticeDays) ?? OWNER_TERM_DEFAULTS.noticeDays, mt = int(v.minTermDays) ?? OWNER_TERM_DEFAULTS.minTermDays;
      L.push(...head(t, [`This notice is between ${RR} ("Real Rentals") and ${s(v.ownerName)} (the "Owner") under the Vehicle Management Agreement${v.agreementDate ? ` dated ${dateL(v.agreementDate)}` : ""} (the "Agreement").`]));
      L.push("## Notice", "|#35 Item | Details",
        `| Owner | ${s(v.ownerName)}`,
        `| Notice From | ${fromOwner ? "Owner" : "Real Rentals"}`,
        `| Notice Date | ${dateL(v.noticeDate)}`,
        `| End Date | ${dateL(v.endDate)}`,
        ...(v.firstRental ? [`| First Rental | ${dateL(v.firstRental)}`] : []),
        `| Minimum Term | ${Number.isNaN(mt) ? OWNER_TERM_DEFAULTS.minTermDays : mt} days`,
        `| Notice Period | ${Number.isNaN(nd) ? OWNER_TERM_DEFAULTS.noticeDays : nd} days`,
        `| Pickup | ${s(v.pickup) || "Real Rentals' location"}`,
        "");
      L.push("## Vehicles", ...vehicles.map((x) => `- ${x}`), "");
      L.push("## Terms",
        fromOwner
          ? `**1. Notice.** The Owner gives Real Rentals written notice under Section 14.2 of the Agreement to end the Agreement for the vehicles listed above, effective on the End Date.`
          : `**1. Notice.** Real Rentals gives the Owner written notice under Section 14.2 of the Agreement to end the Agreement for the vehicles listed above, effective on the End Date. By signing, the Owner confirms receipt of this notice.`,
        `**2. Timing.** The End Date is at least the notice period after the Notice Date and is not before the Minimum Term ends, as the Agreement requires. If either is later than the End Date shown, the later date applies.`,
        "**3. Return Of Vehicles.** Real Rentals will transition any current Renter out and make each vehicle available to the Owner within seven (7) days after the later of the End Date or the end of the current rental, as stated in Section 14.4.",
        `**4. Pickup And Condition.** The Owner will pick up each vehicle at ${s(v.pickup) || "Real Rentals' location"} at the Owner's cost. Each vehicle is returned with its keys and registration in the condition recorded at intake, less normal wear and tear, mileage, and depreciation from rental use, and less any damage still being handled under the Agreement. Real Rentals will remove its tracking and telematics equipment, and the removal fee in the Agreement applies.`,
        "**5. Final Accounting.** Real Rentals will issue a final statement on the next regular payout date after each vehicle is returned, covering all Gross Rent and Operating Expenses through the return date. Amounts that arrive later, such as late collections, tolls, or invoices, are settled on regular monthly statements for ninety (90) days, as stated in Section 15. Any unrecovered advances are settled as stated in Section 5.2.",
        "**6. Until The End Date.** The Agreement stays in full effect for each vehicle until it is returned, and the sections the Agreement says survive will continue after that.",
        "");
      if (v.returnNotes) L.push("## Return Notes", s(v.returnNotes), "");
      L.push(ESIGN.replace("You agree", "The Owner agrees").replace("your electronic", "the Owner's electronic").replace("You can", "The Owner can"));
      break;
    }
  }
  L.push("", "%%SIGNATURES%%");
  return L.join("\n");
}

/** The signature block role word for the signer. */
export function signerRoleLabel(id: TemplateDocId, v: TemplateValues): string {
  const t = templateDoc(id)!;
  if (id === "additional_driver") return v.signerRole === "Additional Driver" ? "Additional Driver" : "Primary Renter";
  return t.audience === "lender" ? "Lender" : t.audience === "owner" ? "Owner" : "Renter";
}

/** Only the template's own fields, trimmed, are kept. */
export function cleanValues(id: TemplateDocId, input: Record<string, unknown>): TemplateValues {
  const t = templateDoc(id)!;
  const out: TemplateValues = {};
  for (const f of t.fields) out[f.key] = String(input[f.key] ?? "").replace(/\r/g, "").trim();
  return out;
}

/** The person the document names as its signer (must be the recipient). */
export function expectedSigner(id: TemplateDocId, v: TemplateValues): { name: string; field: string } {
  if (id === "additional_driver") return v.signerRole === "Additional Driver" ? { name: v.driverName ?? "", field: "Driver Name" } : { name: v.primaryRenter ?? "", field: "Primary Renter" };
  if (id === "loan_agreement") return loanSigner(v);
  return templateDoc(id)!.audience === "owner" ? { name: v.ownerName ?? "", field: "Owner Name" } : { name: v.renterName ?? "", field: "Renter Name" };
}

/** The recipient signs, so their name must be the one the document names. */
export function signerProblems(id: TemplateDocId, v: TemplateValues, recipientName: string): string[] {
  const e = expectedSigner(id, v);
  const norm = (x: string) => x.trim().toLowerCase().replace(/\s+/g, " ");
  if (!e.name.trim() || !recipientName.trim()) return [];
  return norm(e.name) === norm(recipientName) ? [] : [`Recipient name must match ${e.field} (the recipient is the signer)`];
}
