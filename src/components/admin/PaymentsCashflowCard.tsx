import { AlertTriangle, CalendarClock, CheckCircle2, RotateCcw, type LucideIcon } from "lucide-react";
import type { PaymentsCashflowSummary } from "@/lib/payments-cashflow";

const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v % 1 ? 2 : 0 })}`;

const TONE = {
  collected: { bg: "#DCFCE7", border: "#86EFAC", value: "#15803D", label: "#166534", iconBg: "#BBF7D0", Icon: CheckCircle2 },
  upcoming: { bg: "#FEF9C3", border: "#FDE047", value: "#A16207", label: "#854D0E", iconBg: "#FEF08A", Icon: CalendarClock },
  overdue: { bg: "#FEE2E2", border: "#FCA5A5", value: "#DC2626", label: "#991B1B", iconBg: "#FECACA", Icon: AlertTriangle },
  recovery: { bg: "#EFF6FF", border: "#BFDBFE", value: "#1D4ED8", label: "#1E40AF", iconBg: "#DBEAFE", Icon: RotateCcw },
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
              className="min-w-0 overflow-hidden rounded-xl border px-4 py-3.5"
              style={{ backgroundColor: cell.tone.bg, borderColor: cell.tone.border }}
              data-testid={`payments-kpi-${cell.key}`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold" style={{ color: cell.tone.label }}>{cell.label}</div>
                <span
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: cell.tone.iconBg, color: cell.tone.value }}
                  aria-hidden="true"
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div
                className="mt-1.5 text-2xl font-bold tabular-nums tracking-tight whitespace-nowrap sm:text-[26px]"
                style={{ color: cell.tone.value }}
                title={usd(cell.value)}
              >
                {usd(cell.value)}
              </div>
              <div className="mt-1 truncate text-xs" style={{ color: cell.tone.label }}>{cell.hint}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
