import { useEffect, useState } from "react";
import { SegmentPills } from "./AccountingToolbar";
import { useServerFn } from "@tanstack/react-start";
import { listExpensePage, type ExpensePageRow } from "@/lib/accounting-expenses.functions";
import { donutTotalFontPx, expensesByCategory, type ExpenseCategorySlice } from "@/lib/expense-category-breakdown";
import { EXPENSES_CHANGED_EVENT } from "@/lib/expenses-changed-event";
import { ledgerRequest, type LedgerParams } from "./ExpenseLedger";
import { money } from "./labels";

function Donut({ total, slices }: { total: number; slices: ExpenseCategorySlice[] }) {
  const size = 172;
  const stroke = 14;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gap = 2;
  let offset = 0;
  const denom = total > 0 ? total : 1;
  const totalLabel = money(total);
  const hole = size - stroke * 2;
  const textMax = hole - 32;
  return (
    <div className="relative mx-auto shrink-0" style={{ width: size, height: size }} data-testid="expenses-category-donut">
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#F1F5F9" strokeWidth={stroke} fill="none" />
        {slices.map((slice) => {
          if (slice.amount <= 0) return null;
          const len = (slice.amount / denom) * c;
          const dash = Math.max(0, len - gap);
          const el = (
            <circle
              key={slice.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={slice.color}
              strokeWidth={stroke}
              fill="none"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center px-3">
        <div className="text-center" style={{ maxWidth: textMax }}>
          <div
            className="font-bold tracking-tight tabular-nums leading-none text-[#111114] whitespace-nowrap"
            style={{ fontSize: donutTotalFontPx(totalLabel) }}
            data-testid="expenses-category-donut-total"
          >
            {totalLabel}
          </div>
          <div className="mt-1.5 text-[11px] font-semibold text-[#8A8A93]">Total</div>
        </div>
      </div>
    </div>
  );
}

export function ExpensesByCategory({
  params,
  refreshKey,
  previewRows,
  fixedCents = 0,
}: {
  params: LedgerParams;
  refreshKey: number;
  previewRows?: ExpensePageRow[];
  /** Insurance and GPS for the period, so the Operating donut matches the Operating card. */
  fixedCents?: number;
}) {
  const read = useServerFn(listExpensePage);
  const [rows, setRows] = useState<ExpensePageRow[]>(previewRows ?? []);
  const [loading, setLoading] = useState(!previewRows);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const onChange = () => setTick((n) => n + 1);
    window.addEventListener(EXPENSES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, onChange);
  }, []);
  const filterKey = JSON.stringify({ ...params, sort: null, dir: null, page: null });
  useEffect(() => {
    if (previewRows) {
      setRows(previewRows);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const all: ExpensePageRow[] = [];
      try {
        for (let page = 1; page <= 400; page++) {
          const res = await read({ data: ledgerRequest(params, { page, pageSize: 100 }) });
          all.push(...res.rows);
          if (page >= res.pages) break;
        }
        if (!cancelled) setRows(all);
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // filterKey covers the list filters; sort and page do not change the category totals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, filterKey, refreshKey, tick, previewRows]);

  const [scope, setScope] = useState<"operating" | "all">("operating");
  const { total, slices } = expensesByCategory(rows, scope, scope === "operating" ? fixedCents : 0);
  if (loading) return <p className="text-sm text-[#55555E]" data-testid="expenses-category-loading">Loading</p>;
  if (!rows.length) return null;

  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-4 sm:px-5" data-testid="expenses-by-category">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-[#111114]">Expenses By Category</h2>
        <SegmentPills label="Category Scope" testId="expenses-category-scope" items={[{ id: "operating", label: "Operating" }, { id: "all", label: "All" }] as const} value={scope} onChange={setScope} />
      </div>
      {!slices.length ? <p className="mt-4 text-sm text-[#55555E]">No Operating Costs</p> : null}
      {slices.length ? <div className="mt-4 flex flex-col gap-5 lg:flex-row lg:items-center">
        <Donut total={total} slices={slices} />
        <ul className="min-w-0 flex-1 space-y-2.5" data-testid="expenses-category-bars">
          {slices.map((slice) => (
            <li key={slice.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)_7.5rem_3.5rem]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} />
                <span className="truncate text-[13px] font-medium text-[#111114]">{slice.label}</span>
              </div>
              <div className="hidden h-2.5 overflow-hidden rounded-full bg-[#F1F5F9] sm:block">
                <span className="block h-full rounded-full" style={{ width: `${Math.min(100, slice.pct)}%`, backgroundColor: slice.color }} />
              </div>
              <span className="text-right text-[13px] font-semibold tabular-nums whitespace-nowrap text-[#111114]">{money(slice.amount)}</span>
              <span className="text-right text-[12px] tabular-nums text-[#55555E]">{slice.pct}%</span>
            </li>
          ))}
        </ul>
      </div> : null}
    </section>
  );
}
