import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { searchCars, searchRows } from "@/lib/accounting-overview";
import { useServerFn } from "@tanstack/react-start";
import { EXPENSES_CHANGED_EVENT } from "@/lib/expenses-changed-event";
import { AdminTableScroll } from "./AdminTableScroll";
import { LinkedVehicleCell } from "./VehicleCell";
import { getOwnerPnlView } from "@/lib/owner-pnl.functions";
import { formatDateUs } from "@/lib/fixed-costs";
import { ownerPnlViewCsv, type OwnerPnlView, type PnlCarRow, type PnlPreset } from "@/lib/owner-pnl-range";
import type { OwnerPnlViewResponse } from "@/lib/owner-pnl.server";
import { readFor, readKey, type KeyedRead } from "@/lib/keyed-read";
import { withOwnerPnlFlight } from "@/lib/owner-pnl-flight";
import type { OwnerIncomeSource } from "@/lib/owner-pnl";

/**
 * Owner P&L, now Accounting > Overview for Owners (t870u). One Eastern Time
 * range, the prior period beside it. CSV and Print are built in the browser.
 * The read lives in useOwnerPnlView so Accounting fetches ONCE and the KPI
 * cards and this report show the same numbers. The period and the filters
 * are owned by Accounting (URL backed); this file only reads and renders.
 */

/** View switch (Dolmar, Nov 28 2026): one report at a time, same filters. */
export const PNL_VIEWS = [
  { id: "summary", label: "Summary" },
  { id: "by_car", label: "By Vehicle" },
  { id: "by_category", label: "By Category" },
  { id: "by_month", label: "By Month" },
] as const;
export type PnlViewId = (typeof PNL_VIEWS)[number]["id"];

export const PRESETS: { id: PnlPreset; label: string }[] = [
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "last_30", label: "Last 30 Days" },
  { id: "ytd", label: "YTD" },
  { id: "all_time", label: "All Time" },
  { id: "custom", label: "Custom" },
];

type CarSort = "label" | "revenueCents" | "expenseCents" | "fixedCents" | "netCents" | "allTimeRevenueCents" | "allTimeNetCents" | "daysRented" | "utilizationPct" | "paybackPct";

export function money(cents: number | null): string {
  if (cents === null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function netIsPartial(month: OwnerPnlView["current"]): boolean {
  return !month.feesComplete && month.revenueComplete && month.expensesComplete && month.refundsComplete;
}

function netCell(month: OwnerPnlView["current"]): string {
  if (netIsPartial(month)) return "Partial";
  return money(month.netCents);
}

export function downloadCsv(view: OwnerPnlView) {
  const blob = new Blob([ownerPnlViewCsv(view)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `owner-pnl-${view.from}-to-${view.through}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const field = "rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm text-[#111114]";

export type OwnerPnlParams = {
  preset: PnlPreset;
  from: string;
  through: string;
  vehicleId: string;
  driverId: string;
  source: string;
  category: string;
  /**
   * Eastern Time day the read is for (useEasternDay). A new day re-reads, and a
   * response read on an earlier day is never shown: This Month on Dec 1 is
   * December, even on a page opened Nov 30.
   */
  day?: string;
  /** Also return every income line, so the Revenue ledger does not read again. */
  collectLines?: boolean;
};

/** The one Owner P&L read. Refreshes when an expense is added or edited. */
export function useOwnerPnlView(params: OwnerPnlParams, enabled = true) {
  const read = useServerFn(getOwnerPnlView);
  const { preset, from, through, vehicleId, driverId, source, category, day = "", collectLines = false } = params;
  const [reading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  // The response is tagged with every param it was read for (keyed-read.ts): a
  // new period, filter or ET day shows Loading, never the last period's cards.
  const key = readKey({ preset, from: preset === "custom" ? from : "", through: preset === "custom" ? through : "", vehicleId, driverId, source, category, lines: collectLines ? "1" : "", day });
  const [stored, setStored] = useState<KeyedRead<OwnerPnlViewResponse> | null>(null);
  const [expensesTick, setExpensesTick] = useState(0);
  // Retry: the cards' Retry button, plus one automatic retry after a failed read
  // (a cold server right after a publish can fail or time out the first call).
  // It reuses the refresh tick, so a retry is just another refresh.
  const autoRetried = useRef(false);
  const retry = useCallback(() => setExpensesTick((n) => n + 1), []);
  useEffect(() => {
    const onChange = () => setExpensesTick((n) => n + 1);
    window.addEventListener(EXPENSES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (preset === "custom" && (!from || !through)) return;
    let cancelled = false;
    setLoading(true);
    setProblem(null);
    // The retry and a filter change wait. A second full read does not start
    // while this one is still in flight.
    void withOwnerPnlFlight(async () => {
      if (cancelled) return;
      try {
        const result = await read({
          data: {
            preset,
            from: preset === "custom" ? from : undefined,
            through: preset === "custom" ? through : undefined,
            vehicleId: vehicleId || null,
            driverId: driverId || null,
            source: (source || null) as OwnerIncomeSource | null,
            category: category || null,
            collectLines,
          },
        });
        if (cancelled) return;
        autoRetried.current = false;
        setStored({ key, value: result });
      } catch (error: unknown) {
        if (cancelled) return;
        if (!autoRetried.current) {
          autoRetried.current = true;
          window.setTimeout(() => { if (!cancelled) setExpensesTick((n) => n + 1); }, 1500);
          return;
        }
        setProblem(error instanceof Error ? error.message : "Admin P&L unavailable");
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, enabled, key, expensesTick]);

  // Only the response read for these exact params (period, filters, ET day) is ever shown.
  const response = readFor(stored, key);
  const loading = reading || (enabled && !response && !problem);
  const view = response?.status === "ready" ? response.view : null;
  return { response, view, loading, problem, retry };
}

/**
 * The Overview report. Compact Summary, By Vehicle, By Category or By Month: one
 * at a time, so the statement, the car table and the month table are never
 * all on screen together. All-time totals show only under All Time.
 */
export function OwnerPnlReport({
  view,
  pnlView,
  q = "",
  vehicleText,
}: {
  view: OwnerPnlView;
  pnlView: PnlViewId;
  /** Accounting toolbar search: narrows the By Vehicle, By Category and renter tables, never the totals. */
  q?: string;
  vehicleText?: Map<string, string>;
}) {
  const [sort, setSort] = useState<CarSort>("netCents");
  const [sortDesc, setSortDesc] = useState(true);
  const cars = useMemo(() => sortCars(searchCars(view.cars, q, vehicleText), sort, sortDesc), [view, sort, sortDesc, q, vehicleText]);
  const renterRows = useMemo(() => searchRows(view.renters, q, (r) => r.name), [view, q]);
  const categoryRows = useMemo(() => searchRows(view.current.expenses, q, (r) => r.label), [view, q]);
  const allTime = view.preset === "all_time";
  const lines = [
    ["Revenue", money(view.current.revenueCents), money(view.previous?.revenueCents ?? null), money(view.change?.revenueCents ?? null)],
    ["Refunds", money(view.current.refundsCents), money(view.previous?.refundsCents ?? null), money(view.change?.refundsCents ?? null)],
    ["Expenses", money(view.current.expenseCents), money(view.previous?.expenseCents ?? null), money(view.change?.expenseCents ?? null)],
    ...fixedLines(view),
    ["Fees", view.companyFeesCents === null ? "Unavailable" : money(view.companyFeesCents), view.priorCompanyFeesCents === null ? "-" : money(view.priorCompanyFeesCents), feeChange(view)],
    ["Net", netCell(view.current), view.previous ? netCell(view.previous) : "-", money(view.change?.netCents ?? null)],
  ] as const;

  function toggleSort(key: CarSort) {
    if (sort === key) setSortDesc((value) => !value);
    else {
      setSort(key);
      setSortDesc(key !== "label");
    }
  }

  return (
    <div className="owner-pnl space-y-5" data-testid="owner-pnl-report">
      <style>{PRINT_CSS}</style>
      {/* Summary | By Vehicle | By Category | By Month, Export CSV and Print live in the Accounting toolbar (t874u). */}
      {/* The range ("Dec 1 to Dec 31 vs Nov 1 to Nov 30") is on the Accounting summary line, one compact line under the cards (t918u). */}
      {!view.current.revenueComplete && <p className="text-sm text-[#D03020]">Revenue Is Incomplete. Amounts that depend on it are left blank.</p>}
      {!view.current.expensesComplete && <p className="text-sm text-[#D03020]">Expenses Are Incomplete. Amounts that depend on them are left blank.</p>}
      {!view.current.refundsComplete && <p className="text-sm text-[#D03020]">Refunds Are Incomplete. Amounts that depend on them are left blank.</p>}
      {view.current.unmatched.length > 0 && <p className="text-sm text-[#D03020]">Partial Coverage. A recorded Stripe payment has no Payment Intent, charge, invoice, or payment reference, so it is excluded.</p>}
      {(netIsPartial(view.current) || (view.previous && netIsPartial(view.previous))) && <p className="text-sm text-[#D03020]">Stripe fees are Unavailable, so the net is Partial.</p>}
      {!view.feesInNet && <p className="text-sm text-[#55555E]">Stripe fees stay on the company total. This filtered net does not subtract them.</p>}

      {/* All-time totals are not repeated here: under All Time the Accounting cards above ARE all-time, and under any other period they stay hidden (t870u). The CSV keeps its all-time columns. */}

      {pnlView === "summary" && (
        <>
          <Section title="Revenue Vs Expenses" hint={view.trendCapped ? "The latest 36 months." : "Each month up to this period."}>
            <TrendChart points={view.trend} />
          </Section>
          <Section title="P&L Statement" hint="This period beside the prior period of the same length.">
            <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
              <table className="w-full text-sm">
                <thead className="bg-[#FAFAFB] text-left">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Line</th>
                    <th className="px-4 py-2.5 font-medium text-right">This Period</th>
                    <th className="px-4 py-2.5 font-medium text-right">Prior Period</th>
                    <th className="px-4 py-2.5 font-medium text-right">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map(([label, current, previous, change]) => (
                    <tr key={label} className="border-t border-[#EDEDF0]">
                      <td className="px-4 py-3 font-medium">{label}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{current}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{previous}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{change}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </AdminTableScroll>
            <p className="text-sm text-[#55555E]">
              Unattributed Revenue {money(view.current.unattributedRevenueCents)} · Held Funds Excluded {money(view.current.depositsExcludedCents)} · Held Funds Returned {money(view.current.depositRefundsExcludedCents)}
            </p>
          </Section>

          <Section title="Income By Source" hint="Stripe is the verified charge. Cash App, Zelle, Venmo, wire, and cash are recorded payments. A shared reference is counted once.">
            {view.current.sources.length === 0 ? <Empty>Source totals are blank until income is complete.</Empty> : (
              <SimpleTable headers={["Source", "This Range"]} rows={view.current.sources.map((row) => [row.label, money(row.cents)])} />
            )}
          </Section>

          <Section title="Revenue By Renter" hint="Renter name only. Income in this range that could be tied to one renter.">
            {renterRows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Renter Totals In This Range"}</Empty> : (
              <SimpleTable headers={["Renter", "Revenue"]} rows={renterRows.map((row) => [row.name, money(row.revenueCents)])} />
            )}
          </Section>

          <Section title="Receivables" hint="Open and overdue amounts are unpaid charges on file today. Held funds stay off the net.">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Headline label="Open" value={money(view.receivables.openCents)} detail={`${view.receivables.openCount} ${view.receivables.openCount === 1 ? "Charge" : "Charges"}`} />
              <Headline label="Overdue" value={money(view.receivables.overdueCents)} detail={`${view.receivables.overdueCount} ${view.receivables.overdueCount === 1 ? "Charge" : "Charges"}`} />
              <Headline label="Unpaid" value={money(view.receivables.unpaidCents)} />
              <Headline label="Held Funds" value={money(view.receivables.depositsHeldCents)} detail={`${view.receivables.depositCount} ${view.receivables.depositCount === 1 ? "Rental" : "Rentals"}`} />
            </div>
          </Section>

          <Section title="Unattributed Revenue" hint="Payments with no car and no renter, plus Stripe charges that named more than one car or none. Read only.">
            {view.unattributed.length === 0 ? <Empty>No Unattributed Payments In This Range</Empty> : (
              <SimpleTable headers={["Date", "Amount", "Source", "Reference"]} rows={view.unattributed.map((row) => [formatDateUs(row.date), money(row.amountCents), row.source, row.reference])} />
            )}
          </Section>
        </>
      )}

      {pnlView === "by_month" && (
        <>
          <Section title="Monthly Performance" hint={view.trendCapped ? "The latest 36 months." : "Revenue, expenses, fixed costs, and net for each month in view."}>
            <TrendChart points={view.trend} />
            {view.trend.length > 0 && (
              <SimpleTable
                headers={view.fixed ? ["Month", "Revenue", "Expenses", "Fixed Costs", "Net"] : ["Month", "Revenue", "Expenses", "Net"]}
                rows={view.trend.map((point) => view.fixed
                  ? [point.label, money(point.revenueCents), money(point.expenseCents), money(point.fixedCents ?? 0), money(point.netCents)]
                  : [point.label, money(point.revenueCents), money(point.expenseCents), money(point.netCents)])}
              />
            )}
          </Section>
        </>
      )}

      {pnlView === "by_category" && (
        <Section title="Category Breakdown" hint="Grouped by the category on each vehicle expense. A linked service and its expense count once.">
          {categoryRows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Expenses In This Range"}</Empty> : (
            <SimpleTable headers={["Category", "This Range"]} rows={categoryRows.map((row) => [row.label, money(row.cents)])} />
          )}
        </Section>
      )}

      {pnlView === "by_car" && (
        <>
          <Section title="Vehicle Profitability" hint={allTime ? "All-time totals per vehicle. Stripe fees are not split by vehicle. Payback is all-time net divided by purchase price." : "Totals for this period. Days rented and idle are inside the period. Stripe fees are not split by vehicle."}>
            {cars.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Vehicle Totals In This Range"}</Empty> : (
              <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
                <table className="w-full text-sm">
                  <thead className="bg-[#FAFAFB] text-left">
                    <tr>
                      <SortHead label="Vehicle" active={sort === "label"} onClick={() => toggleSort("label")} />
                      <SortHead label="Revenue" align="right" active={sort === "revenueCents"} onClick={() => toggleSort("revenueCents")} />
                      <SortHead label="Expenses" align="right" active={sort === "expenseCents"} onClick={() => toggleSort("expenseCents")} />
                      {view.fixed ? <SortHead label="Fixed Costs" align="right" active={sort === "fixedCents"} onClick={() => toggleSort("fixedCents")} /> : null}
                      <th className="px-3 py-2.5 font-medium text-right">Fees</th>
                      <SortHead label="Net" align="right" active={sort === "netCents"} onClick={() => toggleSort("netCents")} />
                      {allTime ? <SortHead label="Payback" align="right" active={sort === "paybackPct"} onClick={() => toggleSort("paybackPct")} /> : null}
                      <SortHead label="Days Rented" align="right" active={sort === "daysRented"} onClick={() => toggleSort("daysRented")} />
                      <th className="px-3 py-2.5 font-medium text-right">Days Idle</th>
                      <SortHead label="Utilization" align="right" active={sort === "utilizationPct"} onClick={() => toggleSort("utilizationPct")} />
                    </tr>
                  </thead>
                  <tbody>
                    {cars.map((row) => (
                      <tr key={row.id} className="border-t border-[#EDEDF0]">
                        <td className="min-w-0 max-w-[16rem] px-3 py-3">
                          <LinkedVehicleCell
                            vehicleId={row.id}
                            fallback={{ label: row.label, year: row.year, make: row.make, model: row.model, plate: row.plate, vinLast6: row.vinLast6 }}
                            thumbnailPath={row.thumbnailPath ?? null}
                          />
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(row.revenueCents)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(row.expenseCents)}</td>
                        {view.fixed ? <td className="px-3 py-3 text-right tabular-nums">{money(row.fixedCents ?? 0)}</td> : null}
                        <td className="px-3 py-3 text-right tabular-nums">-</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(row.netCents)}</td>
                        {allTime ? <td className="px-3 py-3 text-right tabular-nums">{row.paybackPct === null ? "-" : `${row.paybackPct}%`}</td> : null}
                        <td className="px-3 py-3 text-right tabular-nums">{row.daysRented}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{row.daysIdle}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{row.utilizationPct === null ? "-" : `${row.utilizationPct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminTableScroll>
            )}
          </Section>
        </>
      )}

      {view.notes.length > 0 && (
        <Section title="Notes">
          <ul className="space-y-1 text-sm text-[#55555E]">
            {view.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Headline({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-3">
      <div className="text-xs text-[#55555E]">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums text-[#111114]">{value}</div>
      {detail && <div className="text-xs text-[#55555E]">{detail}</div>}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-base font-semibold text-[#111114]">{title}</h3>
        {hint && <p className="text-sm text-[#55555E] mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-[#55555E]">{children}</p>;
}

function SimpleTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
      <table className="w-full text-sm">
        <thead className="bg-[#FAFAFB] text-left">
          <tr>
            {headers.map((header, index) => (
              <th key={header} className={`px-4 py-2.5 font-medium ${index > 0 ? "text-right" : ""}`}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row[0]}-${index}`} className="border-t border-[#EDEDF0]">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className={`px-4 py-3 ${cellIndex === 0 ? "font-medium" : "text-right tabular-nums"}`}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </AdminTableScroll>
  );
}

function SortHead({ label, onClick, active, align = "left" }: { label: string; onClick: () => void; active: boolean; align?: "left" | "right" }) {
  return (
    <th className={`px-3 py-2.5 font-medium ${align === "right" ? "text-right" : ""}`}>
      <button type="button" onClick={onClick} className={`print:hidden ${active ? "text-[#111114]" : ""}`}>{label}</button>
      <span className="hidden print:inline">{label}</span>
    </th>
  );
}

// Series colors (Dolmar t896u, then pastel per t900u, Nov 30 2026): Revenue
// yellow, Expenses red, Fixed Costs blue, Net green, all as soft pastels in the
// same hue families. Picked deep enough to read on white and far apart from
// each other (Expenses vs the losing-month rose most of all). The KPI card
// amounts keep their own strong green and red; only the chart is pastel.
export const PNL_SERIES_COLORS = {
  revenue: "#F2CC6B",
  expenses: "#F09A8E",
  fixed: "#9EBDF2",
  net: "#97D6A4",
  netLoss: "#F4A6C8",
} as const;
const PNL_REVENUE = PNL_SERIES_COLORS.revenue;
const PNL_EXPENSES = PNL_SERIES_COLORS.expenses;
const PNL_FIXED = PNL_SERIES_COLORS.fixed;
const PNL_NET = PNL_SERIES_COLORS.net;
const PNL_NET_LOSS = PNL_SERIES_COLORS.netLoss;

function TrendChart({ points }: { points: OwnerPnlView["trend"] }) {
  const max = Math.max(1, ...points.flatMap((point) => [Math.abs(point.revenueCents ?? 0), Math.abs(point.expenseCents ?? 0), Math.abs(point.fixedCents ?? 0), Math.abs(point.netCents ?? 0)]));
  const hasFixed = points.some((point) => point.fixedCents !== undefined);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastMonth = points[points.length - 1]?.month ?? "";
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [lastMonth, points.length]);
  if (points.length === 0) return <Empty>No Months In This Range</Empty>;
  return (
    <div className="rounded-xl border border-[#EDEDF0] bg-white p-3">
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-[#55555E]">
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2" style={{ backgroundColor: PNL_REVENUE }} /> Revenue</span>
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2" style={{ backgroundColor: PNL_EXPENSES }} /> Expenses</span>
        {hasFixed ? <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2" style={{ backgroundColor: PNL_FIXED }} /> Fixed Costs</span> : null}
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2" style={{ backgroundColor: PNL_NET }} /> Net</span>
      </div>
      {/* Columns share the full width evenly (min 3.5rem each), oldest left and the latest month at the far right (t913u). When more months than fit, it scrolls and opens at the right end. */}
      <div ref={scrollRef} className="overflow-x-auto" data-testid="pnl-trend-scroll">
        <div className="grid w-full items-end gap-3" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(3.5rem, 1fr))` }} data-testid="pnl-trend-grid">
          {points.map((point) => (
            <div key={point.month} className="flex min-w-0 flex-col items-center gap-1" data-month={point.month}>
              <div className="flex h-28 items-end gap-1">
                <Bar cents={point.revenueCents} max={max} color={PNL_REVENUE} title={`${point.label} Revenue ${money(point.revenueCents)}`} series="revenue" />
                <Bar cents={point.expenseCents} max={max} color={PNL_EXPENSES} title={`${point.label} Expenses ${money(point.expenseCents)}`} series="expenses" />
                {hasFixed ? <Bar cents={point.fixedCents ?? 0} max={max} color={PNL_FIXED} title={`${point.label} Fixed Costs ${money(point.fixedCents ?? 0)}`} series="fixed" /> : null}
                <Bar cents={point.netCents} max={max} color={(point.netCents ?? 0) < 0 ? PNL_NET_LOSS : PNL_NET} title={`${point.label} Net ${money(point.netCents)}`} series="net" />
              </div>
              <span className="text-[10px] text-[#55555E]">{point.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Bar({ cents, max, color, title, series }: { cents: number | null; max: number; color: string; title?: string; series?: string }) {
  const height = cents === null ? 0 : Math.max(2, Math.round((Math.abs(cents) / max) * 112));
  return <div className="w-2 rounded-sm" style={{ height, backgroundColor: color }} title={title} aria-label={title} data-series={series} />;
}

function fixedLines(view: OwnerPnlView): readonly (readonly [string, string, string, string])[] {
  const fx = view.fixed;
  if (!fx || !fx.current) return [];
  const cur = fx.current;
  const prev = fx.previous;
  const row = (label: string, pick: (line: NonNullable<typeof cur>) => number) => [
    label,
    money(pick(cur)),
    prev ? money(pick(prev)) : "-",
    prev ? money(pick(cur) - pick(prev)) : "-",
  ] as const;
  return [
    row("Fixed Costs", (l) => l.totalCents),
    row("Commercial Insurance", (l) => l.commercialCents),
    row("Renter Insurance", (l) => l.renterCents),
    row("GPS", (l) => l.gpsCents),
    row("Maintenance Reserve", (l) => l.reserveCents),
  ];
}

function feeChange(view: OwnerPnlView): string {
  if (view.companyFeesCents === null || view.priorCompanyFeesCents === null) return "-";
  return money(view.companyFeesCents - view.priorCompanyFeesCents);
}

function sortCars(rows: PnlCarRow[], sort: CarSort, desc: boolean): PnlCarRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    const left = a[sort];
    const right = b[sort];
    if (typeof left === "string" && typeof right === "string") return left.localeCompare(right);
    const av = typeof left === "number" ? left : Number.NEGATIVE_INFINITY;
    const bv = typeof right === "number" ? right : Number.NEGATIVE_INFINITY;
    return av - bv;
  });
  if (desc) copy.reverse();
  return copy;
}

const PRINT_CSS = `@media print {
  .owner-pnl, .owner-pnl * { color: #000 !important; background: #fff !important; }
  .owner-pnl table { width: 100%; border-collapse: collapse; }
  .owner-pnl th, .owner-pnl td { border-bottom: 1px solid #000; padding: 4px 8px 4px 0; }
  .owner-pnl section, .owner-pnl table { break-inside: avoid; }
}`;
