import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ExpenseForm, type ExpenseVehicleOption } from "../ExpensesPanel";
import { BulkReceiptUpload } from "../BulkReceiptUpload";
import { SegmentPills } from "./AccountingToolbar";

/**
 * Add Expense (t870u): one modal instead of the old always-on upload zone.
 * Details is the existing expense form; Receipts is the existing bulk receipt
 * upload with its VIN, plate and car number matching. Opened from the global
 * Add menu (t874u), never from a page button.
 */
export function AddExpenseModal({ vehicles, onClose }: { vehicles: ExpenseVehicleOption[]; onClose: () => void }) {
  const [mode, setMode] = useState<"details" | "receipts">("details");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] w-[min(40rem,calc(100vw-2rem))] max-w-none overflow-y-auto bg-white" data-testid="add-expense-modal">
        <DialogHeader>
          <DialogTitle>Add Expense</DialogTitle>
        </DialogHeader>
        <SegmentPills label="Add Expense" items={[{ id: "details", label: "Details" }, { id: "receipts", label: "Receipts" }] as const} value={mode} onChange={setMode} />
        {mode === "details" ? (
          <ExpenseForm embedded vehicles={vehicles} onClose={onClose} onSaved={onClose} />
        ) : (
          <BulkReceiptUpload vehicles={vehicles as never} />
        )}
      </DialogContent>
    </Dialog>
  );
}
