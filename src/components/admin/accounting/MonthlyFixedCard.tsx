import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarClock } from "lucide-react";
import { getFixedCosts } from "@/lib/fixed-costs.functions";
import { monthlyFixedCash, monthlyFixedDueText, type MonthlyFixedCash } from "@/lib/monthly-fixed-cash";
import { formatEarnings } from "@/lib/earnings-hub";
import { KpiCard } from "../KpiCard";

const money = (cents: number) => formatEarnings(cents, true);

export function MonthlyFixedCard({ refreshKey = 0, preview, embedded = false, billsOnly = false }: { refreshKey?: number; preview?: MonthlyFixedCash; embedded?: boolean; billsOnly?: boolean }) {
  const load = useServerFn(getFixedCosts);
  const q = useQuery({
    queryKey: ["monthly-fixed-cash", refreshKey],
    queryFn: () => load(),
    staleTime: 60_000,
    enabled: !preview,
  });
  const cash = preview ?? (q.data?.status === "ok" && q.data.report ? monthlyFixedCash(q.data.report) : undefined);
  if (!preview && (q.data?.status === "disabled" || q.data?.status === "setup_needed")) return null;
  const card = (
        <KpiCard
          title="Monthly Fixed"
          hint="Monthly"
          value={cash ? money(cash.totalCents) : undefined}
          icon={CalendarClock}
          tone="yellow"
          testId="monthly-fixed-card"
          valueTestId="monthly-fixed-value"
          loading={!preview && q.isLoading}
          valueNode={!preview && q.isLoading ? (
            <div aria-busy="true" data-testid="monthly-fixed-loading">
              <div className="mt-3 h-7 w-32 animate-pulse rounded-md bg-white/70" />
              <div className="mt-2 text-[12px] text-[#854D0E]">Loading</div>
            </div>
          ) : !preview && (q.isError || !cash) ? (
            <div className="mt-2 text-[15px] font-medium">Could Not Load</div>
          ) : undefined}
        />
  );
  if (embedded) return card;
  return (
    <div className="space-y-3" data-testid="monthly-fixed">
      {billsOnly ? null : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-stretch">
          {card}
        </div>
      )}
      {cash && cash.bills.length ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-white" data-testid="monthly-fixed-bills">
          <table className="w-full min-w-[480px] text-[13px]">
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                <th className="px-3 py-2 font-medium">Bill</th>
                <th className="px-3 py-2 text-center font-medium">Monthly</th>
                <th className="px-3 py-2 text-center font-medium">Due</th>
              </tr>
            </thead>
            <tbody>
              {cash.bills.map((bill) => (
                <tr key={bill.key} className="border-b border-[#F1F1F4] last:border-0" data-testid="monthly-fixed-bill">
                  <td className="px-3 py-2">{bill.label}</td>
                  <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(bill.monthlyCents)}</td>
                  <td className="px-3 py-2 text-center whitespace-nowrap">{monthlyFixedDueText(bill.dueDays) || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
