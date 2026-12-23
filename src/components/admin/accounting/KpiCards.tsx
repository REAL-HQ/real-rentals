import { Landmark, PiggyBank, Receipt, RefreshCw, TrendingUp, X } from "lucide-react";
import type { KpiCardStatus, ScopedKpis } from "@/lib/accounting-kpi-scope";
import { EXPENSES_HELP } from "@/lib/earnings-hub";
import { HelpTip } from "./HelpTip";
import { KpiCard, type KpiCardTone } from "../KpiCard";
import type { ReactNode } from "react";

function money(cents: number | null): string {
  if (cents === null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/**
 * Revenue, Expenses, Profit. Three equal pastel cards from ONE AccountingKpis
 * (accounting-kpis.ts), narrowed to the list on screen by scopedKpis when a
 * search or list-only filter is on. Sits under the toolbar, so every card
 * follows the tabs, Search and Filters above it. Each card is only its icon,
 * label and amount: no subtitle or breakdown lines (Dolmar t1160u, Dec 15 2026).
 * Earnings > Expenses splits operating costs from invested capital so Purchase
 * and Onboarding never pull Profit negative (Dolmar, Dec 23 2026).
 */
export function KpiCards({ kpis, status, filtered, onClear, onRetry, splitCapital = false, trailing }: {
  kpis: ScopedKpis | null;
  /** loading and error never show "-": Loading, or Could Not Load with Retry (kpiCardStatus). */
  status: KpiCardStatus;
  onRetry?: () => void;
  /** Active search and filter labels; shows the muted Filtered line when not empty. */
  filtered?: string[];
  onClear?: () => void;
  /** Expenses ledger: Revenue, Operating, Invested, Profit. */
  splitCapital?: boolean;
  trailing?: ReactNode;
}) {
  const k = status === "ready" ? kpis : null;
  const cards: { id: "revenue" | "expenses" | "invested" | "profit"; label: string; icon: typeof TrendingUp; value: number | null; tone: KpiCardTone }[] = splitCapital
    ? [
      { id: "revenue", label: "Revenue", icon: TrendingUp, value: k?.revenueCents ?? null, tone: "green" },
      { id: "expenses", label: "Operating", icon: Receipt, value: k?.expensesCents ?? null, tone: "red" },
      { id: "invested", label: "Invested", icon: Landmark, value: k?.investedCents ?? 0, tone: "blue" },
      { id: "profit", label: "Profit", icon: PiggyBank, value: k?.profitCents ?? null, tone: (k?.profitCents ?? 0) < 0 ? "red" : "green" },
    ]
    : [
      { id: "revenue", label: "Revenue", icon: TrendingUp, value: k?.revenueCents ?? null, tone: "green" },
      { id: "expenses", label: "Expenses", icon: Receipt, value: k?.expensesCents ?? null, tone: "red" },
      { id: "profit", label: "Profit", icon: PiggyBank, value: k?.profitCents ?? null, tone: (k?.profitCents ?? 0) < 0 ? "red" : "green" },
    ];
  const cols = splitCapital ? (trailing ? "sm:grid-cols-2 lg:grid-cols-5" : "sm:grid-cols-2 lg:grid-cols-4") : "sm:grid-cols-3";
  return (
    <div className="space-y-2" data-testid="accounting-kpi-block">
      <div className={`grid grid-cols-1 gap-3 ${cols} items-stretch`} data-testid="accounting-kpis">
        {cards.map((card) => (
          <KpiCard
            key={card.id}
            title={card.label}
            titleExtra={card.id === "expenses" ? <HelpTip label={card.label} help={EXPENSES_HELP} /> : null}
            icon={card.icon}
            tone={card.tone}
            testId={`accounting-kpi-${card.id}`}
            iconTestId={`accounting-kpi-icon-${card.id}`}
            valueTestId={`accounting-kpi-value-${card.id}`}
            value={status === "ready" ? money(card.value) : undefined}
            valueNode={status === "ready" ? undefined : status === "loading" ? (
              <div aria-busy="true" data-testid={`accounting-kpi-loading-${card.id}`}>
                <div className="mt-3 h-7 w-32 animate-pulse rounded-md bg-white/70" />
                <div className="mt-2 text-[12px]" style={{ color: card.tone === "red" ? "#991B1B" : card.tone === "green" ? "#166534" : "#1E40AF" }}>Loading</div>
              </div>
            ) : (
              <div data-testid={`accounting-kpi-error-${card.id}`}>
                <div className="mt-2 text-[15px] font-medium">Could Not Load</div>
                {onRetry ? (
                  <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium hover:underline" data-testid={`accounting-kpi-retry-${card.id}`}>
                    <RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry
                  </button>
                ) : null}
              </div>
            )}
          />
        ))}
        {trailing}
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
