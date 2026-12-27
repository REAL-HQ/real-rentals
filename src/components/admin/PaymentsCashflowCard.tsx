import { AlertTriangle, CalendarClock, CheckCircle2, RotateCcw } from "lucide-react";
import type { PaymentsCashflowSummary } from "@/lib/payments-cashflow";
import { KpiCard } from "./KpiCard";

const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v % 1 ? 2 : 0 })}`;
const usdCents = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "Incl. $175.08 Pass-Through": shown only when the card holds more than $0 of toll, citation or ticket principal. */
export function passThroughLine(amount: number | null | undefined): string | null {
  const v = Number(amount ?? 0);
  return v > 0.005 ? `Incl. ${usdCents(v)} Pass-Through` : null;
}

export function PaymentsCashflowCard({ summary, recoveryHint, onRecoveryClick }: { summary: PaymentsCashflowSummary; recoveryHint?: string | null; onRecoveryClick?: () => void }) {
  const cells = [
    { key: "collected", label: "Collected", value: summary.collected, hint: `${summary.monthName} Received So Far`, passThrough: passThroughLine(summary.collectedPassThrough), tone: "green" as const, Icon: CheckCircle2 },
    { key: "upcoming", label: "Upcoming", value: summary.upcoming, hint: `Remaining Due In ${summary.monthName}`, passThrough: passThroughLine(summary.upcomingPassThrough), tone: "yellow" as const, Icon: CalendarClock },
    { key: "overdue", label: "Overdue", value: summary.overdue, hint: `${summary.overdueRenters} ${summary.overdueRenters === 1 ? "Renter" : "Renters"} · ${summary.overdueItems} Overdue`, passThrough: passThroughLine(summary.overduePassThrough), tone: "red" as const, Icon: AlertTriangle },
    { key: "recovery", label: "Recovery", value: summary.recovery, hint: recoveryHint ?? `${summary.recoveryRenters} ${summary.recoveryRenters === 1 ? "Renter" : "Renters"} · Past Balance`, passThrough: null, tone: "blue" as const, Icon: RotateCcw },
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
            footer={cell.passThrough ? (
              <div className="mt-0.5 whitespace-nowrap text-[11px] font-medium tabular-nums opacity-80" data-testid={`payments-kpi-${cell.key}-passthrough`}>
                {cell.passThrough}
              </div>
            ) : null}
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
