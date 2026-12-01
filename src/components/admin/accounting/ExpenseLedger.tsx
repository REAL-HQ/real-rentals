import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Paperclip, Pencil, Trash2 } from "lucide-react";
import { AdminTableScroll } from "../AdminTableScroll";
import { EmptyState } from "../ui";
import { LinkedVehicleCell } from "../VehicleCell";
import { deleteExpense } from "@/lib/expenses.functions";
import { listExpensePage, type ExpensePage, type ExpensePageRow } from "@/lib/accounting-expenses.functions";
import type { ExpenseSort } from "@/lib/accounting-expense-query";
import { EXPENSES_CHANGED_EVENT, isImageReceipt, notifyExpensesChanged } from "@/lib/expenses-changed-event";
import { formatDateUs } from "@/lib/fixed-costs";
import { expenseCategoryLabel, methodLabel, money } from "./labels";
import { Pager, SortTh, TableCard, TD, TH, toCsv } from "./TableBits";
import type { ColumnVisibility } from "./columns";

export type LedgerParams = {
  from: string | null;
  through: string | null;
  vehicleId: string;
  category: string;
  vendorId: string;
  status: string;
  q: string;
  sort: ExpenseSort;
  dir: "asc" | "desc";
  page: number;
};

export const LEDGER_PAGE_SIZE = 25;

/** The filters and search a list read covers, without sort and page. */
export function listFilterKey(p: { sort?: unknown; dir?: unknown; page?: unknown } & Record<string, unknown>): string {
  const { sort: _s, dir: _d, page: _p, ...rest } = p;
  return JSON.stringify(rest);
}

export function ledgerRequest(p: LedgerParams, extra: { page?: number; pageSize?: number; index?: number } = {}) {
  return {
    from: p.from,
    through: p.through,
    vehicleId: p.vehicleId || null,
    category: p.category || null,
    vendorId: p.vendorId || null,
    status: (p.status === "receipt" || p.status === "missing" ? p.status : "") as "" | "receipt" | "missing",
    q: p.q || null,
    sort: p.sort,
    dir: p.dir,
    page: extra.page ?? p.page,
    pageSize: extra.pageSize ?? LEDGER_PAGE_SIZE,
    index: extra.index ?? null,
  };
}

/**
 * Accounting > Expenses > Ledger. One server page at a time (listExpensePage):
 * search, filters, sort and paging run on the server. Every row opens the
 * expense; Edit and Delete stop the row click. Delete is the existing
 * Manager delete (audited), unchanged.
 */
export function ExpenseLedger({ params, columns, refreshKey, onSort, onPage, onOpen, onEdit, onResult }: {
  params: LedgerParams;
  columns: ColumnVisibility;
  refreshKey: number;
  onSort: (id: string) => void;
  onPage: (page: number) => void;
  /** Open the row at this 0-based position of the filtered, sorted list. */
  onOpen: (index: number, row: ExpensePageRow) => void;
  onEdit: (row: ExpensePageRow, index: number) => void;
  onResult: (page: ExpensePage | null) => void;
}) {
  const read = useServerFn(listExpensePage);
  const del = useServerFn(deleteExpense);
  const [res, setRes] = useState<ExpensePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const onChange = () => setTick((n) => n + 1);
    window.addEventListener(EXPENSES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, onChange);
  }, []);
  const key = JSON.stringify(params);
  // Rows read for other filters or another search are never shown under new ones
  // (after Clear the old matches used to linger until the new read came back).
  // A sort or page change keeps the current rows dimmed instead.
  const filterKey = listFilterKey(params);
  const [resFilterKey, setResFilterKey] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    read({ data: ledgerRequest(params) })
      .then((r) => { if (!cancelled) { setRes(r); setResFilterKey(filterKey); onResult(r); } })
      .catch(() => { if (!cancelled) { toast.error("Could Not Load Expenses."); onResult(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, key, refreshKey, tick]);

  async function onDelete(r: ExpensePageRow) {
    if (!confirm(`Delete this ${expenseCategoryLabel(r.category)} expense of ${money(r.amount)}?\n\n${r.description}`)) return;
    await del({ data: { id: r.id } });
    toast.success("Deleted");
    notifyExpensesChanged(r.id);
  }

  // Rows are shown only under the filters (period included) they were read for: a
  // failed read for a new period never leaves the old period's rows on screen.
  if (!res || resFilterKey !== filterKey) {
    if (loading) return <p className="text-sm text-[#55555E]" data-testid="expense-ledger-loading">Loading Expenses</p>;
    return res ? <p className="text-sm text-[#D03020]" data-testid="expense-ledger-error">Could Not Load Expenses</p> : null;
  }
  const show = columns.shown;
  const cols = columns.defs.filter((c) => show(c.id));
  const offset = (res.page - 1) * res.pageSize;
  return (
    <div className={loading ? "opacity-60" : ""}>
      {res.total === 0 ? (
        <EmptyState title="No Expenses" hint="Nothing matches this period, search and filters. Use Add in the top bar to record one." />
      ) : (
        <TableCard testId="expense-ledger">
          <AdminTableScroll>
            <table className="w-full text-sm max-lg:min-w-[64rem]">
              <thead className="bg-[#FAFAFB]">
                <tr>
                  {cols.map((c) => {
                    const sortable = ["date", "amount", "vehicle", "category", "vendor"].includes(c.id);
                    const right = c.id === "amount" || c.id === "actions";
                    if (c.id === "actions") return <th key={c.id} className={`${TH} text-right`}><span className="sr-only">Actions</span></th>;
                    return sortable
                      ? <SortTh key={c.id} id={c.id} label={c.label} sort={params.sort} dir={params.dir} onSort={onSort} align={right ? "right" : "left"} />
                      : <th key={c.id} className={`${TH} ${right ? "text-right" : ""}`}>{c.label}</th>;
                  })}
                </tr>
              </thead>
              <tbody>
                {res.rows.map((r, i) => (
                  <tr
                    key={r.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open Expense ${r.description}`}
                    onClick={() => onOpen(offset + i, r)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(offset + i, r); } }}
                    className="cursor-pointer border-t border-[#EDEDF0] hover:bg-[#FAFAFB] focus:bg-[#FAFAFB] focus:outline-none"
                    data-testid="expense-row"
                  >
                    {show("date") && <td className={`${TD} whitespace-nowrap text-[#55555E]`}>{formatDateUs(r.incurred_on)}</td>}
                    {show("vehicle") && <td className={TD}><LinkedVehicleCell vehicleId={r.vehicle_id} size="sm" fallback={{ label: r.vehicle_label, plate: r.vehicle_plate, vin: r.vehicle_vin }} /></td>}
                    {show("category") && <td className={`${TD} whitespace-nowrap`}>{expenseCategoryLabel(r.category)}</td>}
                    {show("vendor") && <td className={`${TD} max-w-[10rem] truncate`}>{r.vendor_name ?? <span className="text-[#8A8A93]">-</span>}</td>}
                    {show("description") && <td className={`${TD} max-w-[16rem] truncate`} title={r.description}>{r.description}</td>}
                    {show("method") && <td className={`${TD} whitespace-nowrap`}>{methodLabel(r.payment_method)}</td>}
                    {show("amount") && <td className={`${TD} text-right font-medium tabular-nums`}>{money(r.amount)}</td>}
                    {show("receipt") && (
                      <td className={TD}>
                        {r.receipt_url ? (
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-[#111114]" data-testid="expense-receipt-chip">
                            {isImageReceipt(r.receipt_mime, r.receipt_name) ? <img src={r.receipt_url} alt="" className="h-8 w-8 rounded border border-[#EDEDF0] object-cover" loading="lazy" /> : <Paperclip className="h-3.5 w-3.5" />}
                            Receipt
                          </span>
                        ) : <span className="text-[12px] text-[#8A8A93]">None</span>}
                      </td>
                    )}
                    {show("actions") && (
                      <td className={`${TD} whitespace-nowrap text-right`}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(r, offset + i); }} aria-label="Edit Expense" title="Edit" data-testid="expense-edit" className="mr-3 text-[#55555E] hover:text-[#111114]"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); void onDelete(r); }} aria-label="Delete Expense" title="Delete" className="text-[#55555E] hover:text-[#D03020]"><Trash2 className="h-4 w-4" /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              {res.totalAmount != null && (
                <tfoot>
                  <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB] text-[13px]">
                    <td className={`${TD} font-medium`} colSpan={Math.max(1, cols.findIndex((c) => c.id === "amount"))}>Total</td>
                    {show("amount") && <td className={`${TD} text-right font-semibold tabular-nums`} data-testid="ledger-total">{money(res.totalAmount)}</td>}
                    <td className={TD} colSpan={Math.max(1, cols.length - cols.findIndex((c) => c.id === "amount") - 1)} />
                  </tr>
                </tfoot>
              )}
            </table>
          </AdminTableScroll>
          <Pager page={res.page} pages={res.pages} total={res.total} pageSize={res.pageSize} onPage={onPage} noun="Expenses" />
        </TableCard>
      )}
    </div>
  );
}

/** Every filtered row (100 per server page) plus a Total row: what Export CSV and Print use. */
export async function ledgerRows(read: (args: { data: ReturnType<typeof ledgerRequest> }) => Promise<ExpensePage>, params: LedgerParams): Promise<(string | number | null)[][]> {
  const rows: (string | number | null)[][] = [["Date", "Vehicle", "Plate", "VIN", "Category", "Vendor", "Description", "Method", "Reference", "Amount", "Receipt"]];
  let total = 0;
  for (let page = 1; page <= 400; page++) {
    const res = await read({ data: ledgerRequest(params, { page, pageSize: 100 }) });
    for (const r of res.rows) {
      total += Math.round(r.amount * 100);
      rows.push([r.incurred_on, r.vehicle_label ?? "", r.vehicle_plate ?? "", r.vehicle_vin ?? "", expenseCategoryLabel(r.category), r.vendor_name ?? "", r.description, methodLabel(r.payment_method), r.reference ?? "", r.amount.toFixed(2), r.receipt_path ? "Yes" : "No"]);
    }
    if (page >= res.pages) break;
  }
  rows.push(["Total", "", "", "", "", "", "", "", "", (total / 100).toFixed(2), ""]);
  return rows;
}

export async function ledgerCsv(read: (args: { data: ReturnType<typeof ledgerRequest> }) => Promise<ExpensePage>, params: LedgerParams): Promise<string> {
  return toCsv(await ledgerRows(read, params));
}
