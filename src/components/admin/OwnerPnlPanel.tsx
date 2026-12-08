import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { searchCars, searchRows } from "@/lib/accounting-overview";
import { useServerFn } from "@tanstack/react-start";
import { EXPENSES_CHANGED_EVENT } from "@/lib/expenses-changed-event";
import { sortRows, vehicleSortText, ariaSortValue } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { AdminTableScroll } from "./AdminTableScroll";
import { SortHeaderButton } from "./SortableColumnHeader";
import { LinkedVehicleCell } from "./VehicleCell";
import { getOwnerPnlView } from "@/lib/owner-pnl.functions";
import { FIXED_COSTS_COPY, NET_GOAL_PER_CAR, formatDateUs, goalStatusLabel, type ProjectedCarNet } from "@/lib/fixed-costs";
import { ownerPnlViewCsv, type OwnerPnlView, type PnlCarRow, type PnlPreset } from "@/lib/owner-pnl-range";
import type { OwnerPnlViewResponse } from "@/lib/owner-pnl.server";
import { readFor, readKey, type KeyedRead } from "@/lib/keyed-read";
import { withOwnerPnlFlight } from "@/lib/owner-pnl-flight";
import type { OwnerIncomeSource } from "@/lib/owner-pnl";
import { EXPENSES_HELP } from "@/lib/earnings-hub";
import { attentionItems, factualNotes, rowIsZero, statementRows, visibleStatementRows, type AttentionItem, type StatementRow } from "@/lib/earnings-overview";
import { HelpTip } from "./accounting/HelpTip";
import { RESERVE_COLUMN_HELP, reserveRowTip } from "@/lib/reserve-balance";
import { STATUS_TEXT } from "@/lib/status-colors";

/**
 * Owner P&L, now Accounting > Overview for Owners (t870u). One Eastern Time
 * range, the prior period beside it. CSV and Print are built in the browser.
 * The read lives in useOwnerPnlView so Accounting fetches ONCE and the KPI
 * cards and this report show the same numbers. The period and the filters
 * are owned by Accounting (URL backed); this file only reads and renders.
 */

/** View switch (Dolmar, Nov 28 2026): one report at a time, same filters. */
export const PNL_VIEWS = [
  { id: "by_car", label: "By Vehicle" },
  { id: "by_category", label: "By Category" },
  { id: "by_month", label: "By Month" },
  { id: "by_source", label: "By Source" },
  { id: "by_renter", label: "By Renter" },
  { id: "summary", label: "Summary" },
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

type CarSort = "label" | "revenueCents" | "expenseCents" | "fixedCents" | "netCents" | "reserveBalanceCents" | "allTimeRevenueCents" | "allTimeNetCents" | "projectedNetCents" | "paybackPct";

export function money(cents: number | null): string {
  if (cents === null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function netIsPartial(month: OwnerPnlView["current"]): boolean {
  return !month.feesComplete && month.revenueComplete && month.expensesComplete && month.refundsComplete;
}

export function downloadCsv(view: OwnerPnlView, tollsCents?: number | null) {
  const blob = new Blob([ownerPnlViewCsv(view, tollsCents)], { type: "text/csv;charset=utf-8" });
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
  tollsCents,
  onFixedCosts,
}: {
  view: OwnerPnlView;
  pnlView: PnlViewId;
  /** Accounting toolbar search: narrows the By Vehicle, By Category and renter tables, never the totals. */
  q?: string;
  vehicleText?: Map<string, string>;
  /** Same toll and ticket cents the Earnings tiles subtract from Net. */
  tollsCents?: number | null;
  /** Opens Earnings > Expenses > Fixed > Vehicles. Passed for Owners only (Fixed is Owner only); no link without it. */
  onFixedCosts?: () => void;
}) {
  const [sort, setSort] = useState<CarSort>("netCents");
  const [sortDesc, setSortDesc] = useState(true);
  const cars = useMemo(() => sortCars(searchCars(view.cars, q, vehicleText), sort, sortDesc), [view, sort, sortDesc, q, vehicleText]);
  const renterRows = useMemo(() => searchRows(view.renters, q, (r) => r.name), [view, q]);
  const categoryRows = useMemo(() => searchRows(view.current.expenses, q, (r) => r.label), [view, q]);
  const allTime = view.preset === "all_time";
  const lines = useMemo(() => statementRows({ ...view, tollsCents }), [view, tollsCents]);
  const sourceRows = useMemo(() => searchRows(view.current.sources, q, (r) => r.label), [view, q]);
  const attention = attentionItems({
    openCents: view.receivables.openCents,
    openCount: view.receivables.openCount,
    depositsHeldCents: view.receivables.depositsHeldCents,
    depositCount: view.receivables.depositCount,
    unattributedRevenueCents: view.current.unattributedRevenueCents,
    unattributedCount: view.unattributed.length,
    depositsExcludedCents: view.current.depositsExcludedCents,
    depositRefundsExcludedCents: view.current.depositRefundsExcludedCents,
  });
  const notices = factualNotes(view.notes);

  const showReserve = !!view.reserveBalance?.known;
  // Projected Net / Mo comes with the Fixed Costs basis; without it the column is left out.
  const showProjected = !!view.fixed;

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
          <PnlStatement rows={lines} />
          <NeedsAttention view={view} items={attention} />
        </>
      )}

      {pnlView === "by_source" && (
        <Section title="Income By Source" help="Stripe is the verified charge. Cash App, Zelle, Venmo, wire, and cash are recorded payments. A shared reference is counted once." testId="pnl-by-source">
          {view.current.sources.length === 0 ? <Empty>Source totals are blank until income is complete.</Empty> : sourceRows.filter((row) => row.cents !== 0).length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Income In This Range"}</Empty> : (
            <SimpleTable
              limit={5}
              columns={[
                { key: "source", header: "Source", kind: "text", get: (row) => row.label, cell: (row) => row.label },
                { key: "range", header: "This Range", kind: "number", firstDir: "desc", align: "right", get: (row) => row.cents, cell: (row) => money(row.cents) },
              ]}
              rows={sourceRows.filter((row) => row.cents !== 0)}
              rowKey={(row) => row.label}
            />
          )}
        </Section>
      )}

      {pnlView === "by_renter" && (
        <Section title="Revenue By Renter" help="Renter name only. Income in this range that could be tied to one renter." testId="pnl-by-renter">
          {renterRows.filter((row) => row.revenueCents !== 0).length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Renter Totals In This Range"}</Empty> : (
            <SimpleTable
              limit={5}
              columns={[
                { key: "renter", header: "Renter", kind: "text", get: (row) => row.name, cell: (row) => row.name },
                { key: "revenue", header: "Revenue", kind: "number", firstDir: "desc", align: "right", get: (row) => row.revenueCents, cell: (row) => money(row.revenueCents) },
              ]}
              rows={renterRows.filter((row) => row.revenueCents !== 0)}
              rowKey={(row) => row.id}
            />
          )}
        </Section>
      )}

      {pnlView === "by_month" && (
        <Section title="Monthly Performance" help={view.trendCapped ? "The latest 36 months." : "Revenue, expenses, fixed costs, and net for each month in view."} testId="pnl-by-month">
          {view.trend.length === 0 ? <Empty>No Months In This Range</Empty> : (
            <SimpleTable
              columns={[
                { key: "month", header: "Month", kind: "date", get: (point) => point.month, cell: (point) => point.label },
                { key: "revenue", header: "Revenue", kind: "number", firstDir: "desc", align: "right", get: (point) => point.revenueCents, cell: (point) => money(point.revenueCents) },
                { key: "expenses", header: "Expenses", help: EXPENSES_HELP, kind: "number", firstDir: "desc", align: "right", get: (point) => point.expenseCents, cell: (point) => money(point.expenseCents) },
                ...(view.fixed ? [{ key: "fixed", header: "Fixed Costs", help: "Company costs counted by the day. Commercial insurance, GPS, and Spare Trackers are split across the cars.", kind: "number" as const, firstDir: "desc" as const, align: "right" as const, get: (point: OwnerPnlView["trend"][number]) => point.fixedCents ?? 0, cell: (point: OwnerPnlView["trend"][number]) => money(point.fixedCents ?? 0) }] : []),
                { key: "net", header: "Net", kind: "number", firstDir: "desc", align: "right", get: (point) => point.netCents, cell: (point) => money(point.netCents) },
              ]}
              rows={view.trend}
              rowKey={(point) => point.month}
            />
          )}
        </Section>
      )}

      {pnlView === "by_category" && (
        <Section title="Category Breakdown" help={`${EXPENSES_HELP} Grouped by the category on each vehicle expense. A linked service and its expense count once.`}>
          {categoryRows.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Expenses In This Range"}</Empty> : (
            <SimpleTable
              columns={[
                { key: "category", header: "Category", kind: "text", get: (row) => row.label, cell: (row) => row.label },
                { key: "range", header: "This Range", kind: "number", firstDir: "desc", align: "right", get: (row) => row.cents, cell: (row) => money(row.cents) },
              ]}
              rows={categoryRows}
              rowKey={(row) => row.label}
            />
          )}
        </Section>
      )}

      {pnlView === "by_car" && (
        <>
          <Section title="Vehicle Profitability" help={vehicleSectionHelp(allTime, showProjected, showReserve)}>
            {onFixedCosts ? (
              <button type="button" data-testid="pnl-fixed-costs-link" onClick={onFixedCosts} className="-mt-1 block text-[13px] font-semibold text-[#D03020] hover:underline print:hidden">
                See fixed costs per vehicle →
              </button>
            ) : null}
            {cars.length === 0 ? <Empty>{q.trim() ? "No Matches" : "No Vehicle Totals In This Range"}</Empty> : (
              <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
                <table className="w-full text-sm">
                  <thead className="bg-[#FAFAFB] text-left">
                    <tr>
                      <SortHead label="Vehicle" active={sort === "label"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("label")} />
                      <SortHead label="Revenue" align="right" active={sort === "revenueCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("revenueCents")} />
                      <SortHead label="Expenses" help={EXPENSES_HELP} align="right" active={sort === "expenseCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("expenseCents")} />
                      {view.fixed ? <SortHead label="Fixed Costs" align="right" active={sort === "fixedCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("fixedCents")} /> : null}
                      <th className="px-3 py-2.5 font-medium text-right"><span className="inline-flex items-center justify-end gap-1">Fees <HelpTip label="Fees" help="Stripe fees are not split by car, so this column stays blank." /></span></th>
                      <SortHead label="Net" align="right" active={sort === "netCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("netCents")} />
                      {showProjected ? <SortHead label="Projected Net / Mo" help={PROJECTED_NET_HELP} align="right" active={sort === "projectedNetCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("projectedNetCents")} /> : null}
                      {showReserve ? <SortHead label="Reserve" help={RESERVE_COLUMN_HELP} align="right" active={sort === "reserveBalanceCents"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("reserveBalanceCents")} /> : null}
                      {allTime ? <SortHead label="Payback" align="right" active={sort === "paybackPct"} dir={sortDesc ? "desc" : "asc"} onClick={() => toggleSort("paybackPct")} /> : null}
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
                        {showProjected ? <td className="px-3 py-3 text-right tabular-nums" data-testid="pnl-car-projected"><ProjectedNetCell projected={row.projected} /></td> : null}
                        {showReserve ? (
                          <td className="px-3 py-3 text-right tabular-nums" data-testid="pnl-car-reserve" title={row.reserve ? reserveRowTip(row.reserve, money) : undefined}>
                            <span className="cursor-help underline decoration-dotted decoration-[#B4B4BC] underline-offset-4" style={{ color: (row.reserveBalanceCents ?? 0) > 0 ? STATUS_TEXT.green : undefined }}>{money(row.reserveBalanceCents ?? 0)}</span>
                          </td>
                        ) : null}
                        {allTime ? <td className="px-3 py-3 text-right tabular-nums">{row.paybackPct === null ? "-" : `${row.paybackPct}%`}</td> : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminTableScroll>
            )}
            {showReserve && cars.length > 0 ? <p className="mt-2 text-[12px] text-[#8A8A93]" data-testid="pnl-reserve-note">Reserve is the all-time balance through today. The other columns show the selected period.</p> : null}
          </Section>
        </>
      )}

      {notices.length > 0 && (
        <ul className="space-y-1 text-[13px] text-[#55555E]" data-testid="pnl-notices">
          {notices.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Column help. The figure is the Fixed Costs page's Projected Profit, so the two always agree. */
export const PROJECTED_NET_HELP = `What this car should net in a month at today's rates: its Rent minus its Monthly Cost (insurance, GPS and the reserve). It is the same figure as ${FIXED_COSTS_COPY.colRevenue} on Expenses > Fixed > Vehicles. A monthly projection, so it does not change with the selected period. ${FIXED_COSTS_COPY.goalMet} or ${FIXED_COSTS_COPY.goalBelow} compares it with the car's net goal, ${money(NET_GOAL_PER_CAR * 100)} a month unless an override is set. A car with no rent or rate shows a dash.`;

export function vehicleSectionHelp(allTime: boolean, projected: boolean, reserve: boolean): string {
  const period = allTime
    ? "All-time Revenue, Expenses, Fixed Costs and Net per vehicle. Payback is all-time net divided by purchase price."
    : "Revenue, Expenses, Fixed Costs and Net per vehicle for this period.";
  return [
    period,
    "Stripe fees are not split by vehicle.",
    projected ? "Projected Net / Mo is a monthly projection from today's rates and ignores the period." : "",
    reserve ? "Reserve is the all-time balance." : "",
    "Days rented, days idle and utilization are on the Performance tab.",
  ].filter(Boolean).join(" ");
}

/** Projected Net / Mo with the goal under it: the Fixed Costs Goal wording, in the shared palette. */
export function ProjectedNetCell({ projected }: { projected: ProjectedCarNet | undefined }) {
  if (!projected || projected.netCents === null) return <span className="text-[#55555E]">-</span>;
  const label = goalStatusLabel(projected.status);
  const tone = projected.status === "met" ? STATUS_TEXT.green : projected.status === "below" ? STATUS_TEXT.red : STATUS_TEXT.gray;
  const goalTip = `${FIXED_COSTS_COPY.netGoal}: ${money(projected.goalCents)} a month${projected.goalOverridden ? " (override)" : ""}`;
  return (
    <span className="inline-flex flex-col items-end leading-tight" title={goalTip}>
      <span style={projected.netCents < 0 ? { color: STATUS_TEXT.red } : undefined}>{money(projected.netCents)}</span>
      {label ? <span className="text-[11px] font-medium" style={{ color: tone }} data-testid="pnl-car-goal" data-goal={projected.status ?? ""}>{label}</span> : null}
    </span>
  );
}

function Section({ title, help, children, testId }: { title: string; help?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-3" data-testid={testId}>
      <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-[#111114]">
        {title}
        {help ? <HelpTip label={title} help={help} /> : null}
      </h3>
      {children}
    </section>
  );
}

function PnlStatement({ rows }: { rows: readonly StatementRow[] }) {
  const [showZeros, setShowZeros] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const parents = new Set(rows.flatMap((row) => (row.parentId ? [row.parentId] : [])));
  const top = rows.filter((row) => !row.parentId);
  const sorted = useTableSort(top, {
    line: { kind: "text", get: (row) => row.label },
    current: { kind: "number", firstDir: "desc", get: (row) => row.current },
    previous: { kind: "number", firstDir: "desc", get: (row) => row.previous },
    change: { kind: "number", firstDir: "desc", get: (row) => row.change },
  });
  const visible = new Set(visibleStatementRows(rows, { showZeros, expandedIds: expanded }).map((row) => row.id));
  const children = new Map<string, StatementRow[]>();
  for (const row of rows) {
    if (!row.parentId) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row);
    children.set(row.parentId, list);
  }
  const ordered: StatementRow[] = [];
  const append = (row: StatementRow) => {
    ordered.push(row);
    for (const child of children.get(row.id) ?? []) append(child);
  };
  for (const row of sorted.rows) append(row);
  const depthOf = (row: StatementRow) => {
    let depth = 0;
    let parentId = row.parentId;
    while (parentId) {
      depth += 1;
      parentId = rows.find((item) => item.id === parentId)?.parentId ?? null;
    }
    return depth;
  };
  const hasZero = rows.some((row) => !row.always && rowIsZero(row));
  return (
    <section className="space-y-3" data-testid="pnl-statement">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-[#111114]">
          P&L Statement
          <HelpTip label="P&L Statement" help="This period beside the prior period of the same length. Held funds stay off the net." />
        </h3>
        {hasZero ? (
          <button type="button" data-testid="pnl-show-zeros" onClick={() => setShowZeros((value) => !value)} className="text-[13px] font-semibold text-[#D03020]">
            {showZeros ? "Hide Zero Lines" : "Show Zero Lines"}
          </button>
        ) : null}
      </div>
      <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
        <table className="w-full text-sm">
          <thead className="bg-[#FAFAFB] text-left">
            <tr>
              <HeaderCell label="Line" {...sorted.header("line")} />
              <HeaderCell label="This Period" align="right" {...sorted.header("current")} />
              <HeaderCell label="Prior Period" align="right" {...sorted.header("previous")} />
              <HeaderCell label="Change" align="right" {...sorted.header("change")} />
            </tr>
          </thead>
          <tbody>
            {ordered.map((row) => {
              const shown = visible.has(row.id);
              const open = expanded.includes(row.id);
              const depth = depthOf(row);
              const pad = depth === 1 ? "pl-10" : depth >= 2 ? "pl-16" : "";
              return (
                <tr key={row.id} className={`${shown ? "" : "pnl-fold hidden"} border-t border-[#EDEDF0]`} data-fold={shown ? undefined : "1"} data-testid={`pnl-line-${row.id}`}>
                  <td className={`px-4 py-3 ${pad}`}>
                    <span className="inline-flex items-center gap-1.5">
                      {parents.has(row.id) ? (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={open ? `Hide ${row.label}` : `Show ${row.label}`}
                          data-testid={`pnl-expand-${row.id}`}
                          onClick={() => setExpanded((cur) => (open ? cur.filter((id) => id !== row.id) : [...cur, row.id]))}
                          className="grid h-5 w-5 place-items-center rounded text-[#55555E] hover:bg-[#F4F4F6]"
                        >
                          <ChevronRight className={`h-3.5 w-3.5 ${open ? "rotate-90" : ""}`} />
                        </button>
                      ) : null}
                      <span className={row.id === "net" ? "font-semibold" : "font-medium"}>{row.label}</span>
                      <HelpTip label={row.label} help={row.help} />
                    </span>
                  </td>
                  <td className={`px-4 py-3 text-right tabular-nums ${row.id === "net" ? "font-semibold" : ""}`}>{statementText(row.current)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{statementText(row.previous)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{statementText(row.change)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </AdminTableScroll>
    </section>
  );
}

function NeedsAttention({ view, items }: { view: OwnerPnlView; items: readonly AttentionItem[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-3" data-testid="pnl-attention">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#111114]">
          Needs Attention
          <HelpTip label="Needs Attention" help="Open charges are not due yet. Held funds stay off the net. Unattributed payments have no single car or renter. Overdue is the card above." />
        </span>
        {items.map((item) => (
          <span key={item.id} className="text-[13px] text-[#55555E]" data-testid={`pnl-attention-${item.id}`}>
            {item.label} <span className="font-semibold tabular-nums text-[#111114]">{money(item.cents)}</span>
            {item.detail ? <span className="text-[#8A8A93]"> · {item.detail}</span> : null}
          </span>
        ))}
        {view.unattributed.length > 0 ? (
          <button type="button" data-testid="pnl-attention-payments" onClick={() => setOpen((value) => !value)} className="text-[13px] font-semibold text-[#D03020]">
            {open ? "Hide Payments" : "Show Payments"}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-3">
          <SimpleTable
            columns={[
              { key: "date", header: "Date", kind: "date", get: (row) => row.date, cell: (row) => formatDateUs(row.date) },
              { key: "amount", header: "Amount", kind: "number", firstDir: "desc", align: "right", get: (row) => row.amountCents, cell: (row) => money(row.amountCents) },
              { key: "source", header: "Source", kind: "text", align: "right", get: (row) => row.source, cell: (row) => row.source },
              { key: "reference", header: "Reference", kind: "text", align: "right", get: (row) => row.reference, cell: (row) => row.reference },
            ]}
            rows={view.unattributed}
            rowKey={(row, index) => `${row.date}-${row.reference}-${index}`}
          />
        </div>
      ) : null}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-[#55555E]">{children}</p>;
}

function statementText(value: number | string | null): string {
  if (typeof value === "string") return value;
  return money(value);
}

type SimpleColumn<T> = {
  key: string;
  header: string;
  help?: string;
  kind: "text" | "number" | "date" | "status";
  firstDir?: "asc" | "desc";
  align?: "left" | "right";
  get: (row: T) => unknown;
  cell: (row: T) => ReactNode;
};

function SimpleTable<T>({ columns, rows, rowKey, limit }: { columns: SimpleColumn<T>[]; rows: readonly T[]; rowKey: (row: T, index: number) => string; limit?: number }) {
  const spec = Object.fromEntries(columns.map((column) => [column.key, { kind: column.kind, get: column.get, firstDir: column.firstDir }]));
  const amountKey = columns.find((column) => column.kind === "number")?.key;
  const sorted = useTableSort(rows, spec, limit && amountKey ? { initial: { key: amountKey, dir: "desc" } } : undefined);
  const [showAll, setShowAll] = useState(false);
  const capped = limit != null && sorted.rows.length > limit;
  return (
    <div className="space-y-2">
      <AdminTableScroll className="rounded-xl border border-[#EDEDF0]">
        <table className="w-full text-sm">
          <thead className="bg-[#FAFAFB] text-left">
            <tr>
              {columns.map((column) => (
                <HeaderCell
                  key={column.key}
                  label={column.header}
                  help={column.help}
                  align={column.align === "right" ? "right" : "left"}
                  {...sorted.header(column.key)}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.rows.map((row, index) => {
              const folded = capped && !showAll && index >= (limit ?? 0);
              return (
                <tr key={rowKey(row, index)} className={`${folded ? "pnl-fold hidden" : ""} border-t border-[#EDEDF0]`} data-fold={folded ? "1" : undefined}>
                  {columns.map((column) => (
                    <td key={column.key} className={`px-4 py-3 ${column.align === "right" ? "text-right tabular-nums" : "font-medium"}`}>{column.cell(row)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </AdminTableScroll>
      {capped ? (
        <button type="button" data-testid="pnl-show-all" onClick={() => setShowAll((value) => !value)} className="text-[13px] font-semibold text-[#D03020]">
          {showAll ? "Show Less" : "Show All"}
        </button>
      ) : null}
    </div>
  );
}

function HeaderCell({ label, help, onClick, active, dir, align = "left" }: { label: string; help?: string; onClick: () => void; active: boolean; dir?: "asc" | "desc"; align?: "left" | "right" }) {
  return (
    <th scope="col" aria-sort={ariaSortValue(active, dir)} className={`px-4 py-2.5 font-medium ${align === "right" ? "text-right" : ""}`}>
      <span className={`inline-flex items-center gap-1 print:hidden ${align === "right" ? "justify-end" : ""}`}>
        <SortHeaderButton label={label} active={active} dir={active ? dir : undefined} align="left" onClick={onClick} />
        {help ? <HelpTip label={label} help={help} /> : null}
      </span>
      <span className="hidden print:inline">{label}</span>
    </th>
  );
}

function SortHead({ label, help, onClick, active, dir, align = "left" }: { label: string; help?: string; onClick: () => void; active: boolean; dir?: "asc" | "desc"; align?: "left" | "right" }) {
  return (
    <th scope="col" aria-sort={ariaSortValue(active, dir)} className={`px-3 py-2.5 font-medium ${align === "right" ? "text-right" : ""}`}>
      <span className={`inline-flex items-center gap-1 print:hidden ${align === "right" ? "w-full justify-end" : ""}`}>
        <SortHeaderButton label={label} active={active} dir={active ? dir : undefined} align="left" onClick={onClick} />
        {help ? <HelpTip label={label} help={help} /> : null}
      </span>
      <span className="hidden print:inline">{label}</span>
    </th>
  );
}

function sortCars(rows: PnlCarRow[], sort: CarSort, desc: boolean): PnlCarRow[] {
  if (sort === "label") {
    return sortRows(
      rows,
      (row) => vehicleSortText({ year: row.year, make: row.make, model: row.model, label: row.label, plate: row.plate, vinLast6: row.vinLast6 }),
      "text",
      desc ? "desc" : "asc",
    );
  }
  const copy = [...rows];
  copy.sort((a, b) => {
    const left = a[sort];
    const right = b[sort];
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
  .owner-pnl tr.pnl-fold { display: table-row !important; }
}`;
