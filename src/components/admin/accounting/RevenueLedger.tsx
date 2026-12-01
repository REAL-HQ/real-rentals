import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AdminTableScroll } from "../AdminTableScroll";
import { EmptyState } from "../ui";
import { LinkedVehicleCell } from "../VehicleCell";
import { getAccountingRevenue, type AccountingRevenueResponse } from "@/lib/accounting.functions";
import type { RevenueSort } from "@/lib/accounting-revenue";
import type { OwnerIncomeSource } from "@/lib/owner-pnl";
import type { PnlPreset } from "@/lib/owner-pnl-range";
import { formatDateUs } from "@/lib/fixed-costs";
import { moneyCents } from "./labels";
import { RenterCell } from "./RenterAvatar";
import { Pager, SortTh, TableCard, TD, TH, toCsv } from "./TableBits";
import { listFilterKey } from "./ExpenseLedger";
import type { ColumnVisibility } from "./columns";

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

const STATUS_TONE: Record<string, string> = {
  counted: "bg-[rgba(22,163,74,0.08)] text-[#16A34A]",
  unattributed: "bg-[#F0F0F2] text-[#55555E]",
  deposit: "bg-[#F0F0F2] text-[#55555E]",
  unmatched: "bg-[rgba(208,48,32,0.08)] text-[#D03020]",
};

/**
 * Accounting > Revenue (Owner). One page of the income lines the Owner P&L
 * decided, from getAccountingRevenue. Stripe charges and recorded Cash App,
 * Zelle, Venmo, wire, cash and other payments; a recorded payment that shares
 * a reference with a Stripe charge is never listed twice. Read only.
 */
export function RevenueLedger({ params, columns, refreshKey, onSort, onPage, onCount }: {
  params: RevenueParams;
  columns: ColumnVisibility;
  refreshKey: number;
  onSort: (id: string) => void;
  onPage: (page: number) => void;
  onCount: (count: number | null, countedCents: number | null) => void;
}) {
  const read = useServerFn(getAccountingRevenue);
  const [res, setRes] = useState<AccountingRevenueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(params);
  // Never show rows read for other filters or another search under new ones (see ExpenseLedger).
  const filterKey = listFilterKey(params);
  const [resFilterKey, setResFilterKey] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    read({ data: request(params, params.page, 25) })
      .then((r) => {
        if (cancelled) return;
        setRes(r);
        setResFilterKey(filterKey);
        onCount(r.status === "ready" ? r.page.total : null, r.status === "ready" ? r.page.totals.countedCents : null);
      })
      .catch(() => { if (!cancelled) toast.error("Could Not Load Revenue."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, key, refreshKey]);

  // Rows are shown only under the filters (period included) they were read for: a
  // failed read for a new period never leaves the old period's rows on screen.
  if (!res || resFilterKey !== filterKey) {
    if (loading) return <p className="text-sm text-[#55555E]" data-testid="revenue-ledger-loading">Loading Revenue</p>;
    return res ? <p className="text-sm text-[#D03020]" data-testid="revenue-ledger-error">Could Not Load Revenue</p> : null;
  }
  if (res.status === "disabled") return <p className="text-sm text-[#55555E]">Revenue Is Off</p>;
  if (res.status === "unavailable") return <p className="text-sm text-[#D03020]">{res.reason}</p>;
  const page = res.page;
  const show = columns.shown;
  const cols = columns.defs.filter((c) => show(c.id));
  return (
    <div className={`space-y-2 ${loading ? "opacity-60" : ""}`}>
      {page.total === 0 ? (
        <EmptyState title="No Revenue" hint="Nothing was collected in this period with these filters." />
      ) : (
        <TableCard testId="revenue-ledger">
          <AdminTableScroll>
            <table className="w-full text-sm max-lg:min-w-[64rem]">
              <thead className="bg-[#FAFAFB]">
                <tr>
                  {cols.map((c) => {
                    const sortable = ["date", "amount", "vehicle", "renter", "category", "source"].includes(c.id);
                    const right = ["amount", "fees", "net"].includes(c.id);
                    return sortable
                      ? <SortTh key={c.id} id={c.id} label={c.label} sort={params.sort} dir={params.dir} onSort={onSort} align={right ? "right" : "left"} />
                      : <th key={c.id} className={`${TH} ${right ? "text-right" : ""}`}>{c.label}</th>;
                  })}
                </tr>
              </thead>
              <tbody>
                {page.rows.map((row) => (
                  <tr key={row.id} className="border-t border-[#EDEDF0]" data-testid="revenue-row">
                    {show("date") && <td className={`${TD} whitespace-nowrap text-[#55555E]`}>{formatDateUs(row.date)}</td>}
                    {show("vehicle") && <td className={TD}>{row.vehicleId ? <LinkedVehicleCell vehicleId={row.vehicleId} size="sm" /> : <span className="text-[#55555E]">No Vehicle</span>}</td>}
                    {show("renter") && <td className={TD}><RenterCell name={row.renterName} /></td>}
                    {show("category") && <td className={`${TD} whitespace-nowrap`}>{row.categoryLabel}</td>}
                    {show("source") && <td className={`${TD} whitespace-nowrap`}>{row.sourceLabel}</td>}
                    {show("reference") && <td className={`${TD} max-w-[12rem] truncate font-mono text-[12px] text-[#55555E]`} title={row.reference}>{row.reference}</td>}
                    {show("amount") && <td className={`${TD} text-right font-medium tabular-nums`}>{moneyCents(row.amountCents)}</td>}
                    {show("fees") && <td className={`${TD} text-right tabular-nums text-[#55555E]`}>{moneyCents(row.feesCents)}</td>}
                    {show("net") && <td className={`${TD} text-right tabular-nums`}>{moneyCents(row.netCents)}</td>}
                    {show("status") && <td className={TD}><span className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${STATUS_TONE[row.status] ?? ""}`}>{row.statusLabel}</span>{row.refundedCents ? <span className="block text-[11px] text-[#55555E]">Refunded {moneyCents(row.refundedCents)}</span> : null}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB] text-[13px]">
                  <td className={`${TD} font-medium`} colSpan={Math.max(1, cols.findIndex((c) => c.id === "amount"))}>Counted Total</td>
                  {show("amount") && <td className={`${TD} text-right font-semibold tabular-nums`} data-testid="revenue-counted-total">{moneyCents(page.totals.countedCents)}</td>}
                  {show("fees") && <td className={`${TD} text-right tabular-nums`}>{moneyCents(page.totals.feesCents)}</td>}
                  {show("net") && <td className={`${TD} text-right tabular-nums`}>{moneyCents(page.totals.netCents)}</td>}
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

/** Every filtered row (paged reads, 100 at a time) as CSV, in the on-screen sort. */
/** Every matching row (100 per server page) plus the Counted Total: what Export CSV and Print use. */
export async function revenueRows(read: (args: { data: ReturnType<typeof request> }) => Promise<AccountingRevenueResponse>, params: RevenueParams): Promise<(string | number | null)[][] | null> {
  const rows: (string | number | null)[][] = [["Date", "Vehicle", "Renter", "Category", "Source", "Reference", "Amount", "Fees", "Net", "Status"]];
  for (let page = 1; page <= 200; page++) {
    const res = await read({ data: request(params, page, 100) });
    if (res.status !== "ready") return null;
    for (const r of res.page.rows) rows.push([r.date, r.vehicleLabel ?? (r.vehicleId ? "Vehicle" : "No Vehicle"), r.renterName ?? "", r.categoryLabel, r.sourceLabel, r.reference, (r.amountCents / 100).toFixed(2), r.feesCents == null ? "" : (r.feesCents / 100).toFixed(2), r.netCents == null ? "" : (r.netCents / 100).toFixed(2), r.statusLabel]);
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
