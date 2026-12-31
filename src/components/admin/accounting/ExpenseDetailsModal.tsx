import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Loader2, Pencil } from "lucide-react";
import { FileUploader } from "@/components/FileUploader";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { updateExpense } from "@/lib/expenses.functions";
import { listExpensePage, type ExpensePageRow } from "@/lib/accounting-expenses.functions";
import { EXPENSE_RECEIPT_BUCKET, expenseReceiptPath, notifyExpensesChanged } from "@/lib/expenses-changed-event";
import { INTAKE_ACCEPT, INTAKE_MAX_BYTES, draftErrors, intakeFileError, type ExpenseDraftFields } from "@/lib/expense-intake";
import { formatDateUs } from "@/lib/fixed-costs";
import { LinkedVehicleCell } from "@/components/admin/VehicleCell";
import type { ExpenseVehicleOption } from "../ExpensesPanel";
import { ExpenseFields, EXPENSE_METHOD_OPTIONS } from "./ExpenseFields";
import { ReceiptViewer, keyBelongsToControl } from "./ReceiptViewer";
import { expenseCategoryLabel, methodLabel, money } from "./labels";
import { ledgerRequest, type LedgerParams } from "./ExpenseLedger";
import { expenseDescriptionDisplay, expenseInsuranceText, expenseVendorDisplay } from "@/lib/insurance-labels";

export function fieldsFromRow(r: ExpensePageRow): ExpenseDraftFields {
  return {
    vehicleId: r.vehicle_id,
    category: r.category,
    vendorId: r.vendor_id ?? "",
    incurredOn: r.incurred_on,
    amount: String(r.amount),
    paymentMethod: r.payment_method ?? "",
    reference: r.reference ?? "",
    description: r.description ?? "",
    notes: r.notes ?? "",
  };
}

/** "3 Of 41 Expenses". */
export function positionLabel(index: number, total: number, noun = "Expenses"): string {
  return `${(index + 1).toLocaleString("en-US")} Of ${total.toLocaleString("en-US")} ${noun}`;
}

/** Arrow keys move Previous / Next, except inside a field or the viewer's controls. */
export function useArrowNav(enabled: boolean, onPrev: () => void, onNext: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (keyBelongsToControl(e.target)) return;
      e.preventDefault();
      if (e.key === "ArrowLeft") onPrev();
      else onNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, onPrev, onNext]);
}

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 border-b border-[#F1F1F3] py-2.5 text-[13px] last:border-b-0">
      <dt className="text-[#55555E]">{label}</dt>
      <dd className="min-w-0 break-words text-[#111114]">{children}</dd>
    </div>
  );
}

export function NavHeader({ title, index, total, noun, onPrev, onNext, loading }: { title: string; index: number; total: number; noun: string; onPrev: () => void; onNext: () => void; loading?: boolean }) {
  const btn = "inline-flex h-8 items-center gap-1 rounded-lg border border-[#EDEDF0] bg-white px-2.5 text-[12px] font-medium text-[#111114] disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[#EDEDF0] px-5 py-3 pr-12">
      <DialogTitle className="text-[17px] font-semibold">{title}</DialogTitle>
      <DialogDescription className="sr-only">{title}, with the receipt beside the details.</DialogDescription>
      {loading ? <Loader2 className="h-4 w-4 animate-spin text-[#55555E]" /> : null}
      <span className="flex-1" />
      <button type="button" className={btn} onClick={onPrev} disabled={index <= 0} aria-label="Previous" data-testid="details-prev"><ChevronLeft className="h-4 w-4" /> Previous</button>
      <span className="text-[12px] tabular-nums text-[#55555E]" data-testid="details-position">{positionLabel(index, total, noun)}</span>
      <button type="button" className={btn} onClick={onNext} disabled={index >= total - 1} aria-label="Next" data-testid="details-next">Next <ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}

/**
 * Expense Details (t871u): receipt on the left, details on the right, Edit in
 * place. Previous / Next walk the whole filtered ledger, across server pages,
 * by asking the server for one row at a time by its position. Closing leaves
 * the ledger's filters, sort, page and scroll where they were.
 */
export function ExpenseDetailsModal({
  params,
  index: startIndex,
  total: startTotal,
  row: startRow,
  vehicles,
  vendors,
  startEditing = false,
  onClose,
}: {
  startEditing?: boolean;
  params: LedgerParams;
  index: number;
  total: number;
  row: ExpensePageRow;
  vehicles: ExpenseVehicleOption[];
  vendors: { id: string; name: string }[];
  onClose: () => void;
}) {
  const read = useServerFn(listExpensePage);
  const update = useServerFn(updateExpense);
  const [index, setIndex] = useState(startIndex);
  const [total, setTotal] = useState(startTotal);
  const [row, setRow] = useState<ExpensePageRow>(startRow);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(startEditing && startRow.editable !== false);
  const [fields, setFields] = useState<ExpenseDraftFields>(() => fieldsFromRow(startRow));
  const [errors, setErrors] = useState<Partial<Record<keyof ExpenseDraftFields, string>>>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const reqId = useRef(0);

  const load = useCallback(async (at: number) => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const page = await read({ data: ledgerRequest(params, { index: at }) });
      if (id !== reqId.current) return;
      setTotal(page.total);
      const next = page.rows[0];
      if (next) {
        setRow(next);
        setFields(fieldsFromRow(next));
        setIndex(at);
        if (next.editable === false) setEditing(false);
      }
    } catch {
      if (id === reqId.current) toast.error("That Expense Could Not Be Loaded");
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [params, read]);

  const prev = useCallback(() => { if (!editing && index > 0) void load(index - 1); }, [editing, index, load]);
  const next = useCallback(() => { if (!editing && index < total - 1) void load(index + 1); }, [editing, index, total, load]);
  useArrowNav(!editing, prev, next);

  async function saveEdit() {
    const errs = draftErrors(fields);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const res = await update({
        data: {
          id: row.id,
          category: fields.category as never,
          vendorId: fields.vendorId || null,
          description: fields.description.trim(),
          amount: Number(fields.amount),
          incurredOn: fields.incurredOn,
          paymentMethod: fields.paymentMethod || null,
          reference: fields.reference.trim() || null,
          notes: fields.notes.trim() || null,
        },
      });
      if (!res.ok) throw new Error(res.error);
      toast.success("Expense Updated");
      notifyExpensesChanged(row.id);
      setEditing(false);
      await load(index);
    } catch (e) {
      toast.error(e instanceof Error && e.message !== "Forbidden" ? e.message : "Expenses Are Manager Only");
    } finally {
      setSaving(false);
    }
  }

  async function addReceipt(file: File) {
    const err = intakeFileError(file);
    if (err) return toast.error(err);
    setUploading(true);
    const path = expenseReceiptPath(row.vehicle_id, file.name);
    try {
      const up = await supabase.storage.from(EXPENSE_RECEIPT_BUCKET).upload(path, file, { contentType: file.type || undefined });
      if (up.error) throw new Error("Receipt Upload Failed");
      const res = await update({ data: { id: row.id, receiptPath: path, receiptName: file.name.slice(0, 200), receiptMime: file.type || null } });
      if (!res.ok) throw new Error(res.error);
      toast.success("Receipt Added");
      notifyExpensesChanged(row.id);
      await load(index);
    } catch (e) {
      void supabase.storage.from(EXPENSE_RECEIPT_BUCKET).remove([path]);
      toast.error(e instanceof Error ? e.message : "Receipt Upload Failed");
    } finally {
      setUploading(false);
    }
  }

  const vendorName = row.vendor_name ?? vendors.find((v) => v.id === row.vendor_id)?.name ?? null;
  const btn = "inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-[13px] font-medium";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex h-[min(92vh,52rem)] w-[min(76rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden bg-white p-0" data-testid="expense-details">
        <NavHeader title={editing ? "Edit Expense" : "Expense Details"} index={index} total={total} noun="Expenses" onPrev={prev} onNext={next} loading={loading} />
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:overflow-hidden">
          <div className="min-h-[20rem] border-b border-[#EDEDF0] p-4 lg:border-b-0 lg:border-r">
            <ReceiptViewer
              files={row.receipt_url ? [{ url: row.receipt_url, name: row.receipt_name, mime: row.receipt_mime ?? null }] : []}
              empty={
                <div className="text-center" data-testid="no-receipt">
                  <p className="text-[14px] font-medium text-[#111114]">No Receipt Attached</p>
                  {row.editable !== false ? (
                    <div className="mt-3" data-testid="add-receipt">
                      <FileUploader variant="inline" camera accept={INTAKE_ACCEPT} maxBytes={INTAKE_MAX_BYTES} label="Add Receipt" busy={uploading} onFiles={(list) => (list[0] ? addReceipt(list[0]) : undefined)} />
                    </div>
                  ) : null}
                </div>
              }
            />
          </div>
          <div className="flex min-h-0 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {editing ? (
                <ExpenseFields fields={fields} onChange={(p) => setFields((f) => ({ ...f, ...p }))} vehicles={vehicles} vendors={vendors} errors={errors} lockVehicle />
              ) : (
                <>
                  <div className="mb-3">
                    <p className="whitespace-nowrap text-[24px] font-semibold tabular-nums text-[#111114]" data-testid="details-amount">{money(row.amount)}</p>
                    <p className="text-[13px] text-[#55555E]">{expenseDescriptionDisplay(row)}</p>
                  </div>
                  <dl>
                    <DetailRow label="Vehicle"><LinkedVehicleCell vehicleId={row.vehicle_id} size="sm" fallback={{ label: row.vehicle_label ?? null, plate: row.vehicle_plate, vin: row.vehicle_vin }} /></DetailRow>
                    <DetailRow label="Date">{formatDateUs(row.incurred_on)}</DetailRow>
                    <DetailRow label="Category">{expenseCategoryLabel(row.category)}</DetailRow>
                    <DetailRow label="Source">{row.source_label || "Manual"}</DetailRow>
                    {row.status_note ? <DetailRow label="Status">{expenseInsuranceText(row, row.status_note)}</DetailRow> : null}
                    <DetailRow label="Vendor">{expenseVendorDisplay(row, vendorName) ?? "-"}</DetailRow>
                    <DetailRow label="Method">{EXPENSE_METHOD_OPTIONS.find((m) => m.value === row.payment_method)?.label ?? methodLabel(row.payment_method)}</DetailRow>
                    <DetailRow label="Reference">{expenseInsuranceText(row, row.reference) || "-"}</DetailRow>
                    <DetailRow label="Notes">{expenseInsuranceText(row, row.notes) || "-"}</DetailRow>
                    <DetailRow label="Receipt">{expenseInsuranceText(row, row.receipt_name) ?? "None"}</DetailRow>
                  </dl>
                </>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[#EDEDF0] px-4 py-3">
              {editing ? (
                <>
                  <button type="button" onClick={() => { setEditing(false); setFields(fieldsFromRow(row)); setErrors({}); }} className={`${btn} border border-[#EDEDF0] text-[#111114]`}>Cancel</button>
                  <button type="button" onClick={() => void saveEdit()} disabled={saving} className={`${btn} bg-[#D03020] text-white disabled:opacity-60`} data-testid="details-save">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save</button>
                </>
              ) : row.editable !== false ? (
                <button type="button" onClick={() => setEditing(true)} className={`${btn} border border-[#EDEDF0] text-[#111114]`} data-testid="details-edit"><Pencil className="h-4 w-4" /> Edit Expense</button>
              ) : row.href ? (
                <a href={row.href} className={`${btn} border border-[#EDEDF0] text-[#111114]`} data-testid="details-source-link">Tolls And Tickets</a>
              ) : row.stripe_id ? (
                <span data-testid="details-stripe-id" title={row.stripe_id} className="font-mono text-[12px] text-[#55555E]">{row.reference}</span>
              ) : null}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
