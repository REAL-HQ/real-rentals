import { useEffect, useState } from "react";
import { STATUS_PILL } from "@/lib/status-colors";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { FileText, Pencil, Receipt, Trash2 } from "lucide-react";
import { useTableSort } from "@/lib/use-table-sort";
import { AdminTableScroll } from "../AdminTableScroll";
import { SortableColumnHeader } from "../SortableColumnHeader";
import { EmptyState } from "../ui";
import { VehicleRenterCell } from "../VehicleRenterCell";
import { useVehicleRenterLookup, type VehicleRenterInfo } from "@/lib/use-active-vehicle-renters";
import { deleteExpense } from "@/lib/expenses.functions";
import { listExpensePage, type ExpensePage, type ExpensePageRow } from "@/lib/accounting-expenses.functions";
import type { ExpenseSort } from "@/lib/accounting-expense-query";
import { EXPENSES_CHANGED_EVENT, isImageReceipt, notifyExpensesChanged } from "@/lib/expenses-changed-event";
import { formatDateUs } from "@/lib/fixed-costs";
import { expenseCategoryLabel, methodLabel, money } from "./labels";
import { Pager, SortTh, TableCard, TD, TH, toCsv } from "./TableBits";
import type { ColumnVisibility } from "./columns";
import { expenseDescriptionDisplay, expenseInsuranceText, expenseVendorDisplay } from "@/lib/insurance-labels";

export type LedgerParams = {
  from: string | null;
  through: string | null;
  vehicleId: string;
  category: string;
  vendorId: string;
  status: string;
  source: string;
  q: string;
  sort: ExpenseSort;
  dir: "asc" | "desc";
  page: number;
};

export const LEDGER_PAGE_SIZE = 25;

function isPdfReceipt(mime: string | null | undefined, name?: string | null): boolean {
  if (mime) return mime === "application/pdf";
  return /\.pdf$/i.test(name ?? "");
}

/** Image thumbnail when the receipt loads; otherwise a Lucide badge so a broken img never shows. */
function ReceiptThumb({ url, mime, name }: { url: string; mime?: string | null; name?: string | null }) {
  const [failed, setFailed] = useState(false);
  const showImage = isImageReceipt(mime, name) && !failed && !!url;
  if (!showImage) {
    const Icon = isPdfReceipt(mime, name) ? FileText : Receipt;
    return (
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#EDEDF0] bg-[#F8FAFC] text-[#55555E]" data-testid="expense-receipt-fallback">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      className="h-8 w-8 rounded border border-[#EDEDF0] object-cover"
      loading="lazy"
      data-testid="expense-receipt-thumb"
      onError={() => setFailed(true)}
    />
  );
}

/** Flat solid pills. No gradient and no side border, so a label is never clipped or restyled. */
const SOURCE_PILL: Record<string, string> = {
  manual: "bg-[#F4F4F6] text-[#3F3F46]",
  toll: "bg-[#E7F0FF] text-[#1E3A5F]",
  ticket: "",
  stripe: "bg-[#EEE7FF] text-[#3F2D6B]",
};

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
    source: p.source || null,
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
export function ExpenseLedger({ params, columns, refreshKey, onSort, onPage, onOpen, onEdit, onResult, previewPage, previewRenters }: {
  params: LedgerParams;
  columns: ColumnVisibility;
  refreshKey: number;
  onSort: (id: string) => void;
  onPage: (page: number) => void;
  /** Open the row at this 0-based position of the filtered, sorted list. */
  onOpen: (index: number, row: ExpensePageRow) => void;
  onEdit: (row: ExpensePageRow, index: number) => void;
  onResult: (page: ExpensePage | null) => void;
  previewPage?: ExpensePage;
  previewRenters?: Map<string, VehicleRenterInfo>;
}) {
  const read = useServerFn(listExpensePage);
  const del = useServerFn(deleteExpense);
  const liveLookup = useVehicleRenterLookup(!previewPage);
  const renters = previewRenters ?? liveLookup.byVehicle;
  const [res, setRes] = useState<ExpensePage | null>(previewPage ?? null);
  const [loading, setLoading] = useState(!previewPage);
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
  const [resFilterKey, setResFilterKey] = useState<string | null>(previewPage ? listFilterKey(params) : null);
  useEffect(() => {
    if (previewPage) {
      setRes(previewPage);
      setResFilterKey(listFilterKey(params));
      setLoading(false);
      onResult(previewPage);
      return;
    }
    let cancelled = false;
    setLoading(true);
    read({ data: ledgerRequest(params) })
      .then((r) => { if (!cancelled) { setRes(r); setResFilterKey(filterKey); onResult(r); } })
      .catch(() => { if (!cancelled) { toast.error("Could Not Load Expenses."); onResult(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, key, refreshKey, tick, previewPage]);

  async function onDelete(r: ExpensePageRow) {
    if (!confirm(`Delete this ${expenseCategoryLabel(r.category)} expense of ${money(r.amount)}?\n\n${expenseDescriptionDisplay(r)}`)) return;
    await del({ data: { id: r.id } });
    toast.success("Deleted");
    notifyExpensesChanged(r.id);
  }

  // Rows are shown only under the filters (period included) they were read for: a
  // failed read for a new period never leaves the old period's rows on screen.
  const pageRows = res && resFilterKey === filterKey ? res.rows : [];
  const local = useTableSort(pageRows, {
    description: { kind: "text", get: (r) => expenseDescriptionDisplay(r) },
    method: { kind: "text", get: (r) => methodLabel(r.payment_method) },
    receipt: { kind: "text", get: (r) => (r.receipt_url ? "Receipt" : "None") },
  });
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
                    const serverSort = ["date", "amount", "vehicle", "category", "source"].includes(c.id);
                    const center = c.id === "amount" || c.id === "category" || c.id === "source" || c.id === "receipt" || c.id === "method";
                    if (c.id === "actions") return <th key={c.id} className={`${TH} text-center`}><span className="sr-only">Actions</span></th>;
                    if (serverSort) return <SortTh key={c.id} id={c.id} label={c.label} sort={local.sort ? "" : params.sort} dir={params.dir} onSort={(id) => { local.clear(); onSort(id); }} align={center ? "center" : "left"} />;
                    if (c.id === "description" || c.id === "method" || c.id === "receipt") return <SortableColumnHeader key={c.id} label={c.label} align={center ? "center" : "left"} className={`${TH} ${center ? "text-center" : ""}`} {...local.header(c.id)} />;
                    return <th key={c.id} className={`${TH} ${center ? "text-center" : ""}`}>{c.label}</th>;
                  })}
                </tr>
              </thead>
              <tbody>
                {(local.sort ? local.rows : res.rows).map((r, i) => {
                  const serverIndex = res.rows.findIndex((row) => row.id === r.id);
                  const open = () => {
                    if (r.editable !== false) onOpen(offset + (serverIndex < 0 ? i : serverIndex), r);
                    else if (r.href) window.location.assign(r.href);
                  };
                  const interactive = r.editable !== false || !!r.href;
                  const rowRenter = previewRenters
                    ? (r.vehicle_id ? renters.get(r.vehicle_id) ?? null : null)
                    : liveLookup.forRow({ rentalId: r.rental_id, vehicleId: r.vehicle_id, rowDate: r.incurred_on });
                  return (
                  <tr
                    key={r.id}
                    role={r.editable !== false ? "button" : r.href ? "link" : undefined}
                    tabIndex={interactive ? 0 : undefined}
                    aria-label={r.editable !== false ? `Open Expense ${expenseDescriptionDisplay(r)}` : r.href ? `Open ${r.source_label}` : expenseDescriptionDisplay(r)}
                    onClick={interactive ? open : undefined}
                    onKeyDown={interactive ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } : undefined}
                    className={`border-t border-[#EDEDF0] ${interactive ? "cursor-pointer hover:bg-[#FAFAFB] focus:bg-[#FAFAFB] focus:outline-none" : ""}`}
                    data-testid="expense-row"
                    data-source={r.source}
                  >
                    {show("date") && <td className={`${TD} whitespace-nowrap text-[#55555E]`}>{formatDateUs(r.incurred_on)}</td>}
                    {show("vehicle") && (
                      <td className={TD}>
                        {r.vehicle_id ? (
                          <VehicleRenterCell
                            vehicleId={previewPage ? null : r.vehicle_id}
                            vehicle={{ label: r.vehicle_label, plate: r.vehicle_plate, vin: r.vehicle_vin }}
                            fallback={{ label: r.vehicle_label, plate: r.vehicle_plate, vin: r.vehicle_vin }}
                            renterName={rowRenter?.name ?? (r.vehicle_id ? renters.get(r.vehicle_id)?.name : null) ?? null}
                            renterId={rowRenter?.renterId ?? (r.vehicle_id ? renters.get(r.vehicle_id)?.renterId : null) ?? null}
                            duration={rowRenter?.duration ?? (r.vehicle_id ? renters.get(r.vehicle_id)?.duration : null) ?? null}
                          />
                        ) : <span className="text-[#55555E]">Company</span>}
                      </td>
                    )}
                    {show("category") && (
                      <td className={`${TD} text-center whitespace-nowrap`}>
                        <div className="flex justify-center">
                          <span className="inline-flex items-center rounded-full bg-[#F4F4F6] px-2 py-0.5 text-[12px] font-medium text-[#3F3F46]">{expenseCategoryLabel(r.category)}</span>
                        </div>
                      </td>
                    )}
                    {show("source") && (
                      <td className={`${TD} text-center`}>
                        <div className="flex justify-center">
                          <span data-testid="expense-source" className={`inline-flex items-center rounded-full px-2 py-0.5 text-[12px] font-medium ${SOURCE_PILL[r.source] ?? SOURCE_PILL.manual}`} style={r.source === "ticket" ? STATUS_PILL.yellow : undefined}>{r.source_label}</span>
                        </div>
                      </td>
                    )}
                    {show("description") && (
                      <td className={`${TD} max-w-[16rem]`} title={r.status_note ? `${expenseDescriptionDisplay(r)}. ${expenseInsuranceText(r, r.status_note)}` : expenseDescriptionDisplay(r)}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate">{expenseDescriptionDisplay(r)}</span>
                          {r.upcoming ? <span className="shrink-0 rounded-full border border-[#FDE047] bg-[#FEF9C3] px-1.5 py-px text-[11px] font-medium text-[#A16207]" data-testid="expense-upcoming-tag">Upcoming</span> : null}
                        </div>
                        {r.status_note ? <div className="truncate text-[12px] text-[#8A8A93]">{expenseInsuranceText(r, r.status_note)}</div> : null}
                      </td>
                    )}
                    {show("method") && <td className={`${TD} text-center whitespace-nowrap`}>{methodLabel(r.payment_method)}</td>}
                    {show("amount") && <td className={`${TD} min-w-[8.5rem] text-center font-medium tabular-nums whitespace-nowrap`}>{money(r.amount)}</td>}
                    {show("receipt") && (
                      <td className={`${TD} text-center`}>
                        {r.receipt_url ? (
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-[#111114]" data-testid="expense-receipt-chip">
                            <ReceiptThumb url={r.receipt_url} mime={r.receipt_mime} name={r.receipt_name} />
                            Receipt
                          </span>
                        ) : <span className="text-[12px] text-[#8A8A93]">None</span>}
                      </td>
                    )}
                    {show("actions") && (
                      <td className={`${TD} whitespace-nowrap text-center`}>
                        {r.editable !== false ? (
                          <>
                            <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(r, offset + i); }} aria-label="Edit Expense" title="Edit" data-testid="expense-edit" className="mr-3 text-[#55555E] hover:text-[#111114]"><Pencil className="h-4 w-4" /></button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); void onDelete(r); }} aria-label="Delete Expense" title="Delete" className="text-[#55555E] hover:text-[#D03020]"><Trash2 className="h-4 w-4" /></button>
                          </>
                        ) : r.href ? (
                          <a href={r.href} onClick={(e) => e.stopPropagation()} data-testid="expense-source-link" className="text-[12px] font-medium text-[#1E3A5F] hover:underline">Tolls And Tickets</a>
                        ) : r.stripe_id ? (
                          <span data-testid="expense-stripe-id" title={r.stripe_id} className="font-mono text-[12px] text-[#55555E]">{r.reference}</span>
                        ) : null}
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
              {res.totalAmount != null && (
                <tfoot>
                  <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB] text-[13px]">
                    <td className={`${TD} font-medium`} colSpan={Math.max(1, cols.findIndex((c) => c.id === "amount"))}>Total</td>
                    {show("amount") && <td className={`${TD} min-w-[8.5rem] text-center font-semibold tabular-nums whitespace-nowrap`} data-testid="ledger-total">{money(res.totalAmount)}</td>}
                    <td className={TD} colSpan={Math.max(1, cols.length - cols.findIndex((c) => c.id === "amount") - 1)} />
                  </tr>
                  {res.upcomingAmount ? (
                    <tr className="bg-[#FAFAFB] text-[13px] text-[#55555E]" data-testid="ledger-upcoming-row">
                      <td className={TD} colSpan={Math.max(1, cols.findIndex((c) => c.id === "amount"))}>Upcoming</td>
                      {show("amount") && <td className={`${TD} min-w-[8.5rem] text-center tabular-nums whitespace-nowrap`} data-testid="ledger-upcoming">{money(res.upcomingAmount)}</td>}
                      <td className={TD} colSpan={Math.max(1, cols.length - cols.findIndex((c) => c.id === "amount") - 1)} />
                    </tr>
                  ) : null}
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

/**
 * Every filtered row (100 per server page) plus a Total row: what Export CSV and Print use. Total is
 * the same through-today figure as the table and the cards; rows dated after today say "(Upcoming)"
 * and add up on their own Upcoming line (t1160u).
 */
export async function ledgerRows(read: (args: { data: ReturnType<typeof ledgerRequest> }) => Promise<ExpensePage>, params: LedgerParams): Promise<(string | number | null)[][]> {
  const rows: (string | number | null)[][] = [["Date", "Vehicle", "Plate", "VIN", "Category", "Source", "Vendor", "Description", "Method", "Reference", "Amount", "Receipt"]];
  let total = 0;
  let upcoming = 0;
  for (let page = 1; page <= 400; page++) {
    const res = await read({ data: ledgerRequest(params, { page, pageSize: 100 }) });
    for (const r of res.rows) {
      const cents = Math.round(r.amount * 100) - (r.repaid_cents ?? 0);
      if (r.upcoming) upcoming += cents;
      else total += cents;
      rows.push([r.incurred_on, r.vehicle_label ?? "", r.vehicle_plate ?? "", r.vehicle_vin ?? "", expenseCategoryLabel(r.category), r.source_label ?? "Manual", expenseVendorDisplay(r, r.vendor_name) ?? "", r.upcoming ? expenseDescriptionDisplay(r) + " (Upcoming)" : expenseDescriptionDisplay(r), methodLabel(r.payment_method), expenseInsuranceText(r, r.reference) ?? "", r.amount.toFixed(2), r.receipt_path ? "Yes" : "No"]);
    }
    if (page >= res.pages) break;
  }
  rows.push(["Total", "", "", "", "", "", "", "", "", "", (total / 100).toFixed(2), ""]);
  if (upcoming) rows.push(["Upcoming", "", "", "", "", "", "", "", "", "", (upcoming / 100).toFixed(2), ""]);
  return rows;
}

export async function ledgerCsv(read: (args: { data: ReturnType<typeof ledgerRequest> }) => Promise<ExpensePage>, params: LedgerParams): Promise<string> {
  return toCsv(await ledgerRows(read, params));
}
