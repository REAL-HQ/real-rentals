import { AlertTriangle, CalendarClock, CheckCircle2, RotateCcw } from "lucide-react";
import type { PaymentsCashflowSummary } from "@/lib/payments-cashflow";
import { KpiCard } from "./KpiCard";

const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v % 1 ? 2 : 0 })}`;

export function PaymentsCashflowCard({ summary, recoveryHint, onRecoveryClick }: { summary: PaymentsCashflowSummary; recoveryHint?: string | null; onRecoveryClick?: () => void }) {
  const cells = [
    { key: "collected", label: "Collected", value: summary.collected, hint: `${summary.monthName} Received So Far`, tone: "green" as const, Icon: CheckCircle2 },
    { key: "upcoming", label: "Upcoming", value: summary.upcoming, hint: `Remaining Due In ${summary.monthName}`, tone: "yellow" as const, Icon: CalendarClock },
    { key: "overdue", label: "Overdue", value: summary.overdue, hint: `${summary.overdueRenters} ${summary.overdueRenters === 1 ? "Renter" : "Renters"} · ${summary.failedCharges} Failed ${summary.failedCharges === 1 ? "Charge" : "Charges"}`, tone: "red" as const, Icon: AlertTriangle },
    { key: "recovery", label: "Recovery", value: summary.recovery, hint: recoveryHint ?? `${summary.recoveryRenters} ${summary.recoveryRenters === 1 ? "Renter" : "Renters"} · Past Balance`, tone: "blue" as const, Icon: RotateCcw },
  ] as const;
  return (
    <section className="mb-4" data-testid="payments-cashflow-card">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
        {cells.map((cell) => (
          <KpiCard
            key={cell.key}
            title={cell.label}
            value={usd(cell.value)}
            hint={cell.hint}
            icon={cell.Icon}
            tone={cell.tone}
            testId={`payments-kpi-${cell.key}`}
            titleAttr={usd(cell.value)}
            onClick={cell.key === "recovery" ? onRecoveryClick : undefined}
          />
        ))}
      </div>
    </section>
  );
}
