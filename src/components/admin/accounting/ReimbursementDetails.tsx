import { useCallback } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { LinkedVehicleCell } from "../VehicleCell";
import type { RenterReimbursement } from "@/lib/renter-reimbursements.functions";
import { formatDateUs } from "@/lib/fixed-costs";
import { money } from "./labels";
import { RenterAvatar } from "./RenterAvatar";
import { ReceiptViewer } from "./ReceiptViewer";
import { DetailRow, NavHeader, useArrowNav } from "./ExpenseDetailsModal";

/**
 * Reimbursement Details (row click, t871u): the same two-panel modal as
 * Expense Details. Read only here; the receipt is a private signed link.
 * Reimbursements stay in their own list and are never copied into the
 * expense ledger.
 */
export function ReimbursementDetails({ rows, index, onIndex, onClose }: { rows: RenterReimbursement[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const r = rows[index];
  const prev = useCallback(() => { if (index > 0) onIndex(index - 1); }, [index, onIndex]);
  const next = useCallback(() => { if (index < rows.length - 1) onIndex(index + 1); }, [index, rows.length, onIndex]);
  useArrowNav(true, prev, next);
  if (!r) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex h-[min(92vh,52rem)] w-[min(76rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden bg-white p-0" data-testid="reimbursement-details">
        <NavHeader title="Reimbursement Details" index={index} total={rows.length} noun="Reimbursements" onPrev={prev} onNext={next} />
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:overflow-hidden">
          <div className="min-h-[20rem] border-b border-[#EDEDF0] p-4 lg:border-b-0 lg:border-r">
            <ReceiptViewer
              files={r.receipt_url ? [{ url: r.receipt_url, name: r.receipt_name, mime: r.receipt_mime ?? null }] : []}
              empty={<p className="text-[14px] font-medium text-[#111114]" data-testid="no-receipt">No Receipt Attached</p>}
            />
          </div>
          <div className="min-h-0 overflow-y-auto p-5">
            <div className="mb-3 flex items-center gap-3">
              <RenterAvatar name={r.renter_name} size="md" />
              <div className="min-w-0">
                <div className="truncate font-semibold">{r.renter_name}</div>
                <div className="text-[13px] text-[#55555E]">{formatDateUs(r.paid_on)}</div>
              </div>
              <div className="ml-auto whitespace-nowrap text-[24px] font-semibold tabular-nums" data-testid="details-amount">{money(r.amount)}</div>
            </div>
            <dl>
              <DetailRow label="Vehicle">{r.vehicle_id ? <LinkedVehicleCell vehicleId={r.vehicle_id} size="sm" fallback={{ label: r.vehicle_label }} /> : r.vehicle_label ?? "-"}</DetailRow>
              <DetailRow label="Reason">{r.reason_label}</DetailRow>
              <DetailRow label="Method">{r.method_label}</DetailRow>
              <DetailRow label="Reference">{r.reference ?? "-"}</DetailRow>
              <DetailRow label="Notes">{r.notes ?? "-"}</DetailRow>
              <DetailRow label="Attachments">{r.receipt_url ? r.receipt_name ?? "Receipt" : "None"}</DetailRow>
            </dl>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
