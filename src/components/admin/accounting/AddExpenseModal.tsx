import { etToday } from "@/lib/money-rules";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, FileText, Loader2, Plus, Trash2 } from "lucide-react";
import { FileUploader } from "@/components/FileUploader";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { createExpense } from "@/lib/expenses.functions";
import { findExpenseDuplicates } from "@/lib/accounting-expenses.functions";
import { EXPENSE_RECEIPT_BUCKET, expenseReceiptPath, notifyExpensesChanged } from "@/lib/expenses-changed-event";
import { formatDateUs } from "@/lib/fixed-costs";
import {
  INTAKE_ACCEPT,
  INTAKE_MAX_BYTES,
  INTAKE_MAX_FILES,
  draftErrors,
  draftPosition,
  emptyDraftFields,
  intakeFileError,
  isDuplicateFile,
  sha256Hex,
  suggestFromText,
  type DuplicateCandidate,
  type ExpenseDraft,
  type ExpenseDraftFields,
} from "@/lib/expense-intake";
import { etYmd } from "@/lib/owner-pnl";
import type { ExpenseVehicleOption } from "../ExpensesPanel";
import { BulkReceiptUpload } from "../BulkReceiptUpload";
import { ExpenseFields } from "./ExpenseFields";
import { ReceiptViewer } from "./ReceiptViewer";
import { money } from "./labels";
import { STATUS_TEXT } from "@/lib/status-colors";
import { hideInsuranceNames } from "@/lib/insurance-labels";

let seq = 0;
const newKey = () => `d${Date.now().toString(36)}${(seq++).toString(36)}`;

async function readText(file: File): Promise<string> {
  if (!(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name))) return "";
  try {
    const { extractPdf } = await import("@/lib/agreement-extract");
    const ex = await extractPdf(new Uint8Array(await file.arrayBuffer()));
    return ex.pages.slice(0, 5).map((p) => p.lines.join("\n")).join("\n");
  } catch {
    return ""; // scanned or unreadable: the filename still matches
  }
}

/** Drag and drop, Browse or camera, through the shared FileUploader. Several files at once. */
function DropZone({ onFiles, compact = false }: { onFiles: (files: File[]) => void | Promise<void>; compact?: boolean }) {
  return (
    <div data-testid="expense-dropzone">
      <FileUploader
        variant={compact ? "inline" : "zone"}
        multiple
        camera
        accept={INTAKE_ACCEPT}
        maxBytes={INTAKE_MAX_BYTES}
        maxFiles={INTAKE_MAX_FILES}
        title="Drop Receipts Here"
        hint="Photos Or PDFs, Up To 10 MB Each. Each File Becomes Its Own Expense."
        label={compact ? "Add Files" : "Browse Files"}
        onFiles={onFiles}
      />
    </div>
  );
}

/**
 * Add Expense (t871u). Opened from the global Add menu. Each receipt is
 * reviewed and saved on its own (one receipt per expense row); values read
 * from a receipt are suggestions until staff press Save. A receipt is
 * optional. A file is uploaded to the private receipts bucket only on Save,
 * and removed again if the save fails, so closing leaves nothing behind.
 */
export function AddExpenseModal({ vehicles, vendors, onClose }: { vehicles: ExpenseVehicleOption[]; vendors: { id: string; name: string }[]; onClose: () => void }) {
  const save = useServerFn(createExpense);
  const findDupes = useServerFn(findExpenseDuplicates);
  const today = useMemo(() => etYmd(new Date()) ?? etToday(), []);
  const [drafts, setDrafts] = useState<ExpenseDraft[]>([]);
  // The existing bulk filer (documents only, VIN / plate / car number matching) stays reachable here.
  const [bulk, setBulk] = useState(false);
  const [active, setActive] = useState(0);
  const [errors, setErrors] = useState<Partial<Record<keyof ExpenseDraftFields, string>>>({});
  const [dupes, setDupes] = useState<{ key: string; rows: DuplicateCandidate[] } | null>(null);
  const files = useRef(new Map<string, File>());
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  useEffect(() => () => {
    for (const d of draftsRef.current) if (d.previewUrl) URL.revokeObjectURL(d.previewUrl);
  }, []);

  const patchDraft = useCallback((key: string, patch: Partial<ExpenseDraft>) => setDrafts((xs) => xs.map((d) => (d.key === key ? { ...d, ...patch } : d))), []);
  const current = drafts[active] ?? null;
  const open = drafts.filter((d) => d.state !== "saved");

  const addFiles = useCallback(async (list: File[]) => {
    const room = INTAKE_MAX_FILES - draftsRef.current.length;
    if (list.length > room) toast.error(`Up To ${INTAKE_MAX_FILES} Files At Once`);
    const startAt = draftsRef.current.length;
    let added = 0;
    for (const file of list.slice(0, Math.max(0, room))) {
      const err = intakeFileError(file);
      if (err) { toast.error(`${file.name}: ${err}`); continue; }
      const sha = await sha256Hex(await file.arrayBuffer());
      if (isDuplicateFile(draftsRef.current, sha)) { toast.error(`${file.name}: Already Added`); continue; }
      const key = newKey();
      files.current.set(key, file);
      const draft: ExpenseDraft = { key, fileName: file.name, mime: file.type || null, size: file.size, sha256: sha, path: null, previewUrl: URL.createObjectURL(file), state: "reading", suggestion: null, fields: emptyDraftFields(today) };
      draftsRef.current = [...draftsRef.current, draft];
      setDrafts(draftsRef.current);
      added += 1;
      void readText(file).then((text) => patchDraft(key, { state: "ready", suggestion: suggestFromText(file.name, text, vehicles) }));
    }
    if (added) setActive(startAt);
  }, [patchDraft, today, vehicles]);

  const addBlank = () => {
    const draft: ExpenseDraft = { key: newKey(), fileName: null, mime: null, size: null, sha256: null, path: null, previewUrl: null, state: "ready", suggestion: null, fields: emptyDraftFields(today) };
    setDrafts((xs) => [...xs, draft]);
    setActive(drafts.length);
  };

  const removeDraft = (key: string) => {
    const d = drafts.find((x) => x.key === key);
    if (d?.previewUrl) URL.revokeObjectURL(d.previewUrl);
    files.current.delete(key);
    const next = drafts.filter((x) => x.key !== key);
    setDrafts(next);
    setActive((i) => Math.min(i, Math.max(0, next.length - 1)));
    setErrors({});
    setDupes(null);
  };

  const goTo = (i: number) => { setActive(i); setErrors({}); setDupes(null); };

  async function saveCurrent() {
    if (!current || current.state === "saving" || current.state === "saved") return;
    const f = current.fields;
    const errs = draftErrors(f);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const amount = Number(f.amount);
    // Possible duplicate: same car, same amount, within 3 days. Second press saves anyway.
    if (dupes?.key !== current.key) {
      try {
        const rows = await findDupes({ data: { vehicleId: f.vehicleId, amount, incurredOn: f.incurredOn } });
        if (rows.length) { setDupes({ key: current.key, rows }); return; }
      } catch {
        /* the check is a help, not a gate */
      }
    }
    patchDraft(current.key, { state: "saving" });
    let path: string | null = null;
    try {
      const file = files.current.get(current.key) ?? null;
      if (file) {
        path = expenseReceiptPath(f.vehicleId, file.name);
        const up = await supabase.storage.from(EXPENSE_RECEIPT_BUCKET).upload(path, file, { contentType: file.type || undefined });
        if (up.error) throw new Error("Receipt Upload Failed");
      }
      const res = await save({
        data: {
          vehicleId: f.vehicleId,
          vendorId: f.vendorId || null,
          category: f.category as never,
          description: f.description.trim(),
          amount,
          incurredOn: f.incurredOn,
          paymentMethod: f.paymentMethod || null,
          reference: f.reference.trim() || null,
          notes: f.notes.trim() || null,
          receiptPath: path,
          receiptName: file ? file.name.slice(0, 200) : null,
          receiptMime: file ? file.type || null : null,
        },
      });
      if (!res.ok) throw new Error(res.error);
      patchDraft(current.key, { state: "saved", path });
      setDupes(null);
      notifyExpensesChanged();
      const remaining = drafts.filter((d) => d.key !== current.key && d.state !== "saved");
      if (!remaining.length) {
        toast.success(drafts.length > 1 ? `${drafts.length} Expenses Saved` : "Expense Saved");
        onClose();
        return;
      }
      toast.success("Expense Saved");
      goTo(drafts.findIndex((d) => d.key === remaining[0]!.key));
    } catch (e) {
      if (path) void supabase.storage.from(EXPENSE_RECEIPT_BUCKET).remove([path]);
      patchDraft(current.key, { state: "ready" });
      toast.error(e instanceof Error && e.message !== "Forbidden" ? e.message : "Expenses Are Manager Only");
    }
  }

  const viewerFiles = drafts.map((d) => ({ url: d.previewUrl, name: d.fileName, mime: d.mime }));
  const started = drafts.length > 0;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={`flex max-h-[92vh] max-w-none flex-col gap-0 overflow-hidden bg-white p-0 ${started ? "h-[min(92vh,52rem)] w-[min(76rem,calc(100vw-2rem))]" : "w-[min(40rem,calc(100vw-2rem))]"}`} data-testid="add-expense-modal">
        <div className="flex items-center gap-3 border-b border-[#EDEDF0] px-5 py-3 pr-12">
          <DialogTitle className="text-[17px] font-semibold">Add Expense</DialogTitle>
          <DialogDescription className="sr-only">Review each receipt and save it as an expense.</DialogDescription>
          {started && current ? <span className="text-[12px] tabular-nums text-[#55555E]" data-testid="draft-position">{draftPosition(active, drafts.length)}</span> : null}
        </div>

        {bulk ? (
          <div className="space-y-3 overflow-y-auto p-5" data-testid="bulk-file-receipts">
            <p className="text-[12px] text-[#55555E]">Files Receipts On Each Car&apos;s Documents. No Expense Is Created.</p>
            <BulkReceiptUpload vehicles={vehicles as never} />
            <button type="button" onClick={() => setBulk(false)} className="h-10 w-full rounded-lg border border-[#EDEDF0] bg-white text-[13px] font-medium text-[#111114]">Back</button>
          </div>
        ) : !started ? (
          <div className="space-y-3 p-5">
            <DropZone onFiles={addFiles} />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button type="button" onClick={addBlank} className="h-10 w-full rounded-lg border border-[#EDEDF0] bg-white text-[13px] font-medium text-[#111114]" data-testid="expense-no-receipt">
                Continue Without Receipt
              </button>
              <button type="button" onClick={() => setBulk(true)} className="h-10 w-full rounded-lg border border-[#EDEDF0] bg-white text-[13px] font-medium text-[#111114]" data-testid="expense-bulk-file">
                File Receipts Only
              </button>
            </div>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="flex min-h-[18rem] flex-col gap-2 border-b border-[#EDEDF0] p-4 lg:border-b-0 lg:border-r">
              {drafts.length > 1 ? (
                <div className="flex gap-1.5 overflow-x-auto pb-1" data-testid="draft-strip">
                  {drafts.map((d, i) => (
                    <button key={d.key} type="button" onClick={() => goTo(i)} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${i === active ? "border-[#111114] bg-[#111114] text-white" : "border-[#EDEDF0] bg-white text-[#111114]"}`} data-testid="draft-chip">
                      {d.state === "saved" ? <CheckCircle2 className="h-3.5 w-3.5" style={{ color: STATUS_TEXT.green }} /> : d.state === "reading" || d.state === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                      <span className="max-w-[9rem] truncate">{d.fileName ?? "No Receipt"}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="min-h-0 flex-1">
                <ReceiptViewer
                  files={viewerFiles}
                  index={active}
                  onIndex={goTo}
                  empty={<div className="text-center"><p className="text-[14px] font-medium text-[#111114]">No Receipt Attached</p><p className="mt-1 text-[12px] text-[#55555E]">Add One Later From Expense Details.</p></div>}
                />
              </div>
              {open.length < INTAKE_MAX_FILES ? <DropZone onFiles={addFiles} compact /> : null}
            </div>
            <div className="flex min-h-0 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {current?.state === "saved" ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-center" data-testid="draft-saved">
                    <CheckCircle2 className="h-8 w-8" style={{ color: STATUS_TEXT.green }} />
                    <p className="text-[14px] font-medium">Saved</p>
                  </div>
                ) : current ? (
                  <>
                    {dupes?.key === current.key ? (
                      <div className="mb-3 rounded-lg border border-[#F5C2BD] bg-[#FFF5F4] p-3 text-[12px] text-[#111114]" data-testid="expense-duplicate">
                        <p className="font-medium text-[#D03020]">Possible Duplicate</p>
                        {dupes.rows.map((r) => <p key={r.id} className="mt-1">{formatDateUs(r.incurred_on)} · {money(r.amount)} · {hideInsuranceNames(r.description)}</p>)}
                        <p className="mt-1 text-[#55555E]">Press Save Again To Save Anyway.</p>
                      </div>
                    ) : null}
                    <ExpenseFields
                      fields={current.fields}
                      onChange={(patch) => { patchDraft(current.key, { fields: { ...current.fields, ...patch } }); setDupes(null); }}
                      vehicles={vehicles}
                      vendors={vendors}
                      errors={errors}
                      suggestion={current.suggestion}
                    />
                  </>
                ) : null}
              </div>
              <div className="flex items-center gap-2 border-t border-[#EDEDF0] px-4 py-3">
                {current && current.state !== "saved" ? (
                  <button type="button" onClick={() => removeDraft(current.key)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#EDEDF0] px-3 text-[13px] text-[#55555E]" data-testid="draft-remove">
                    <Trash2 className="h-4 w-4" /> Remove
                  </button>
                ) : null}
                <button type="button" onClick={addBlank} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#EDEDF0] px-3 text-[13px] text-[#111114]" data-testid="draft-add-blank">
                  <Plus className="h-4 w-4" /> No Receipt
                </button>
                <span className="flex-1" />
                <button type="button" onClick={onClose} className="h-10 rounded-lg border border-[#EDEDF0] px-4 text-[13px] font-medium text-[#111114]">Cancel</button>
                <button type="button" onClick={() => void saveCurrent()} disabled={!current || current.state === "saving" || current.state === "saved" || current.state === "reading"} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#D03020] px-5 text-[13px] font-medium text-white disabled:opacity-50" data-testid="draft-save">
                  {current?.state === "saving" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
                </button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
