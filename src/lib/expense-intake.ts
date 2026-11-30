// Add Expense intake (t871u): pure helpers shared by the modal and tests.
//
// Each dropped file becomes its own draft expense (split review), because a
// vehicle_expenses row holds one receipt. Nothing here saves: a draft is only
// written when staff press Save on it. Extracted values are suggestions shown
// for review, never filled in silently.
import { filenameText, matchFileToVehicles, type FileMatch, type MatchVehicle } from "./receipt-bulk-match";

export const INTAKE_ACCEPT = "image/*,application/pdf";
export const INTAKE_MAX_BYTES = 10 * 1024 * 1024;
export const INTAKE_MAX_FILES = 20;

export type IntakeSuggestion = {
  vehicle: FileMatch;
  /** Largest "Total" amount on the page, dollars. */
  amount: number | null;
  /** First date on the page, YYYY-MM-DD. */
  date: string | null;
  invoice: string | null;
};

export type ExpenseDraft = {
  key: string;
  fileName: string | null;
  mime: string | null;
  size: number | null;
  sha256: string | null;
  /** Private storage key once uploaded. */
  path: string | null;
  /** Local preview (object URL) while the draft is open. */
  previewUrl: string | null;
  state: "reading" | "uploading" | "ready" | "saving" | "saved" | "error";
  error?: string;
  suggestion: IntakeSuggestion | null;
  fields: ExpenseDraftFields;
};

export type ExpenseDraftFields = {
  vehicleId: string;
  category: string;
  vendorId: string;
  incurredOn: string;
  amount: string;
  paymentMethod: string;
  reference: string;
  description: string;
  notes: string;
};

export function emptyDraftFields(today: string): ExpenseDraftFields {
  return { vehicleId: "", category: "maintenance", vendorId: "", incurredOn: today, amount: "", paymentMethod: "", reference: "", description: "", notes: "" };
}

/** Why a file cannot be added, or null. */
export function intakeFileError(f: { name: string; size: number; type: string }): string | null {
  const okType = f.type.startsWith("image/") || f.type === "application/pdf" || /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.name);
  if (!okType) return "Photo Or PDF Only";
  if (f.size > INTAKE_MAX_BYTES) return "Over 10 MB";
  if (f.size === 0) return "Empty File";
  return null;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A file already in this batch (same bytes), so it is not added twice. */
export function isDuplicateFile(drafts: readonly Pick<ExpenseDraft, "sha256">[], sha: string | null): boolean {
  return !!sha && drafts.some((d) => d.sha256 === sha);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** First readable date: 11/10/2026, 2026-11-10, Nov 10, 2026. */
export function suggestDate(text: string): string | null {
  const re = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi;
  for (const m of text.matchAll(re)) {
    let out: string | null = null;
    if (m[1]) out = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    else if (m[4]) {
      const y = Number(m[6]!.length === 2 ? `20${m[6]}` : m[6]);
      out = isoDate(y, Number(m[4]), Number(m[5]));
    } else if (m[7]) out = isoDate(Number(m[9]), MONTHS.indexOf(m[7]!.slice(0, 3).toLowerCase()) + 1, Number(m[8]));
    if (out) return out;
  }
  return null;
}

/** The amount on a Total / Amount Due / Balance line; the largest one when several. */
export function suggestAmount(text: string): number | null {
  let best: number | null = null;
  for (const line of text.split(/\n/)) {
    if (!/\b(total|amount due|balance due|grand total|amount paid)\b/i.test(line) || /\bsub\s*-?total\b/i.test(line)) continue;
    for (const m of line.matchAll(/\$?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{2})|\d+\.\d{2})\b/g)) {
      const n = Number(m[1]!.replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0 && (best === null || n > best)) best = n;
    }
  }
  return best;
}

export function suggestInvoice(text: string): string | null {
  const m = text.match(/\b(?:invoice|receipt|ref(?:erence)?|order)\s*(?:no\.?|number|#)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/i);
  const value = m?.[1] ?? null;
  return value && /\d/.test(value) ? value.toUpperCase() : null;
}

/** Everything the intake reads from a file: the existing VIN, plate and car number match, plus amount, date and invoice suggestions. */
export function suggestFromText(fileName: string, text: string, vehicles: MatchVehicle[]): IntakeSuggestion {
  const all = `${filenameText(fileName)}\n${text}`;
  // Invoice numbers come from the page only: a filename often carries a plate or car number instead.
  return { vehicle: matchFileToVehicles(all, vehicles), amount: suggestAmount(text), date: suggestDate(text), invoice: suggestInvoice(text) };
}

/** Field errors that block Save. A receipt is optional. */
export function draftErrors(f: ExpenseDraftFields): Partial<Record<keyof ExpenseDraftFields, string>> {
  const out: Partial<Record<keyof ExpenseDraftFields, string>> = {};
  if (!f.vehicleId) out.vehicleId = "Pick A Vehicle";
  if (!f.category) out.category = "Pick A Category";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.incurredOn)) out.incurredOn = "Pick A Date";
  const amt = Number(f.amount);
  if (f.amount.trim() === "" || !Number.isFinite(amt) || amt < 0) out.amount = "Enter An Amount";
  if (!f.description.trim()) out.description = "Add A Description";
  return out;
}

export type DuplicateCandidate = { id: string; incurred_on: string; amount: number; description: string; vehicle_id: string };

/** Same car, same amount, within 3 days: shown as a Possible Duplicate before Save. */
export function looksLikeDuplicate(f: Pick<ExpenseDraftFields, "vehicleId" | "amount" | "incurredOn">, row: DuplicateCandidate): boolean {
  if (row.vehicle_id !== f.vehicleId) return false;
  if (Math.round(Number(f.amount) * 100) !== Math.round(Number(row.amount) * 100)) return false;
  const a = Date.parse(`${f.incurredOn}T12:00:00Z`);
  const b = Date.parse(`${row.incurred_on}T12:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 3 * 86_400_000;
}

/** Window the server checks for duplicates around a date. */
export function duplicateWindow(day: string): { from: string; through: string } {
  const t = Date.parse(`${day}T12:00:00Z`);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(t - 3 * 86_400_000), through: iso(t + 3 * 86_400_000) };
}

/** "Receipt 2 Of 3". */
export function draftPosition(index: number, total: number): string {
  return `Receipt ${index + 1} Of ${total}`;
}
