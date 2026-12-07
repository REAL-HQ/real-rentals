import { AppSelect } from "@/components/ui/app-select";
import {
  DRIVER_DOC_EXPIRY_ENABLED,
  DRIVER_DOC_EXPIRY_SEPARATE_TNC,
  type DriverDocExpiryResult,
} from "@/lib/driver-doc-expiry-column";
import { DANGER_BADGE } from "@/lib/badge-tone";
import type { SortDir } from "@/lib/admin-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";

const LABELS: Record<string, string> = {
  expired: "Expired",
  expiring: "Expires In 30 Days",
  ok: "OK",
  unknown: "Unknown",
  pending: "…",
  failed: "—",
  unread: "Not In This Read",
};

const TONES: Record<string, { backgroundColor: string; color: string }> = {
  expiring: { backgroundColor: STATUS_TINT.yellow, color: STATUS_TEXT.yellow },
  ok: { backgroundColor: STATUS_TINT.green, color: STATUS_TEXT.green },
  unknown: { backgroundColor: "#F2F2F4", color: "#55555E" },
  pending: { backgroundColor: "#F2F2F4", color: "#55555E" },
  failed: { backgroundColor: "#F2F2F4", color: "#55555E" },
  unread: { backgroundColor: "#F2F2F4", color: "#55555E" },
};

export function documentStatusLabel(status: string, separateLabel?: string | null): string {
  if (DRIVER_DOC_EXPIRY_SEPARATE_TNC === true && separateLabel) return separateLabel;
  return LABELS[status] ?? LABELS.unknown;
}

export function DriverDocExpiryHeader({
  active = false,
  dir,
  onClick,
}: {
  active?: boolean;
  dir?: SortDir;
  onClick?: () => void;
} = {}) {
  if (DRIVER_DOC_EXPIRY_ENABLED !== true) return null;
  if (!onClick) return <th className="text-left font-medium px-3 py-2.5 border-b border-border">Documents</th>;
  return (
    <SortableColumnHeader
      label="Documents"
      active={active}
      dir={dir}
      onClick={onClick}
      className="text-left font-medium px-3 py-2.5 border-b border-border"
    />
  );
}

export function DriverDocExpiryCell({
  status,
  separateLabel = null,
}: {
  status: string;
  separateLabel?: string | null;
}) {
  if (DRIVER_DOC_EXPIRY_ENABLED !== true) return null;
  const label = documentStatusLabel(status, separateLabel);
  const tone = TONES[status] ?? TONES.unknown;
  return (
    <span
      data-documents-status={status}
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${status === "expired" ? DANGER_BADGE : ""}`}
      style={tone}
    >
      {label}
    </span>
  );
}

export function DriverDocExpiryFilter({
  canView,
  value,
  onChange,
  counts,
  tncTracked = false,
}: {
  canView: boolean;
  value: string;
  onChange: (value: string) => void;
  counts: { expired: number; expiring: number; ok: number; unknown: number };
  /** The OK filter stays hidden until a TNC date is actually tracked. */
  tncTracked?: boolean;
}) {
  if (DRIVER_DOC_EXPIRY_ENABLED !== true || canView !== true) return null;
  const showOk = !(DRIVER_DOC_EXPIRY_SEPARATE_TNC === true && tncTracked !== true);
  return (
    <AppSelect
      aria-label="Documents"
      data-documents-filter
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="shrink-0 rounded-md border border-border bg-white px-2 py-1.5 text-xs"
    >
      <option value="all">Documents: All</option>
      <option value="expired">Expired ({counts.expired})</option>
      <option value="expiring">Expires In 30 Days ({counts.expiring})</option>
      {showOk ? <option value="ok">OK ({counts.ok})</option> : null}
      <option value="unknown">Unknown ({counts.unknown})</option>
    </AppSelect>
  );
}

export function DriverDocExpiryNotice({
  canView,
  meta,
}: {
  canView: boolean;
  meta: Pick<DriverDocExpiryResult, "failed" | "truncated" | "cap"> | null;
}) {
  if (DRIVER_DOC_EXPIRY_ENABLED !== true || canView !== true) return null;
  return (
    <div className="mb-3 text-[12px] text-[#55555E]" data-documents-notice>
      <p>TNC Approval Date Not Tracked</p>
      {meta?.failed ? <p>Could Not Load Document Expiry</p> : null}
      {meta && !meta.failed && meta.truncated ? (
        <p>Showing The First {meta.cap} Drivers. The Rest Were Not Read.</p>
      ) : null}
    </div>
  );
}
