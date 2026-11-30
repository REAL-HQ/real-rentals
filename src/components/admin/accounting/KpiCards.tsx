import type { AccountingKpis } from "@/lib/accounting-kpis";
import { profitTone } from "@/lib/accounting-kpis";

function money(cents: number | null): string {
  if (cents === null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const TONE = { good: "text-[#16A34A]", bad: "text-[#D03020]", muted: "text-[#55555E]" } as const;

/**
 * Revenue, Expenses, Profit. Three equal white cards from ONE AccountingKpis
 * (accounting-kpis.ts), for the period and filters in the Filters popover.
 */
export function KpiCards({ kpis, loading, period }: { kpis: AccountingKpis | null; loading: boolean; period: string }) {
  const k = kpis;
  const parts: string[] = [];
  if (k && k.basis === "owner_pnl") {
    if (k.operatingCents !== null) parts.push(`Operating ${money(k.operatingCents)}`);
    if (k.fixedCents) parts.push(k.reserveCents ? `Fixed ${money(k.fixedCents)} (Reserve ${money(k.reserveCents)})` : `Fixed ${money(k.fixedCents)}`);
    if (k.feesCents) parts.push(`Fees ${money(k.feesCents)}`);
  }
  const cards = [
    { id: "revenue", label: "Revenue", value: k?.revenueCents ?? null, tone: "good" as const, detail: k && k.refundsCents ? `Refunds ${money(k.refundsCents)}` : period },
    { id: "expenses", label: "Expenses", value: k?.expensesCents ?? null, tone: "bad" as const, detail: parts.length ? parts.join(" · ") : k?.basis === "vehicle_pl" ? "Expenses And Maintenance" : period },
    { id: "profit", label: "Profit", value: k?.profitCents ?? null, tone: profitTone(k?.profitCents ?? null), detail: k?.basis === "vehicle_pl" ? "Excludes Fees, Refunds, Fixed" : period },
  ];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="accounting-kpis">
      {cards.map((card) => (
        <div key={card.id} className="min-w-0 rounded-xl border border-[#EDEDF0] bg-white px-5 py-4" data-testid={`accounting-kpi-${card.id}`}>
          <div className="text-[13px] font-medium text-[#55555E]">{card.label}</div>
          <div className={`mt-1 truncate text-[26px] font-semibold tabular-nums ${loading ? "text-[#C8C8CE]" : TONE[card.tone]}`}>
            {loading && !k ? "-" : money(card.value)}
          </div>
          <div className="mt-0.5 truncate text-[12px] text-[#55555E]">{card.detail}</div>
        </div>
      ))}
    </div>
  );
}
