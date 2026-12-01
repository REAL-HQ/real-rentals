/**
 * Driver portal Documents page (Dec 1, 2026): one row per document category,
 * a status pill, and every file kept under it. Pure and client-safe, so the page
 * and its tests share one rule for status, sorting and the counts in the header.
 *
 * Status: Missing (nothing active on file), Expired, Expiring (inside 30 days)
 * or Current. A category with no expiry date is Current as soon as a file is on
 * record. Only the driver's own, driver-visible categories are passed in.
 */
import type { VaultDocument } from "@/lib/documents.functions";
import { documentExpiryTone } from "@/lib/document-expiry";

export type DriverDocStatus = "Current" | "Expiring" | "Expired" | "Missing";
export type DriverDocSection = "attention" | "onFile" | "notOnFile";

/** Title Case labels shown to drivers, by category key. */
export const DRIVER_DOC_TITLES: Record<string, string> = {
  rental_application: "Rental Application",
  agreement: "Rental Agreement",
  license_front: "Driver's License (Front)",
  license_back: "Driver's License (Back)",
  insurance: "Insurance Card",
  gig_profile: "Gig Profile Screenshot",
  income: "Income Proof",
  trip_history: "Trip History Screenshot",
  other: "Other Document",
};

/** What a driver has to send us. Everything else is optional or filed by our team. */
export const DRIVER_REQUIRED_DOCS: readonly string[] = ["license_front", "license_back", "insurance", "gig_profile", "income"];

export type DriverDocCategory = { key: string; label: string; expiring: boolean };

export type DriverDocRow = {
  key: string;
  title: string;
  status: DriverDocStatus;
  /** Every file under this category, newest first. The first one is the Latest. */
  files: VaultDocument[];
  /** Files that still count (not archived or replaced). */
  activeCount: number;
  latest: VaultDocument | null;
  /** The Latest active file's expiry date, or null. */
  expiresAt: string | null;
  expiring: boolean;
  required: boolean;
  canUpload: boolean;
  multi: boolean;
  section: DriverDocSection;
};

export type DriverDocsSummary = { total: number; current: number; expiring: number; expired: number; missing: number };

export function driverDocTitle(key: string, fallback?: string): string {
  return DRIVER_DOC_TITLES[key] ?? titleCase(fallback ?? key.replace(/_/g, " "));
}

export function titleCase(s: string): string {
  return s.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

export function driverDocStatus(active: VaultDocument | null, now: number): DriverDocStatus {
  if (!active) return "Missing";
  const tone = documentExpiryTone(active.expires_at, now);
  return tone === "expired" ? "Expired" : tone === "soon" ? "Expiring" : "Current";
}

const STATUS_ORDER: Record<DriverDocStatus, number> = { Missing: 0, Expired: 1, Expiring: 2, Current: 3 };

const byNewest = (a: VaultDocument, b: VaultDocument) => Date.parse(b.created_at) - Date.parse(a.created_at);

export function buildDriverDocRows(
  docs: readonly VaultDocument[],
  opts: {
    categories: readonly DriverDocCategory[];
    canUpload: (key: string) => boolean;
    isMulti: (key: string) => boolean;
    now?: number;
  },
): DriverDocRow[] {
  const now = opts.now ?? Date.now();
  const rows = opts.categories.map((cat, order) => {
    const files = docs.filter((d) => d.category === cat.key).sort(byNewest);
    const multi = opts.isMulti(cat.key);
    // A multi-file section keeps every active file; a single record keeps the newest only.
    const active = multi ? files.filter((d) => d.is_current) : files.slice(0, 1);
    const latest = active[0] ?? null;
    const status = driverDocStatus(latest, now);
    const required = DRIVER_REQUIRED_DOCS.includes(cat.key);
    const canUpload = opts.canUpload(cat.key);
    const section: DriverDocSection =
      required && canUpload && status !== "Current" ? "attention" : status === "Missing" ? "notOnFile" : "onFile";
    return {
      row: {
        key: cat.key,
        title: driverDocTitle(cat.key, cat.label),
        status,
        files,
        activeCount: active.length,
        latest,
        expiresAt: latest?.expires_at ?? null,
        expiring: cat.expiring,
        required,
        canUpload,
        multi,
        section,
      } satisfies DriverDocRow,
      order,
    };
  });
  const rank = (s: DriverDocSection) => (s === "attention" ? 0 : s === "onFile" ? 1 : 2);
  return rows
    .sort((a, b) => {
      const sa = rank(a.row.section) - rank(b.row.section);
      if (sa) return sa;
      if (a.row.section === "attention") {
        const st = STATUS_ORDER[a.row.status] - STATUS_ORDER[b.row.status];
        if (st) return st;
      }
      return a.order - b.order;
    })
    .map((r) => r.row);
}

export function summarizeDriverDocs(rows: readonly DriverDocRow[]): DriverDocsSummary {
  const count = (s: DriverDocStatus) => rows.filter((r) => r.status === s).length;
  return { total: rows.length, current: count("Current"), expiring: count("Expiring"), expired: count("Expired"), missing: count("Missing") };
}

/** "3 Current · 1 Expiring · 2 Missing", zero counts left out. */
export function driverDocsHeadline(s: DriverDocsSummary): string {
  const parts: string[] = [];
  if (s.current) parts.push(`${s.current} Current`);
  if (s.expiring) parts.push(`${s.expiring} Expiring`);
  if (s.expired) parts.push(`${s.expired} Expired`);
  if (s.missing) parts.push(`${s.missing} Missing`);
  return parts.join(" · ");
}

export const DRIVER_DOC_SECTION_TITLES: Record<DriverDocSection, string> = {
  attention: "Needs Attention",
  onFile: "On File",
  notOnFile: "Not On File",
};

/** Step through a row's files with wrap-around. -1 goes to the previous file in the list, 1 to the next. */
export function stepFileIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

export type DriverFilePreview = "image" | "pdf" | "none";

/** How a file can be previewed inline. Anything else gets the View and Download buttons only. */
export function driverFilePreview(file: Pick<VaultDocument, "mime_type" | "file_name" | "url">): DriverFilePreview {
  if (!file.url) return "none";
  const mime = (file.mime_type ?? "").toLowerCase();
  const name = (file.file_name ?? "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|heic|avif|svg)$/.test(name)) return "image";
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  return "none";
}

export function driverFileSize(n: number | null | undefined): string {
  if (!n) return "";
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}
