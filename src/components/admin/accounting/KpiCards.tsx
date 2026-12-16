import { PiggyBank, Receipt, RefreshCw, TrendingUp, X, type LucideIcon } from "lucide-react";
import { profitTone } from "@/lib/accounting-kpis";
import type { KpiCardStatus, ScopedKpis } from "@/lib/accounting-kpi-scope";
import { EXPENSES_HELP } from "@/lib/earnings-hub";
import { HelpTip } from "./HelpTip";
import { KPI_BAR_HOST_CLASS, KpiTopBar } from "./KpiTopBar";
import { STATUS_TEXT } from "@/lib/status-colors";

function money(cents: number | null): string {
  if (cents === null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const TONE = { good: { color: STATUS_TEXT.green }, bad: { color: STATUS_TEXT.red }, muted: { color: "#55555E" } } as const;

/**
 * Revenue, Expenses, Profit. Three equal white cards from ONE AccountingKpis
 * (accounting-kpis.ts), narrowed to the list on screen by scopedKpis when a
 * search or list-only filter is on. Sits under the toolbar, so every card
 * follows the tabs, Search and Filters above it. Each card is only its icon,
 * label and amount: no subtitle or breakdown lines (Dolmar t1160u, Dec 15 2026).
 */
export function KpiCards({ kpis, status, filtered, onClear, onRetry }: {
  kpis: ScopedKpis | null;
  /** loading and error never show "-": Loading, or Could Not Load with Retry (kpiCardStatus). */
  status: KpiCardStatus;
  onRetry?: () => void;
  /** Active search and filter labels; shows the muted Filtered line when not empty. */
  filtered?: string[];
  onClear?: () => void;
}) {
  const k = status === "ready" ? kpis : null;
  const cards: { id: "revenue" | "expenses" | "profit"; label: string; icon: LucideIcon; value: number | null; tone: keyof typeof TONE }[] = [
    { id: "revenue", label: "Revenue", icon: TrendingUp, value: k?.revenueCents ?? null, tone: "good" },
    { id: "expenses", label: "Expenses", icon: Receipt, value: k?.expensesCents ?? null, tone: "bad" },
    { id: "profit", label: "Profit", icon: PiggyBank, value: k?.profitCents ?? null, tone: profitTone(k?.profitCents ?? null) },
  ];
  return (
    <div className="space-y-2" data-testid="accounting-kpi-block">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-stretch" data-testid="accounting-kpis">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.id} className={`${KPI_BAR_HOST_CLASS} flex h-full min-w-0 flex-col rounded-xl border border-[#EDEDF0] bg-white px-5 py-4`} data-testid={`accounting-kpi-${card.id}`}>
              <KpiTopBar tone={card.tone === "bad" ? "red" : card.tone === "good" ? "green" : "neutral"} />
              <div className="flex items-center gap-2.5">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F4F4F6] text-[#55555E]" data-testid={`accounting-kpi-icon-${card.id}`}>
                  <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#55555E]">
                  <span>{card.label}</span>
                  {card.id === "expenses" ? <HelpTip label="Expenses" help={EXPENSES_HELP} /> : null}
                </div>
              </div>
              {status === "ready" ? (
                <div className="mt-2 truncate text-[26px] font-semibold tabular-nums" style={TONE[card.tone]} data-testid={`accounting-kpi-value-${card.id}`}>{money(card.value)}</div>
              ) : status === "loading" ? (
                <div aria-busy="true" data-testid={`accounting-kpi-loading-${card.id}`}>
                  <div className="mt-3 h-7 w-32 animate-pulse rounded-md bg-[#F0F0F2]" />
                  <div className="mt-2 text-[12px] text-[#8A8A93]">Loading</div>
                </div>
              ) : (
                <div data-testid={`accounting-kpi-error-${card.id}`}>
                  <div className="mt-2 text-[15px] font-medium text-[#55555E]">Could Not Load</div>
                  {onRetry ? (
                    <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#D03020] hover:underline" data-testid={`accounting-kpi-retry-${card.id}`}>
                      <RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {filtered && filtered.length ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#8A8A93]" data-testid="accounting-kpi-filtered">
          <span>Filtered: {filtered.join(" · ")}</span>
          {onClear ? (
            <button type="button" onClick={onClear} className="inline-flex items-center gap-0.5 font-medium text-[#D03020] hover:underline" data-testid="accounting-kpi-clear">
              <X className="h-3 w-3" aria-hidden="true" /> Clear
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
