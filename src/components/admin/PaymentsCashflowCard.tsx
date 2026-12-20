import type { PaymentsCashflowSummary } from "@/lib/payments-cashflow";

const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v % 1 ? 2 : 0 })}`;

const TONE = {
  collected: { bar: "#1F7F36", value: "#1F7F36" },
  upcoming: { bar: "#C93400", value: "#C93400" },
  overdue: { bar: "#D70015", value: "#D70015" },
  recovery: { bar: "#636366", value: "#3C3C43" },
} as const;

export function PaymentsCashflowCard({
  summary,
  onMonth,
}: {
  summary: PaymentsCashflowSummary;
  onMonth?: (monthKey: string) => void;
}) {
  const cells = [
    { key: "collected", label: "Collected", value: summary.collected, hint: `${summary.monthName} Received So Far`, tone: TONE.collected },
    { key: "upcoming", label: "Upcoming", value: summary.upcoming, hint: `Remaining Due In ${summary.monthName}`, tone: TONE.upcoming },
    { key: "overdue", label: "Overdue", value: summary.overdue, hint: `${summary.overdueRenters} ${summary.overdueRenters === 1 ? "Renter" : "Renters"} · ${summary.failedCharges} Failed ${summary.failedCharges === 1 ? "Charge" : "Charges"}`, tone: TONE.overdue },
    { key: "recovery", label: "Recovery", value: summary.recovery, hint: `${summary.recoveryRenters} ${summary.recoveryRenters === 1 ? "Renter" : "Renters"} · Past Balance`, tone: TONE.recovery },
  ] as const;
  return (
    <section className="mb-4 overflow-hidden rounded-2xl border border-[#EDEDF0] bg-white" data-testid="payments-cashflow-card">
      <div className="grid grid-cols-2 xl:grid-cols-4">
        {cells.map((cell) => (
          <div
            key={cell.key}
            className="min-w-0 border-t-[3px] border-[#EDEDF0] px-4 py-3 xl:border-r xl:last:border-r-0"
            style={{ borderTopColor: cell.tone.bar }}
            data-testid={`payments-kpi-${cell.key}`}
          >
            <div
              className="mt-2 font-semibold tabular-nums whitespace-nowrap"
              style={{ color: cell.tone.value, fontSize: "clamp(1.05rem, 1.6vw, 1.55rem)" }}
              title={usd(cell.value)}
            >
              {usd(cell.value)}
            </div>
            <div className="text-[12px] font-medium text-[#111114]">{cell.label}</div>
            <div className="truncate text-[11px] text-[#8A8A93]">{cell.hint}</div>
          </div>
        ))}
      </div>
      <div className="border-t border-[#EDEDF0] px-4 py-3" data-testid="payments-month-status">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-[#111114]">{summary.year} Monthly Status</div>
          <div className="flex items-center gap-3 text-[11px] text-[#8A8A93]">
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#1F7F36]" /> Collected</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#C93400]" /> Pending</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#D70015]" /> Overdue</span>
          </div>
        </div>
        <div className="grid grid-cols-12 gap-1">
          {summary.months.map((month) => {
            const mark = month.kind === "collected" ? "✓" : month.kind === "overdue" ? "!" : month.kind === "pending" ? "●" : "";
            const color = month.kind === "collected" ? "#1F7F36" : month.kind === "overdue" ? "#D70015" : month.kind === "pending" ? "#C93400" : "#C7C7CC";
            const fill = month.kind === "future" ? "#F0F0F2" : month.kind === "collected" ? "#E8F8EC" : month.kind === "overdue" ? "#FDECEC" : "#FFF4E5";
            return (
              <button
                key={month.key}
                type="button"
                onClick={() => onMonth?.(month.key)}
                className="flex flex-col items-center gap-1"
                data-testid={`payments-month-${month.key}`}
                aria-label={`${month.label} ${month.kind}`}
              >
                <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full text-[11px] font-semibold" style={{ backgroundColor: fill, color }}>{mark}</span>
                <span className="text-[10px] text-[#8A8A93]">{month.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
