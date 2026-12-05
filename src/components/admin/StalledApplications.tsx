import { ContactStatusCell } from "@/components/admin/ContactStatusCell";
import { useNavigate } from "@tanstack/react-router";
import { rowNav } from "@/lib/row-click";
import { displayPersonName } from "@/lib/display-normalize";
import { fmtDate } from "@/lib/date-format";
import { contactStatusLabel, readContactStatus, type ContactStatusState } from "@/lib/contact-status";
import type { StalledApplicationRow } from "@/lib/stalled-applications.functions";
import { STALLED_GAP_LABEL } from "@/lib/stalled-applications";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";

function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const local = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (local.length === 10) return `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`;
  return phone;
}

function telHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  return `tel:${digits}`;
}

function dayLabel(days: number): string {
  return `${days} ${days === 1 ? "Day" : "Days"}`;
}

/**
 * Owners and Managers: New and Reviewing applications with no activity for
 * three Eastern days. Mark Contacted is the existing Contact Status write.
 * This list does not email or text.
 */
export function StalledApplications({
  rows,
  loading,
  failed = false,
  truncated = false,
  relatedTruncated = false,
  onContactSaved,
}: {
  rows: StalledApplicationRow[];
  loading: boolean;
  failed?: boolean;
  truncated?: boolean;
  relatedTruncated?: boolean;
  onContactSaved: (applicationId: string, state: ContactStatusState) => void;
}) {
  const navigate = useNavigate();
  const sorted = useTableSort(rows, {
    driver: { kind: "text", get: (row) => row.name },
    phone: { kind: "text", get: (row) => row.phone },
    missing: { kind: "text", get: (row) => row.gaps.map((gap) => STALLED_GAP_LABEL[gap]).join(", ") },
    days: { kind: "number", get: (row) => row.daysStalled, firstDir: "desc" },
    contact: { kind: "date", get: (row) => row.lastContactOn },
    status: { kind: "status", get: (row) => contactStatusLabel(readContactStatus(row.contact ?? {}).state.status) },
  });
  return (
    <div>
      <h2 className="mb-2 text-sm font-medium text-[#111114]">Stalled Applications</h2>
      {truncated ? <p className="mb-2 text-[13px] text-[#9A9AA3]">Checked The First 500 Applications</p> : null}
      {relatedTruncated ? (
        <p className="mb-2 text-[13px] text-[#9A9AA3]">Some Related Records Were Capped</p>
      ) : null}
      {failed ? (
        <p className="px-1 py-8 text-[13px] text-[#9A9AA3]">Could Not Load Stalled Applications</p>
      ) : loading ? (
        <p className="px-1 py-8 text-[13px] text-[#9A9AA3]">Loading Stalled Applications…</p>
      ) : rows.length === 0 ? (
        <p className="px-1 py-8 text-[13px] text-[#9A9AA3]">
          No Stalled Applications. New and Reviewing applications appear here after three quiet Eastern days.
        </p>
      ) : (
        <div className="rounded-lg border border-border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-[#FAFAFB] text-left text-[11px] text-muted-foreground">
              <tr>
                <SortableColumnHeader label="Driver" className="px-3 py-2.5 font-medium" {...sorted.header("driver")} />
                <SortableColumnHeader label="Phone" className="px-3 py-2.5 font-medium" {...sorted.header("phone")} />
                <SortableColumnHeader label="Missing" className="px-3 py-2.5 font-medium" {...sorted.header("missing")} />
                <SortableColumnHeader label="Days Stalled" className="px-3 py-2.5 font-medium" {...sorted.header("days")} />
                <SortableColumnHeader label="Last Contact" className="px-3 py-2.5 font-medium" {...sorted.header("contact")} />
                <SortableColumnHeader label="Contact Status" className="px-3 py-2.5 font-medium" {...sorted.header("status")} />
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row) => (
                <tr key={row.id} data-stalled-application={row.id} {...rowNav(navigate, { tab: "drivers", id: row.id }, "border-t border-border")}>
                  <td className="px-3 py-2.5 font-medium">{displayPersonName(row.name)}</td>
                  <td className="px-3 py-2.5">
                    {row.phone ? (
                      <a href={telHref(row.phone)} className="text-[#111114] underline" data-stalled-call>
                        {formatPhone(row.phone)}
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.gaps.length ? row.gaps.map((gap) => STALLED_GAP_LABEL[gap]).join(", ") : "—"}
                  </td>
                  <td className="px-3 py-2.5" title={row.lastActivityAt}>
                    {dayLabel(row.daysStalled)}
                  </td>
                  <td className="px-3 py-2.5">{row.lastContactOn ? fmtDate(row.lastContactOn) : "—"}</td>
                  <td className="px-3 py-2.5">
                    <ContactStatusCell
                      applicationId={row.id}
                      row={row.contact ?? {}}
                      showMarkContacted
                      onSaved={(state) => onContactSaved(row.id, state)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
