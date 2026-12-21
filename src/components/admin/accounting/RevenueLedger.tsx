import { useEffect } from "react";
import { useTableSort } from "@/lib/use-table-sort";
import { AdminTableScroll } from "../AdminTableScroll";
import { SortableColumnHeader } from "../SortableColumnHeader";
import { EmptyState } from "../ui";
import { LinkedVehicleCell } from "../VehicleCell";
import type { AccountingRevenueResponse } from "@/lib/accounting.functions";
import { pageRevenue, selectRevenue, type RevenueSort } from "@/lib/accounting-revenue";
import type { OwnerIncomeSource } from "@/lib/owner-pnl";
import type { PnlPreset, PnlRevenueRow } from "@/lib/owner-pnl-range";
import { formatDateUs } from "@/lib/fixed-costs";
import { moneyCents } from "./labels";
import { RenterCell } from "./RenterAvatar";
import { Pager, SortTh, TableCard, TD, TH, toCsv } from "./TableBits";
import { listFilterKey } from "./ExpenseLedger";
import type { ColumnVisibility } from "./columns";
import { STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";

export type RevenueParams = {
  preset: PnlPreset;
  from: string;
  through: string;
  vehicleId: string;
  driverId: string;
  source: string;
  status: string;
  q: string;
  sort: RevenueSort;
  dir: "asc" | "desc";
  page: number;
};

function request(p: RevenueParams, page: number, pageSize: number) {
  return {
    preset: p.preset,
    from: p.preset === "custom" ? p.from : undefined,
    through: p.preset === "custom" ? p.through : undefined,
    vehicleId: p.vehicleId || null,
    driverId: p.driverId || null,
    source: (p.source || null) as OwnerIncomeSource | null,
    status: (p.status || "all") as "all",
    q: p.q || undefined,
    sort: p.sort,
    dir: p.dir,
    page,
    pageSize,
  };
}

const STATUS_TONE: Record<string, { backgroundColor: string; color: string }> = {
  counted: { backgroundColor: STATUS_TINT.green, color: STATUS_TEXT.green },
  unattributed: { backgroundColor: "#F0F0F2", color: "#55555E" },
  deposit: { backgroundColor: "#F0F0F2", color: "#55555E" },
  unmatched: { backgroundColor: STATUS_TINT.red, color: STATUS_TEXT.red },
};

/**
 * Accounting > Revenue (Owner). One page of the income lines the Owner P&L
 * already decided for the cards. Stripe charges and recorded Cash App, Zelle,
 * Venmo, wire, cash and other payments; a recorded payment that shares a
 * reference with a Stripe charge is never listed twice. Status, search and
 * paging stay in memory. Read only.
 */
export function RevenueLedger({ params, columns, refreshKey, onSort, onPage, onCount, lines, loading: parentLoading, problem, vehicleText }: {
  params: RevenueParams;
  columns: ColumnVisibility;
  refreshKey: number;
  onSort: (id: string) => void;
  onPage: (page: number) => void;
  onCount: (count: number | null, countedCents: number | null) => void;
  /** Lines from the card read for this period. Null while that read is in flight or failed. */
  lines: readonly PnlRevenueRow[] | null;
  loading: boolean;
  problem: string | null;
  vehicleText?: Map<string, string>;
}) {
  // Never show rows read for other filters or another search under new ones (see ExpenseLedger).
  const filterKey = listFilterKey(params);
  const paged = lines
    ? pageRevenue(lines, {
      q: params.q,
      status: (params.status || "all") as "all",
      sort: params.sort,
      dir: params.dir,
      page: params.page,
      pageSize: 25,
      vehicleText,
    })
    : null;
  const failed = !parentLoading && !paged && !!problem;
  const res: AccountingRevenueResponse | null = paged
    ? { status: "ready", page: paged, revenueCents: paged.totals.countedCents, refundsCents: null }
    : failed ? { status: "unavailable", reason: problem ?? "Could Not Load Revenue" } : null;
  // A failed read is not stamped with this filter, so the guard below shows the error
  // instead of an empty table. A ready page is stamped with the filter it was built for.
  const resFilterKey = paged ? filterKey : null;
  const loading = parentLoading && !paged;
  useEffect(() => {
    onCount(paged ? paged.total : null, paged ? paged.totals.countedCents : null);
    // The lines and the filter (period included) are the read. Sort and page stay out of listFilterKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, lines, refreshKey, problem]);

  // Rows are shown only under the filters (period included) they were read for: a
  // failed read for a new period never leaves the old period's rows on screen.
  const local = useTableSort(paged?.rows ?? [], {
    reference: { kind: "text", get: (row) => row.reference },
    fees: { kind: "number", firstDir: "desc", get: (row) => row.feesCents },
    net: { kind: "number", firstDir: "desc", get: (row) => row.netCents },
    status: { kind: "status", get: (row) => row.statusLabel },
  });
  if (!res || resFilterKey !== filterKey) {
    if (loading) return <p className="text-sm text-[#55555E]" data-testid="revenue-ledger-loading">Loading Revenue</p>;
    return res ? <p className="text-sm text-[#D03020]" data-testid="revenue-ledger-error">Could Not Load Revenue</p> : null;
  }
  if (res.status !== "ready") return null;
  const page = res.page;
  const show = columns.shown;
  const cols = columns.defs.filter((c) => show(c.id));
  return (
    <div className={`space-y-2 ${parentLoading ? "opacity-60" : ""}`}>
      {page.total === 0 ? (
        <EmptyState title="No Revenue" hint="Nothing was collected in this period with these filters." />
      ) : (
        <TableCard testId="revenue-ledger">
          <AdminTableScroll>
            <table className="w-full text-sm max-lg:min-w-[64rem]">
              <thead className="bg-[#FAFAFB]">
                <tr>
                  {cols.map((c) => {
                    const serverSort = ["date", "amount", "vehicle", "renter", "category", "source"].includes(c.id);
                    const right = ["amount", "fees", "net"].includes(c.id);
                    if (serverSort) return <SortTh key={c.id} id={c.id} label={c.label} sort={local.sort ? "" : params.sort} dir={params.dir} onSort={(id) => { local.clear(); onSort(id); }} align={right ? "right" : "left"} />;
                    if (c.id === "reference" || c.id === "fees" || c.id === "net" || c.id === "status") {
                      return <SortableColumnHeader key={c.id} label={c.label} align={right ? "right" : "left"} className={`${TH} ${right ? "text-right" : ""}`} {...local.header(c.id)} />;
                    }
                    return <th key={c.id} className={`${TH} ${right ? "text-right" : ""}`}>{c.label}</th>;
                  })}
                </tr>
              </thead>
              <tbody>
                {(local.sort ? local.rows : page.rows).map((row) => (
                  <tr key={row.id} className="border-t border-[#EDEDF0]" data-testid="revenue-row">
                    {show("date") && <td className={`${TD} whitespace-nowrap text-[#55555E]`}>{formatDateUs(row.date)}</td>}
                    {show("vehicle") && <td className={TD}>{row.vehicleId ? <LinkedVehicleCell vehicleId={row.vehicleId} size="sm" /> : <span className="text-[#55555E]">No Vehicle</span>}</td>}
                    {show("renter") && <td className={TD}><RenterCell name={row.renterName} /></td>}
                    {show("category") && <td className={`${TD} whitespace-nowrap`}>{row.categoryLabel}</td>}
                    {show("source") && <td className={`${TD} whitespace-nowrap`}>{row.sourceLabel}</td>}
                    {show("reference") && <td className={`${TD} max-w-[12rem] truncate font-mono text-[12px] text-[#55555E]`} title={row.reference}>{row.reference}</td>}
                    {show("amount") && <td className={`${TD} min-w-[8.5rem] text-right font-medium tabular-nums whitespace-nowrap`}>{moneyCents(row.amountCents)}</td>}
                    {show("fees") && <td className={`${TD} min-w-[8.5rem] text-right tabular-nums whitespace-nowrap text-[#55555E]`}>{moneyCents(row.feesCents)}</td>}
                    {show("net") && <td className={`${TD} min-w-[8.5rem] text-right tabular-nums whitespace-nowrap`}>{moneyCents(row.netCents)}</td>}
                    {show("status") && <td className={TD}><span className="rounded-full px-2 py-0.5 text-[12px] font-medium" style={STATUS_TONE[row.status]}>{row.statusLabel}</span>{row.refundedCents ? <span className="block text-[11px] text-[#55555E]">Refunded {moneyCents(row.refundedCents)}</span> : null}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB] text-[13px]">
                  <td className={`${TD} font-medium`} colSpan={Math.max(1, cols.findIndex((c) => c.id === "amount"))}>Counted Total</td>
                  {show("amount") && <td className={`${TD} min-w-[8.5rem] text-right font-semibold tabular-nums whitespace-nowrap`} data-testid="revenue-counted-total">{moneyCents(page.totals.countedCents)}</td>}
                  {show("fees") && <td className={`${TD} min-w-[8.5rem] text-right tabular-nums whitespace-nowrap`}>{moneyCents(page.totals.feesCents)}</td>}
                  {show("net") && <td className={`${TD} min-w-[8.5rem] text-right tabular-nums whitespace-nowrap`}>{moneyCents(page.totals.netCents)}</td>}
                  {show("status") && <td className={TD} />}
                </tr>
              </tfoot>
            </table>
          </AdminTableScroll>
          <Pager page={page.page} pages={Math.max(1, Math.ceil(page.total / page.pageSize))} total={page.total} pageSize={page.pageSize} onPage={onPage} noun="Payments" />
        </TableCard>
      )}
      <p className="text-[12px] text-[#55555E] print:text-black">
        Counted rows make up Revenue. No Vehicle, Held Funds and Unmatched rows are shown for review and are not in Revenue. Fees are the Stripe fee on each charge.
      </p>
    </div>
  );
}

function revenueCells(r: { date: string; vehicleLabel: string | null; vehicleId: string | null; renterName: string | null; categoryLabel: string; sourceLabel: string; reference: string; amountCents: number; feesCents: number | null; netCents: number | null; statusLabel: string }): (string | number | null)[] {
  return [r.date, r.vehicleLabel ?? (r.vehicleId ? "Vehicle" : "No Vehicle"), r.renterName ?? "", r.categoryLabel, r.sourceLabel, r.reference, (r.amountCents / 100).toFixed(2), r.feesCents == null ? "" : (r.feesCents / 100).toFixed(2), r.netCents == null ? "" : (r.netCents / 100).toFixed(2), r.statusLabel];
}

/** Every matching line already on screen, plus the Counted Total. No second server read. */
export function revenueRowsFromLines(lines: readonly PnlRevenueRow[], params: RevenueParams, vehicleText?: Map<string, string>): (string | number | null)[][] {
  const selected = selectRevenue(lines, {
    q: params.q,
    status: (params.status || "all") as "all",
    sort: params.sort,
    dir: params.dir,
    vehicleText,
  });
  const rows: (string | number | null)[][] = [["Date", "Vehicle", "Renter", "Category", "Source", "Reference", "Amount", "Fees", "Net", "Status"]];
  for (const r of selected.rows) rows.push(revenueCells(r));
  rows.push(["Counted Total", "", "", "", "", "", (selected.totals.countedCents / 100).toFixed(2), (selected.totals.feesCents / 100).toFixed(2), (selected.totals.netCents / 100).toFixed(2), ""]);
  return rows;
}

/** Every matching row (100 per server page) plus the Counted Total: what the paged reader tests use. */
export async function revenueRows(read: (args: { data: ReturnType<typeof request> }) => Promise<AccountingRevenueResponse>, params: RevenueParams): Promise<(string | number | null)[][] | null> {
  const rows: (string | number | null)[][] = [["Date", "Vehicle", "Renter", "Category", "Source", "Reference", "Amount", "Fees", "Net", "Status"]];
  for (let page = 1; page <= 200; page++) {
    const res = await read({ data: request(params, page, 100) });
    if (res.status !== "ready") return null;
    for (const r of res.page.rows) rows.push(revenueCells(r));
    if (page * 100 >= res.page.total) {
      rows.push(["Counted Total", "", "", "", "", "", (res.page.totals.countedCents / 100).toFixed(2), (res.page.totals.feesCents / 100).toFixed(2), (res.page.totals.netCents / 100).toFixed(2), ""]);
      break;
    }
  }
  return rows;
}

export async function revenueCsv(read: (args: { data: ReturnType<typeof request> }) => Promise<AccountingRevenueResponse>, params: RevenueParams): Promise<string | null> {
  const rows = await revenueRows(read, params);
  return rows ? toCsv(rows) : null;
}
