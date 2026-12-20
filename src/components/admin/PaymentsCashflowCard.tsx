import { AlertTriangle, CalendarClock, CheckCircle2, RotateCcw, type LucideIcon } from "lucide-react";
import type { PaymentsCashflowSummary } from "@/lib/payments-cashflow";

const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v % 1 ? 2 : 0 })}`;

const TONE = {
  collected: { bar: "#1F7F36", value: "#1F7F36", iconBg: "#E8F8EC", Icon: CheckCircle2 },
  upcoming: { bar: "#C93400", value: "#C93400", iconBg: "#FFF4E5", Icon: CalendarClock },
  overdue: { bar: "#D70015", value: "#D70015", iconBg: "#FDECEC", Icon: AlertTriangle },
  recovery: { bar: "#636366", value: "#3C3C43", iconBg: "#F0F0F2", Icon: RotateCcw },
} as const;

export function PaymentsCashflowCard({ summary }: { summary: PaymentsCashflowSummary }) {
  const cells = [
    { key: "collected", label: "Collected", value: summary.collected, hint: `${summary.monthName} Received So Far`, tone: TONE.collected },
    { key: "upcoming", label: "Upcoming", value: summary.upcoming, hint: `Remaining Due In ${summary.monthName}`, tone: TONE.upcoming },
    { key: "overdue", label: "Overdue", value: summary.overdue, hint: `${summary.overdueRenters} ${summary.overdueRenters === 1 ? "Renter" : "Renters"} · ${summary.failedCharges} Failed ${summary.failedCharges === 1 ? "Charge" : "Charges"}`, tone: TONE.overdue },
    { key: "recovery", label: "Recovery", value: summary.recovery, hint: `${summary.recoveryRenters} ${summary.recoveryRenters === 1 ? "Renter" : "Renters"} · Past Balance`, tone: TONE.recovery },
  ] as const;
  return (
    <section className="mb-4" data-testid="payments-cashflow-card">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
        {cells.map((cell) => {
          const Icon = cell.tone.Icon as LucideIcon;
          return (
            <div
              key={cell.key}
              className="min-w-0 overflow-hidden rounded-2xl border border-[#EDEDF0] border-t-[3px] bg-white px-4 py-3"
              style={{ borderTopColor: cell.tone.bar }}
              data-testid={`payments-kpi-${cell.key}`}
            >
              <div className="flex justify-end">
                <span
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: cell.tone.iconBg, color: cell.tone.value }}
                  aria-hidden="true"
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div
                className="mt-1 font-semibold tabular-nums whitespace-nowrap"
                style={{ color: cell.tone.value, fontSize: "clamp(1.05rem, 1.6vw, 1.55rem)" }}
                title={usd(cell.value)}
              >
                {usd(cell.value)}
              </div>
              <div className="mt-1 text-[12px] font-medium text-[#111114]">{cell.label}</div>
              <div className="truncate text-[11px] text-[#8A8A93]">{cell.hint}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
