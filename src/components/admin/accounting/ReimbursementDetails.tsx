import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChevronLeft, ChevronRight, Paperclip } from "lucide-react";
import { LinkedVehicleCell } from "../VehicleCell";
import type { RenterReimbursement } from "@/lib/renter-reimbursements.functions";
import { formatDateUs } from "@/lib/fixed-costs";
import { money } from "./labels";
import { RenterAvatar } from "./RenterAvatar";

/** Reimbursement details (row click). Read only; the receipt opens through its signed link. */
export function ReimbursementDetails({ rows, index, onIndex, onClose }: { rows: RenterReimbursement[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const r = rows[index];
  if (!r) return null;
  const line = (label: string, value: React.ReactNode) => (
    <div className="flex items-start justify-between gap-4 border-b border-[#EDEDF0] py-2.5 text-sm last:border-0">
      <span className="text-[#55555E]">{label}</span>
      <span className="text-right font-medium text-[#111114]">{value}</span>
    </div>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="w-[min(36rem,calc(100vw-2rem))] max-w-none bg-white" data-testid="reimbursement-details">
        <DialogHeader className="flex-row items-center justify-between gap-2 space-y-0 pr-8">
          <DialogTitle>Reimbursement</DialogTitle>
          <div className="flex items-center gap-1 text-[12px] text-[#55555E]">
            <button type="button" aria-label="Previous" disabled={index <= 0} onClick={() => onIndex(index - 1)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#EDEDF0] disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <span className="px-1 tabular-nums">{index + 1} Of {rows.length}</span>
            <button type="button" aria-label="Next" disabled={index >= rows.length - 1} onClick={() => onIndex(index + 1)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#EDEDF0] disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </DialogHeader>
        <div className="flex items-center gap-3">
          <RenterAvatar name={r.renter_name} size="md" />
          <div>
            <div className="font-semibold">{r.renter_name}</div>
            <div className="text-[13px] text-[#55555E]">{formatDateUs(r.paid_on)}</div>
          </div>
          <div className="ml-auto text-[22px] font-semibold tabular-nums">{money(r.amount)}</div>
        </div>
        <div>
          {line("Vehicle", r.vehicle_id ? <LinkedVehicleCell vehicleId={r.vehicle_id} size="sm" fallback={{ label: r.vehicle_label }} /> : r.vehicle_label ?? "-")}
          {line("Reason", r.reason_label)}
          {line("Method", r.method_label)}
          {line("Reference", r.reference ?? "-")}
          {line("Notes", r.notes ?? "-")}
          {line("Attachments", r.receipt_url ? <a href={r.receipt_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#D03020]"><Paperclip className="h-3.5 w-3.5" /> {r.receipt_name ?? "Receipt"}</a> : "None")}
        </div>
      </DialogContent>
    </Dialog>
  );
}
