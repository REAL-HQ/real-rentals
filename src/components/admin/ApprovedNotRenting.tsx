import { fmtDate } from "@/lib/date-format";
import { rowOpenProps, ROW_OPEN_CLASS } from "@/lib/row-click";
import { readContactStatus } from "@/lib/contact-status";
import type { ContactStatusState } from "@/lib/contact-status";
import type { ApprovedNotRentingRow } from "@/lib/booking-funnel";
import { AdminTableScroll } from "./AdminTableScroll";
import { ContactStatusCell } from "./ContactStatusCell";
import { EmptyState } from "./ui";
import { displayPersonName } from "@/lib/display-normalize";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";

/**
 * Approved applicants who are not on an active rental.
 *
 * Read-only except the Contact Status cell. Mark Contacted is that cell's
 * own save, not a second write and not a message.
 */
export function ApprovedNotRentingList({
  rows,
  populationEmpty,
  failed,
  loading,
  onOpen,
  onContactSaved,
}: {
  rows: ApprovedNotRentingRow[];
  /** The loaded population itself is empty, before search. */
  populationEmpty: boolean;
  failed: boolean;
  loading: boolean;
  onOpen: (id: string) => void;
  onContactSaved: (id: string, state: ContactStatusState) => void;
}) {
  const sorted = useTableSort(rows, {
    driver: { kind: "text", get: (r) => r.fullName },
    days: { kind: "number", get: (r) => r.daysSinceApproval, firstDir: "desc" },
    license: { kind: "status", get: (r) => (r.licenseLabel === "Unknown" ? null : r.licenseLabel) },
    insurance: { kind: "status", get: (r) => (r.insuranceLabel === "Unknown" ? null : r.insuranceLabel) },
    contact: { kind: "date", get: (r) => readContactStatus(r.contact).state.changedAt },
  });
  if (failed) {
    return (
      <EmptyState
        title="Could Not Load Approved Drivers"
        hint="Refresh and try again. An empty list is not shown in place of a failed read."
      />
    );
  }
  if (loading) {
    return <div className="px-1 py-10 text-[13px] text-[#9A9AA3]">Loading Approved Drivers…</div>;
  }
  if (populationEmpty) {
    return (
      <EmptyState
        title="No Approved Drivers Waiting For A Reservation"
        hint="Approved applicants appear here until their pickup is reserved."
      />
    );
  }
  if (rows.length === 0) {
    return <EmptyState title="No Drivers Match This Search" />;
  }

  return (
    <AdminTableScroll className="rounded-lg border border-border bg-white">
      <table className="w-full text-sm" data-approved-not-renting>
        <thead className="bg-[#FAFAFB] text-[11px] text-muted-foreground">
          <tr>
            <SortableColumnHeader label="Driver" className="text-left font-medium px-3 py-2.5 border-b border-border" {...sorted.header("driver")} />
            <SortableColumnHeader label="Days Since Approval" className="text-left font-medium px-3 py-2.5 border-b border-border" {...sorted.header("days")} />
            <SortableColumnHeader label="Driver License" className="text-left font-medium px-3 py-2.5 border-b border-border" {...sorted.header("license")} />
            <SortableColumnHeader label="Insurance" className="text-left font-medium px-3 py-2.5 border-b border-border" {...sorted.header("insurance")} />
            <SortableColumnHeader label="Last Contact" className="text-left font-medium px-3 py-2.5 border-b border-border" {...sorted.header("contact")} />
          </tr>
        </thead>
        <tbody>
          {sorted.rows.map((r) => {
            const changedAt = readContactStatus(r.contact).state.changedAt;
            return (
              <tr key={r.id} className={`border-b border-border last:border-0 ${ROW_OPEN_CLASS}`} {...rowOpenProps(() => onOpen(r.id))}>
                <td className="px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => onOpen(r.id)}
                    className="font-medium text-left hover:underline"
                  >
                    {displayPersonName(r.fullName)}
                  </button>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{r.daysSinceLabel}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <DocLabel label={r.licenseLabel} />
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <DocLabel label={r.insuranceLabel} />
                </td>
                <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                  <ContactStatusCell
                    applicationId={r.id}
                    row={r.contact}
                    showMarkContacted
                    onSaved={(st) => onContactSaved(r.id, st)}
                  />
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {changedAt ? fmtDate(changedAt) : "Not Set"}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </AdminTableScroll>
  );
}

function DocLabel({ label }: { label: string }) {
  const tone =
    label === "Unknown"
      ? "text-[#9A9AA3]"
      : label.includes("Overdue") || label === "Expires Today"
        ? "text-[#D70015]"
        : "text-foreground";
  return <span className={tone}>{label}</span>;
}
