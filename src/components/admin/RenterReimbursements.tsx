import { vehicleSortText } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { VehicleOrLabel } from "./VehicleCell";
import { RenterCell } from "./accounting/RenterAvatar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppSelect } from "@/components/ui/app-select";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Paperclip, Plus, Trash2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FileUploader } from "@/components/FileUploader";
import { AdminTableScroll } from "./AdminTableScroll";
import { EmptyState, MicroLabel } from "./ui";
import { fmtDate } from "@/lib/date-format";
import {
  REIMBURSEMENT_METHODS,
  REIMBURSEMENT_REASONS,
  parseReimbursementAmount,
  reimbursementProblem,
  todayEasternISO,
} from "@/lib/renter-reimbursements";
import {
  createRenterReimbursement,
  deleteRenterReimbursement,
  listReimbursementRenters,
  listRenterReimbursements,
  type ReimbursementRenterChoice,
  type RenterReimbursement,
} from "@/lib/renter-reimbursements.functions";
import { DatePickerInput } from "@/components/ui/date-picker-input";

// Expenses → Renter Reimbursements. Money paid back to a renter. These rows
// are a company expense, included in Expenses and Net. Manager-only.

function money2(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const input = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm max-lg:min-w-0";

export type ReimbursementFilters = { vehicleId?: string; renterId?: string; method?: string; q?: string };

/**
 * Accounting > Expenses > Reimbursements (t870u/t871u). Money paid back to a
 * renter. The amount is included in Expenses and Net. This list is the
 * record. Add Reimbursement lives in the global Add menu (t874u), so this list
 * has no header or button of its own. Rows open the details modal.
 */
const EMPTY_ROWS: RenterReimbursement[] = [];

export function RenterReimbursements({
  from,
  to,
  filters = {},
  refreshKey = 0,
  shown = () => true,
  onOpen,
  onRows,
}: {
  from: string | null;
  to: string | null;
  filters?: ReimbursementFilters;
  refreshKey?: number;
  shown?: (column: string) => boolean;
  onOpen?: (index: number, rows: RenterReimbursement[]) => void;
  onRows?: (rows: RenterReimbursement[] | null) => void;
}) {
  const list = useServerFn(listRenterReimbursements);
  const remove = useServerFn(deleteRenterReimbursement);
  const [readRows, setRows] = useState<RenterReimbursement[]>([]);
  const [loading, setLoading] = useState(true);
  const filterKey = JSON.stringify(filters);
  // Rows read for other filters are never shown under new ones (after Clear the old matches lingered).
  const readKey = JSON.stringify({ from, to, filterKey });
  const [rowsKey, setRowsKey] = useState<string | null>(null);
  const latestKey = useRef(readKey);
  latestKey.current = readKey;
  // Only rows read for these exact filters exist, so a failed read never leaves another period's rows on screen.
  const rows = rowsKey === readKey ? readRows : EMPTY_ROWS;

  const load = useCallback(() => {
    setLoading(true);
    list({ data: { from: from ?? undefined, to: to ?? undefined, ...cleanFilters(filters) } })
      .then((next) => {
        if (latestKey.current !== readKey) return; // a slower read for older filters
        setRows(next); setRowsKey(readKey); onRows?.(next);
      })
      .catch((e) => { if (latestKey.current !== readKey) return; onRows?.(null); toast.error(e?.message === "Forbidden" ? "Reimbursements Are Manager-Only." : "Could Not Load Reimbursements."); })
      .finally(() => { if (latestKey.current === readKey) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, from, to, filterKey]);
  useEffect(load, [load, refreshKey]);
  useEffect(() => {
    const onChange = () => load();
    window.addEventListener(REIMBURSEMENTS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(REIMBURSEMENTS_CHANGED_EVENT, onChange);
  }, [load]);

  const total = useMemo(() => rows.reduce((s, r) => s + r.amount, 0), [rows]);
  const sorted = useTableSort(rows, {
    date: { kind: "date", get: (r) => r.paid_on },
    renter: { kind: "text", get: (r) => r.renter_name },
    vehicle: { kind: "text", get: (r) => vehicleSortText({ label: r.vehicle_label }) },
    reason: { kind: "text", get: (r) => r.reason_label },
    method: { kind: "text", get: (r) => r.method_label },
    reference: { kind: "text", get: (r) => r.reference },
    amount: { kind: "number", firstDir: "desc", get: (r) => r.amount },
  });

  async function del(row: RenterReimbursement) {
    if (!window.confirm(`Delete the ${money2(row.amount)} reimbursement to ${row.renter_name}?`)) return;
    const res = await remove({ data: { id: row.id } });
    if (!res.ok) return toast.error(res.error);
    toast.success("Reimbursement Deleted");
    load();
  }

  const headers = [
    ["date", "Date"], ["renter", "Renter"], ["vehicle", "Vehicle"], ["reason", "Reason"], ["method", "Method"],
    ["reference", "Reference"], ["amount", "Amount"], ["attachments", "Attachments"], ["actions", ""],
  ].filter(([id]) => shown(id));

  return (
    <div className="space-y-3" data-testid="renter-reimbursements">
      {rowsKey !== readKey ? (
        loading
          ? <p className="text-sm text-muted-foreground inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
          : <p className="text-sm text-[#D03020]" data-testid="reimbursements-error">Could Not Load Reimbursements</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No Reimbursements" hint="Nothing matches this period and these filters. Use Add in the top bar to record one." />
      ) : (
        <div className="overflow-clip rounded-xl border border-[#EDEDF0] bg-white">
        <AdminTableScroll>
          <table className="w-full text-sm max-lg:min-w-[60rem]">
            <thead className="bg-[#FAFAFB]">
              <tr className="text-left text-xs text-muted-foreground">
                {headers.map(([id, h]) => {
                  if (id === "attachments" || id === "actions") {
                    return <th key={id} className="px-3 py-2.5 font-medium">{h}</th>;
                  }
                  const key = id as "date" | "renter" | "vehicle" | "reason" | "method" | "reference" | "amount";
                  return (
                    <SortableColumnHeader
                      key={id}
                      label={h || id}
                      align={id === "amount" ? "right" : "left"}
                      className={`px-3 py-2.5 font-medium ${id === "amount" ? "text-right" : ""}`}
                      {...sorted.header(key)}
                    />
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {(sorted.sort ? sorted.rows : rows).map((r) => (
                <tr
                  key={r.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open Reimbursement To ${r.renter_name}`}
                  onClick={() => onOpen?.(rows.findIndex((row) => row.id === r.id), rows)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen?.(rows.findIndex((row) => row.id === r.id), rows); } }}
                  className="cursor-pointer border-t border-[#EDEDF0] hover:bg-[#FAFAFB] focus:bg-[#FAFAFB] focus:outline-none"
                  data-testid="reimbursement-row"
                >
                  {shown("date") && <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">{fmtDate(r.paid_on)}</td>}
                  {shown("renter") && <td className="px-3 py-3"><RenterCell name={r.renter_name} /></td>}
                  {shown("vehicle") && <td className="px-3 py-3">{r.vehicle_id || r.vehicle_label ? <VehicleOrLabel vehicleId={r.vehicle_id} label={r.vehicle_label} size="sm" /> : <span className="text-muted-foreground">-</span>}</td>}
                  {shown("reason") && <td className="px-3 py-3">{r.reason_label}</td>}
                  {shown("method") && <td className="px-3 py-3 whitespace-nowrap">{r.method_label}</td>}
                  {shown("reference") && <td className="px-3 py-3 text-xs text-muted-foreground">{r.reference ?? "-"}</td>}
                  {shown("amount") && <td className="px-3 py-3 text-right font-medium whitespace-nowrap tabular-nums">{money2(r.amount)}</td>}
                  {shown("attachments") && (
                    <td className="px-3 py-3 text-xs">
                      {r.receipt_url ? <span className="inline-flex items-center gap-1 text-[#111114]"><Paperclip className="w-3.5 h-3.5" /> 1</span> : <span className="text-muted-foreground">None</span>}
                    </td>
                  )}
                  {shown("actions") && (
                    <td className="px-3 py-3 text-right">
                      <button type="button" onClick={(e) => { e.stopPropagation(); void del(r); }} aria-label="Delete Reimbursement" className="text-muted-foreground hover:text-[#D03020]">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB] text-[13px]">
                <td className="px-3 py-3 font-medium" colSpan={Math.max(1, headers.findIndex(([id]) => id === "amount"))}>Total</td>
                {shown("amount") && <td className="px-3 py-3 text-right font-semibold tabular-nums" data-testid="reimbursements-total">{money2(total)}</td>}
                <td colSpan={Math.max(1, headers.length - headers.findIndex(([id]) => id === "amount") - 1)} />
              </tr>
            </tfoot>
          </table>
        </AdminTableScroll>
        </div>
      )}
    </div>
  );
}

/** Fired after a reimbursement is saved, so the list reloads. */
export const REIMBURSEMENTS_CHANGED_EVENT = "renter-reimbursements-changed";

function cleanFilters(f: ReimbursementFilters) {
  return {
    vehicleId: f.vehicleId || undefined,
    renterId: f.renterId || undefined,
    method: f.method || undefined,
    q: f.q?.trim() || undefined,
  };
}

export function ReimbursementForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const renters = useServerFn(listReimbursementRenters);
  const save = useServerFn(createRenterReimbursement);
  const [choices, setChoices] = useState<ReimbursementRenterChoice[]>([]);
  const [rentalId, setRentalId] = useState("");
  const [paidOn, setPaidOn] = useState(() => todayEasternISO());
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("zelle");
  const [reason, setReason] = useState("lost_revenue");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [receipt, setReceipt] = useState<{ path: string; name: string; mime: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    renters({ data: {} })
      .then((list) => {
        setChoices(list);
        if (list[0]) setRentalId(list[0].rentalId);
      })
      .catch(() => toast.error("Could Not Load Renters."));
  }, [renters]);

  const chosen = choices.find((c) => c.rentalId === rentalId) ?? null;

  async function handleReceipt(file: File, onProgress: (pct: number) => void) {
    setUploading(true);
    try {
      onProgress(10);
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
      const path = `reimbursements/${chosen?.applicationId ?? "unassigned"}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await supabase.storage.from("receipts").upload(path, file, { contentType: file.type || undefined });
      if (error) throw error;
      onProgress(90);
      setReceipt({ path, name: file.name, mime: file.type || "application/octet-stream" });
      toast.success("Receipt Attached");
    } catch (e) {
      toast.error("Could Not Upload That Receipt.");
      throw e;
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const draft = {
      applicationId: chosen?.applicationId ?? "",
      rentalId: chosen?.rentalId ?? null,
      vehicleId: chosen?.vehicleId ?? null,
      paidOn,
      amount,
      method,
      reason,
      reference: reference.trim() || null,
      notes: notes.trim() || null,
    };
    const problem = reimbursementProblem(draft);
    if (problem) return toast.error(problem);
    setSaving(true);
    try {
      const res = await save({
        data: {
          ...draft,
          amount: parseReimbursementAmount(amount)!,
          method: method as any,
          reason: reason as any,
          receiptPath: receipt?.path ?? null,
          receiptName: receipt?.name ?? null,
          receiptMime: receipt?.mime ?? null,
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success("Reimbursement Recorded");
      window.dispatchEvent(new Event(REIMBURSEMENTS_CHANGED_EVENT));
      onSaved();
    } catch (err: any) {
      toast.error(err?.message === "Forbidden" ? "Reimbursements Are Manager-Only." : "Could Not Save The Reimbursement.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <form onSubmit={submit} className="bg-white rounded-xl p-6 max-w-lg w-full space-y-3 my-8 max-lg:min-w-0">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Add Reimbursement</h3>
          <button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Field label="Renter" full>
            <AppSelect value={rentalId} onChange={(e) => setRentalId(e.target.value)} className={input} aria-label="Renter">
              {choices.map((c) => (
                <option key={c.rentalId} value={c.rentalId}>{c.label}</option>
              ))}
            </AppSelect>
          </Field>
          <Field label="Amount ($)">
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" className={input} aria-label="Amount" />
          </Field>
          <Field label="Date Paid">
            <DatePickerInput type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={input} aria-label="Date Paid" />
          </Field>
          <Field label="Paid With">
            <AppSelect value={method} onChange={(e) => setMethod(e.target.value)} className={input} aria-label="Paid With">
              {REIMBURSEMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </AppSelect>
          </Field>
          <Field label="Reason">
            <AppSelect value={reason} onChange={(e) => setReason(e.target.value)} className={input} aria-label="Reason">
              {REIMBURSEMENT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </AppSelect>
          </Field>
          <Field label="Reference" full>
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Confirmation Number" className={input} aria-label="Reference" />
          </Field>
          <Field label="Notes" full>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={input} aria-label="Notes" />
          </Field>
        </div>
        <div>
          <MicroLabel>Receipt</MicroLabel>
          <FileUploader
            className="mt-1"
            variant="zone"
            title="Drop The Receipt Here"
            label={receipt ? "Replace Receipt" : "Attach Receipt"}
            hint="Screenshot Or PDF, Up To 10 MB"
            context={`${chosen?.label ?? "Renter"} · Reimbursement Receipt`}
            accept="image/*,application/pdf"
            maxBytes={10 * 1024 * 1024}
            camera
            disabled={saving}
            upload={(file, { onProgress }) => handleReceipt(file, onProgress)}
          />
        </div>
        <button disabled={saving || uploading || !chosen} className="w-full rounded-lg bg-real-red text-white py-2.5 text-sm font-medium disabled:opacity-60">
          {saving ? "Saving…" : "Save Reimbursement"}
        </button>
      </form>
    </div>
  );
}

function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={full ? "lg:col-span-2 max-lg:min-w-0" : "max-lg:min-w-0"}>
      <label className="block text-xs font-medium text-muted-foreground mb-1">{label}</label>
      {children}
    </div>
  );
}
